# Design Document

## Overview

This release, version 0.5.0, closes the nine fixes from the backend review. Nothing here adds a feature. Each fix changes one narrow piece of code and comes with a test that fails on the old code and passes on the new code.

The fixes fall into four groups:

- **Trust boundary** (fixes 1 to 3): pin the vendored package by hash, make every file touch in `data/` safe against a planted link or FIFO, and move the caps and counters out of the sandbox.
- **Correctness of the daily job** (fixes 5, 6): save a field-change flag before the baseline moves, and flag a sharp drop in counts.
- **Push robustness** (fixes 4, 7, 8, 9b): one agent session at a time, one bad source never blocks the rest, the push keeps working as files grow, and the differs report tells a rerun from a planted row.
- **Ops and docs** (fixes 9a, 9c, 12, 14): install script limits, the README, the version bump, and the output limits that already hold across the App.

Everything here fits the existing module boundaries: `src/run.ts` and friends compile into `dist/census.mjs` (Node built-ins only), `src/push/*` compiles into `dist/census-push.mjs`, `backend/*.py` is the Gateway running inside the Crew sandbox under `on_startup`, and the `ops/` shell scripts run outside the sandbox as root or as the `aavi-census` user.

## Architecture

```
                     +-------------------------+
                     |  Head_Chef (once)       |
                     |  vendor/aavi-sources-   |
                     |  0.11.1.tgz + SHA-256    |
                     +------------+-------------+
                                  |
                                  v
                     +-------------------------+
                     |  scripts/build.mjs      |
                     |  1. verify tarball hash |
                     |  2. verify export       |
                     |  3. point package.json  |
                     |  4. esbuild bundle      |
                     |  5. write dist/sources  |
                     |     .json               |
                     +------------+-------------+
                                  |
              +-------------------+-------------------+
              v                                        v
   +---------------------+                  +---------------------+
   |  dist/census.mjs     |                  | dist/census-push.mjs|
   |  (Crew command job)  |                  | (systemd timer)     |
   |  writes data/*.jsonl,|                  | reads data/*.jsonl, |
   |  data/flags.json,    |                  | writes to Store     |
   |  dist/sources.json   |                  | (outside sandbox)   |
   +----------+-----------+                  +----------+-----------+
              |                                         |
              v                                         v
      data/ (sandbox-writable,                    Store (Postgres)
      untrusted outside it)

   +----------------------------+        +----------------------------+
   |  backend/autofix.py        |        |  scripts/onboard.sh        |
   |  (Gateway, in-process      |        |  (owner's manual run,      |
   |  Crew agent, on_startup)   |        |  outside the sandbox)      |
   |  - Safe_Read/Write/Append  |        |  - same Lock_File          |
   |  - State_Folder for Ledger |        |  - same Open_PR_Check      |
   |    and Run_Counter         |        |  - same daily cap source   |
   |  - job-ownership check     |        +----------------------------+
   |  - Open_PR_Check           |
   +----------------------------+
```

The State_Folder, `/home/ubuntu/.aavi-watch-state`, is new. It holds the Ledger and the Run_Counter, both moved out of `data/`. The head chef seals it from the Sandbox with Crew's `sandbox_readonly_paths`, so an agent session can read it (to see the lock) but Crew itself refuses any sandboxed write to it. Nothing in this design asks Crew to loosen that: the State_Folder's own writes happen from the Gateway, which runs in the Crew host process, not inside the Sandbox.

## Components and Interfaces

### 1. Build: pinned, verified, no-source-clone (`scripts/build.mjs`, new `scripts/verify-vendor.mjs`)

A new module, `scripts/verify-vendor.mjs`, runs before `build.mjs` touches `package.json`:

```ts
// scripts/verify-vendor.mjs (plain Node, no bundler step runs it)
export interface VendorCheck {
  tarballPath: string;       // vendor/aavi-sources-0.11.1.tgz
  expectedSha256: string;    // from a fixed constant, set by the Head_Chef
}

export type VerifyOutcome =
  | { ok: true }
  | { ok: false; kind: 'hash' | 'export' };

export async function verifyVendor(check: VendorCheck, readFile, importTarball): Promise<VerifyOutcome>;
```

- `readFile` hashes the tarball with `node:crypto` `createHash('sha256')`. A mismatch returns `{ ok: false, kind: 'hash' }` immediately; `build.mjs` exits 1 and prints `build: fail hash`, and nothing after this point runs, so `package.json` is never opened for writing.
- On a hash match, `importTarball` loads the tarball's packed entry point (via a throwaway temporary extraction, in memory, not by cloning a repository or running `npm pack`) and checks that `typeof mod.fieldFingerprint === 'function'`. A miss returns `{ ok: false, kind: 'export' }`; `build.mjs` exits 1 and prints `build: fail export`.
- Only on `{ ok: true }` does `build.mjs` go on to rewrite the `@aavi/sources` entries in `package.json` and `package-lock.json` to `file:vendor/aavi-sources-0.11.1.tgz`, then run the two existing esbuild targets.
- `buildOptions.entryPoints` stays `['src/census.ts']` with `platform: 'node'`, `format: 'esm'`, `bundle: true`. Nothing new is imported into `src/census.ts` that isn't a Node built-in or `@aavi/sources`, so the existing bundling behavior already satisfies "imports nothing except Node built-ins" (esbuild inlines `@aavi/sources` itself).
- `scripts/build.mjs` gains a fifth step: after a successful bundle, it writes `dist/sources.json` from the same `sources.specs` registry the bundle used, with the same shape `buildSourcesList` already produces (`{ sources: [{ key, name, publisherPage }] }`). This is a **build-time** artifact, separate from the **run-time** `data/sources.json` that `src/sourcesList.ts` writes into the sandbox each day. The Gateway reads the build-time one (see Component 3).

### 2. Safe file access (`src/push/safeFile.ts` pattern, extended to Python and shell)

The existing `src/push/safeFile.ts` already implements Safe_Read for the TypeScript push binary: open with `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`, `fstat` the open handle, require `isFile()` and a matching uid, then read by position.

This spec adds the same three primitives to the Gateway (Python, `backend/`) and to the shell scripts, because the review's fix 2 covers `backend/autofix.py`, `backend/routes.py`, and `scripts/onboard.sh`, not the push binary (which already has it).

New module `backend/safefile.py`:

```python
import os, stat as statmod

REFUSAL_WORD = "refused"

class Refused(Exception):
    """Raised by safe_read/safe_write/safe_append. str(e) is always REFUSAL_WORD."""

def safe_read(path: str, owner_uid: int) -> bytes:
    """Open O_RDONLY|O_NOFOLLOW|O_NONBLOCK, fstat the handle, require a regular
    file owned by owner_uid, then read. Raises Refused on a link, FIFO, folder,
    wrong owner, or any OS error. Never logs the path or the content."""

def safe_write(dirpath: str, filename: str, data: bytes) -> None:
    """Create a temp file under dirpath with O_CREAT|O_EXCL|O_NOFOLLOW at a
    random name (uuid4 hex), write data, fsync, then os.replace() over
    dirpath/filename. Raises Refused if the temp name already exists (treated
    as a planted file, never overwritten) or on any OS error. Removes the temp
    file on failure."""

def safe_append(path: str, data: bytes) -> None:
    """Open O_WRONLY|O_CREAT|O_APPEND|O_NOFOLLOW, write, close. Raises Refused
    on a link or any OS error."""

def log_refusal(ctx) -> None:
    """The single call site that logs REFUSAL_WORD. Takes no path, no
    exception text, no content."""
```

`backend/autofix.py`'s `_read_json`, `_read_tail_lines`, `_write_ledger`, and `_append_run` are rewritten to call `safe_read`, `safe_write`, and `safe_append` instead of the plain `open()` calls they use today. Every `except Refused` branch calls `log_refusal(ctx)` and nothing else, then treats the round as "idle" (same as the existing `_Unreadable` path). `backend/routes.py`'s `_read_json_file`, `_write_flags`, and the run-folder listing in `get_runs` get the same treatment for files under `data/`.

`scripts/onboard.sh` gets a small shell-level version of the same discipline for the one file it touches directly, `$RUNS_FILE`: before the `grep -c` and the `printf >>`, it runs `[ -L "$RUNS_FILE" ] && refuse symlink-at-runs-file` (a link check using `-L`, which does not follow) and resolves the file's directory the same no-follow way. Because `/bin/sh` in Crew's sandbox has no `O_NOFOLLOW` primitive of its own, the script relies on `-L` (lstat-based, never follows) plus writing through `>>` only after that check, which is the shell-level equivalent of Safe_Append for a path shell scripts can reach. This mirrors the existing root-only install scripts' own use of `-L` style checks.

The Refusal_Word is one fixed string, `refused`, shared by the Python and the shell code paths (the shell already uses fixed `refuse <kind>` lines for its own argument checks; this is a distinct, narrower line used only for the filesystem-trust checks of this requirement, so it never carries a path).

### 3. Caps and counters out of reach of agents (`backend/autofix.py`, `backend/state.py` new)

New module `backend/state.py`, the single source of the State_Folder path:

```python
STATE_FOLDER = "/home/ubuntu/.aavi-watch-state"
LOCK_FILE = "fix.lock"

def ensure_state_folder() -> None:
    """os.makedirs(STATE_FOLDER, mode=0o700, exist_ok=True), then os.chmod to
    0o700 again in case an existing folder has a looser mode. Idempotent."""
```

`backend/autofix.py`'s `_path(ctx, name)` is split into two functions: `_data_path(ctx, name)` (unchanged, still `ctx.data_dir`, for `flags.json` and `sources.json`) and `_state_path(name)` (new, `os.path.join(STATE_FOLDER, name)`, for `autofix.json` and `onboard-runs.jsonl`). `LEDGER_FILE` and `RUNS_FILE` move from the data folder to the state folder; `ensure_state_folder()` runs once at the top of `on_startup`, before `ensure_job`.

`scripts/onboard.sh` is updated so `RUNS_FILE` points at `/home/ubuntu/.aavi-watch-state/onboard-runs.jsonl` instead of `$DATA_DIR/onboard-runs.jsonl`. Both the Gateway and the script hold the path as a literal constant matching `STATE_FOLDER`/`LOCK_FILE` above; there is no shared config file to read it from, because the shell script cannot import a Python module, so the one-constant requirement (3.2) is satisfied per language, each holding the single literal, not by one shared file.

`dist/sources.json` (build time, Component 1) becomes the source of truth for Source_Key validation. `backend/routes.py` and `backend/autofix.py` already read a file named `sources.json` through `ctx.data_dir`; this spec changes that one call site in each file to instead read the App's own installed `dist/sources.json` (resolved from the App's install folder, available to backend code as a fixed path next to the backend module, for example `os.path.join(os.path.dirname(__file__), "..", "dist", "sources.json")`), not `ctx.data_dir / "sources.json"`. The run-time `data/sources.json` that `src/sourcesList.ts` writes keeps existing for the dashboard's own display use (`get_summary` in `routes.py` still reads it for names and publisher pages), but it is never consulted to decide whether a Source_Key is valid for a FIX_Run or an ONBOARD request. That check now always resolves against `dist/sources.json`.

### 4. One agent session at a time (`backend/autofix.py`, `backend/state.py`)

Three independent gates must all pass before a FIX_Run starts, each checked freshly for every round:

1. **No Agent_Session running.** `find_job(ctx)` (existing) plus a new `_any_running(ctx)` that walks `ctx.cron.list_jobs()` and returns `True` if any job named in `JOB_NAMES` (the App's own) or matching the onboard naming convention (`aavi-watch-onboard-*`, the pattern `scripts/onboard.sh` uses for `kirocrew cron add`) reports a running state through whatever field Crew 0.13.1 exposes for that (`last_status == "running"`, following the same `_job_field` getattr/dict pattern already used).
2. **Lock_File free.** `backend/state.py` gains `lock_held() -> bool`, which does a non-blocking existence check on `STATE_FOLDER/fix.lock` via `safe_read`-style no-follow stat (an `O_CREAT|O_EXCL` attempt that is immediately released only by `scripts/onboard.sh` or the Gateway's own fix-run starter; the lock file itself is only ever created by whichever side starts a run, and removed when that run's job finishes or is confirmed not started).
3. **Open_PR_Check clean.** New `open_pr_check(key: str) -> bool | None` in `backend/autofix.py`: makes the same unauthenticated... no, the same GitHub request `scripts/onboard.sh` makes (`GET /repos/<repo>/pulls?state=open&head=<owner>:crew/fix-<key>` and the same for `crew/onboard-<key>`), using the same repository constant. Returns `True` when both queries return `[]` (no open PR), `False` when either lists a PR, and `None` on any network error, bad status, or unparsable body. `None` is treated identically to `False` by the caller (skip and stay idle), per 4.6.

`run_round` calls all three gates before `choose_key`/`find_job`/`update_job_async` run. Any gate failing short-circuits the round to `"idle"` with no side effect, matching the existing `"idle"` return convention.

Job-ownership confirmation (4.8 to 4.10) extends the existing `_is_ours(job)` check. Today it checks `project_path`, `agent_id`, `approval_mode`, and `enabled`. This spec adds `timeout_secs == TIMEOUT_SECS` and `persistent_session is False` to that same predicate, and moves the confirmation to run **before** `update_job_async(job_id, message=..., project_path=...)` is called, not just after as today. Concretely:

```python
def _is_ours(job) -> bool:
    return (
        job is not None
        and _job_field(job, "project_path") == FIX_FOLDER
        and _job_field(job, "agent_id") == AGENT
        and _job_field(job, "approval_mode") == "auto"
        and _job_field(job, "enabled") is False
        and _job_field(job, "timeout_secs") == TIMEOUT_SECS
        and _job_field(job, "persistent_session") is False
    )
```

`run_round` calls `_is_ours(find_job(ctx))` once before the message-setting `update_job_async` call (new) and once after it (existing, unchanged, defends against a race). If the pre-check fails, the message is never set and the round returns `"idle"`, with a `log_refusal`-style fixed-word log (`job-mismatch`, matching the existing word used for the post-check failure).

### 5. Field change never lost (`src/run.ts`, `src/fields.ts`)

Today `fieldsOne` in `src/run.ts` writes the new baseline line to `fields.jsonl` first (`writeLine`), then calls `setFlag` only if the hash differs. This spec swaps the order:

```ts
async function fieldsOne(key, spec, deps, dataDir): Promise<void> {
  const fieldsPath = join(dataDir, 'fields.jsonl');
  const flagsPath = join(dataDir, 'flags.json');
  const previous = lastSuccessful(await deps.files.read(fieldsPath), key);
  const outcome = await fieldLine(key, spec, deps); // now calls fieldFingerprint, see below

  if ('hash' in outcome && previous !== null && previous.hash !== outcome.hash) {
    const diff = diffFields(previous.fields, outcome.fields);
    try {
      await setFlag(deps.files, flagsPath, key, { since: outcome.takenAt, oldHash: previous.hash, newHash: outcome.hash, ...diff });
    } catch {
      throw new Error('flag-save-failed'); // caller below turns this into exit 1, fields.jsonl untouched
    }
    deps.out(`field-change: ${key}`);
  }

  if (!(await writeLine(deps.files, dataDir, fieldsPath, JSON.stringify(outcome) + '\n'))) {
    deps.out(`${key} error: write-failed`);
  }
}
```

`run()`'s per-key loop already wraps `fieldsOne` in `try/catch` and sets `deps.out(`${key} error: unexpected`)` on a throw, but today that does not set `exitCode = 1`. This spec changes that one call site so a thrown `flag-save-failed` (and only that error) sets `exitCode = 1`, satisfying "exit with code 1" (5.2), while any other unexpected error in the loop keeps today's behavior (logged, not fatal to the whole run), so one source's unrelated fault still does not stop the rest of the registry from being processed (the existing design intent of requirement 7's sibling, kept consistent here).

`src/fields.ts`'s local `fingerprint` function is removed. `fieldLine` and the one remaining export `diffFields` keep their signatures, but `fingerprint` becomes a thin re-export of `fieldFingerprint` from `@aavi/sources`:

```ts
import { fieldFingerprint } from '@aavi/sources';
export { fieldFingerprint as fingerprint };
```

`fieldLine`'s internal call to compute `hash` calls `fieldFingerprint(fields)` instead of the removed local function. No other file in `src/` defines a fingerprint function (grep-checked at review time, not at runtime, matching 5.4's structural nature).

### 6. Sharp drop flagged (`src/run.ts`, `src/flags.ts`)

New flag kind, added alongside the existing field-change `FlagRecord` in `src/flags.ts`:

```ts
export interface CountDropRecord {
  kind: 'count-drop';
  since: string;       // ISO 8601, the current line's takenAt
  lead: { previous: number; current: number };
  unknown: { previous: number; current: number };
}
export type Flags = Record<string, FlagRecord | CountDropRecord>;
```

(The existing `FlagRecord` gains no `kind` field for backward compatibility with lines already on disk; `isFlagRecord`'s existing shape check is kept as the "field-change" branch, and a new `isCountDropRecord` checks for `kind === 'count-drop'` plus the two count pairs. `readFlags` tries the field-change shape, then the count-drop shape, and throws `bad-flags` only when neither matches, so old files keep parsing.)

Pure decision function, exported for direct property testing:

```ts
// Returns the flag to raise, or null when none should be raised.
export function countDrop(
  previous: { lead: number; unknown: number } | null,
  current: { lead: number; unknown: number },
  takenAt: string,
): CountDropRecord | null {
  if (previous === null) return null;
  const fallsSharply = (prev: number, curr: number) => prev > 0 && (prev - curr) / prev > 0.10;
  const leadDrop = fallsSharply(previous.lead, current.lead);
  const unknownDrop = fallsSharply(previous.unknown, current.unknown);
  if (!leadDrop && !unknownDrop) return null;
  return { kind: 'count-drop', since: takenAt, lead: { previous: previous.lead, current: current.lead }, unknown: { previous: previous.unknown, current: current.unknown } };
}
```

`censusOne` in `src/run.ts` is extended: after a successful `ok` result is written, it looks up the Previous_Ok_Line for that source the same way `lastSuccessful` does for fields (a new small helper, `lastOkCensusLine(text, key)`, scanning `census.jsonl` for the last line of that source with no `failure` field), calls `countDrop`, and if non-null, calls `setFlag(deps.files, flagsPath, key, record)` and prints `count-drop: ${key}`. A flag-save failure here is logged (`${key} error: write-failed`) but does not fail the run, since the census line itself already landed; this mirrors how a field-flag failure is distinguished from a census-line failure (only the former is fatal, per Requirement 5).

`backend/autofix.py`'s `choose_key` already filters `flags.items()` by requiring `record.get("newHash")` to be a non-empty string of bounded length. A `count-drop` record has no `newHash` key, so `choose_key` already skips it under today's logic; this spec adds no new filter, but adds a property test (see Correctness Properties) that pins this down so a future change to `choose_key` cannot silently start an agent on a count-drop flag (Requirement 6.7).

### 7. One bad row never stops the push (`src/push/push.ts`, `src/push/store.ts`, `src/push/report.ts`)

Today `insertRows`/`readBack` send one statement across all rows of a table in one batch; a single rejected row (for example an unknown `source` value violating a foreign key) throws and the whole table's `store()` call fails, which the existing `catch` in `push.ts` turns into one `db-error` line for that file, losing every other source's insert for that run.

This spec changes `store()` to group `Prepared<R>.rows` by `source` and issue the batch insert **per source**, matching Requirement 7.1 ("one INSERT per source per table"):

```ts
// src/push/push.ts
async function store<R>(db: DbClient, p: Prepared<R>, out: (line: string) => void): Promise<RefusedSource[]> {
  const { spec, stats, rows } = p;
  const bySource = groupBySource(rows, spec.keyOf); // Map<string, R[]>
  const refused: RefusedSource[] = [];
  for (const [source, sourceRows] of bySource) {
    try {
      stats.inserted += await insertRows(db, spec, sourceRows);
      const stored = await readBack(db, spec, sourceRows);
      diffAndCount(spec, sourceRows, stored, stats, out); // existing differs logic, scoped to this source
    } catch (e) {
      refused.push({ source, reason: reasonCodeOf(e) });
    }
  }
  return refused;
}
```

`reasonCodeOf(e)` maps any thrown database error to one of a small fixed set (`REFUSAL_REASONS = ['unknown-source', 'constraint', 'db-error'] as const`), defaulting to `'db-error'` for anything unrecognized, never surfacing `e.message` (Requirement 7.3, 7.4). `runPush` collects every table's `refused` array, and `summaryLine` (extended in `report.ts`) appends a `refused-sources` segment listing `source=reasonCode` pairs sorted the same way the existing `refusedList` sorts parse-time refusals, reusing that same code-sanitizing helper. If any source was refused in any table, `code = 1` (Requirement 7.6); if none were, the exit code is whatever the rest of the run already produced (Requirement 7.7, no change to that path).

`insertText` in `store.ts` is untouched beyond being called once per source instead of once per table; it already builds a single `INSERT ... ON CONFLICT (source, day) DO NOTHING` statement, so Requirement 7.9 (every statement is an insert-that-does-nothing-on-conflict or a read) holds by construction, not by a new runtime check.

### 8. The push keeps working as files grow (`src/push/safeFile.ts`, `src/push/lines.ts`)

`readInput` in `safeFile.ts` currently treats any file over 8,388,608 bytes as a hard refusal (`too-large`). This spec changes that branch: instead of refusing, it seeks to `size - MAX_FILE_BYTES` on the **same already-open, no-follow handle** and reads exactly `MAX_FILE_BYTES` bytes from there, reporting `skippedBytes = size - MAX_FILE_BYTES` (or `0` when `size <= MAX_FILE_BYTES`, no seek needed):

```ts
export type ReadResult =
  | { ok: true; bytes: Buffer; skippedBytes: number }
  | { ok: false; reason: FileRefusal };

// inside readInput, after the existing isFile/uid checks:
const skippedBytes = Math.max(0, info.size - MAX_FILE_BYTES);
const startAt = skippedBytes; // position, not a reopen
// ... position-based reads via handle.read(buffer, offset, length, startAt + offset) ...
return { ok: true, bytes: buffer.subarray(0, length), skippedBytes };
```

Because the handle was opened once with `O_NOFOLLOW` and the read uses the `position` argument of `filehandle.read()` rather than closing and reopening, the no-follow guarantee established at open time still covers the bytes actually read (Requirement 8.1's "on the open handle that was opened with no-follow").

`push.ts`'s `prepare()` now receives `skippedBytes` alongside `bytes` and passes it into `TableStats` (new field `skippedBytes: number`). When `skippedBytes > 0`, the tail read may start mid-line; `splitLines` already discards a trailing partial fragment (the `pending` count) but a read that starts mid-file can also have a **leading** partial fragment. `splitLines` gains a `droppedLeadingPartial` flag, used only when the caller indicates the read did not start at byte 0:

```ts
export function splitLines(bytes: Buffer, startsAtFileOffset: number): { lines: Buffer[]; pending: number; droppedLeading: boolean } {
  // existing logic, except: when startsAtFileOffset > 0, the first line found
  // (up to the first NEWLINE) is dropped rather than kept, because it is
  // very likely a partial line; `droppedLeading` reports whether anything was dropped this way.
}
```

`summaryLine` in `report.ts` gains one `skipped <n>` token per file (Requirement 8.4), built from the same bounded `count()` helper already used for every other number in that line, so the 200-character limit (Requirement 14.1) is enforced the same way it already is for the rest of the line (see Component 9).

### 9. Differs report distinguishes rerun from planted row (`src/push/push.ts`, `src/push/report.ts`, `src/push/store.ts`)

Today, when a stored row differs from the file row, `store()` prints `differs <source> <day>` and moves on, with no way to tell a harmless rerun (an earlier run failed, a later run for the same source and day succeeded, and the stored failure row is what's "differing" from today's success row) from a row that was changed outside the push's own insert-only path.

`readBack` already fetches the stored row for comparison. This spec adds one more read, scoped to the differing case only, to check whether a stored row with a *later* `takenAt` for the same `(source, day)` exists and is a success:

```ts
// src/push/store.ts
export async function laterSuccessExists<R>(db: DbClient, spec: TableSpec<R>, key: { source: string; day: string }, afterTakenAt: string): Promise<boolean> {
  const text = `SELECT 1 FROM ${spec.def.name} WHERE source = $1 AND day::text = $2 AND status = 'ok' AND taken_at > $3 LIMIT 1`;
  const result = await db.query(text, [key.source, key.day, afterTakenAt]);
  return result.rowCount !== null && result.rowCount > 0;
}
```

`differsLine` in `report.ts` gains an optional marker:

```ts
export function differsLine(source: string, day: string, laterSuccess: boolean): string | null {
  if (!KEY.test(source) || !DAY.test(day)) return null;
  return laterSuccess ? `differs ${source} ${day} later-ok` : `differs ${source} ${day}`;
}
```

`store()` calls `laterSuccessExists` only for rows where `sameRow` already returned false (no extra query on the common path where everything matches), and passes its result into `differsLine`. No stored row is ever written to by this check; it is a `SELECT` added next to the existing `SELECT` in `readBack`, keeping every statement in the push an insert-that-does-nothing-on-conflict or a read (Requirement 10.3, same invariant as 7.9).

### 10. Install script limits and link refusal (`ops/census-push/install.sh`)

Two additions to the existing script, placed right after the existing root check (which already runs first and exits non-zero if not root):

```sh
# Refuse to run from a folder not owned by root.
owner=$(stat -c '%U' "$here") || { echo "install: refused, cannot stat $here" >&2; exit 1; }
[ "$owner" = root ] || { echo "install: refused, $here is not root-owned" >&2; exit 1; }

# Refuse if a link sits at any path this script is about to touch.
for path in "$program" "$data" "$data/census.jsonl" "$data/fields.jsonl" \
            /opt/aavi-census /etc/aavi-census \
            /etc/systemd/system/aavi-census-push.service /etc/systemd/system/aavi-census-push.timer; do
  [ -L "$path" ] && { echo "install: refused, link at $path" >&2; exit 1; }
done
```

(`-L` tests the path itself with `lstat`, so it reports a link without following it, matching the no-follow discipline used elsewhere in this spec, in the one form `/bin/sh` offers.) The existing `setfacl -m u:aavi-census:rx "$data"` / `-d -m` pair that currently grants recursive default access to the whole data folder is narrowed: the `setfacl -d -m u:aavi-census:rx "$data"` default-ACL line is removed (Requirement 9.2, "no default ACL on the Data_Folder"), and the per-file loop that already grants read on `census.jsonl` and `fields.jsonl` becomes the only access path aavi-census gets into `data/` (Requirement 9.1); a file that does not exist yet at install time is left for a manual rerun of just that `setfacl -m u:aavi-census:r "$data/$name"` line rather than relying on a default ACL to cover it later.

### 11. Operations README (`ops/README.md`)

The existing "Census push" section is extended with: a short paragraph restating that `install.sh` grants read on `census.jsonl` and `fields.jsonl` only, with no default ACL on the data folder; the root-owned-folder rule and the link refusal added in Component 10; the `later-ok` marker's meaning in the differs line; the 8 MB Tail_Window and the per-file skipped-bytes count in the summary line; and the fixed Reason_Code list a Refused_Source can carry (`unknown-source`, `constraint`, `db-error`). No code changes; `ops/README.md` is a markdown file in the "Documentation" layer of this design.

### 12. Version 0.5.0

`package.json`, `package-lock.json`, and `app.json` each get `"version": "0.5.0"`. `dist/census.mjs` and `dist/census-push.mjs` are rebuilt with `npm run build` and committed in the same change, per the workspace rule that Crew copies files and runs no build on install.

### 13. Output limits (`src/run.ts`, `src/push/report.ts`, `backend/autofix.py`)

No new component: this formalizes a constraint every line-producing function in this design must already satisfy, listed here so the Correctness Properties section below can reference one place.

- `formatSummary` (census job) and `summaryLine` (push) must each produce a string of at most 200 characters; when the natural content (refused-source list, skipped-bytes list) would exceed that, the line is shortened (truncated at a word boundary where the existing `refusedList`/`summaryLine` joins already use `,` and ` ` separators, simply capping the joined string and the overall line to 200 chars) while the exit code is untouched.
- Every failure path prints `errorLine`/`failLine`/`Failure_Kind` only: a fixed short word from a closed set, never `error.message`, `error.stack`, or anything parsed from a URL.
- No function in this design ever receives an address, a coordinate, a raw city value, or a connection string as an argument that could reach `out()`; the type signatures of `CensusResult`, `FieldLine`, `FlagRecord`/`CountDropRecord`, and `TableStats` are all built from counts, keys, hashes, and ISO timestamps only, so this is enforced by what data flows into these functions, not by a filter at the last step.

## Data Models

```ts
// src/flags.ts
export interface FieldFlagRecord {
  since: string;
  oldHash: string;
  newHash: string;
  added: string[];
  removed: string[];
  changedTypes: string[];
}
export interface CountDropRecord {
  kind: 'count-drop';
  since: string;
  lead: { previous: number; current: number };
  unknown: { previous: number; current: number };
}
export type Flags = Record<string, FieldFlagRecord | CountDropRecord>;
```

```ts
// src/push/report.ts
export interface TableStats {
  lines: number;
  refused: Record<string, number>;   // parse-time refusals, existing
  refusedSources: Record<string, string>; // NEW: source -> reasonCode, DB-time refusals
  pending: number;
  inserted: number;
  existing: number;
  differs: number;
  capped: number;
  skippedBytes: number; // NEW
}
```

```python
# backend/state.py
STATE_FOLDER = "/home/ubuntu/.aavi-watch-state"  # the one State_Folder_Constant
LOCK_FILE = "fix.lock"
LEDGER_FILE = "autofix.json"     # moved here from data/
RUNS_FILE = "onboard-runs.jsonl" # moved here from data/
```

```sh
# scripts/onboard.sh (literal, matching STATE_FOLDER above)
STATE_DIR=/home/ubuntu/.aavi-watch-state
LOCK_FILE="$STATE_DIR/fix.lock"
RUNS_FILE="$STATE_DIR/onboard-runs.jsonl"
```

No database schema changes. `laterSuccessExists` (Component 9) reads existing columns only.

## Error Handling

| Situation | Behavior |
| --- | --- |
| Vendor tarball hash mismatch | `build.mjs` exits 1, prints `build: fail hash`, no file written |
| Vendor tarball missing `fieldFingerprint` | `build.mjs` exits 1, prints `build: fail export`, no file written |
| Link/FIFO/folder found where a safe helper expects a regular file | `Refused` raised, one fixed `refused` word logged, caller treats the round as idle or the request as refused, nothing else written |
| File at a safe-write temp name already exists | treated as a planted file: the real write is refused, the Ledger's existing content is untouched |
| Any Agent_Session running, lock held, or Open_PR_Check dirty/erroring | FIX_Run skipped, round returns `"idle"`, no job field changed |
| Job-ownership confirmation fails | message left unset, round returns `"idle"`, `job-mismatch` logged |
| Field_Flag save fails | `fields.jsonl` left unchanged for that source, `run()` sets exit code 1 |
| Count-drop detected | flag written; a flag-write failure is logged but does not fail the run (the census line itself already landed) |
| Store refuses one source's rows | that source recorded as Refused_Source with a fixed reason code, other sources in the same table and other tables still processed, exit code 1 |
| Data file larger than 8 MB | last 8 MB read instead of refused, skipped-byte count reported, first partial line dropped |
| Install script run by non-root, from a non-root-owned folder, or with a link on a touched path | script exits non-zero before any install step runs |
| Any run-ending failure anywhere in this design | one fixed Failure_Kind word printed, never a message, a stack, or a URL |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system, essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Vendor hash mismatch stops before any file write

For any byte buffer and any 64-character hex string that does not equal that buffer's own SHA-256, running `verifyVendor` with that buffer as the tarball and that string as the expected hash returns `{ ok: false, kind: 'hash' }`, and no write function passed to it is ever called.

**Validates: Requirements 1.1, 1.2**

### Property 2: Safe_Read refuses exactly the unsafe cases and never logs the path

For any filesystem entry at a path (regular file owned by the app's user, regular file owned by another user, symlink, FIFO, or directory) and any content or link target placed there, `safe_read`/`readInput` returns success only for the regular file owned by the app's user, returns a refusal for every other case, and in every refusal case the only thing logged is the fixed Refusal_Word, never the path, the link target, or the file's content.

**Validates: Requirements 2.1, 2.5, 2.6, 2.9**

### Property 3: Safe_Write never overwrites a planted temp name or the Ledger's target through a link

For any sequence of concurrent writers where a link is planted at the random temp name a safe write is about to use, or at the Ledger's own path, the safe write either succeeds by writing through a name nothing was planted at, or refuses, and in no case does the content intended for the Ledger end up written to the link's target.

**Validates: Requirements 2.2, 2.7**

### Property 4: Safe_Read on a FIFO never blocks

For any FIFO planted at a path a safe read is about to open, the open and read sequence completes (refusing) within the call, never blocking waiting for a writer on the other end of the FIFO.

**Validates: Requirements 2.3, 2.8**

### Property 5: Source_Key validity matches membership in the build-time Sources_List, never the run-time one

For any list of keys written into `dist/sources.json` at build time and any run-time `data/sources.json` with a different set of keys, checking a candidate key against the Gateway's validator returns accepted if and only if the candidate is in the build-time list, regardless of what the run-time list contains.

**Validates: Requirements 3.4, 3.5, 3.6, 3.7**

### Property 6: A FIX_Run starts only when every gate is clear

For any combination of (some Agent_Session running or not), (Lock_File held or free), and (Open_PR_Check result: clean, dirty, or erroring), a FIX_Run is attempted if and only if no session is running, the lock is free, and the Open_PR_Check result is clean; any erroring Open_PR_Check result is treated the same as a dirty one.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6**

### Property 7: The job message is set only for the App's own exact job shape

For any job record with its six checked fields (`project_path`, `agent_id`, `approval_mode`, `enabled`, `timeout_secs`, `persistent_session`) independently varied, including values that differ from the App's own job in exactly one field, the confirmation accepts only the record matching all six fixed values, and the message-setting call happens only after that confirmation accepts.

**Validates: Requirements 4.8, 4.9, 4.10**

### Property 8: A Field_Flag write always precedes the baseline append, and a failed flag write leaves the baseline file unchanged

For any sequence of field-list outcomes across runs, whenever the current run's fingerprint differs from the previous baseline, the flag-write call happens before the baseline-append call; and for any outcome in which the flag write fails, the Fields_File's bytes after the run equal its bytes before the run, and the run's exit code is 1.

**Validates: Requirements 5.1, 5.2**

### Property 9: The App's fingerprint equals the vendored package's fingerprint for any field list

For any list of fields (name and type pairs, including duplicate names, empty lists, and fields with coded values among their properties), the value `fingerprint` (and `fieldLine`'s `hash`) produces for that list equals calling `fieldFingerprint` from `@aavi/sources` directly on the same list.

**Validates: Requirements 5.3, 5.5**

### Property 10: A Count_Drop_Flag is raised exactly when a count falls more than 10 percent from a positive previous value

For any previous lead/unknown counts and any current lead/unknown counts, `countDrop` returns a non-null record if and only if at least one of (previous lead, current lead) or (previous unknown, current unknown) has previous > 0 and a fall of strictly more than 10 percent; it returns null whenever there is no previous line, whenever the relevant previous count is 0, and whenever the fall is exactly 10 percent or less; and any non-null record's serialized form contains only the source key, `since`, and the two count pairs.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.8**

### Property 11: A count-drop-only flags map never yields a FIX_Run key

For any flags map built entirely of `count-drop`-shaped records (no `newHash`), `choose_key` returns `None` for every call, regardless of the source keys, ledger state, or day supplied.

**Validates: Requirements 6.7**

### Property 12: One source's refusal never removes another source's rows from the same push

For any set of rows spanning multiple sources and any subset of those sources made to throw when inserted, every source not in that subset is still inserted and read back, every source in that subset appears in the run's Refused_Source list with a reason code from the fixed set, and the run's exit code is 1 exactly when that subset is non-empty.

**Validates: Requirements 7.1, 7.2, 7.3, 7.6, 7.7, 7.8**

### Property 13: A Refused_Source's printed reason code never carries the underlying error text

For any thrown database error, including one whose message contains a connection string, an address-shaped string, or arbitrary control characters, the Refused_Source line and the summary line contain only a reason code from the fixed set and never any substring of the error's own message.

**Validates: Requirements 7.3, 7.4, 7.5**

### Property 14: Every statement issued by the push is an insert-that-does-nothing-on-conflict or a read

For any set of rows across any number of sources and any differs scenario, every SQL statement text the push builds matches either the fixed `INSERT ... ON CONFLICT (source, day) DO NOTHING` template or a `SELECT`, and no `UPDATE` or `DELETE` statement is ever built.

**Validates: Requirements 7.9, 10.3**

### Property 15: Reading a file larger than the Tail_Window returns exactly its last 8 MB, with the correct skipped-byte count, and the file is never refused for its size alone

For any file size at or above 0 bytes and any content, `readInput` succeeds, returns `skippedBytes` equal to `max(0, size - 8388608)`, and the returned bytes equal exactly the file's last `min(size, 8388608)` bytes; a file's size alone is never a refusal reason.

**Validates: Requirements 8.1, 8.3, 8.5**

### Property 16: Splitting a tail read drops the same lines that splitting the whole file and skipping the prefix would drop

For any file content and any split position inside it, splitting the tail starting at that position and dropping its first fragment yields the same list of complete lines as splitting the whole file and discarding every line that starts before the split position.

**Validates: Requirements 8.2**

### Property 17: The summary line carries exactly one skipped-bytes figure per file, and is never longer than 200 characters

For any combination of per-file line counts, refused-reason counts, inserted/existing/differs/capped counts, and skipped-byte counts (including values large enough that the naturally-formatted line would exceed 200 characters), the produced summary line contains exactly one skipped-bytes token per file named in it, is at most 200 characters long, and the run's exit code is unaffected by whichever shortening, if any, was applied.

**Validates: Requirements 8.4, 14.1, 14.2**

### Property 18: A later successful row for the same source and day is reported, and only reported, as the marker; a differing row never changes the stored row

For any pair of stored rows for one source and day, one earlier and one later, and any current file row that differs from what is stored, the printed differs line carries the later-success marker if and only if a later row with status ok exists for that source and day, and no statement the push issues for that row is anything other than the fixed insert-that-does-nothing-on-conflict or a read.

**Validates: Requirements 10.1, 10.2, 10.4**

### Property 19: A failure line, under any thrown error, never contains the error's own message, stack, or any URL-shaped substring

For any thrown error object, including one constructed with a message containing a stack trace, a URL, or a database connection string, every failure-reporting function in this design (`errorLine`, `failLine`, the Gateway's fixed-word logger) produces output containing only a fixed kind word from its own closed set, and that output never contains any substring of the error's message of length 4 or more.

**Validates: Requirements 14.3, 14.4**

## Testing Strategy

**Unit tests** cover the specific examples this design calls out: the build's export check against the real vendored tarball's shape, the State_Folder's mode-0700 creation, `dist/sources.json`'s shape after a build, the three structural checks in Requirement 3 and 13 that are not properties (one `State_Folder_Constant`, no local fingerprint function, version strings in three files), the two named tests Requirement 13.4 and 13.5 require verbatim ("a link at the ledger's temporary name never makes the gateway write its target", "a FIFO at flags.json never blocks a round"), the install script's root-ownership and no-default-ACL behavior, and the five README content checks. Each of the nine review fixes gets at least one test that is shown to fail against the pre-fix code and pass against the post-fix code, per Requirement 13.

**Property tests** cover the nineteen properties above, written with fast-check for the TypeScript code (`tests/*.property.test.ts`, following the existing file-naming and `numRuns: 100`-minimum convention already used throughout `tests/`) and with the existing hand-rolled Python property style (`backend/tests/test_*_property.py`, following the `Draw`/seeded-`random.Random` pattern already used in `test_autofix_property.py`) for the Gateway-side properties (6, 7, 11).

Each property test is tagged in its own file header comment with:

**Feature: crew-hardening, Property N: {property title}**

Mapping of properties to language and area:

| Property | Language | Area |
| --- | --- | --- |
| 1 | TypeScript | build |
| 2, 3, 4 | Python (safefile) and a parallel TS check for the push's existing `safeFile.ts` where the same helpers are reused | Gateway / push |
| 5 | Python | Gateway |
| 6, 7, 11 | Python | Gateway |
| 8, 9, 10 | TypeScript | census job |
| 12, 13, 14 | TypeScript | push |
| 15, 16, 17 | TypeScript | push |
| 18 | TypeScript | push |
| 19 | TypeScript and Python | census job, push, Gateway |

Property tests for the Gateway's filesystem-trust behavior (Properties 2 to 4) run against a real temporary directory with real symlinks and FIFOs created by the test (`os.symlink`, `os.mkfifo`), not against a mocked filesystem, because the review's own named tests (13.4, 13.5) require exactly that. The TypeScript push code's existing `tests/push.credential.property.test.ts`-style fake filesystem helpers are extended, not replaced, for Properties 15 to 17.
