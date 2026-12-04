import asyncio
import json
import os
import re
from dataclasses import dataclass
from typing import Any

from aiohttp import web

from . import state
from .safefile import (
    Absent,
    Refused,
    list_names,
    log_refusal,
    open_dir,
    read_in,
    read_tail_in,
    safe_read,
    safe_read_tail,
    write_in,
)


@dataclass(frozen=True)
class Route:
    # Crew reads these three names with getattr and skips any item without them, a dict included.
    method: str
    path: str
    handler: Any


# Matched with fullmatch only. A "$" anchor would accept a key that ends in a newline.
KEY_PATTERN = re.compile(r"[a-z][a-z0-9]{0,31}")

# Crew stores an app's job as "<app>/<cron name>", so the manifest's cron name "daily-census"
# is listed here with the prefix.
JOB_NAME = "aavi-watch/daily-census"

# Fixed names under ctx.data_dir. No request value is ever part of a path.
SOURCES_FILE = "sources.json"
CENSUS_FILE = "census.jsonl"
FLAGS_FILE = "flags.json"
RUNS_DIR = "agent-runs"
END_KIND = "fix-end"
STATE_RUNS_FILE = "onboard-runs.jsonl"

# The list the build wrote. A key is valid for clear-flag only if it is here, whatever
# the run-time list in the data folder says, because the sandbox can write that one.
BUILD_SOURCES_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "dist", "sources.json")

# Bounds so a corrupt or huge file cannot hold a request open.
MAX_TAIL_BYTES = 8 * 1024 * 1024
MAX_LINES = 20000
MAX_JSON_BYTES = 1024 * 1024
MAX_RUN_FILES = 200
MAX_RUN_KEYS = 20
MAX_TEXT = 300
MAX_BODY_BYTES = 4096
TREND_DAYS = 30

JOB_FIELDS = ("id", "name", "last_status", "last_error", "auto_paused", "consecutive_failures")


def _reply(obj, status=200):
    return web.json_response(obj, status=status)


def _reject(status, kind):
    return _reply({"error": kind}, status)


class _Unreadable(Exception):
    """A refused or oversized read. Carries nothing, so no path or content can leak."""


def _unreadable_reply():
    return _reply({"error": "unreadable"}, 503)


def _data_folder(ctx, *parts):
    # The folder above the data folder is the owner's, so the walk starts there and the
    # data folder itself is opened without following a link.
    full = os.path.abspath(str(ctx.data_dir))
    return open_dir(os.path.dirname(full), os.path.basename(full), *parts)


def _owner_uid():
    # Windows has no geteuid and reports every owner as 0.
    getter = getattr(os, "geteuid", None)
    return getter() if getter else 0


def _parse_json(ctx, raw):
    if len(raw) > MAX_JSON_BYTES:
        log_refusal(ctx)
        raise _Unreadable()
    try:
        return json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return None


def _read_json_sync(ctx, name):
    # None for a missing file or bad JSON. A refused or oversized file is logged and raises.
    try:
        with _data_folder(ctx) as folder:
            raw = read_in(folder, name, _owner_uid(), MAX_JSON_BYTES)
    except Absent:
        return None
    except Refused:
        log_refusal(ctx)
        raise _Unreadable() from None
    return _parse_json(ctx, raw)


def _read_build_json_sync(ctx, path):
    # The build list sits in the install folder, which the Sandbox cannot write.
    if not os.path.lexists(path):
        return None
    try:
        raw = safe_read(path, _owner_uid(), MAX_JSON_BYTES)
    except Refused:
        log_refusal(ctx)
        raise _Unreadable() from None
    return _parse_json(ctx, raw)


async def _read_sources(ctx, build=False):
    # None means the list is missing or unusable, which callers treat as "no sources".
    if build:
        data = await asyncio.to_thread(_read_build_json_sync, ctx, BUILD_SOURCES_FILE)
    else:
        data = await asyncio.to_thread(_read_json_sync, ctx, SOURCES_FILE)
    if not isinstance(data, dict) or not isinstance(data.get("sources"), list):
        return None
    entries = []
    for item in data["sources"]:
        if not isinstance(item, dict) or not isinstance(item.get("key"), str):
            continue
        entries.append(
            {
                "key": item["key"],
                "name": item.get("name") if isinstance(item.get("name"), str) else "",
                "publisherPage": item.get("publisherPage")
                if isinstance(item.get("publisherPage"), str)
                else "",
            }
        )
    return entries


async def _read_flags(ctx):
    data = await asyncio.to_thread(_read_json_sync, ctx, FLAGS_FILE)
    return data if isinstance(data, dict) else {}


def _read_tail_sync(ctx, name):
    try:
        with _data_folder(ctx) as folder:
            raw, cut = read_tail_in(folder, name, _owner_uid(), MAX_TAIL_BYTES)
    except Absent:
        return []
    except Refused:
        log_refusal(ctx)
        raise _Unreadable() from None
    lines = raw.split(b"\n")
    if cut:
        # The first piece may be cut mid-line.
        lines = lines[1:]
    return lines[-MAX_LINES:]


async def _read_tail_lines(ctx, name):
    return await asyncio.to_thread(_read_tail_sync, ctx, name)

async def _census_lines(ctx):
    parsed = []
    for raw in await _read_tail_lines(ctx, CENSUS_FILE):
        raw = raw.strip()
        if not raw:
            continue
        try:
            item = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            continue
        if isinstance(item, dict) and isinstance(item.get("source"), str):
            parsed.append(item)
    return parsed


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _clean_counts(value):
    if not isinstance(value, dict):
        return {}
    return {str(k): v for k, v in value.items() if isinstance(k, str) and _is_int(v)}


def _unknown_share(total, counts):
    if not _is_int(total) or total <= 0:
        return None
    return counts.get("unknown", 0) / total


def _success(line):
    return _is_int(line.get("total")) and isinstance(line.get("takenAt"), str)


def _summarize_source(entry, lines):
    mine = [line for line in lines if line.get("source") == entry["key"]]
    result = {
        "key": entry["key"],
        "name": entry["name"],
        "publisherPage": entry["publisherPage"],
        "state": "none",
        "takenAt": None,
        "total": None,
        "counts": {},
        "unknownShare": None,
        "failure": None,
        "trend": [],
    }
    if not mine:
        return result

    latest = mine[-1]
    if _success(latest):
        counts = _clean_counts(latest.get("counts"))
        result.update(
            state="ok",
            takenAt=latest["takenAt"],
            total=latest["total"],
            counts=counts,
            unknownShare=_unknown_share(latest["total"], counts),
        )
    else:
        failure = latest.get("failure")
        result.update(
            state="failed",
            takenAt=latest.get("takenAt") if isinstance(latest.get("takenAt"), str) else None,
            failure=failure if isinstance(failure, str) and len(failure) <= 64 else "unknown",
        )

    by_day = {}
    for line in mine:
        if _success(line):
            by_day[line["takenAt"][:10]] = {
                "date": line["takenAt"][:10],
                "total": line["total"],
                "counts": _clean_counts(line.get("counts")),
            }
    result["trend"] = [by_day[day] for day in sorted(by_day)][-TREND_DAYS:]
    return result


def _job_field(job, name):
    if hasattr(job, name):
        return getattr(job, name)
    if isinstance(job, dict):
        return job.get(name)
    return None


def _find_job(ctx):
    for job in ctx.cron.list_jobs():
        if _job_field(job, "name") == JOB_NAME:
            return job
    return None


def _short_text(value):
    if value is None:
        return None
    return str(value)[:MAX_TEXT]


async def _read_body(request):
    # Returns (ok, parsed). An empty body parses as None.
    try:
        raw = await request.read()
    except Exception:
        return False, None
    if raw is None:
        return True, None
    if isinstance(raw, str):
        raw = raw.encode("utf-8")
    if len(raw) > MAX_BODY_BYTES:
        return False, None
    if not raw.strip():
        return True, None
    try:
        return True, json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return False, None


async def get_summary(request, ctx):
    try:
        entries = await _read_sources(ctx)
        if entries is None:
            return _reply({"sources": []})
        lines = await _census_lines(ctx)
    except _Unreadable:
        return _unreadable_reply()
    return _reply({"sources": [_summarize_source(entry, lines) for entry in entries]})


async def get_flags(request, ctx):
    try:
        flags = await _read_flags(ctx)
    except _Unreadable:
        return _unreadable_reply()
    return _reply({"flags": flags})


def _clean_record(data):
    record = {}
    for key, value in list(data.items())[:MAX_RUN_KEYS]:
        if isinstance(key, str) and len(key) <= 64 and (
            value is None or isinstance(value, (bool, int, float, str))
        ):
            record[key] = value[:MAX_TEXT] if isinstance(value, str) else value
    return record


def _agent_run_records_sync(ctx):
    # Raises _Unreadable when the data folder or the runs folder is a link, or is not a folder.
    runs = []
    try:
        with _data_folder(ctx, RUNS_DIR) as folder:
            names = sorted(n for n in list_names(folder) if n.endswith(".json"))
            for name in names[-MAX_RUN_FILES:]:
                try:
                    raw = read_in(folder, name, _owner_uid(), MAX_JSON_BYTES)
                    data = _parse_json(ctx, raw)
                except Absent:
                    continue
                except Refused:
                    # One bad run file must not hide the others.
                    log_refusal(ctx)
                    continue
                except _Unreadable:
                    # Oversized. The refusal is already logged.
                    continue
                if isinstance(data, dict):
                    runs.append(_clean_record(data))
    except Absent:
        return []
    except Refused:
        log_refusal(ctx)
        raise _Unreadable() from None
    return runs


def _end_line_records(ctx):
    # The State_Folder is not writable from the Sandbox, but the read is bounded all the same.
    path = os.path.join(state.STATE_FOLDER, STATE_RUNS_FILE)
    if not os.path.lexists(path):
        return []
    try:
        raw, cut = safe_read_tail(path, _owner_uid(), MAX_TAIL_BYTES)
    except Refused:
        log_refusal(ctx)
        return []
    lines = raw.split(b"\n")
    if cut:
        lines = lines[1:]
    ends = []
    for line in lines[-MAX_LINES:]:
        try:
            item = json.loads(line.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            continue
        if isinstance(item, dict) and item.get("kind") == END_KIND:
            ends.append(_clean_record(item))
    return ends[-MAX_RUN_FILES:]


async def get_runs(request, ctx):
    try:
        records = await asyncio.to_thread(_agent_run_records_sync, ctx)
    except _Unreadable:
        return _unreadable_reply()
    ends = await asyncio.to_thread(_end_line_records, ctx)
    return _reply({"runs": records + ends})


async def get_job(request, ctx):
    try:
        job = _find_job(ctx)
    except Exception:
        return _reject(500, "job-list-failed")
    if job is None:
        return _reject(404, "job-not-found")
    return _reply(
        {
            "last_status": _short_text(_job_field(job, "last_status")),
            "last_error": _short_text(_job_field(job, "last_error")),
            "auto_paused": bool(_job_field(job, "auto_paused")),
            "consecutive_failures": _job_field(job, "consecutive_failures"),
        }
    )


async def post_resume(request, ctx):
    ok, body = await _read_body(request)
    if not ok or not (body is None or body == {}):
        return _reject(400, "bad-body")
    try:
        job = _find_job(ctx)
    except Exception:
        return _reject(500, "job-list-failed")
    if job is None:
        return _reject(404, "job-not-found")
    try:
        await ctx.cron.set_enabled_async(_job_field(job, "id"), True)
    except Exception:
        return _reject(500, "resume-failed")
    return _reply({"resumed": True})


def _write_flags(ctx, flags):
    with _data_folder(ctx) as folder:
        write_in(folder, FLAGS_FILE, json.dumps(flags).encode("utf-8"))


async def post_clear_flag(request, ctx):
    ok, body = await _read_body(request)
    if not ok or not isinstance(body, dict) or set(body.keys()) != {"key"}:
        return _reject(400, "bad-body")
    key = body["key"]
    if not isinstance(key, str) or KEY_PATTERN.fullmatch(key) is None:
        return _reject(400, "bad-key")
    try:
        entries = await _read_sources(ctx, build=True)
        if entries is None or key not in {entry["key"] for entry in entries}:
            return _reject(404, "unknown-key")
        flags = await _read_flags(ctx)
    except _Unreadable:
        return _unreadable_reply()
    if key not in flags:
        return _reply({"cleared": False})
    del flags[key]
    try:
        await asyncio.to_thread(_write_flags, ctx, flags)
    except (Refused, Absent):
        log_refusal(ctx)
        return _reject(500, "write-failed")
    return _reply({"cleared": True})


def register_routes(ctx):
    return [
        Route("GET", "/summary", get_summary),
        Route("GET", "/flags", get_flags),
        Route("GET", "/runs", get_runs),
        Route("GET", "/job", get_job),
        Route("POST", "/resume", post_resume),
        Route("POST", "/clear-flag", post_clear_flag),
    ]
