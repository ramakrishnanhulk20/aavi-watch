# Design Document

## Overview

Version 0.3.0 adds one Python module, `backend/autofix.py`, and the two manifest entries that load it. On startup the module makes sure one disabled Crew job named `aavi-fix` exists, then starts one background asyncio task. Every 10 minutes the task reads the census flags and starts the fix agent for at most one flagged city.

The module changes no census code and no dashboard route. It reads three files the App already has (`data/flags.json`, `data/sources.json`, `data/onboard-runs.jsonl`), and it writes two: the new `data/autofix.json` and the existing `data/onboard-runs.jsonl`. It never writes `data/flags.json`, so a flag stays on the dashboard until the owner clears it after reviewing the agent's pull request.

The skill file gets one new early exit. When a `FIX` request finds that the live field list already matches what the spec uses, the agent stops before it makes a branch and records `no-change`. Without this exit, an automatic start for a harmless fingerprint change would open an empty pull request.

### Research and facts that shaped the design

All of these come from Crew 0.13.1's own code and are not re-derived here.

- `on_startup` runs when the app is enabled and at every gateway start, so it can run twice in one process. It must be safe to run twice.
- A long async `on_startup` keeps running, so the hook starts one background task and returns.
- `ctx.cron.list_jobs()` is synchronous. The mutators are `add_job_async`, `update_job_async`, and `run_job_async`. A synchronous mutator raises on the event loop.
- `add_job_async` has no `project_path` argument, so a second call, `update_job_async(id, project_path=...)`, sets the folder.
- `update_job_async` refuses `enabled` and `user_paused`. The job is created disabled and stays disabled, which is why it never fires on its 86400 second schedule.
- `run_job_async` runs a paused or disabled job, returns True when dispatched, and returns False when a run is already in flight.
- Crew may list the job as `aavi-watch/aavi-fix`. The existing `backend/routes.py` already handles the same prefix for `daily-census`.
- `scripts/onboard.sh` counts a day's runs with `grep -c "\"at\":\"$today"`. A line the module appends must contain `"at":"` with no space, which `json.dumps` with compact separators produces.

### Design decisions and reasons

| Decision | Reason |
| --- | --- |
| One module, no `aiohttp` import | The module needs no HTTP. The manifest rule is "standard library and aiohttp only", and using less is allowed. Tests then need no fake `aiohttp`. |
| The Fix_Job is looked up again in every Round, not cached | A cached id goes stale if the job is removed. A lookup is a cheap synchronous call, and a missing job just means an idle Round. |
| `update_job_async(id, project_path=...)` runs on every startup, not only after creation | If the first startup created the job and then failed before the update, a later startup would find the job and never set the folder. The agent runs with automatic approval, so a wrong project folder is worse than one extra idempotent call. |
| The Round reads the clock once and passes it down | One Round then uses one UTC day for every check, even across midnight. |
| Pure selection function, thin effect shell | `choose_key` takes plain values and returns a key or None. Property tests call it and the full Round without a network or real files in the way. |
| Fail closed on a damaged file | A missing or broken input means "do nothing this round". The cost of waiting 10 minutes is small. The cost of an unplanned agent run is credits. |
| Daily count is Owner_Run lines plus ledger entries, not all log lines | The module writes its own start to both files. Counting both would count one start twice. The ledger entry exists even if the log append fails, and the owner lines exist only in the log. |
| In-memory overlay for the ledger | If the ledger write fails after the agent started, the next Round would start the same city again, every 10 minutes. The overlay holds the entry for the life of the task. |
| First Round runs at once | After a gateway restart the owner expects a pending flag to be picked up without waiting 10 minutes. The caps make an immediate Round safe. |
| `CLOCK` and `SLEEP` are module-level names read at startup | Tests replace both with fakes, so no test sleeps or reads the real time. |

## Architecture

### Files

| File | Role |
| --- | --- |
| `backend/autofix.py` | New. Job setup, the selection function, the Round, the loop, `on_startup`, `on_shutdown`. |
| `backend/tests/autofix_fakes.py` | New. Fake cron, fake context, fake clock, fake sleep, file helpers. Not a test file, so `unittest discover` does not load it as tests. |
| `backend/tests/test_autofix.py` | New. Example-based tests. |
| `backend/tests/test_autofix_property.py` | New. Property tests with 120 generated cases each. |
| `app.json` | Changed. Version 0.3.0, two new hook entries. |
| `tests/manifest.test.ts` | Changed. New version and hooks values. |
| `skills/onboard-city/SKILL.md` | Changed. One early exit for `FIX`. |
| `tests/agent.files.test.ts` | Changed. One new assertion for the `no-change` text. |
| `README.md` | Changed. A short section on automatic fixes and the three limits. |
| `data/autofix.json` | New data file, written by the module at run time. |

Version 0.2.0 appears in `app.json` and in `tests/manifest.test.ts` only. `package.json` and `package-lock.json` hold no App version, and `ui/package.json` and `ops/package.json` are not part of the App's version.

### Structure

```mermaid
flowchart TD
    A[Crew gateway starts or app enabled] --> B[on_startup ctx]
    B --> C{Fix_Job in list_jobs?}
    C -- no --> D[add_job_async, enabled false]
    C -- yes --> E[update_job_async project_path]
    D --> E
    E --> F{task already running?}
    F -- yes --> G[return]
    F -- no --> H[create one task: _loop]
    H --> G
    H --> I[run_round]
    I --> J[read flags, sources, ledger, runs log]
    J --> K{any input missing or damaged?}
    K -- yes --> L[idle]
    K -- no --> M[choose_key]
    M --> N{key and under Day_Cap?}
    N -- no --> L
    N -- yes --> O[update_job_async message FIX key]
    O --> P[run_job_async]
    P -- False --> Q[retry next round]
    P -- True --> R[write ledger, append runs log]
    L --> S[sleep 600 s]
    Q --> S
    R --> S
    S --> I
    T[on_shutdown] --> U[cancel task and wait]
```

### Order of one Round

1. Read `now` from the clock once. `day` is the first 10 characters of its UTC ISO form.
2. Read `flags.json` and `sources.json`. If either is missing, over 1 MiB, or the wrong shape, return `idle`.
3. Read `autofix.json` into `file_ledger`. Missing means `{}`. Present but over 1 MiB or not an object means return `idle`. The working ledger is `file_ledger` overlaid with the in-memory `memory`.
4. Read the tail of `onboard-runs.jsonl`. Missing means no lines. Unreadable means return `idle`. `summarize_runs` gives `owner_count` and `keys_today`.
5. `day_count = owner_count + number of ledger entries whose startedAt starts with day`. If `day_count >= 3`, return `idle`.
6. `choose_key` returns the first eligible key or None. None means `idle`.
7. Find the Fix_Job with `list_jobs()`. Missing means `idle`.
8. `await update_job_async(id, message="FIX <key>")`, then `ok = await run_job_async(id)`.
9. If `ok` is not True, return `retry`. No record is written.
10. Build `entry = {"newHash": ..., "startedAt": now}`. Set `memory[key] = entry`. Write the ledger through a temp file and `os.replace`. A write error logs `record-failed`.
11. Append the compact line to the Runs_Log. An append error logs `record-failed`.
12. Return `started`.

Steps 7 and 8 come after step 6 so that an idle Round makes no cron call that changes anything.

## Components and Interfaces

### `backend/autofix.py`

```python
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

CLOCK = _utc_now        # () -> aware datetime in UTC
SLEEP = asyncio.sleep   # async (seconds) -> None

_task = None            # the one Fix_Loop task, or None

async def on_startup(ctx) -> None
async def on_shutdown(ctx) -> None

def find_job(ctx)                                   # job object or None
async def ensure_job(ctx) -> None                   # create if missing, then set project_path

def read_inputs(ctx, memory) -> Inputs | None       # None means idle
def summarize_runs(lines, day) -> tuple[int, set]   # (owner_count, keys_today)
def choose_key(flags, source_keys, ledger, keys_today, day) -> str | None
async def run_round(ctx, now, memory) -> str        # "started" | "retry" | "idle"
async def _loop(ctx, clock, sleep) -> None
```

`CLOCK` and `SLEEP` are read inside `on_startup` and passed to `_loop`, so a test that replaces them before calling `on_startup` controls the loop.

#### `on_startup`

```python
async def on_startup(ctx):
    global _task
    try:
        await ensure_job(ctx)
    except Exception:
        _log(ctx, "setup-failed")
    if _task is not None and not _task.done():
        return
    _task = asyncio.get_running_loop().create_task(_loop(ctx, CLOCK, SLEEP))
```

There is no `await` between the `_task` check and `create_task`, so two startups on one event loop cannot both start a task. Crew runs hooks one after another, and the job lookup in `ensure_job` is the guard against a second job. Only `Exception` is caught, so cancellation still passes through.

#### `ensure_job`

`find_job` loops over `ctx.cron.list_jobs()` and returns the first job whose name is exactly one of `JOB_NAMES`. It reads `name` and `id` by attribute and falls back to a dict, as `backend/routes.py` does.

If `find_job` returns None, `ensure_job` calls `add_job_async` with the arguments from Requirement 2 criterion 3, all by keyword except name and message. It then calls `find_job` again to get the id. If the listing still lacks the job, it takes the id from the value `add_job_async` returned (a string, or an object or dict with `id`). If neither gives an id, it raises, and `on_startup` logs `setup-failed`.

Then `ensure_job` calls `update_job_async(job_id, project_path=FIX_FOLDER)`.

#### `choose_key`

```python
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
```

`fullmatch` is used because a `$` anchor accepts a key that ends in a newline. `min` over `(since, key)` gives oldest first and breaks ties by key. The function has no side effects.

#### `summarize_runs`

For each non-empty line: try `json.loads`. If it is an object whose `at` is a string starting with `day`, add its `key` (when a string) to `keys_today`, and add 1 to `owner_count` unless `by` equals `"app"`. If the line does not parse and contains the text `"at":"` plus `day`, add 1 to `owner_count`. This mirrors the substring that `onboard.sh` counts, so the two counters never disagree on a damaged line.

#### The record write

```python
def _append_run(ctx, now_text, key):
    line = json.dumps({"at": now_text, "key": key, "kind": "fix", "by": "app"}, separators=(",", ":"))
    with open(_path(ctx, RUNS_FILE), "a", encoding="utf-8") as handle:
        handle.write(line + "\n")
```

The ledger write opens `autofix.json.tmp`, dumps the working ledger, and calls `os.replace` onto `autofix.json`, the same pattern as `_write_flags` in `backend/routes.py`. `startedAt` uses the form `%Y-%m-%dT%H:%M:%SZ`, which matches the `date -u` form in `onboard.sh`.

#### `_loop`

```python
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
```

`_log` calls `ctx.logger.warning(word)` inside a `try` that swallows any error. The word is a module constant. No argument carries a key, a path, or an exception text.

#### `on_shutdown`

```python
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
```

### `app.json`

`backend.hooks` becomes:

```json
{
  "routes": "backend.routes:register_routes",
  "on_startup": "backend.autofix:on_startup",
  "on_shutdown": "backend.autofix:on_shutdown"
}
```

`version` becomes `0.3.0`. Nothing else in the manifest changes.

### `skills/onboard-city/SKILL.md`

A new step 1a is added after the key rule and before the branch step, and applies only to `FIX`:

> For `FIX`, before making any branch: run `git fetch`, then read `packages/sources/sources/<key>.json` from `origin/main` with `git show`, without checking anything out. Read the layer's live field list with read-only requests. If every field the spec uses is still present with the same type, and nothing in the spec needs to change, stop. Make no branch, no commit, and no pull request. Write the run record (step 8) with `branch` as an empty string, no `pullRequestUrl`, and `failureKind` `no-change`. Then stop.

Step 8's list of example failure words gains `no-change`. The two sentences that `tests/agent.files.test.ts` counts (the key text sentence, twice) stay unchanged.

## Data Models

### Autofix_Ledger (`data/autofix.json`)

```json
{ "detroit": { "newHash": "9f2c...e1", "startedAt": "2025-03-04T06:10:02Z" } }
```

One entry per key, holding the latest automatic start. A new start for the key replaces the entry. The ledger remembers only the latest `newHash` for each key, so a fingerprint that goes A, then B, then back to A is started again for A. That follows from the stated file shape and is rare, since a revert is a second field change.

### Runs_Log line written by the module

```json
{"at":"2025-03-04T06:10:02Z","key":"detroit","kind":"fix","by":"app"}
```

Four fields, in this order, compact. Owner lines from `onboard.sh` have three fields and no `by`.

### Fix_Job as created

| Field | Value |
| --- | --- |
| name | `aavi-fix` |
| message | `FIX none` at creation, then `FIX <key>` before each run |
| every_secs | 86400 |
| agent | `aavi-onboarder` |
| approval_mode | `auto` |
| timeout_secs | 3600 |
| enabled | false, never changed |
| persistent_session | false |
| silent | false |
| project_path | `/home/ubuntu/aavi-onboard`, set by `update_job_async` |

## Error Handling

| Condition | Result |
| --- | --- |
| `flags.json` or `sources.json` missing, too big, or wrong shape | Round is `idle`. No log line. |
| `autofix.json` damaged | Round is `idle`. |
| `onboard-runs.jsonl` unreadable | Round is `idle`. |
| Fix_Job missing from `list_jobs()` | Round is `idle`. |
| Day count is 3 or more | Round is `idle`. |
| `run_job_async` returns False | Round is `retry`. No record. The message stays set to the new key, which the next Round sets again anyway. |
| `update_job_async` or `run_job_async` raises | Caught in `_loop`, logs `round-failed`. A raise before `run_job_async` returns means no start was recorded, so the next Round tries again. |
| Ledger write fails after a True | Entry kept in `memory`, logs `record-failed`, log line still appended. |
| Runs_Log append fails after a True | Ledger entry already counts the start toward the day count. Logs `record-failed`. |
| Job setup raises at startup | Logs `setup-failed`. The loop still starts. Its Rounds are `idle` until a job exists. |
| Logger raises | Swallowed. |
| Cancellation | Passes through `_loop`. The task ends. |

## Threat model note

The Fix_Job runs the agent with `approval_mode` `auto`. No person approves a tool call during the run. That makes the limits in this design the spend cap, tracked as C35: one start per key per new fingerprint, one start per key per UTC day, and three runs per UTC day in total with owner runs counted. The cap cannot be raised by a flag file, because the day count comes from the Runs_Log and the ledger, not from the flags.

What the agent can change is bounded by other controls, not by this module:

- C32: the agent's GitHub identity can push branches and open pull requests. It cannot merge, push to `main`, or change branch protection. The Skill and the agent prompt say the same.
- C33: GitHub branch protection and review mean a pull request that touches more than the one spec file and its fixtures does not reach `main` without the owner. The agent's own scope rule, "edit nothing outside that one spec file and its fixtures", is the first line.

Other points for review:

- **What reaches the agent.** The job message is `FIX ` plus a key that passed the full Key_Pattern and appears in the Sources_List. No flag content, field name, or city text goes into the message. Field names in `added`, `removed`, and `changedTypes` come from a city's server, so they stay out of the prompt path.
- **What a hostile city server can do.** It can change its field list every day and raise a flag. That causes at most one start per fingerprint and at most three runs a day for the whole App. The agent treats everything it reads from a city as data.
- **What a writer of `data/` can do.** Someone who can write `flags.json` or `sources.json` already controls the App's data folder. They can start up to three runs a day with valid keys. They cannot start a run for a key that fails the pattern, and they cannot exceed the cap.
- **No enable path.** The job is created disabled. `update_job_async` refuses `enabled`, and the module never passes it. The job cannot fire on its 86400 second schedule.
- **Log content.** Logs hold one of three fixed words. No key and no file content is logged, in line with C40.

Known limits, stated plainly:

1. `scripts/onboard.sh` refuses a start while a pull request is open for the key. The automatic path does not check GitHub. If a fix pull request for a city is still open and that city's fingerprint changes again, the module starts a second run for the same key, and the agent works from `crew/fix-<key>` again. The day caps still bound this to one extra run a day for that key. If the owner wants the open-pull-request check on the automatic path too, that needs a GitHub call in the module and is a separate change.
2. Owner runs started through `onboard.sh` are not recorded in the ledger. If the owner fixes a flagged city by hand and leaves the flag up while reviewing, the module can start one more run for the same fingerprint on a later day.
3. The Day_Cap check and `onboard.sh`'s check are separate reads of the same log. If both run in the same second, the day can end with four runs. The window is a few milliseconds.
4. A hook-code change takes effect only after a gateway restart.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system, essentially a formal statement about what the system should do.*

### Property 1: At most three starts in any UTC day

*For any* generated sequence of Rounds across several days, with generated flag files, Sources_Lists, prior Owner_Run lines, and a fake `run_job_async` that returns True or False per call, the number of `run_job_async` calls that returned True on any one UTC day, plus the Owner_Run lines for that day, is at most 3.
**Validates: Requirements 6.1, 6.2, 6.4, 6.5, 7.5**

### Property 2: A fingerprint is never started twice for the same key

*For any* generated sequence of Rounds in which a key's `newHash` never returns to an earlier value, no key has two True starts with the same `newHash`.
**Validates: Requirements 5.4, 7.3**

### Property 3: Only valid, listed keys are started

*For any* generated flag file whose keys include strings that fail the Key_Pattern (uppercase, hyphen, leading digit, empty, 33 characters, trailing newline) and keys missing from the Sources_List, every key passed in a job message matches the Key_Pattern in full and appears in the Sources_List.
**Validates: Requirements 5.1, 7.6, 9.3**

### Property 4: One start per Round, oldest flag first

*For any* generated flag file and a fake `run_job_async` that always returns True, each Round makes at most one True start, and the key it starts has the smallest `(since, key)` pair among the keys that are eligible at that moment.
**Validates: Requirements 5.3, 7.1, 7.5**

### Property 5: The module never writes the flags or the sources

*For any* generated Round, the bytes of `flags.json` and `sources.json` are the same before and after the Round.
**Validates: Requirements 9.1, 9.4**

## Testing Strategy

### Python tests

Both files use only `unittest` and the standard library, as the existing `backend/tests/test_routes.py` does. Neither imports `aiohttp`, so neither installs `fake_aiohttp`.

`backend/tests/autofix_fakes.py` holds:

- `FakeCron`: `list_jobs()` returns the current jobs. `add_job_async`, `update_job_async`, and `run_job_async` are `async def` and record every call, in order, with a snapshot of the job's message at the time of each run. `update_job_async` raises `ValueError` when given `enabled` or `user_paused`, as Crew does. `add_job_async` stores the job with `project_path` unset, so a test sees whether `update_job_async` set it. `run_job_async` takes its answers from a script (a list of True, False, or an exception), and answers True when the script is empty.
- `FakeClock`: returns a settable aware UTC datetime, with `advance(seconds=...)` and `set(iso)`.
- `FakeSleep`: an async callable that records each requested interval and waits on a future. `release()` lets the loop go on to the next Round. Waiting uses `asyncio.sleep(0)` yields only, so no test waits on real time.
- `FakeLogger`: records every call. A test asserts each recorded message is one of the three fixed words.
- `make_ctx(tmpdir, jobs=None)`: returns a context with a temporary `data_dir`, a `FakeCron`, and a `FakeLogger`.
- Small helpers to write `flags.json`, `sources.json`, `autofix.json`, and `onboard-runs.jsonl`.

`backend/tests/test_autofix.py` holds the examples listed in Requirement 11 criteria 2 to 11. It drives a single Round directly with `run_round(ctx, clock(), memory)` for cap tests, and drives `on_startup` with patched `autofix.CLOCK` and `autofix.SLEEP` for the loop tests: the single task, the retry after False, the raising fake, and `on_shutdown`. Each test that starts a task shuts it down in a cleanup.

`backend/tests/test_autofix_property.py` follows the draw style of `test_routes.py`: a seeded `random.Random` and `DRAWS = 120`. Each draw builds a generated Sources_List, a flag file, a ledger, and Owner_Run lines, and runs several Rounds over one to three days. The generators include keys that fail the pattern, keys missing from the Sources_List, repeated `since` values, and files at the edge of the caps. A failing draw prints its seed.

### Other tests

- `tests/manifest.test.ts`: `version` is `0.3.0`, and `backend` equals the three-hook object. The top-level field list is unchanged.
- `tests/agent.files.test.ts`: the Skill text contains `no-change` and the early-exit wording, and the existing assertions still pass.

### What is not tested

Crew's behavior itself (that `run_job_async` really dispatches, that `update_job_async` refuses `enabled`) and GitHub are outside this repository. The fake follows Crew's documented behavior, and the first run on the server is the check that the real calls match.

### Commands

`npm run test:py` and `npm test`. Both must pass before the version is called done.
