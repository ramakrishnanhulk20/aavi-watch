import json
import os
import re
import stat as statmod
from dataclasses import dataclass
from typing import Any

from aiohttp import web

from backend.safefile import Refused, log_refusal, safe_read, safe_write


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


def _path(ctx, *parts):
    return os.path.join(str(ctx.data_dir), *parts)


def _owner_uid():
    # Windows has no geteuid and reports every owner as 0.
    getter = getattr(os, "geteuid", None)
    return getter() if getter else 0


def _read_bytes(ctx, path):
    # None for a missing file. A link, FIFO, folder or foreign owner is logged as a fixed word and also gives None.
    if not os.path.lexists(path):
        return None
    try:
        return safe_read(path, _owner_uid())
    except Refused:
        log_refusal(ctx)
        return None


def _read_json_file(ctx, path):
    raw = _read_bytes(ctx, path)
    if raw is None or len(raw) > MAX_JSON_BYTES:
        return None
    try:
        return json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return None


def _read_sources(ctx, path=None):
    # None means the list is missing or unusable, which callers treat as "no sources".
    data = _read_json_file(ctx, path if path is not None else _path(ctx, SOURCES_FILE))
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


def _read_flags(ctx):
    data = _read_json_file(ctx, _path(ctx, FLAGS_FILE))
    return data if isinstance(data, dict) else {}


def _read_tail_lines(ctx, path):
    whole = _read_bytes(ctx, path)
    if whole is None:
        return []
    start = max(0, len(whole) - MAX_TAIL_BYTES)
    raw = whole[start:]
    lines = raw.split(b"\n")
    if start > 0:
        # The first piece may be cut mid-line.
        lines = lines[1:]
    return lines[-MAX_LINES:]


def _census_lines(ctx):
    parsed = []
    for raw in _read_tail_lines(ctx, _path(ctx, CENSUS_FILE)):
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
    entries = _read_sources(ctx)
    if entries is None:
        return _reply({"sources": []})
    lines = _census_lines(ctx)
    return _reply({"sources": [_summarize_source(entry, lines) for entry in entries]})


async def get_flags(request, ctx):
    return _reply({"flags": _read_flags(ctx)})


async def get_runs(request, ctx):
    folder = _path(ctx, RUNS_DIR)
    try:
        # lstat does not follow, so a link planted at the folder is not listed.
        if not statmod.S_ISDIR(os.lstat(folder).st_mode):
            log_refusal(ctx)
            return _reply({"runs": []})
        names = sorted(n for n in os.listdir(folder) if n.endswith(".json"))
    except OSError:
        return _reply({"runs": []})
    runs = []
    for name in names[-MAX_RUN_FILES:]:
        data = _read_json_file(ctx, os.path.join(folder, name))
        if not isinstance(data, dict):
            continue
        record = {}
        for key, value in list(data.items())[:MAX_RUN_KEYS]:
            if isinstance(key, str) and len(key) <= 64 and (
                value is None or isinstance(value, (bool, int, float, str))
            ):
                record[key] = value[:MAX_TEXT] if isinstance(value, str) else value
        runs.append(record)
    return _reply({"runs": runs})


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
    safe_write(str(ctx.data_dir), FLAGS_FILE, json.dumps(flags).encode("utf-8"))


async def post_clear_flag(request, ctx):
    ok, body = await _read_body(request)
    if not ok or not isinstance(body, dict) or set(body.keys()) != {"key"}:
        return _reject(400, "bad-body")
    key = body["key"]
    if not isinstance(key, str) or KEY_PATTERN.fullmatch(key) is None:
        return _reject(400, "bad-key")
    entries = _read_sources(ctx, BUILD_SOURCES_FILE)
    if entries is None or key not in {entry["key"] for entry in entries}:
        return _reject(404, "unknown-key")
    flags = _read_flags(ctx)
    if key not in flags:
        return _reply({"cleared": False})
    del flags[key]
    try:
        _write_flags(ctx, flags)
    except Refused:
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
