# Implementation Plan: Automatic fix starts (crew-autofix)

## Overview

The plan adds `backend/autofix.py`, wires it into the manifest, adds the `no-change` exit to the skill, and proves the loop with Python tests that use a fake context, a fake clock, and a fake sleep. The version becomes 0.3.0.

Language: Python standard library and `aiohttp` only for `backend/`, with `unittest` for its tests. TypeScript strict and vitest for the two existing test files that change. Every task and every test is required.

Every task has a `Files:` line naming every file it writes. Tasks are grouped in waves. No two tasks in the same wave write the same file, and a task depends only on earlier waves. Tasks inside one wave can run in any order or together. `backend/autofix.py` is written in two steps, one in wave 1 and one in wave 2, so the two edits never overlap.

| Wave | Tasks | Files written |
| --- | --- | --- |
| 1 | 1.1, 1.2, 1.3, 1.4 | `backend/tests/autofix_fakes.py`, `backend/autofix.py`, `skills/onboard-city/SKILL.md`, `app.json` |
| 2 | 2.1, 2.2, 2.3 | `backend/autofix.py`, `tests/agent.files.test.ts`, `tests/manifest.test.ts` |
| 3 | 3.1, 3.2, 3.3 | `backend/tests/test_autofix.py`, `backend/tests/test_autofix_property.py`, `README.md` |
| 4 | 4.1 | none |

Done means, for the whole plan: `npm test` passes, `npm run test:py` passes, and `npm run build` succeeds. No task runs git. The version 0.2.0 appears only in `app.json` and `tests/manifest.test.ts`, and both change in this plan.

## Tasks

- [x] 1. Wave 1: independent files
  - Files: none
  - [x] 1.1 Write the test doubles
    - Files: `backend/tests/autofix_fakes.py`
    - Write `FakeCron`, `FakeClock`, `FakeSleep`, `FakeLogger`, `make_ctx`, and the small file-writing helpers described in the design's Testing Strategy.
    - `FakeCron.update_job_async` must raise `ValueError` for `enabled` or `user_paused`. `FakeCron.add_job_async` must store the job with `project_path` unset. `FakeCron.run_job_async` must record the job's message at call time and take its answers from a script.
    - `FakeSleep` must wait on a future that the test releases, and must use no real time.
    - Use only the standard library. Name the file so `unittest discover` does not load it as a test module.
    - Done when `python -c "import backend.tests.autofix_fakes"` runs from the repository root without error.
    - _Requirements: 11.1_

  - [x] 1.2 Write the selection and Round logic in `backend/autofix.py`
    - Files: `backend/autofix.py`
    - Write the constants, `_utc_now`, `CLOCK`, `SLEEP`, `_task`, `_log`, `_path`, the bounded JSON and tail readers, `find_job`, `summarize_runs`, `choose_key`, the ledger writer (temp file then `os.replace`), the Runs_Log appender (compact JSON, field order `at`, `key`, `kind`, `by`), and `run_round` as described in the design.
    - `choose_key` must use `KEY_PATTERN.fullmatch`, sort by `(since, key)`, and have no side effects.
    - `run_round` must read the clock value it is given and never read the real clock. It must call `update_job_async` and `run_job_async` only after a key is chosen. It must keep the `memory` overlay and log `record-failed` on a write error.
    - Import only the standard library. Do not import `aiohttp`.
    - Leave `ensure_job`, `_loop`, `on_startup`, and `on_shutdown` for task 2.1.
    - Done when `python -c "import backend.autofix"` runs without error and `choose_key` returns the key with the oldest `since` for a small hand-made input.
    - _Requirements: 1.5, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 6.1, 6.2, 6.3, 6.4, 6.5, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 9.1, 9.2, 9.3, 9.4_

  - [x] 1.3 Add the `no-change` exit to the skill
    - Files: `skills/onboard-city/SKILL.md`
    - Add step 1a for `FIX` only, before the branch step, as worded in the design. Add `no-change` to the failure words listed in step 8.
    - Do not change the key rule, the front matter, or either of the two sentences about key text in file names.
    - Follow the workspace writing rules: no em-dashes, plain sentences.
    - Done when the file reads correctly and step 1a comes before the step that makes the branch.
    - _Requirements: 10.1, 10.2, 10.3, 10.4_

  - [x] 1.4 Update the manifest
    - Files: `app.json`
    - Set `version` to `0.3.0`. Set `backend.hooks` to `routes` `backend.routes:register_routes`, `on_startup` `backend.autofix:on_startup`, and `on_shutdown` `backend.autofix:on_shutdown`. Change nothing else.
    - Done when the file parses as JSON and `version` reads `0.3.0`.
    - _Requirements: 1.1, 1.2, 1.3_

- [x] 2. Wave 2: startup, loop, and tests of the existing TypeScript files
  - Files: none
  - [x] 2.1 Add job setup, the loop, and the hooks to `backend/autofix.py`
    - Files: `backend/autofix.py`
    - Write `ensure_job` (find by the two exact names, create once with the exact arguments, find again for the id with the returned value as fallback, then `update_job_async(id, project_path=...)` on every startup), `_loop`, `on_startup`, and `on_shutdown` as described in the design.
    - `on_startup` must catch `Exception` from `ensure_job`, log `setup-failed`, and still start the task. It must check `_task` and call `create_task` with no `await` between them.
    - `_loop` must run a Round first, then sleep, must catch `Exception` and log `round-failed`, and must let `asyncio.CancelledError` pass.
    - `on_shutdown` must cancel, wait, clear `_task`, and return quietly when there is no task.
    - Call only the `*_async` mutators. Never pass `enabled` or `user_paused`.
    - Done when `python -c "import backend.autofix"` runs and `backend.autofix.on_startup` and `on_shutdown` are coroutine functions.
    - _Requirements: 1.5, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 8.1, 8.2, 8.3, 8.4_

  - [x] 2.2 Extend the agent file test for the skill
    - Files: `tests/agent.files.test.ts`
    - Add one test that the skill text contains `no-change` and the early-exit wording, and that the `FIX` early-exit step appears before the line that names the branch step. Keep every existing assertion.
    - Run `npx vitest run tests/agent.files.test.ts`. Done when it passes.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 11.13_

  - [x] 2.3 Update the manifest test
    - Files: `tests/manifest.test.ts`
    - Change the expected `version` to `0.3.0` and the expected `backend` object to the three-hook object. Keep the top-level field list and every other assertion.
    - Run `npx vitest run tests/manifest.test.ts`. Done when it passes.
    - _Requirements: 1.1, 1.2, 1.4, 11.13_

- [x] 3. Wave 3: Python tests and documentation
  - Files: none
  - [x] 3.1 Write the example tests
    - Files: `backend/tests/test_autofix.py`
    - Cover Requirement 11 criteria 2 to 11: one job across two startups with the exact `add_job_async` arguments; `project_path` set by update; the job never enabled and no `enabled` or `user_paused` argument ever passed; the two accepted names and the rejected names; the message set before each run; the per-key, per-fingerprint, and per-day caps, with owner lines filling part of the day cap; keys failing the pattern (including a trailing newline) and keys absent from the sources ignored; a False retried next Round with no record; a raising fake that does not stop the loop and logs only a fixed word; `on_shutdown` cancelling; one task after two startups; a new task after shutdown; damaged inputs giving no start; the appended Runs_Log line matching `"at":"<day>` and parsing back to the four fields.
    - Drive Rounds directly with `run_round` and the loop through `on_startup` with `autofix.CLOCK` and `autofix.SLEEP` replaced. Reset `autofix._task` and shut down in cleanup.
    - Use only `unittest`, no network, and no real sleep.
    - Run `python -m unittest backend.tests.test_autofix`. Done when it passes.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 3.1, 3.2, 3.4, 3.6, 4.2, 4.3, 4.5, 4.8, 5.1, 5.4, 5.5, 5.6, 6.4, 7.1, 7.2, 7.4, 7.7, 8.1, 8.2, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 11.10, 11.11_

  - [x] 3.2 Write the property tests
    - Files: `backend/tests/test_autofix_property.py`
    - Use a seeded `random.Random`, `DRAWS = 120`, and print the seed on failure, as `test_routes.py` does. Each draw builds a Sources_List, a flag file with invalid and unlisted keys mixed in, a ledger, and Owner_Run lines, then runs several Rounds over one to three days.
    - Write one test method per property, all in this one file:
      - **Property 1: At most three starts in any UTC day.** Validates: Requirements 6.1, 6.2, 6.4, 6.5, 7.5.
      - **Property 2: A fingerprint is never started twice for the same key.** Generate `newHash` values that never return to an earlier value for a key. Validates: Requirements 5.4, 7.3.
      - **Property 3: Only valid, listed keys are started.** Validates: Requirements 5.1, 7.6, 9.3.
      - **Property 4: One start per Round, oldest flag first.** Validates: Requirements 5.3, 7.1, 7.5.
      - **Property 5: The module never writes the flags or the sources.** Validates: Requirements 9.1, 9.4.
    - Run `python -m unittest backend.tests.test_autofix_property`. Done when it passes with at least 100 generated cases per property.
    - _Requirements: 11.12_

  - [x] 3.3 Document the feature in the README
    - Files: `README.md`
    - Add a short section, "Automatic fixes", in plain English: what starts the agent, the three limits (one start per city per new fingerprint, one per city per day, three runs per day including the owner's), that the flag stays until the owner clears it, that the job stays disabled, and that a gateway restart is needed after a hook code change.
    - Follow the workspace writing rules. State the version 0.3.0 only if the README already names a version, which it does not today.
    - Done when the section reads correctly.
    - _Requirements: 3.3, 6.4, 9.1_

- [x] 4. Wave 4: checkpoint
  - Files: none
  - [x] 4.1 Run both test commands and the build
    - Files: none
    - Run `npm run test:py`, `npm test`, and `npm run build`. Report the pass and fail counts from each and name any failing test. Do not mark a command as passed if it exits non-zero.
    - Confirm that `dist/census.mjs` is unchanged by the build, since no `src/` file changed.
    - Confirm no file in the repository other than `app.json` and `tests/manifest.test.ts` held the text `0.2.0` as the App version.
    - Run no git command. Do not deploy. State plainly that the first real run happens on the server after a gateway restart.
    - _Requirements: 11.13_

## Notes

- Every task is required. No task carries an optional marker.
- Task 1.2 and task 2.1 both write `backend/autofix.py`, so they sit in different waves. Task 2.1 must add to the file and leave task 1.2's code unchanged.
- Test helpers hold fixtures only. No fixture holds an address.
- The fake `FakeCron` follows Crew 0.13.1's documented behavior. Whether `add_job_async` returns the job, its id, or nothing is not documented, so `ensure_job` finds the id by listing and uses the returned value only as a fallback.
- The ledger remembers only the latest `newHash` per key. Property 2 therefore generates fingerprints that never return to an earlier value for a key.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3", "1.4"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3"] },
    { "id": 2, "tasks": ["3.1", "3.2", "3.3"] },
    { "id": 3, "tasks": ["4.1"] }
  ]
}
```
