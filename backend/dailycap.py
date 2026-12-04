"""The one rule for the daily cap on agent runs.

Standard library only and no import from the rest of backend: the onboard
script runs this file as `python3 -I <path>/backend/dailycap.py check`, and -I
removes the current folder from the import path. The Gateway imports the same
functions, so the shell and the Gateway cannot count differently.
"""

import json
import os
import stat
import sys
from datetime import datetime, timezone

DAILY_CAP = 3
END_KIND = "fix-end"
DEFAULT_STATE_FOLDER = "/home/ubuntu/.aavi-watch-state"
RUNS_NAME = "onboard-runs.jsonl"
LEDGER_NAME = "autofix.json"
MAX_RUNS_BYTES = 8 * 1024 * 1024
MAX_LEDGER_BYTES = 1024 * 1024

_NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)
_NONBLOCK = getattr(os, "O_NONBLOCK", 0)
_BINARY = getattr(os, "O_BINARY", 0)


def _parsed(line):
    if isinstance(line, dict):
        return line
    try:
        record = json.loads(line)
    except (TypeError, ValueError):
        return None
    return record if isinstance(record, dict) else None


def cap_decision(day, run_lines, ledger):
    """The one answer to "is the daily cap reached on this UTC day".

    A run is its key and its start time. The runs of the day are the union of every start line
    (key and `at`, whoever wrote it, the App included), every Ledger entry (key and `startedAt`)
    and every End_Line (key and `startedAt`). A run counts once if any of its three records
    exists, so a run still counts when the other two writes failed. An End_Line falls on the UTC
    day of its `startedAt`, never of its own `at`, and an End_Line with no `startedAt` string
    counts nothing. An End_Line or a start line with no usable key counts under its start time
    alone. A malformed line never counts. Every record only adds to one set, so more records can
    keep the count or raise it, never lower it.
    """
    runs = set()
    for line in run_lines:
        record = _parsed(line)
        if record is None:
            continue
        key = record.get("key")
        # The day of a run is the day it started: `at` for a start line, `startedAt` for an End_Line.
        started = record.get("startedAt") if record.get("kind") == END_KIND else record.get("at")
        # A record with no usable key still holds a run, so it counts under its time alone.
        if isinstance(started, str) and started.startswith(day):
            runs.add((key if isinstance(key, str) else None, started))
    if isinstance(ledger, dict):
        for key, entry in ledger.items():
            if isinstance(entry, dict):
                started = entry.get("startedAt")
                if isinstance(started, str) and started.startswith(day):
                    runs.add((key, started))
    return len(runs) >= DAILY_CAP


def _read_bounded(path, max_bytes):
    """Return the file's bytes, or None when it is absent. Raise OSError for anything unsafe."""
    try:
        fd = os.open(path, os.O_RDONLY | _NOFOLLOW | _NONBLOCK | _BINARY)
    except FileNotFoundError:
        return None
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise OSError()
        if hasattr(os, "geteuid") and info.st_uid != os.geteuid():
            raise OSError()
        data = b""
        while len(data) <= max_bytes:
            chunk = os.read(fd, 65536)
            if not chunk:
                break
            data += chunk
    finally:
        os.close(fd)
    if len(data) > max_bytes:
        raise OSError()
    return data


def read_state(state_dir):
    """Read the Run_Counter lines and the Ledger now. Raise OSError or ValueError when either is unusable."""
    raw_runs = _read_bounded(os.path.join(state_dir, RUNS_NAME), MAX_RUNS_BYTES)
    raw_ledger = _read_bounded(os.path.join(state_dir, LEDGER_NAME), MAX_LEDGER_BYTES)
    lines = [] if raw_runs is None else raw_runs.decode("utf-8", errors="replace").split("\n")
    if raw_ledger is None:
        return lines, {}
    ledger = json.loads(raw_ledger.decode("utf-8"))
    if not isinstance(ledger, dict):
        raise ValueError()
    return lines, ledger


def cap_for_state(state_dir, day):
    """Decide from the two files as they are at this moment. Nothing is cached."""
    lines, ledger = read_state(state_dir)
    return cap_decision(day, lines, ledger)

def main(argv):
    args = list(argv)
    state_dir = DEFAULT_STATE_FOLDER
    if len(args) >= 2 and args[-2] == "--state-dir":
        state_dir = args[-1]
        args = args[:-2]
    if args != ["check"]:
        return 1
    try:
        day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        answer = "limit" if cap_for_state(state_dir, day) else "ok"
    except Exception:
        return 1
    print(answer)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
