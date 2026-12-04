"""Test doubles for backend.autofix.

This file has no test classes and its name does not match the `test*.py`
pattern, so `unittest discover` imports nothing from it as tests.
Standard library only.
"""

import asyncio
import copy
import json
import os
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from backend import autofix, state

STATE_NAMES = ("autofix.json", "onboard-runs.jsonl")
_ORIGINAL_PATHS = (state.STATE_FOLDER, autofix.SOURCES_LIST_PATH)
REAL_OPEN_PR_CHECK = autofix.open_pr_check
# A run_script item that makes run_job_async wait until the test cancels the call.
HANG = object()


async def clean_pr_check(key):
    """Stands in for the GitHub request: no open pull request."""
    return True


def restore_paths():
    """Undo make_ctx's redirect and fake. Test classes register this as a cleanup."""
    state.STATE_FOLDER, autofix.SOURCES_LIST_PATH = _ORIGINAL_PATHS
    autofix.open_pr_check = REAL_OPEN_PR_CHECK


class FakeCron:
    """Follows the documented behavior of Crew 0.13.1's cron handle."""

    def __init__(self, jobs=None, run_script=None):
        self.jobs = [dict(job) for job in (jobs or [])]
        # Jobs given here stand for jobs the app already created.
        self._created = {job.get("id") for job in self.jobs}
        # Each item is True, False, HANG, an exception instance, or an exception class.
        self.run_script = list(run_script or [])
        # Lets a test model a host that accepts the update but drops project_path.
        self.ignore_project_path = False
        self.calls = []
        self.add_calls = []
        self.update_calls = []
        self.run_calls = []
        self._next_id = 1

    def list_jobs(self):
        # Crew lists only the jobs this app created, so a job planted in `jobs`
        # without going through add_job_async is not visible.
        return [job for job in self.jobs if job.get("id") in self._created]

    def finish(self, job_id, status, run_ts=None):
        """Models the end of a run: Crew sets last_status only once the run is over."""
        job = self._find(job_id)
        job["last_status"] = status
        job["last_run_ts"] = run_ts if run_ts is not None else datetime.now(timezone.utc).isoformat()

    def _find(self, job_id):
        for job in self.jobs:
            if job.get("id") == job_id:
                return job
        raise KeyError(job_id)

    # The parameter list is Crew 0.13.1's, with no **kwargs, so Python itself
    # rejects a keyword such as minimal_context that the real call rejects.
    async def add_job_async(
        self,
        name,
        message,
        *,
        every_secs=None,
        cron_expr=None,
        agent=None,
        command=None,
        script=None,
        agent_sequence=None,
        env=None,
        persistent_session=None,
        silent=None,
        enabled=True,
        timezone=None,
        skip_dates=None,
        approval_mode=None,
        timeout_secs=None,
        timeout=None,
    ):
        given = {
            "every_secs": every_secs,
            "cron_expr": cron_expr,
            "agent": agent,
            "command": command,
            "script": script,
            "agent_sequence": agent_sequence,
            "env": env,
            "persistent_session": persistent_session,
            "silent": silent,
            "enabled": enabled,
            "timezone": timezone,
            "skip_dates": skip_dates,
            "approval_mode": approval_mode,
            "timeout_secs": timeout_secs,
            "timeout": timeout,
        }
        # Only what the caller set is kept, so a test sees the call as it was made.
        fields = {key: value for key, value in given.items() if value is not None}
        self.calls.append(("add", name))
        self.add_calls.append({"name": name, "message": message, **fields})
        job_id = "job-%d" % self._next_id
        self._next_id += 1
        # project_path stays unset because the real call has no such argument.
        job = {"id": job_id, "name": name, "message": message, "project_path": None}
        job.update(fields)
        job.setdefault("last_status", None)
        # Crew stores the add argument "agent" as the job field "agent_id".
        job["agent_id"] = fields.get("agent")
        # Yields once, as a real call would, so concurrent startups can interleave.
        await asyncio.sleep(0)
        self.jobs.append(job)
        self._created.add(job_id)
        return job_id

    async def update_job_async(self, job_id, **kwargs):
        fields = kwargs
        # Recorded before the check so a test can see a refused attempt.
        self.calls.append(("update", job_id))
        self.update_calls.append({"id": job_id, "fields": dict(fields)})
        if "enabled" in fields or "user_paused" in fields:
            raise ValueError("enabled and user_paused cannot be changed here")
        applied = dict(fields)
        if self.ignore_project_path:
            applied.pop("project_path", None)
        self._find(job_id).update(applied)

    async def run_job_async(self, job_id):
        self.calls.append(("run", job_id))
        job = self._find(job_id)
        # The message is copied now because a later update changes the job.
        self.run_calls.append({"id": job_id, "message": job.get("message")})
        if not self.run_script:
            return True
        answer = self.run_script.pop(0)
        if answer is HANG:
            await asyncio.Event().wait()
        if isinstance(answer, BaseException) or (isinstance(answer, type) and issubclass(answer, BaseException)):
            raise answer
        return answer

    # Crew raises when a synchronous mutator runs on the event loop.
    def add_job(self, *args, **kwargs):
        raise RuntimeError("synchronous mutator on the event loop")

    def update_job(self, *args, **kwargs):
        raise RuntimeError("synchronous mutator on the event loop")

    def run_job(self, *args, **kwargs):
        raise RuntimeError("synchronous mutator on the event loop")

    async def set_enabled_async(self, job_id, enabled):
        self.calls.append(("enable", job_id))
        for job in self.jobs:
            if job.get("id") == job_id:
                job["enabled"] = bool(enabled)
                return True
        return False

    async def remove_job_async(self, job_id):
        self.calls.append(("remove", job_id))
        before = len(self.jobs)
        self.jobs = [job for job in self.jobs if job.get("id") != job_id]
        self._created.discard(job_id)
        return len(self.jobs) < before

    def set_enabled(self, *args, **kwargs):
        raise AssertionError("autofix must never enable or resume a job")

    def started_messages(self):
        return [call["message"] for call in self.run_calls]


class FakeClock:
    def __init__(self, iso="2025-03-04T06:00:00Z"):
        self._now = self._parse(iso)

    @staticmethod
    def _parse(iso):
        return datetime.strptime(iso, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)

    def __call__(self):
        return self._now

    def set(self, iso):
        self._now = self._parse(iso)

    def advance(self, seconds=0):
        self._now = self._now + timedelta(seconds=seconds)


class FakeSleep:
    """Waits on a future that the test resolves with release().

    A release made while nothing waits is kept, so the next call returns at once.
    """

    def __init__(self):
        self.intervals = []
        self._waiter = None
        self._banked = 0

    async def __call__(self, seconds):
        self.intervals.append(seconds)
        if self._banked > 0:
            self._banked -= 1
            await asyncio.sleep(0)
            return
        self._waiter = asyncio.get_running_loop().create_future()
        try:
            await self._waiter
        finally:
            self._waiter = None

    @property
    def waiting(self):
        return self._waiter is not None

    def release(self):
        if self._waiter is not None and not self._waiter.done():
            self._waiter.set_result(None)
        else:
            self._banked += 1

    async def until_waiting(self, max_yields=1000):
        for _ in range(max_yields):
            if self.waiting:
                return
            await asyncio.sleep(0)
        raise AssertionError("loop never reached its sleep")

    async def step(self):
        """Let the loop finish its current Round and start the next sleep, then release it."""
        await self.until_waiting()
        count = len(self.intervals)
        self.release()
        for _ in range(1000):
            if len(self.intervals) > count and self.waiting:
                return
            await asyncio.sleep(0)
        raise AssertionError("loop did not complete another Round")


class FakeLogger:
    def __init__(self, raises=False):
        self.records = []
        self.raises = raises

    def _record(self, level, args):
        self.records.append((level, args))
        if self.raises:
            raise RuntimeError("logger failure")

    def debug(self, *args, **kwargs):
        self._record("debug", args)

    def info(self, *args, **kwargs):
        self._record("info", args)

    def warning(self, *args, **kwargs):
        self._record("warning", args)

    def error(self, *args, **kwargs):
        self._record("error", args)

    def exception(self, *args, **kwargs):
        self._record("exception", args)

    def critical(self, *args, **kwargs):
        self._record("critical", args)

    @property
    def messages(self):
        return [args for _level, args in self.records]


def state_dir(ctx):
    return os.path.join(str(ctx.data_dir), "state-folder")


def build_sources_path(ctx):
    return os.path.join(str(ctx.data_dir), "build-sources.json")


def make_ctx(tmpdir, jobs=None, run_script=None, logger_raises=False, real_pr_check=False):
    """Points the module-level State_Folder and build-time Sources_List at this folder.

    The Open_PR_Check is replaced by one that finds no pull request, unless real_pr_check is set.
    Callers must register restore_paths as a cleanup.
    """
    state.STATE_FOLDER = os.path.join(str(tmpdir), "state-folder")
    autofix.SOURCES_LIST_PATH = os.path.join(str(tmpdir), "build-sources.json")
    autofix.open_pr_check = REAL_OPEN_PR_CHECK if real_pr_check else clean_pr_check
    return SimpleNamespace(
        data_dir=str(tmpdir),
        cron=FakeCron(jobs, run_script),
        logger=FakeLogger(logger_raises),
    )


def _folder_for(ctx, name):
    if name in STATE_NAMES:
        folder = state_dir(ctx)
        os.makedirs(folder, mode=0o700, exist_ok=True)
        return folder
    return str(ctx.data_dir)


def _write_text(ctx, name, text):
    with open(os.path.join(_folder_for(ctx, name), name), "w", encoding="utf-8") as handle:
        handle.write(text)


def write_text_at(path, text):
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(text)


def write_json(ctx, name, value):
    _write_text(ctx, name, json.dumps(value))


def write_flags(ctx, flags):
    write_json(ctx, "flags.json", flags)


def write_sources(ctx, keys):
    # Same shape as backend/tests/fixtures/sources.json: an object with a "sources" list.
    # The build-time list decides validity. The run-time copy is written too, so a test can
    # make the two differ.
    listing = {"sources": [{"key": key} for key in keys]}
    write_json(ctx, "sources.json", listing)
    write_build_sources(ctx, keys)


def write_build_sources(ctx, keys):
    with open(build_sources_path(ctx), "w", encoding="utf-8") as handle:
        json.dump({"sources": [{"key": key} for key in keys]}, handle)


def write_ledger(ctx, ledger):
    write_json(ctx, "autofix.json", ledger)


def write_runs(ctx, lines):
    """Each line is a dict (written as compact JSON) or a string (written as is)."""
    rows = [
        line if isinstance(line, str) else json.dumps(line, separators=(",", ":"))
        for line in lines
    ]
    _write_text(ctx, "onboard-runs.jsonl", "".join(row + "\n" for row in rows))


def read_json(ctx, name):
    with open(os.path.join(_folder_for(ctx, name), name), encoding="utf-8") as handle:
        return json.load(handle)


def read_runs(ctx):
    path = os.path.join(state_dir(ctx), "onboard-runs.jsonl")
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as handle:
        return handle.read().splitlines()


def snapshot_files(ctx, names):
    """Bytes of each named file, or None when absent, to compare before and after a Round."""
    result = {}
    for name in names:
        path = os.path.join(_folder_for(ctx, name), name)
        if os.path.exists(path):
            with open(path, "rb") as handle:
                result[name] = handle.read()
        else:
            result[name] = None
    return result


def fix_job(job_id="job-1", name="aavi-fix", **fields):
    job = {
        "id": job_id,
        "name": name,
        "message": "FIX none",
        "project_path": None,
        "agent_id": "aavi-onboarder",
        "approval_mode": "auto",
        "enabled": False,
        "timeout_secs": autofix.TIMEOUT_SECS,
        "persistent_session": False,
        "minimal_context": True,
    }
    job.update(copy.deepcopy(fields))
    return job
