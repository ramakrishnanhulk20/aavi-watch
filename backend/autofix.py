import asyncio
import datetime
import json
import os
import re

from . import dailycap, lease, state
from .safefile import (
    Absent,
    Refused,
    log_refusal,
    open_dir,
    read_in,
    safe_append,
    safe_read,
    safe_read_tail,
    safe_write,
)

KEY_PATTERN = re.compile(r"[a-z][a-z0-9]{0,31}")

JOB_NAME = "aavi-fix"
JOB_NAMES = ("aavi-fix", "aavi-watch/aavi-fix")
JOB_MESSAGE = "FIX none"
AGENT = "aavi-onboarder"
FIX_FOLDER = "/home/ubuntu/aavi-onboard"
EVERY_SECS = 86400
TIMEOUT_SECS = 3600
ROUND_SECS = 600

FLAGS_FILE = "flags.json"
SOURCES_FILE = "sources.json"
LEDGER_FILE = "autofix.json"
RUNS_FILE = "onboard-runs.jsonl"

# A minimal turn gets no skill index, so the message itself must point at the skill.
# Same wording as scripts/onboard.sh.
SKILL_PATH = "/home/ubuntu/.kiro/crew/apps/aavi-watch/skills/onboard-city/SKILL.md"
READ_FIRST = "Read this file first, then follow it."
END_KIND = "fix-end"

# Same repository and request as scripts/onboard.sh.
GITHUB_OWNER = "ramakrishnanhulk20"
PULLS_URL = "https://api.github.com/repos/" + GITHUB_OWNER + "/aavi/pulls"
TOKEN_FILE = "/run/aavi-bot/token"
MAX_TOKEN_BYTES = 4096

MAX_JSON_BYTES = 1024 * 1024
MAX_TAIL_BYTES = 8 * 1024 * 1024
MAX_LINES = 20000
MAX_HASH_CHARS = 128

# Same shape as the `date -u` form in scripts/onboard.sh, so both writers agree on a day.
TIME_FORMAT = "%Y-%m-%dT%H:%M:%SZ"


def _utc_now():
    return datetime.datetime.now(datetime.timezone.utc)


CLOCK = _utc_now
SLEEP = asyncio.sleep

_task = None


def _log(ctx, word):
    # Only fixed words are ever logged, and a broken logger must not break a Round.
    try:
        ctx.logger.warning(word)
    except Exception:
        pass


def _state_path(name):
    # Read at call time so the one STATE_FOLDER constant stays the single source.
    return os.path.join(state.STATE_FOLDER, name)


# The list the build wrote next to the bundle. The run-time data/sources.json sits in a folder
# the sandbox can write, so it never decides which Source_Keys are valid.
SOURCES_LIST_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "dist", SOURCES_FILE)


def _owner_uid():
    getuid = getattr(os, "getuid", None)
    return getuid() if getuid is not None else 0


class _Unreadable(Exception):
    pass


def _read_json(ctx, path, required):
    """Return parsed JSON, or {} for an absent optional file. Raise _Unreadable otherwise."""
    if not os.path.lexists(path):
        if required:
            raise _Unreadable()
        return {}
    try:
        raw = safe_read(path, _owner_uid(), MAX_JSON_BYTES)
    except Refused:
        log_refusal(ctx)
        raise _Unreadable()
    if len(raw) > MAX_JSON_BYTES:
        raise _Unreadable()
    try:
        return json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise _Unreadable()


def _read_flags(ctx):
    """Return the parsed flags file. Raise _Unreadable when it is missing, a link or not JSON.

    The data folder is writable from the Sandbox, so every part of the path is opened
    without following a link.
    """
    full = os.path.abspath(str(ctx.data_dir))
    try:
        with open_dir(os.path.dirname(full), os.path.basename(full)) as folder:
            raw = read_in(folder, FLAGS_FILE, _owner_uid(), MAX_JSON_BYTES)
    except Absent:
        raise _Unreadable()
    except Refused:
        log_refusal(ctx)
        raise _Unreadable()
    if len(raw) > MAX_JSON_BYTES:
        raise _Unreadable()
    try:
        return json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise _Unreadable()


def _read_tail_lines(ctx, path):
    """Return the last lines of the Runs_Log, [] if absent. Raise _Unreadable on a refused read."""
    if not os.path.lexists(path):
        return []
    try:
        raw, cut = safe_read_tail(path, _owner_uid(), MAX_TAIL_BYTES)
    except Refused:
        log_refusal(ctx)
        raise _Unreadable()
    lines = raw.decode("utf-8", errors="replace").split("\n")
    if cut:
        # The first line of a cut read is probably partial.
        lines = lines[1:]
    lines = [line for line in lines if line.strip()]
    return lines[-MAX_LINES:]

def _job_field(job, name):
    if hasattr(job, name):
        return getattr(job, name)
    if isinstance(job, dict):
        return job.get(name)
    return None


def find_job(ctx):
    for job in ctx.cron.list_jobs():
        if _job_field(job, "name") in JOB_NAMES:
            return job
    return None


def fix_message(key):
    # Only the key is added. Nothing from a flag reaches the prompt of an auto-approved run.
    return SKILL_PATH + " " + READ_FIRST + " FIX " + key


def keys_started_today(lines, day):
    """The Source_Keys with a start line today. This counts nothing: dailycap.cap_decision owns the cap."""
    keys = set()
    for line in lines:
        try:
            record = json.loads(line)
        except ValueError:
            continue
        if not isinstance(record, dict) or record.get("kind") == END_KIND:
            continue
        at = record.get("at")
        if isinstance(at, str) and at.startswith(day) and isinstance(record.get("key"), str):
            keys.add(record["key"])
    return keys

DIFF_LISTS = ("added", "removed", "changedTypes", "changedCodes")


def names_change(rec):
    """The one rule for "this flag names a change". src/flags.ts holds the same rule as flagNamesChange.

    A flag written by 0.5.0 has no changedCodes list, so for it the two hashes decide.
    """
    if not isinstance(rec, dict) or rec.get("kind") == "count-drop":
        return False
    # A record whose hash is not a string is malformed and never names a change.
    if not isinstance(rec.get("oldHash"), str) or not isinstance(rec.get("newHash"), str):
        return False
    if not isinstance(rec.get("changedCodes"), list):
        return rec.get("oldHash") != rec.get("newHash")
    return any(isinstance(rec.get(name), list) and len(rec[name]) > 0 for name in DIFF_LISTS)


def choose_key(flags, source_keys, ledger, keys_today, day):
    candidates = []
    for key, record in flags.items():
        if not isinstance(key, str) or KEY_PATTERN.fullmatch(key) is None:
            continue
        if key not in source_keys:
            continue
        if not isinstance(record, dict):
            continue
        # A count drop starts no agent, and a flag that names no change has nothing to fix.
        if not names_change(record):
            continue
        since, new_hash = record.get("since"), record.get("newHash")
        if not isinstance(since, str):
            continue
        if not isinstance(new_hash, str) or not 1 <= len(new_hash) <= MAX_HASH_CHARS:
            continue
        entry = ledger.get(key)
        if isinstance(entry, dict):
            if entry.get("newHash") == new_hash:
                continue
            started = entry.get("startedAt")
            if isinstance(started, str) and started.startswith(day):
                continue
        if key in keys_today:
            continue
        candidates.append((since, key))
    return min(candidates)[1] if candidates else None


def _write_ledger(ledger):
    safe_write(state.STATE_FOLDER, LEDGER_FILE, json.dumps(ledger).encode("utf-8"))


def _append_run(now_text, key):
    line = json.dumps(
        {"at": now_text, "key": key, "kind": "fix", "by": "app"},
        separators=(",", ":"),
    )
    safe_append(_state_path(RUNS_FILE), (line + "\n").encode("utf-8"))

def _read_inputs(ctx, memory):
    """Return (flags, source_keys, working_ledger, file_ledger) or None to stay idle."""
    try:
        flags = _read_flags(ctx)
        sources = _read_json(ctx, SOURCES_LIST_PATH, True)
        file_ledger = _read_json(ctx, _state_path(LEDGER_FILE), False)
    except _Unreadable:
        return None
    if not isinstance(flags, dict) or not isinstance(sources, dict):
        return None
    if not isinstance(file_ledger, dict):
        return None
    items = sources.get("sources")
    if not isinstance(items, list):
        return None
    source_keys = {
        item["key"]
        for item in items
        if isinstance(item, dict) and isinstance(item.get("key"), str)
    }
    return flags, source_keys, {**file_ledger, **memory}


def _has_our_shape(job):
    return (
        job is not None
        and _job_field(job, "agent_id") == AGENT
        and _job_field(job, "approval_mode") == "auto"
        and _job_field(job, "enabled") is False
        and _job_field(job, "timeout_secs") == TIMEOUT_SECS
        and _job_field(job, "persistent_session") is False
        and _job_field(job, "minimal_context") is True
    )


def _is_ours(job):
    return _has_our_shape(job) and _job_field(job, "project_path") == FIX_FOLDER


def _is_ours_before_update(job):
    # The update that sets the message also sets project_path, so a job that has none yet
    # can still be ours. A job with any other folder never is.
    return _has_our_shape(job) and _job_field(job, "project_path") in (None, "", FIX_FOLDER)


def _instant(value):
    """Turn a Crew timestamp into an aware datetime, or None. Crew may report text or epoch seconds."""
    if isinstance(value, bool):
        return None
    if isinstance(value, datetime.datetime):
        moment = value
    elif isinstance(value, (int, float)):
        try:
            return datetime.datetime.fromtimestamp(value, datetime.timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    elif isinstance(value, str):
        text = value.strip()
        if text[-1:] in ("Z", "z"):
            text = text[:-1] + "+00:00"
        try:
            moment = datetime.datetime.fromisoformat(text)
        except ValueError:
            return None
    else:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=datetime.timezone.utc)
    return moment


def _started_by_app(ctx, held, memory):
    """True when a Run_Start_Record shows that the App started this key at this lease start.

    Crew answers False when another run is already in flight, and the lease stays for it.
    That run's end must not free the lease, so only a record written after a True answer counts.
    """
    entry = (memory or {}).get(held["key"])
    if isinstance(entry, dict) and entry.get("startedAt") == held["startedAt"]:
        return True
    try:
        ledger = _read_json(ctx, _state_path(LEDGER_FILE), False)
    except _Unreadable:
        return False
    entry = ledger.get(held["key"]) if isinstance(ledger, dict) else None
    return isinstance(entry, dict) and entry.get("startedAt") == held["startedAt"]


def _finish_if_ended(ctx, now=None, memory=None):
    """Record the end of the App's own run and free its lease.

    Crew reports no status while a run is in progress, so a set status newer than the
    lease start is the only sign that the run is over.
    """
    try:
        held = lease.read_lease(state.STATE_FOLDER)
    except lease.LeaseHeld:
        return
    if held is None or held.get("by") != "app":
        return
    job = find_job(ctx)
    if job is None:
        return
    status = _job_field(job, "last_status")
    ran = _instant(_job_field(job, "last_run_ts"))
    started = _instant(held["startedAt"])
    if status is None or ran is None or started is None or ran <= started:
        return
    if not _started_by_app(ctx, held, memory):
        return
    stamp = (now if now is not None else CLOCK()).astimezone(datetime.timezone.utc)
    line = json.dumps(
        {
            "at": stamp.strftime(TIME_FORMAT),
            "key": held["key"],
            "kind": END_KIND,
            "status": status if isinstance(status, str) else str(status),
            "startedAt": held["startedAt"],
        },
        separators=(",", ":"),
    )
    try:
        safe_append(_state_path(RUNS_FILE), (line + "\n").encode("utf-8"))
    except (Refused, OSError):
        _log(ctx, "end-record-failed")
        return
    lease.remove_lease(
        state.STATE_FOLDER,
        {"by": "app", "key": held["key"], "startedAt": held["startedAt"]},
    )


async def _open_pr_listed(session, headers, branch):
    """Return True when no open PR comes from the branch, False when one does, None on any failure."""
    params = {"state": "open", "head": GITHUB_OWNER + ":" + branch}
    async with session.get(PULLS_URL, params=params, headers=headers) as response:
        if response.status != 200:
            return None
        body = await response.text()
    listing = json.loads(body)
    if not isinstance(listing, list):
        return None
    return len(listing) == 0


async def open_pr_check(key):
    """True when no open PR comes from crew/fix-<key> or crew/onboard-<key>.

    False when one does. None when the check fails for any reason, so the caller stays idle.
    """
    try:
        import aiohttp

        headers = {"Accept": "application/vnd.github+json"}
        try:
            token = safe_read(TOKEN_FILE, 0, MAX_TOKEN_BYTES).decode("utf-8").strip()
        except (Refused, UnicodeDecodeError):
            token = ""
        if token:
            headers["Authorization"] = "Bearer " + token
        timeout = aiohttp.ClientTimeout(total=30)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            clean = True
            for prefix in ("onboard", "fix"):
                found = await _open_pr_listed(session, headers, "crew/%s-%s" % (prefix, key))
                if found is None:
                    return None
                clean = clean and found
            return clean
    except asyncio.CancelledError:
        raise
    except Exception:
        return None


async def run_round(ctx, now, memory):
    now_text = now.astimezone(datetime.timezone.utc).strftime(TIME_FORMAT)
    day = now_text[:10]

    try:
        state.ensure_state_folder(state.STATE_FOLDER)
    except Refused:
        log_refusal(ctx)
        return "idle"

    _finish_if_ended(ctx, now, memory)

    inputs = await asyncio.to_thread(_read_inputs, ctx, memory)
    if inputs is None:
        return "idle"
    flags, source_keys, ledger = inputs

    try:
        lines = await asyncio.to_thread(_read_tail_lines, ctx, _state_path(RUNS_FILE))
    except _Unreadable:
        return "idle"
    keys_today = keys_started_today(lines, day)

    # Decided from the two files now, never from a count in memory, so a restart or a failed
    # write cannot change the answer. onboard.sh asks the same function.
    try:
        capped = await asyncio.to_thread(dailycap.cap_for_state, state.STATE_FOLDER, day)
    except (OSError, ValueError):
        return "idle"
    if capped:
        return "idle"
    # Every gate is read fresh each Round. Any one failing leaves the Round idle with no side effect.
    # Checked before the network call. write_lease below repeats it atomically.
    try:
        existing = lease.read_lease(state.STATE_FOLDER)
    except lease.LeaseHeld:
        return "idle"
    if existing is not None and not lease.is_expired(existing, now.astimezone(datetime.timezone.utc)):
        return "idle"

    key = choose_key(flags, source_keys, ledger, keys_today, day)
    if key is None:
        return "idle"

    if await open_pr_check(key) is not True:
        return "idle"

    job = find_job(ctx)
    if job is None:
        return "idle"
    if not _is_ours_before_update(job):
        _log(ctx, "job-mismatch")
        return "idle"
    job_id = _job_field(job, "id")

    # The lease comes first so no other starter can begin a session while this one starts.
    try:
        lease.write_lease(state.STATE_FOLDER, "fix", key, now, "app")
    except lease.LeaseHeld:
        _log(ctx, "held")
        return "idle"
    except (OSError, ValueError):
        _log(ctx, "lease-failed")
        return "idle"

    own = {"by": "app", "key": key, "startedAt": now_text}
    try:
        # One call, so the message and the folder are set together. The run is
        # auto-approved, so it must never start on a job that is not exactly ours.
        await ctx.cron.update_job_async(job_id, message=fix_message(key), project_path=FIX_FOLDER)
        if not _is_ours(find_job(ctx)):
            _log(ctx, "job-mismatch")
            lease.remove_lease(state.STATE_FOLDER, own)
            return "idle"
        started = await ctx.cron.run_job_async(job_id)
    except BaseException:
        # An error or a cancel means no run began, so nothing else may hold the lease.
        lease.remove_lease(state.STATE_FOLDER, own)
        raise
    if started is not True:
        # Crew answers False when a run is already in flight. That run is not ours, so the
        # lease stays until it expires.
        _log(ctx, "busy")
        return "retry"

    entry = {"newHash": flags[key]["newHash"], "startedAt": now_text}
    memory[key] = entry
    try:
        _write_ledger({**ledger, key: entry})
    except Refused:
        log_refusal(ctx)
        _log(ctx, "record-failed")
    except OSError:
        _log(ctx, "record-failed")
    try:
        _append_run(now_text, key)
    except Refused:
        log_refusal(ctx)
        _log(ctx, "record-failed")
    except OSError:
        _log(ctx, "record-failed")
    return "started"


def _id_of(value):
    if isinstance(value, str) and value:
        return value
    found = _job_field(value, "id")
    return found if isinstance(found, str) and found else None


async def ensure_job(ctx):
    job = find_job(ctx)
    created = None
    if job is None:
        created = await ctx.cron.add_job_async(
            JOB_NAME,
            JOB_MESSAGE,
            every_secs=EVERY_SECS,
            agent=AGENT,
            approval_mode="auto",
            timeout_secs=TIMEOUT_SECS,
            enabled=False,
            persistent_session=False,
            silent=False,
        )
        job = find_job(ctx)
    job_id = _id_of(job) if job is not None else _id_of(created)
    if job_id is None:
        raise RuntimeError("no job id")
    # add_job_async in Crew 0.13.1 rejects minimal_context, so it is set here, and on
    # every startup, not only after creation: a first start that died between the two
    # calls would otherwise leave the auto-approved agent without its project folder.
    await ctx.cron.update_job_async(job_id, project_path=FIX_FOLDER, minimal_context=True)


async def _loop(ctx, clock, sleep):
    memory = {}
    while True:
        try:
            await run_round(ctx, clock(), memory)
        except asyncio.CancelledError:
            raise
        except Exception:
            _log(ctx, "round-failed")
        await sleep(ROUND_SECS)


_lock = None
_lock_loop = None


def _startup_lock():
    # Made on first use and again for a new event loop, because a Lock that has
    # waited on one loop cannot be used on another.
    global _lock, _lock_loop
    running = asyncio.get_running_loop()
    if _lock is None or _lock_loop is not running:
        _lock = asyncio.Lock()
        _lock_loop = running
    return _lock


async def on_startup(ctx):
    global _task
    async with _startup_lock():
        try:
            state.ensure_state_folder(state.STATE_FOLDER)
        except Refused:
            log_refusal(ctx)
        try:
            await ensure_job(ctx)
        except Exception:
            _log(ctx, "setup-failed")
        try:
            # Picks up a lease left from before a restart.
            _finish_if_ended(ctx)
        except Exception:
            _log(ctx, "round-failed")
        if _task is not None and not _task.done():
            return
        _task = asyncio.get_running_loop().create_task(_loop(ctx, CLOCK, SLEEP))


async def on_shutdown(ctx):
    global _task
    task, _task = _task, None
    if task is None or task.done():
        return
    task.cancel()
    try:
        await task
    except asyncio.CancelledError:
        pass
    except Exception:
        pass
