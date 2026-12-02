# Implementation Plan: Crew Hardening (0.5.0)

## Overview

This plan lands the nine review fixes as version 0.5.0. The language is TypeScript for the census job and the push (vitest and fast-check), Python for the Gateway (the existing seeded-random property style in `backend/tests`), and POSIX shell for the scripts.

How the plan is laid out:

- Each task is one checkbox with plain steps under it. Step 1 of every task is the test, written first and run against the old code to see it fail. The last steps make it pass.
- Tests are not marked optional. The owner asked that every fix has a test that fails before and passes after, so none of them can be skipped.
- Each task has a `Files:` line that lists every file the task writes. Two tasks in the same wave never share a file. A file that several tasks need is written in different waves, and the rebuilt `dist/` files are written once, by the last build task (task 21), after the interim rebuild in task 1.
- Task 1 is a hand-off. The head chef places the tarball and gives the SHA-256. Nothing is cloned or packed.
- No task runs git. This plan is not executed by the workflow that wrote it.

Test commands for the steps below: `npx vitest --run <file>` for TypeScript, `node scripts/test-py.mjs` for Python.

## Tasks

- [x] 1. Hand-off of the vendored package
  - Files: `scripts/verify-vendor.mjs`, `scripts/vendor.json`, `scripts/build.mjs`, `package.json`, `package-lock.json`, `dist/census.mjs`, `dist/census-push.mjs`, `tests/vendor.verify.property.test.ts`
  - Step 1, test first: write `tests/vendor.verify.property.test.ts`. For any buffer and any 64-character hex string that is not that buffer's SHA-256, `verifyVendor` returns `{ ok: false, kind: 'hash' }` and the injected write function is never called. A tarball whose entry point has no `fieldFingerprint` returns `{ ok: false, kind: 'export' }`. A good tarball returns `{ ok: true }`. Run it and see it fail, because the module does not exist yet.
  - Step 2, hand-off: ask the head chef to place `vendor/aavi-sources-0.11.1.tgz` and give its SHA-256. Do not clone any repository and do not pack any source. Store the given hash in `scripts/vendor.json`.
  - Step 3: write `scripts/verify-vendor.mjs` with `verifyVendor(check, readFile, importTarball)`. It hashes the tarball with `node:crypto`, compares with the given value, then checks that the package exports `fieldFingerprint`. A mismatch prints `build: fail hash` and a missing export prints `build: fail export`. Neither writes `package.json`.
  - Step 4: call `verifyVendor` at the very start of `scripts/build.mjs`, before any other step uses the tarball. On success, point `@aavi/sources` in `package.json` and `package-lock.json` at `file:vendor/aavi-sources-0.11.1.tgz` (the lockfile entry is edited by the script from the tarball bytes, with no registry call), then run the two existing esbuild targets.
  - Step 5: rebuild `dist/census.mjs` and `dist/census-push.mjs` and check that `dist/census.mjs` imports only `node:` built-ins.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 13.1, 13.2, 13.3, 13.6_

- [x] 2. Safe file primitives and State_Folder constant for the Gateway
  - Files: `backend/safefile.py`, `backend/state.py`, `backend/tests/test_safefile_property.py`, `backend/tests/test_state.py`
  - Step 1, test first: write `test_safefile_property.py` on a real temporary folder with real links and FIFOs (`os.symlink`, `os.mkfifo`). **Property 2: Safe_Read refuses exactly the unsafe cases and never logs the path.** A regular file owned by the app's user is read. A link, a FIFO, a folder and a file with another owner are refused, and the only thing logged is the fixed word `refused`. **Property 3: Safe_Write never overwrites a planted temp name or writes through a link.** **Property 4: Safe_Read on a FIFO never blocks.** Write `test_state.py` for the State_Folder: created with mode 0700 when missing, mode fixed to 0700 when looser, and the lock check returns held or free. Run both and see them fail.
  - Step 2: write `backend/safefile.py` with `safe_read`, `safe_write`, `safe_append`, `Refused` and `log_refusal`, as the design describes. Read opens with `O_NOFOLLOW|O_NONBLOCK` and checks `fstat` on the open handle. Write uses `O_CREAT|O_EXCL|O_NOFOLLOW` at a random temp name, then `os.replace`. Append uses `O_NOFOLLOW`.
  - Step 3: write `backend/state.py` with the one `STATE_FOLDER` constant (`/home/ubuntu/.aavi-watch-state`), `LOCK_FILE`, `LEDGER_FILE`, `RUNS_FILE`, `ensure_state_folder()` and `lock_held()`. `lock_held()` uses `safe_read`-style no-follow access.
  - **Validates: Requirements 2.1, 2.2, 2.3, 2.5, 2.6, 2.9, 3.2, 3.3, 3.8**
  - _Requirements: 2.1, 2.2, 2.3, 2.5, 2.6, 2.9, 3.2, 3.3, 3.8, 13.1, 13.2, 13.3_

- [x] 3. Build writes the Sources_List to dist/sources.json
  - Files: `scripts/write-sources-list.mjs`, `scripts/build.mjs`, `tests/build.sources.test.ts`
  - Step 1, test first: write `tests/build.sources.test.ts`. It runs the new writer function against a fake registry in a temporary folder and expects `sources.json` in the shape `{ sources: [{ key, name, publisherPage }] }`, with the same keys the registry holds. Run it and see it fail.
  - Step 2: write `scripts/write-sources-list.mjs`, which builds the list from the same registry the bundle uses (reuse `buildSourcesList`, do not copy it).
  - Step 3: call it from `scripts/build.mjs` after a successful bundle. This task does not write `dist/sources.json` itself. Task 21 does.
  - _Requirements: 3.4, 13.1, 13.2, 13.3_

- [x] 4. Version 0.5.0
  - Files: `app.json`, `package.json`, `package-lock.json`, `tests/manifest.test.ts`
  - Step 1, test first: in `tests/manifest.test.ts` change the expected version from `0.4.0` to `0.5.0`, and add a check that `package.json`, `package-lock.json` (root entry) and `app.json` carry the same version. Run it and see it fail.
  - Step 2: set `"version": "0.5.0"` in `app.json`, `package.json` and both version fields of `package-lock.json`. Change nothing else in those files.
  - _Requirements: 12.1, 13.1, 13.2, 13.3_

- [x] 5. Install script limits
  - Files: `ops/census-push/install.sh`, `tests/ops.install.test.ts`, `tests/push.ops.test.ts`
  - Step 1, test first: write `tests/ops.install.test.ts`. It reads the script text and, where the existing tests already run it against a fake root, runs it. Checks: the script refuses when its folder is not root-owned; it refuses with a non-zero code when a link sits at any path it touches; it sets read access on `data/census.jsonl` and `data/fields.jsonl` only; it contains no default ACL (`setfacl -d`) on the data folder. Run it and see it fail.
  - Step 2: add the root-ownership check and the `-L` link loop right after the existing root check. Remove the default-ACL line and keep the per-file grants as the only access.
  - Step 3: update `tests/push.ops.test.ts` for the narrower ACL so it still passes.
  - _Requirements: 9.1, 9.2, 9.3, 9.4, 13.1, 13.2, 13.3_

- [x] 6. Onboard script: link refusal and State_Folder paths
  - Files: `scripts/onboard.sh`, `tests/onboard.safe.test.ts`, `tests/onboard.script.property.test.ts`
  - Step 1, test first: write `tests/onboard.safe.test.ts`. The script refuses with the fixed word `refused` (no path) when the runs file or a folder on its path is a link. The runs file now lives at `/home/ubuntu/.aavi-watch-state/onboard-runs.jsonl`, not in `data/`. Run it and see it fail.
  - Step 2: set `STATE_DIR`, `LOCK_FILE` and `RUNS_FILE` literals at the top of `scripts/onboard.sh`. Add the `-L` checks before the `grep -c` and before the `>>` append. Do not add the lock or the pull request check here. Task 14 does that.
  - Step 3: update `tests/onboard.script.property.test.ts` for the new runs file path.
  - _Requirements: 2.4, 2.5, 2.9, 3.1, 13.1, 13.2, 13.3_

- [x] 7. Field change is saved before the baseline moves
  - Files: `src/fields.ts`, `src/run.ts`, `tests/fields.order.property.test.ts`, `tests/fields.fingerprint.property.test.ts`, `tests/no-local-fingerprint.test.ts`, `tests/run.examples.test.ts`, `tests/run.write.property.test.ts`, `tests/helpers/doubles.ts`
  - Step 1, test first: write `tests/fields.order.property.test.ts`. **Property 8: A Field_Flag write always precedes the baseline append, and a failed flag write leaves the baseline file unchanged.** When the flag write fails the Fields_File bytes are unchanged and the exit code is 1. Update `tests/fields.fingerprint.property.test.ts` for **Property 9: the App's fingerprint equals `fieldFingerprint` from `@aavi/sources` for any field list**, including coded values. Write `tests/no-local-fingerprint.test.ts`, which scans `src/` and fails if a local fingerprint function is defined. Run them and see them fail.
  - Step 2: in `src/fields.ts` remove the local fingerprint and re-export `fieldFingerprint` from `@aavi/sources`. `fieldLine` uses it.
  - Step 3: in `src/run.ts` `fieldsOne`, save the Field_Flag first, then append the baseline line. A failed flag save throws `flag-save-failed`, leaves `fields.jsonl` unchanged and makes `run()` exit with code 1. Other unexpected errors keep today's behavior.
  - Step 4: adjust the existing run tests and `tests/helpers/doubles.ts` only as far as the new order needs.
  - **Validates: Requirements 5.1, 5.2, 5.3, 5.5**
  - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 13.1, 13.2, 13.3_

- [x] 8. Push reads the tail window of a large file
  - Files: `src/push/safeFile.ts`, `src/push/lines.ts`, `src/push/push.ts`, `src/push/report.ts`, `tests/push.tail.property.test.ts`, `tests/push.files.test.ts`, `tests/push.invariants.test.ts`, `tests/push.summary.test.ts`, `tests/push.lines.property.test.ts`
  - Step 1, test first: write `tests/push.tail.property.test.ts`. **Property 15: reading a file larger than the Tail_Window returns exactly its last 8,388,608 bytes, with `skippedBytes` equal to `max(0, size - 8388608)`, and size alone is never a refusal.** **Property 16: splitting a tail read and dropping its first fragment gives the same complete lines as splitting the whole file and discarding lines that start before the split.** Update the two existing tests that expect `refused too-large` (`tests/push.files.test.ts` and `tests/push.invariants.test.ts`) so they expect the file to be read from its tail. Run and see them fail.
  - Step 2: in `src/push/safeFile.ts` replace the `too-large` refusal with a position-based read of the last 8 MB on the same no-follow handle, and return `skippedBytes`. Keep `too-large` out of the refusal list.
  - Step 3: in `src/push/lines.ts` give `splitLines` an optional second argument (default 0) for the start offset, and drop the leading partial line when it is above 0. Existing callers keep working.
  - Step 4: in `src/push/push.ts` pass `skippedBytes` into the stats. In `src/push/report.ts` add `skippedBytes` to `TableStats` and one `skipped <n>` token per file to `summaryLine`. Update `tests/push.summary.test.ts` and `tests/push.lines.property.test.ts` for the new token and signature.
  - **Validates: Requirements 8.1, 8.2, 8.3, 8.5**
  - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 13.1, 13.2, 13.3, 13.6_

- [x] 9. Checkpoint: trust boundary primitives, build, version, install, tail window
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Gateway autofix: safe file access, State_Folder, build-time Sources_List
  - Files: `backend/autofix.py`, `backend/tests/test_autofix_safe.py`, `backend/tests/test_autofix.py`, `backend/tests/test_autofix_property.py`, `backend/tests/autofix_fakes.py`
  - Step 1, test first: write `backend/tests/test_autofix_safe.py` on a real temporary folder with these named tests:
    - "a link at the ledger's temporary name never makes the gateway write its target": plant a link at the Ledger's temporary name pointing to a decoy file, run a Ledger write, and assert the decoy is unchanged.
    - "a FIFO at flags.json never blocks a round": plant a FIFO at `flags.json`, run `run_round`, and assert it returns `"idle"` within a short timeout without blocking.
    - **Property 5: Source_Key validity matches the build-time Sources_List, never the run-time one.** The Gateway accepts a key only if it is in `dist/sources.json`, whatever `data/sources.json` holds.
    - A test that the Ledger and the Run_Counter are read and written in the State_Folder, and that a missing State_Folder is created with mode 0700 at `on_startup`.
    Run them and see them fail.
  - Step 2: in `backend/autofix.py` replace the plain `open()` calls of `_read_json`, `_read_tail_lines`, `_write_ledger` and `_append_run` with the primitives from task 2. Every `Refused` logs the fixed word only and ends the round as idle.
  - Step 3: split `_path` into `_data_path` and `_state_path`. Move `autofix.json` and `onboard-runs.jsonl` to the State_Folder. Call `ensure_state_folder()` at the top of `on_startup`.
  - Step 4: validate Source_Keys against `dist/sources.json`, resolved next to the backend module, and refuse a key not in it.
  - Step 5: update the existing autofix tests and `autofix_fakes.py` for the new paths.
  - **Validates: Requirements 2.2, 2.3, 2.4, 2.7, 2.8, 3.1, 3.3, 3.5, 3.6, 3.7**
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 3.1, 3.3, 3.5, 3.6, 3.7, 3.8, 13.1, 13.2, 13.3, 13.4, 13.5_

- [x] 11. Gateway routes: safe file access and count-drop flags in the feed
  - Files: `backend/routes.py`, `backend/tests/test_routes_safe.py`, `backend/tests/test_routes.py`
  - Step 1, test first: write `backend/tests/test_routes_safe.py`. A link, a FIFO or a folder at `flags.json`, `census.jsonl` or `sources.json` in `data/` makes the route answer without blocking and without reading the target. A link at the temporary name used by `_write_flags` leaves the link target unwritten. `GET /flags` returns a record of the count-drop shape (`kind`, `since`, `lead`, `unknown`) unchanged, which is how the dashboard shows it. Run and see the safe-file tests fail.
  - Step 2: in `backend/routes.py` replace `_read_json_file`, `_write_flags` and the run-folder listing in `get_runs` with the task 2 primitives. Keep the route paths and reply shapes.
  - Step 3: validate a Source_Key for the clear-flag route against `dist/sources.json`, as in task 10. Update `backend/tests/test_routes.py` for the new behavior.
  - _Requirements: 2.1, 2.2, 2.4, 2.5, 2.8, 2.9, 3.5, 3.6, 3.7, 6.6, 13.1, 13.2, 13.3_

- [x] 12. Count_Drop_Flag
  - Files: `src/flags.ts`, `src/run.ts`, `tests/countdrop.property.test.ts`, `tests/flags.property.test.ts`, `tests/helpers/doubles.ts`
  - Step 1, test first: write `tests/countdrop.property.test.ts`. **Property 10: a Count_Drop_Flag is raised exactly when the lead count or the unknown count falls by more than 10 percent from a positive previous value.** There is no flag when there is no previous ok line, when the previous count is 0, or when the fall is exactly 10 percent. The serialized flag holds only the key, `since` and the two count pairs. Add an example test that a failed census line is skipped when finding the Previous_Ok_Line. Extend `tests/flags.property.test.ts` so a file with a count-drop record still parses and a field-change record still parses. Run and see them fail.
  - Step 2: in `src/flags.ts` add `CountDropRecord`, the `isCountDropRecord` check, and the pure `countDrop(previous, current, takenAt)` function. `readFlags` accepts both shapes.
  - Step 3: in `src/run.ts` add `lastOkCensusLine(text, key)` and call `countDrop` after an ok line is written. Save the flag and print `count-drop: <key>`. A flag-save failure prints `<key> error: write-failed` and does not fail the run. No agent is started.
  - **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.8**
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.7, 6.8, 13.1, 13.2, 13.3, 13.6_

- [x] 13. Push: one bad source never stops the others
  - Files: `src/push/push.ts`, `src/push/store.ts`, `src/push/report.ts`, `tests/push.refused.property.test.ts`, `tests/push.sql.property.test.ts`, `tests/push.failure.property.test.ts`, `tests/helpers/pushDoubles.ts`
  - Step 1, test first: write `tests/push.refused.property.test.ts`. **Property 12: one source's refusal never removes another source's rows.** Every source outside the failing subset is inserted and read back, each failing source is listed with a reason code from `unknown-source`, `constraint` or `db-error`, and the exit code is 1 exactly when the subset is not empty. **Property 13: a refused source's printed reason never carries any part of the thrown error's message.** Add an example test for a city in the package that is missing from the `sources` table. Extend `tests/push.sql.property.test.ts` for **Property 14: every statement is the fixed insert-on-conflict-do-nothing or a select**, and that one insert is sent per source per table. Run and see them fail.
  - Step 2: in `src/push/push.ts` group rows by source and insert per source inside its own try/catch. Collect `RefusedSource` records and set the exit code to 1 when any exist. Keep the existing exit code otherwise.
  - Step 3: in `src/push/store.ts` add `reasonCodeOf(error)` with the fixed list. In `src/push/report.ts` add `refusedSources` to the stats and a `refused-sources` segment of `source=reason` pairs to the summary.
  - Step 4: update `tests/push.failure.property.test.ts` and `tests/helpers/pushDoubles.ts` as far as the new per-source flow needs.
  - **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9**
  - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 13.1, 13.2, 13.3, 13.6_

- [x] 14. Onboard script: lock file and open pull request check
  - Files: `scripts/onboard.sh`, `tests/onboard.lock.test.ts`, `tests/onboard.script.property.test.ts`
  - Step 1, test first: write `tests/onboard.lock.test.ts`. The script refuses to start a FIX_Run when `fix.lock` in the State_Folder is held. It makes the same pull request request as before for `crew/fix-<key>` and `crew/onboard-<key>` and refuses when either lists an open pull request, or when the request fails for any reason. Run and see it fail.
  - Step 2: in `scripts/onboard.sh` take the lock, run the Open_PR_Check and release the lock when the run ends or is confirmed not started. Reuse the request the script already makes.
  - Step 3: update `tests/onboard.script.property.test.ts` for the new refusal paths.
  - _Requirements: 4.7, 13.1, 13.2, 13.3_

- [x] 15. Gateway: one agent session at a time and job-ownership check
  - Files: `backend/autofix.py`, `backend/tests/test_autofix_gates_property.py`, `backend/tests/test_autofix_ownership.py`, `backend/tests/test_autofix_countdrop_property.py`, `backend/tests/autofix_fakes.py`, `backend/tests/fake_aiohttp.py`
  - Step 1, test first: write `test_autofix_gates_property.py`. **Property 6: a FIX_Run starts only when no Agent_Session is running, the Lock_File is free and the Open_PR_Check is clean.** An Open_PR_Check that errors counts the same as a dirty one. Write `test_autofix_ownership.py`. **Property 7: the job message is set only for the App's own exact job shape**, with each of the six checked fields (`project_path`, `agent_id`, `approval_mode`, `enabled`, `timeout_secs`, `persistent_session`) varied alone, and the message call happens only after the check accepts. Write `test_autofix_countdrop_property.py`. **Property 11: a flags map made only of count-drop records never gives `choose_key` a key.** This one pins today's behavior, so it passes before the change too. Run and see the first two fail.
  - Step 2: in `backend/autofix.py` add `_any_running(ctx)` over `ctx.cron.list_jobs()` for the App's own job and the owner's `aavi-watch-onboard-*` jobs. Add `open_pr_check(key)` returning clean, dirty or `None` on any failure. Check all three gates at the start of `run_round`, and return `"idle"` when any gate fails.
  - Step 3: extend `_is_ours` with `timeout_secs` and `persistent_session`, and run it before the message-setting `update_job_async` call as well as after.
  - Step 4: extend `autofix_fakes.py` and `fake_aiohttp.py` for the cron list and the pull request responses.
  - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.8, 4.9, 4.10, 6.7**
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.8, 4.9, 4.10, 6.7, 13.1, 13.2, 13.3_

- [x] 16. Push: differs report marks a later success
  - Files: `src/push/push.ts`, `src/push/store.ts`, `src/push/report.ts`, `tests/push.differs.property.test.ts`, `tests/push.differs.test.ts`, `tests/helpers/pushDoubles.ts`
  - Step 1, test first: update `tests/push.differs.property.test.ts`. **Property 18: the differs line carries the `later-ok` marker if and only if a later row with status ok exists for that source and day, the line holds only the source key, the day and the marker, and no statement other than the fixed insert-on-conflict-do-nothing or a read is issued.** Update `tests/push.differs.test.ts` with one example for each case. Run and see them fail.
  - Step 2: in `src/push/store.ts` add `laterSuccessExists(db, spec, key, afterTakenAt)`, a `SELECT` used only for rows that already differ.
  - Step 3: in `src/push/report.ts` give `differsLine` a third argument and print the `later-ok` marker. In `src/push/push.ts` call the new check only when `sameRow` is false.
  - **Validates: Requirements 10.1, 10.2, 10.3, 10.4**
  - _Requirements: 10.1, 10.2, 10.3, 10.4, 13.1, 13.2, 13.3, 13.6_

- [x] 17. Checkpoint: Gateway, census job and push behavior
  - Ensure all tests pass, ask the user if questions arise.

- [x] 18. Push summary line stays within 200 characters
  - Files: `src/push/report.ts`, `tests/push.summary.limit.property.test.ts`, `tests/push.output.property.test.ts`
  - Step 1, test first: write `tests/push.summary.limit.property.test.ts`. **Property 17: the summary line carries one skipped-bytes figure per file and is never longer than 200 characters, even with long refused-source lists and large counts, and the exit code is unchanged by the shortening.** Update `tests/push.output.property.test.ts` for the new tokens. Run and see the length test fail.
  - Step 2: in `src/push/report.ts` shorten the refused-source and skipped segments so the whole line fits in 200 characters, and keep one skipped token per file.
  - **Validates: Requirements 8.4, 14.1, 14.2**
  - _Requirements: 8.4, 14.1, 14.2, 13.1, 13.2, 13.3, 13.6_

- [x] 19. Operations README
  - Files: `ops/README.md`, `tests/ops.readme.test.ts`, `tests/push.docs.test.ts`
  - Step 1, test first: write `tests/ops.readme.test.ts`. The README names read access on `census.jsonl` and `fields.jsonl` only, the root-owned folder rule, the link refusal, the `later-ok` marker, the 8 MB Tail_Window with the skipped-bytes count, and the three reason codes `unknown-source`, `constraint` and `db-error`. Run and see it fail.
  - Step 2: update the census push section of `ops/README.md` to say each of these things in plain English, and adjust `tests/push.docs.test.ts` if an old sentence it checks has changed.
  - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 13.1, 13.2, 13.3_

- [x] 20. Failure output and privacy across the App
  - Files: `tests/output.limits.property.test.ts`, `backend/tests/test_refusal_output_property.py`, `src/run.ts`, `src/push/report.ts`
  - Step 1, test first: write `tests/output.limits.property.test.ts` and `backend/tests/test_refusal_output_property.py`. **Property 19: for any thrown error, including a message with a stack, a URL or a connection string, every failure line (`errorLine`, `failLine`, the Gateway's fixed-word logger) holds only a fixed kind word and no substring of the message of 4 or more characters.** Also check that the census Summary_Line is at most 200 characters and that no output holds an address, a coordinate, a raw city value or a connection string. Run it.
  - Step 2: this task changes `src/run.ts` or `src/push/report.ts` only if the test finds a fault. If it passes, those two files stay as they are.
  - **Validates: Requirements 14.1, 14.3, 14.4**
  - _Requirements: 14.1, 14.3, 14.4, 13.1, 13.6_

- [x] 21. Final rebuild of dist
  - Files: `dist/census.mjs`, `dist/census-push.mjs`, `dist/sources.json`, `tests/build.test.ts`
  - Step 1, test first: extend `tests/build.test.ts` so the stale-build check also covers `dist/census-push.mjs` and checks that `dist/sources.json` exists, matches the registry, and that `dist/census.mjs` imports only `node:` built-ins. Run it and see it fail against the interim bundle from task 1.
  - Step 2: run `npm run build` once, after every `src/` change above is in place. Do not edit the bundles by hand. Keep the bundles in the same change as the 0.5.0 version.
  - _Requirements: 1.5, 1.7, 3.4, 12.2, 13.1, 13.2, 13.3_

- [x] 22. Final checkpoint: whole suite
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Requirements 1 to 11 each have at least one test: 1 (task 1), 2 (tasks 2, 6, 10, 11), 3 (tasks 2, 3, 10), 4 (tasks 14, 15), 5 (task 7), 6 (tasks 11, 12, 15), 7 (task 13), 8 (tasks 8, 18), 9 (task 5), 10 (task 16), 11 (task 19).
- The two named tests of Requirement 13 are in task 10.
- Property 11 pins today's behavior and passes before the change. Every other fix test must fail first.
- Files shared across waves, and the order they are written in: `package.json` and `package-lock.json` (tasks 1, 4), `scripts/build.mjs` (tasks 1, 3), `scripts/onboard.sh` (tasks 6, 14), `src/run.ts` (tasks 7, 12, 20), `src/flags.ts` (task 12), `backend/autofix.py` (tasks 10, 15), `backend/routes.py` (task 11), `src/push/push.ts` and `src/push/store.ts` (tasks 8, 13, 16), `src/push/report.ts` (tasks 8, 13, 16, 18, 20), `ops/README.md` (task 19), `app.json` and `tests/manifest.test.ts` (task 4), `dist/census.mjs` (tasks 1, 21), `dist/sources.json` (task 21).
- The dashboard feed is `GET /flags` in `backend/routes.py`. `dist/index.mjs` is not in this repository, so task 11 checks that the feed passes the count-drop record through unchanged.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2", "3", "4", "5", "6", "7", "8"] },
    { "id": 2, "tasks": ["9"] },
    { "id": 3, "tasks": ["10", "11", "12", "13", "14"] },
    { "id": 4, "tasks": ["15", "16"] },
    { "id": 5, "tasks": ["17"] },
    { "id": 6, "tasks": ["18", "19"] },
    { "id": 7, "tasks": ["20"] },
    { "id": 8, "tasks": ["21"] },
    { "id": 9, "tasks": ["22"] }
  ]
}
```
