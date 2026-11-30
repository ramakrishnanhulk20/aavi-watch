import asyncio
import datetime
import json
import os
import re

KEY_PATTERN = re.compile(r"[a-z][a-z0-9]{0,31}")

JOB_NAME = "aavi-fix"
JOB_NAMES = ("aavi-fix", "aavi-watch/aavi-fix")
JOB_MESSAGE = "FIX none"
AGENT = "aavi-onboarder"
FIX_FOLDER = "/home/ubuntu/aavi-onboard"
EVERY_SECS = 86400
TIMEOUT_SECS = 3600
ROUND_SECS = 600
MAX_PER_DAY = 3

FLAGS_FILE = "flags.json"
SOURCES_FILE = "sources.json"
LEDGER_FILE = "autofix.json"
RUNS_FILE = "onboard-runs.jsonl"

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


def _path(ctx, name):
    return os.path.join(str(ctx.data_dir), name)


class _Unreadable(Exception):
    pass


def _read_json(path, required):
    """Return parsed JSON, or {} for an absent optional file. Raise _Unreadable otherwise."""
    try:
        with open(path, "rb") as handle:
            raw = handle.read(MAX_JSON_BYTES + 1)
    except FileNotFoundError:
        if required:
            raise _Unreadable()
        return {}
    except OSError:
        raise _Unreadable()
    if len(raw) > MAX_JSON_BYTES:
        raise _Unreadable()
    try:
        return json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise _Unreadable()


def _read_tail_lines(path):
    """Return the last lines of the Runs_Log, [] if absent. Raise _Unreadable on a read error."""
    try:
        with open(path, "rb") as handle:
            size = handle.seek(0, os.SEEK_END)
            start = max(0, size - MAX_TAIL_BYTES)
            handle.seek(start)
            raw = handle.read(MAX_TAIL_BYTES)
    except FileNotFoundError:
        return []
    except OSError:
        raise _Unreadable()
    lines = raw.decode("utf-8", errors="replace").split("\n")
    if start > 0:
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


def summarize_runs(lines, day):
    owner_count = 0
    keys_today = set()
    marker = '"at":"' + day
    for line in lines:
        try:
            record = json.loads(line)
        except ValueError:
            record = None
        if isinstance(record, dict):
            at = record.get("at")
            if not isinstance(at, str) or not at.startswith(day):
                continue
            if isinstance(record.get("key"), str):
                keys_today.add(record["key"])
            if record.get("by") != "app":
                owner_count += 1
        elif marker in line:
            # Mirrors the substring onboard.sh counts, so a damaged line is never undercounted.
            owner_count += 1
    return owner_count, keys_today


def choose_key(flags, source_keys, ledger, keys_today, day):
    candidates = []
    for key, record in flags.items():
        if not isinstance(key, str) or KEY_PATTERN.fullmatch(key) is None:
            continue
        if key not in source_keys:
            continue
        if not isinstance(record, dict):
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


def _write_ledger(ctx, ledger):
    target = _path(ctx, LEDGER_FILE)
    temp = target + ".tmp"
    with open(temp, "w", encoding="utf-8") as handle:
        json.dump(ledger, handle)
    os.replace(temp, target)


def _append_run(ctx, now_text, key):
    line = json.dumps(
        {"at": now_text, "key": key, "kind": "fix", "by": "app"},
        separators=(",", ":"),
    )
    with open(_path(ctx, RUNS_FILE), "a", encoding="utf-8") as handle:
        handle.write(line + "\n")


def _read_inputs(ctx, memory):
    """Return (flags, source_keys, working_ledger, file_ledger) or None to stay idle."""
    try:
        flags = _read_json(_path(ctx, FLAGS_FILE), True)
        sources = _read_json(_path(ctx, SOURCES_FILE), True)
        file_ledger = _read_json(_path(ctx, LEDGER_FILE), False)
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


def _is_ours(job):
    return (
        job is not None
        and _job_field(job, "project_path") == FIX_FOLDER
        and _job_field(job, "agent_id") == AGENT
        and _job_field(job, "approval_mode") == "auto"
        and _job_field(job, "enabled") is False
    )


async def run_round(ctx, now, memory):
    now_text = now.astimezone(datetime.timezone.utc).strftime(TIME_FORMAT)
    day = now_text[:10]

    inputs = _read_inputs(ctx, memory)
    if inputs is None:
        return "idle"
    flags, source_keys, ledger = inputs

    try:
        lines = _read_tail_lines(_path(ctx, RUNS_FILE))
    except _Unreadable:
        return "idle"
    owner_count, keys_today = summarize_runs(lines, day)

    ledger_today = sum(
        1
        for entry in ledger.values()
        if isinstance(entry, dict)
        and isinstance(entry.get("startedAt"), str)
        and entry["startedAt"].startswith(day)
    )
    if owner_count + ledger_today >= MAX_PER_DAY:
        return "idle"

    key = choose_key(flags, source_keys, ledger, keys_today, day)
    if key is None:
        return "idle"

    job = find_job(ctx)
    if job is None:
        return "idle"
    job_id = _job_field(job, "id")

    # One call, so the message and the folder are set together. The run is
    # auto-approved, so it must never start on a job that is not exactly ours.
    await ctx.cron.update_job_async(job_id, message="FIX " + key, project_path=FIX_FOLDER)
    if not _is_ours(find_job(ctx)):
        _log(ctx, "job-mismatch")
        return "idle"
    started = await ctx.cron.run_job_async(job_id)
    if started is not True:
        return "retry"

    entry = {"newHash": flags[key]["newHash"], "startedAt": now_text}
    memory[key] = entry
    try:
        _write_ledger(ctx, {**ledger, key: entry})
    except OSError:
        _log(ctx, "record-failed")
    try:
        _append_run(ctx, now_text, key)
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
    # Every startup, not only after creation: a first start that died between the two
    # calls would otherwise leave the auto-approved agent without its project folder.
    await ctx.cron.update_job_async(job_id, project_path=FIX_FOLDER)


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
            await ensure_job(ctx)
        except Exception:
            _log(ctx, "setup-failed")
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
