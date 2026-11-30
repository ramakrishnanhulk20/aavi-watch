# Implementation Plan: Aavi Watch complete (crew-app-complete)

## Overview

The plan re-vendors the package first (0.9.0, from a fresh temporary clone), since every later task depends on what it exports. It then widens the census to cover the whole Registry and to write `data/sources.json`, adds the field fingerprint, builds the dashboard backend and UI, writes the onboarding agent's supporting tooling and the owner's start script, and finishes with the `ops/` scripts that mint and use the GitHub pass.

The plan has one re-vendor. Task 1 takes `@aavi/sources` 0.9.0 from a fresh temporary clone of `main` made outside both repositories, never from `../aavi`. That version exports `queryFieldList`, and the census calls it directly through `deps.queryFieldList`. A failed or thrown field list call gives the fixed Failure_Line `field-list-failed` for that source, sets no flag, clears no flag, and never stops the Census_Line or the other sources. No later task replaces the tarball, and `dist/census.mjs` is rebuilt in tasks 1.1 and 3.5 only.

The agent file format, the backend hook shapes, and `ctx.cron.list_jobs()` being synchronous are confirmed facts from Crew 0.13.1's own docs and source, so no task confirms them. The `@builtin` tool grant is checked on the server at install, which is not a task.

Language: TypeScript strict, ES modules, Node 22, for everything under `src/`, `tests/`, and `ui/`. Python standard library and `aiohttp` only for `backend/`, with `unittest` for its tests. Shell or Node for `ops/` and `scripts/`, matching the design's own choice per file. Every task and every test is required.

Every task has a `Files:` line naming every file it writes. No two tasks in the same wave write the same file. A test task runs after the source files it tests and ends by running its own test file; it is done only when that file passes. `npm test` and `npm run test:py` run at the checkpoints.

Done means, for the whole plan: `npm test` passes, `npm run test:py` passes, and `npm run build` succeeds.

## Tasks

- [x] 1. Re-vendor the package early
  - Files: none
  - [x] 1.1 Pack `@aavi/sources` 0.9.0 from a fresh temporary clone and replace the vendored tarball
    - Files: `vendor/aavi-sources-0.9.0.tgz`, `vendor/aavi-sources-0.1.0.tgz` (removed), `package.json`, `package-lock.json`, `dist/census.mjs`
    - Make a fresh clone of `https://github.com/ramakrishnanhulk20/aavi`, branch `main`, in a new temporary folder outside both repositories (outside `aavi-watch` and `aavi`). Never pack from `../aavi`, because another build is changing that folder.
    - Before packing, read `packages/sources/package.json` in the clone. Its version must read `0.9.0`. If it does not, stop and report the version found. Do not pack.
    - Run `npm ci` and the package's own pack command in the clone's `packages/sources`, producing `aavi-sources-0.9.0.tgz`.
    - Copy the tarball into `vendor/`, update `package.json`'s `@aavi/sources` dependency to the new tarball's exact file path, remove the old tarball file, run `npm install` to refresh the lockfile, and run `npm run build` to refresh the committed `dist/census.mjs`.
    - After the tarball is copied into `vendor/`, delete the temporary clone folder, whether or not the later steps succeed.
    - Read the vendored package's exports and its `SourceSpec` type. Confirm that `queryFieldList` is exported. If it is not, stop and report. Record its exact signature `queryFieldList(spec, deps)`, its outcome shape (`{ kind: 'fields', fields: [{ name, type }] }` or a failed outcome), and the exact property names of a spec's name and publisher page. Later tasks use those names.
    - Done when `npm run build` succeeds, `queryFieldList` is confirmed exported, and `vendor/` holds exactly one tarball.
    - Note: the sub-agent declined to clone an outside URL, so the owner packed 0.9.0 from main commit 6a6f77f and placed it in `vendor/` with SHA-256 fd12577fcbdbe5535f1bdd13932f0a37e6e462c77114c4fa43af81d6bf887146, and the version and export checks still ran here.
    - _Requirements: 11.1, 11.2, 11.3, 11.4_

- [x] 2. Extend the test doubles
  - Files: none
  - [x] 2.1 Add the new doubles to the shared helper
    - Files: `tests/helpers/doubles.ts`
    - Add `makeFakeRegistry`, `makeFieldListDouble` (a fake `queryFieldList` with a scripted outcome per key: fields, failed, or thrown), and `makeFakeDataDir` as described in the design. Keep every existing export so the 0.1.0 tests still compile until task 3.12 moves them.
    - Done when `npx tsc --noEmit` reports no error in `tests/helpers/doubles.ts`.
    - _Requirements: 12.1_

- [x] 3. Widen the census to cover the whole Registry
  - Files: none
  - [x] 3.1 Write `src/fields.ts`: `fingerprint`, `diffFields`, and `fieldLine`
    - Files: `src/fields.ts`
    - `fingerprint` sorts `{name, type}` pairs by name before hashing with `node:crypto`'s `createHash('sha256')`.
    - `diffFields` compares two field lists by name, reporting `added`, `removed`, and `changedTypes` (a name in both lists with a different type is `changedTypes` only, not both added and removed).
    - `fieldLine(key, spec, deps)` calls `deps.queryFieldList(spec)` inside a `try`. On a `{ kind: 'fields', fields }` outcome it returns `{ source: key, takenAt, fields, hash }`. On a failed outcome or a thrown error it returns the Failure_Line `{ source: key, takenAt, failure: 'field-list-failed' }`. It never throws and never touches flags.
    - Done when `npx tsc --noEmit` reports no error in `src/fields.ts`.
    - _Requirements: 3.1, 3.3, 11.5_

  - [x] 3.2 Write `src/flags.ts`: `readFlags`, `setFlag`, `clearFlag`
    - Files: `src/flags.ts`
    - All three operate on `data/flags.json` through the `Files` seam with a whole-file read-modify-write.
    - Done when `npx tsc --noEmit` reports no error in `src/flags.ts`.
    - _Requirements: 3.4, 3.5_

  - [x] 3.3 Write `src/sourcesList.ts`: `buildSourcesList` and `writeSourcesList`
    - Files: `src/sourcesList.ts`
    - `buildSourcesList(registry)` returns one `{ key, name, publisherPage }` entry per Registry key, in Registry order, using the property names recorded in task 1.1.
    - `writeSourcesList(files, path, entries, out)` writes `{ "sources": [...] }` as JSON through the `Files` seam. On a write failure it prints one fixed line and returns `false`.
    - Done when `npx tsc --noEmit` reports no error in `src/sourcesList.ts`.
    - _Requirements: 2.2, 2.7_

  - [x] 3.4 Change `src/run.ts`: take `registry`, write the Sources_List, loop the keys
    - Files: `src/run.ts`
    - Replace the `Sources` shape with separate `registry: ReadonlyMap<string, SourceSpec>` and `census(spec, censusDeps?)` fields on `Deps`, and add `queryFieldList(spec, fieldDeps?)`, which tests replace with a fake.
    - Add `registryOrder(registry)` returning `[...registry.keys()]`.
    - Write `data/sources.json` before the first census attempt. A failed write prints its fixed line, makes the exit code non-zero, and does not stop the loop.
    - Wrap each key's census attempt, line-write, field line, flag check, and summary print in its own `try`, so a thrown error for one key becomes that key's Failure_Line and the loop continues.
    - Call `fieldLine` per key, append its result to `data/fields.jsonl`, and when the new hash differs from the last successful hash for that key, call `setFlag` and print `field-change: <key>`. A `field-list-failed` Failure_Line is appended as is, sets no flag, clears no flag, and does not change the last successful hash.
    - Widen `errorLine` and the failure-kind list to also recognize `too-many-groups`.
    - Keep `formatSummary`, `realFiles`, `appFolderFromUrl`, and the existing write-and-roll-back sequence, now called once per key.
    - Done when `npx tsc --noEmit` reports no error in `src/run.ts`. Errors in `tests/run.*.test.ts` remain until task 3.12 and in `src/census.ts` until task 3.5.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 3.1, 3.2, 3.3, 3.4, 3.5_

  - [x] 3.5 Update `src/census.ts` to build the registry, pass `queryFieldList`, and rebuild the bundle
    - Files: `src/census.ts`, `dist/census.mjs`
    - Import the vendored package as a namespace (`import * as sources from '@aavi/sources'`). Pass `sources.specs` as `deps.registry` and `sources.queryFieldList` as `deps.queryFieldList`. No wrapper and no check for a missing function.
    - Run `npm run build` to refresh the committed `dist/census.mjs`.
    - Done when `npm run build` succeeds and `npx tsc --noEmit` reports no error in `src/census.ts`.
    - _Requirements: 2.1, 3.1, 11.5_

  - [x] 3.6 Write `tests/fields.fingerprint.property.test.ts`
    - Files: `tests/fields.fingerprint.property.test.ts`
    - **Property 2: The fingerprint is order-independent and changes exactly when the field set or a type changes**
    - At least 100 runs: pairs of field lists built from the same set in different orders (equal fingerprints) and pairs with one field added, removed, or retyped (different fingerprints).
    - Example tests with a fake `queryFieldList` passed through `deps`: a `fields` outcome gives a Field_Line holding the sorted fields and their hash; a failed outcome and a thrown error each give the Failure_Line `field-list-failed` for every generated key, with no network call.
    - Run `npx vitest run tests/fields.fingerprint.property.test.ts`. Done when it passes.
    - **Validates: Requirements 3.1, 3.3, 3.4, 12.3, 12.14**

  - [x] 3.7 Write `tests/flags.property.test.ts`
    - Files: `tests/flags.property.test.ts`
    - **Property 3: A flag is written exactly when the fingerprint changes, and clears only on an explicit action**
    - At least 100 runs over generated sequences of fingerprints for one key across several simulated runs, interleaved with generated `clearFlag` calls at random points in the sequence, and with generated runs whose fake `queryFieldList` fails or throws. A failed run must neither set nor clear the flag and must leave the last successful fingerprint as the one later runs compare against.
    - Run `npx vitest run tests/flags.property.test.ts`. Done when it passes.
    - **Validates: Requirements 3.3, 3.4, 3.5, 12.3, 12.14**

  - [x] 3.8 Write `tests/sourcesList.property.test.ts`
    - Files: `tests/sourcesList.property.test.ts`
    - **Property 11: The Sources_List lists the Registry's keys in order and round-trips**
    - At least 100 runs over generated Registries of 1 to 12 entries with generated names and publisher pages. Check order, content, parse-after-write equality, and write-parse-write byte equality.
    - Run `npx vitest run tests/sourcesList.property.test.ts`. Done when it passes.
    - **Validates: Requirements 2.2, 12.13**

  - [x] 3.9 Write `tests/run.registry.property.test.ts`
    - Files: `tests/run.registry.property.test.ts`
    - **Property 1: The census covers the whole Registry in order, and one failure never stops the rest**
    - At least 100 runs, generated Registries of 1 to 12 keys with a scripted per-key success/failure outcome for the census and a scripted per-key outcome (fields, failed, or thrown) for a fake `queryFieldList`. Also check that `data/sources.json` is written before the first census line, and that a field list failure never removes or changes any key's Census_Line.
    - Run `npx vitest run tests/run.registry.property.test.ts`. Done when it passes.
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 12.2**

  - [x] 3.10 Write `tests/census.examples.test.ts`
    - Files: `tests/census.examples.test.ts`
    - Example tests: the vendored registry (ten sources: the nine original cities detroit, denver, philadelphia, dallas, stlouis, dc, akron, nys, pittsburgh first, then norfolk; matching the current registry's own keys and order, taken from the vendored package, not typed by hand) runs end to end against the Fake_Transport pattern from `tests/helpers/doubles.ts` and a fake `queryFieldList` passed through `deps`; each recognized `CensusError` kind, including `too-many-groups`, prints its exact line; the exit code is 0 only when the Sources_List was written and every key produced a Census_Line; a failed Sources_List write prints its fixed line, still runs the census, and exits non-zero; a fake `queryFieldList` that returns a failed outcome or throws gives a `field-list-failed` Failure_Line for that key, still gives that key's Census_Line, and continues to the next key.
    - Run `npx vitest run tests/census.examples.test.ts`. Done when it passes.
    - _Requirements: 2.2, 2.4, 2.5, 2.6, 2.7, 3.3, 12.14_

  - [x] 3.11 Not needed: the field-list seam test is removed because the seam no longer exists
    - Files: none
    - Nothing to do. The fake `queryFieldList` cases are covered in tasks 3.6, 3.7, 3.9, and 3.10.

  - [x] 3.12 Move the 0.1.0 run tests to the new `Deps` shape
    - Files: `tests/run.examples.test.ts`, `tests/run.failure.property.test.ts`, `tests/run.success.property.test.ts`, `tests/run.write.property.test.ts`
    - Change only how each test builds `deps` (a one-key registry plus `census`, instead of the old `Sources` object). Keep every assertion and every run count at its existing value or higher. `tests/summary.property.test.ts` is not written, because `formatSummary` keeps its signature.
    - Run `npx vitest run tests/run.examples.test.ts tests/run.failure.property.test.ts tests/run.success.property.test.ts tests/run.write.property.test.ts`. Done when all four pass.
    - _Requirements: 12.11_

- [x] 4. Manifest and timeout changes
  - Files: none
  - [x] 4.1 Update `app.json` to version 0.2.0
    - Files: `app.json`
    - `version` `0.2.0`, `minKiroCrewVersion` `0.13.1`.
    - `permissions`: `cron` true, `storage` true, `network` true, `api: ["/api/apps/aavi-watch"]`.
    - `agents: ["agents/onboarder.json"]`, `skills: ["skills/onboard-city"]`.
    - `ui` block pointing at `dist/index.mjs` with one page, route `/apps/aavi-watch`, label `Aavi Watch`.
    - `backend.hooks.routes` set to `backend.routes:register_routes`.
    - `daily-census` cron entry: `timeout` `900`, `timeout_secs` `905`, `silent` `false`; keep its other 0.1.0 fields unchanged.
    - No credential anywhere in this file.
    - Done when the file parses as JSON and holds the values above.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 4.1_

  - [x] 4.2 Update `tests/manifest.test.ts` for the new values
    - Files: `tests/manifest.test.ts`
    - Replace the 0.1.0-specific exact-value assertions with the 0.2.0 values; keep the exact-version dependency check and the repository-file checks (`.gitignore`, `.gitattributes`, `LICENSE`) that still apply unchanged.
    - Run `npx vitest run tests/manifest.test.ts`. Done when it passes.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7_

- [x] 5. Dashboard backend routes
  - Files: none
  - [x] 5.1 Write `backend/routes.py` and `backend/__init__.py`
    - Files: `backend/__init__.py`, `backend/routes.py`
    - `register_routes(ctx)` returns six `Route` objects (a frozen dataclass with `method`, `path` and `handler`, never dicts) with paths `/summary`, `/flags`, `/runs`, `/job`, `/resume` and `/clear-flag`. Each handler is `async def handler(request, ctx)` and returns `aiohttp.web.json_response(obj, status=...)`.
    - `get_summary`, `get_flags`, `get_runs`, `get_job` are read-only, through `ctx.data_dir` and `ctx.cron.list_jobs()` (synchronous). `get_summary` builds its answer from `sources.json`, and returns an empty source list when that file is missing or unparseable.
    - A job field helper reads `id`, `name`, `last_status`, `last_error`, `auto_paused`, and `consecutive_failures` by attribute and falls back to dict access.
    - `post_resume` checks the body is empty or `{}`, finds the job named `aavi-watch/daily-census` (the name Crew stores), and calls `await ctx.cron.set_enabled_async(job_id, True)`.
    - `post_clear_flag` checks the body is exactly `{"key": <string>}`, checks the key with `re.fullmatch` against `[a-z][a-z0-9]{0,31}` (never `re.match` with a `$`, which lets a trailing newline through), reads `sources.json` from `ctx.data_dir`, and clears the flag only when the key is listed there. No key list exists anywhere in this file.
    - Every handler reads only files under `ctx.data_dir` using the fixed file names from the design; no handler builds a file path from request input.
    - Done when `python3 -m py_compile backend/routes.py` (or `python`) succeeds. The route tests in task 5.4 prove behavior.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11_

  - [x] 5.2 Write the Python test runner and the `test:py` script
    - Files: `scripts/test-py.mjs`, `package.json`
    - `scripts/test-py.mjs` runs `python3 -m unittest discover -s backend/tests -t .`, falls back to `python` when `python3` is not found, and passes the child's exit code through.
    - Add `"test:py": "node scripts/test-py.mjs"` to `package.json`'s scripts. Change nothing else in `package.json`.
    - Done when `npm run test:py` starts the runner and reports either tests run or "no tests found" without a launch error. Task 5.4 makes it pass for real.
    - _Requirements: 12.12_

  - [x] 5.3 Write the Python test support files and the fixture Sources_List
    - Files: `backend/tests/__init__.py`, `backend/tests/fake_aiohttp.py`, `backend/tests/fixtures/sources.json`
    - `fake_aiohttp.py` builds a stand-in module with `web.json_response(obj, status=200)` returning a small object that holds `body` and `status`, and a function that installs it in `sys.modules` under `aiohttp` and `aiohttp.web`.
    - `fixtures/sources.json` holds a Sources_List of three made-up entries in the shape `{ "sources": [{ "key", "name", "publisherPage" }] }`. These are fixture entries for tests only; no route or UI code reads this file.
    - Done when `python3 -c "import backend.tests.fake_aiohttp"` (or `python`) runs from the repository root without error.
    - _Requirements: 12.4, 12.12_

  - [x] 5.4 Write `backend/tests/test_routes.py`
    - Files: `backend/tests/test_routes.py`
    - **Property 4: Dashboard routes reject any body that is not the exact expected shape, fails the key pattern `^[a-z][a-z0-9]{0,31}$` as a whole string, or names a key not in the Sources_List**
    - Use `unittest` only. Install the fake `aiohttp` before importing `backend.routes`. Each test copies the fixture `sources.json` into a temporary data folder.
    - Draw at least 100 generated bodies per route from `random.Random` with a fixed seed: extra fields, wrong types, missing fields, non-object values, and keys that fail the Key_Pattern `^[a-z][a-z0-9]{0,31}$` (a lowercase letter first, then lowercase letters and digits, at most 32 characters, no hyphen), matched against the whole string, and well-formed keys that are absent from the fixture. The generated bad keys include a key with a hyphen, a key with a leading digit, a key with an uppercase letter, a 33-character key, an empty key, and a key with a trailing newline. The fixture also lists good keys of length 1 and of length 32, and each is accepted. Assert no file changes and a rejection status for every bad body.
    - Example tests: the response shape of each of the six routes; `set_enabled_async` called once with the job id and `True` on a valid `resume`; a job given as an object and as a dict both work; a missing or unparseable `sources.json` gives an empty `summary` source list and rejects every `clear-flag`.
    - Run `npm run test:py`. Done when it passes.
    - **Validates: Requirements 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.10, 6.11, 12.4, 12.12**

- [x] 6. Dashboard UI
  - Files: none
  - [x] 6.1 Set up `ui/package.json` and `ui/vite.config.ts`
    - Files: `ui/package.json`, `ui/vite.config.ts`, `ui/package-lock.json`
    - Vite library build, ES format, externals exactly: `react`, `react-dom`, `react/jsx-runtime`, `@kirocrew/app-sdk`, `@kirocrew/app-sdk/ui`, `lucide-react`. None of these installed as a real dependency.
    - `ui/package.json` holds a `build` script. Run `npm install --prefix ui` to write `ui/package-lock.json`.
    - Done when `npm install --prefix ui` succeeds.
    - _Requirements: 5.1_

  - [x] 6.2 Write `ui/src/rules.ts`: `isStale` and `isPaused`
    - Files: `ui/src/rules.ts`
    - Pure functions per the design's exact signatures.
    - Done when `npx tsc --noEmit` reports no error in `ui/src/rules.ts`.
    - _Requirements: 5.4, 5.5_

  - [x] 6.3 Write `tests/ui.rules.property.test.ts`
    - Files: `tests/ui.rules.property.test.ts`
    - **Property 5: The staleness and paused banners trigger exactly at their stated conditions**
    - At least 100 runs, including the exact 36-hour boundary as a targeted example case alongside the generated cases.
    - Run `npx vitest run tests/ui.rules.property.test.ts`. Done when it passes.
    - **Validates: Requirements 5.4, 5.5, 12.5**

  - [x] 6.4 Write the page and its presentational files
    - Files: `ui/src/index.tsx`, `ui/src/SourceTable.tsx`, `ui/src/Banners.tsx`, `ui/src/FlagList.tsx`, `ui/src/RunList.tsx`
    - The source table (name linked to the publisher page, state, date, counts by class, unknown share, trend), the staleness and paused banners with their controls, the flags list with Clear, and the agent runs list with pull request links.
    - Every source, name, and link comes from the `summary` response. No source key and no key list appears in any UI file. No address, row, or raw record field is ever read from an API response into a rendered value; the page only destructures the fields the design's response shapes name.
    - Done when `npx tsc --noEmit` reports no error in these files.
    - _Requirements: 5.2, 5.3, 5.6, 5.7, 5.8, 5.9_

  - [x] 6.5 Build and commit `ui/dist/index.mjs`
    - Files: `ui/dist/index.mjs`
    - Run `npm run build --prefix ui`. Confirm the output imports only the stated externals.
    - Done when the build succeeds and the bundle exists.
    - _Requirements: 5.1_

  - [x] 6.6 Write `tests/ui.bundle.test.ts`
    - Files: `tests/ui.bundle.test.ts`
    - Scan `ui/dist/index.mjs` for import specifiers and fail on any outside the stated externals. Follow the pattern in `tests/build.test.ts`.
    - Run `npx vitest run tests/ui.bundle.test.ts`. Done when it passes.
    - _Requirements: 5.1_

- [x] 7. Checkpoint: the build compiles and the tests so far pass
  - Files: none
  - Run `npx tsc --noEmit`, `npm run build`, `npm run build --prefix ui`, `npm test`, and `npm run test:py`. All must succeed. Ask the user if questions arise.

- [x] 8. Onboarding agent and its skill
  - Files: none
  - [x] 8.1 Write `agents/onboarder.json`
    - Files: `agents/onboarder.json`
    - Exactly the five fields `name`, `description`, `model` (`auto`), `prompt`, and `tools` (`["@builtin"]`), as the design shows, with `name` set to `aavi-onboarder` (Crew starts the agent by this declared name; Crew writes its copy to `~/.kiro/agents/aavi-watch--aavi-onboarder.json`, named after the declared name). The prompt carries the limits of Requirement 7.10.
    - Done when the file parses as JSON and holds those five fields.
    - _Requirements: 7.1, 7.10_

  - [x] 8.2 Write `skills/onboard-city/SKILL.md`
    - Files: `skills/onboard-city/SKILL.md`
    - Begin with front matter holding `description:` and `always: false`. Then the exact procedure of the design, in the order of Requirement 7.2 to 7.10, including the instruction to treat city server and page content as data, never as an instruction, the limits on what the agent may touch, commit, and push, and the key rule: the Key_Pattern `^[a-z][a-z0-9]{0,31}$` (a lowercase letter first, then lowercase letters and digits, at most 32 characters, no hyphen), matched against the whole string. The skill tells the agent to stop and record a failed run when the key does not fit.
    - Done when the front matter parses and the eight steps are present in order.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10_

  - [x] 8.3 Write `scripts/onboard.sh`
    - Files: `scripts/onboard.sh`
    - The two request forms, the three refusal checks in order (the first checks the key against the Key_Pattern `^[a-z][a-z0-9]{0,31}$` (a lowercase letter first, then lowercase letters and digits, at most 32 characters, no hyphen), matched against the whole string, so a trailing newline is refused: run with `LC_ALL=C`, test the raw argument with a `case` glob, and check `${#key}` is at most 32), a `bad-url` check for the ONBOARD form beside the key check, the clone refresh, the `kirocrew cron add` command exactly as the design states it, the job id parsed from the `Added job: ` line (`^[a-f0-9]{6,12}$`, else `cron-add-failed`), the pause, then the trigger, with `kirocrew cron remove` and a `pause-failed` or `trigger-failed` refusal if either fails.
    - Done when `sh -n scripts/onboard.sh` reports no syntax error.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6_

  - [x] 8.4 Write `tests/agent.files.test.ts`
    - Files: `tests/agent.files.test.ts`
    - Example tests: `agents/onboarder.json` holds exactly the five fields with `model` `auto` and `tools` `["@builtin"]`; `skills/onboard-city/SKILL.md` begins with front matter holding `description:` and `always: false`; the prompt text names the limits of Requirement 7.10.
    - Run `npx vitest run tests/agent.files.test.ts`. Done when it passes.
    - _Requirements: 7.1, 7.10_

  - [x] 8.5 Write `tests/onboard.script.property.test.ts`
    - Files: `tests/onboard.script.property.test.ts`
    - **Property 6: The onboarding script's refusal rules and its generated command are exact**
    - At least 100 runs over generated keys, open-PR states, and prior-run counts, using a fake GitHub API and a fake `kirocrew` command recorder. The generated bad keys include a key with a hyphen, a key with a leading digit, a key with an uppercase letter, a 33-character key, an empty key, and a key with a trailing newline. The generated good keys include good keys of length 1 and of length 32. Each bad key is refused with no Crew cron call.
    - Run `npx vitest run tests/onboard.script.property.test.ts`. Done when it passes.
    - **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 12.6**

- [x] 9. Bot pass minting and the git tools
  - Files: none
  - [x] 9.1 Write `ops/mint-token.mjs`
    - Files: `ops/mint-token.mjs`
    - Reads the key and app/installation ids, signs the JWT with `node:crypto`, requests the installation token scoped to `["aavi"]` and the two permissions, writes the Token_File (`/run/aavi-bot/token`) and its expiry atomically with the stated mode, after checking with lstat that `/run/aavi-bot` is a real directory owned by root, group ubuntu, not writable by group or others, and writing each file through a temp file opened with flag "wx", and never prints secret material.
    - Done when `node --check ops/mint-token.mjs` succeeds.
    - _Requirements: 9.1, 9.2, 9.3, 9.4_

  - [x] 9.2 Write `tests/ops.mint-token.property.test.ts`
    - Files: `tests/ops.mint-token.property.test.ts`
    - **Property 7: The mint-token script never emits secret material and only ever requests the one fixed scope**
    - At least 100 runs over generated ids and a generated test RSA key pair, with a fake HTTP layer recording the request body and a fake filesystem recording the write calls and their mode argument.
    - Run `npx vitest run tests/ops.mint-token.property.test.ts`. Done when it passes.
    - **Validates: Requirements 9.2, 9.3, 9.4, 12.7**

  - [x] 9.3 Write `ops/git-credential-aavi-bot`
    - Files: `ops/git-credential-aavi-bot`
    - Answers `get` only for `host=github.com`, `protocol=https`, with `username=x-access-token` and the pass from the Token_File; answers nothing for any other host.
    - Done when the script's syntax check succeeds (`node --check` for a Node script, `sh -n` for a shell script).
    - _Requirements: 10.1_

  - [x] 9.4 Write `tests/ops.git-credential.property.test.ts`
    - Files: `tests/ops.git-credential.property.test.ts`
    - **Property 8: The credential helper answers only for github.com**
    - At least 100 runs over generated host strings.
    - Run `npx vitest run tests/ops.git-credential.property.test.ts`. Done when it passes.
    - **Validates: Requirements 10.1, 12.8**

  - [x] 9.5 Write `ops/open-pr.mjs`
    - Files: `ops/open-pr.mjs`
    - Validates the branch against `^crew\/(onboard|fix)-[a-z][a-z0-9]{0,31}$` (full-string match, no `m` flag, and a refusal of any branch that contains a newline) and the base, checks for an existing open PR on the head, checks the body file's length, reads the Bot_Pass from the Token_File, and prints only the PR URL or a fixed failure kind.
    - Done when `node --check ops/open-pr.mjs` succeeds.
    - _Requirements: 10.2, 10.3, 10.4, 10.5, 10.6_

  - [x] 9.6 Write `tests/ops.open-pr.property.test.ts`
    - Files: `tests/ops.open-pr.property.test.ts`
    - **Property 9: open-pr.mjs refuses every base, head, duplicate, and size violation**
    - At least 100 runs over generated base names, head names, an open-PR flag, and body lengths, using a fake GitHub API. Generated head names are `crew/onboard-<key>` and `crew/fix-<key>`. The generated bad keys include a key with a hyphen, a key with a leading digit, a key with an uppercase letter, a 33-character key, an empty key, and a key with a trailing newline. The generated good keys include good keys of length 1 and of length 32.
    - Run `npx vitest run tests/ops.open-pr.property.test.ts`. Done when it passes.
    - **Validates: Requirements 10.3, 10.4, 10.5, 12.9**

  - [x] 9.7 Write the systemd units and the ops README
    - Files: `ops/aavi-bot-token.service`, `ops/aavi-bot-token.timer`, `ops/README.md`
    - The systemd units running `mint-token.mjs` every 30 minutes, and the README stating install commands, file paths and modes, the branch key rule (a lowercase letter first, then lowercase letters and digits, at most 32 characters, no hyphen), how to rotate or stop the pass, and the install-time check that Crew accepts the agent's `@builtin` tool grant.
    - Done when the three files exist and the timer names a 30 minute interval.
    - _Requirements: 9.5, 10.7_

  - [x] 9.8 Write `tests/ops.units.test.ts`
    - Files: `tests/ops.units.test.ts`
    - Example tests: the timer runs every 30 minutes, the service runs `mint-token.mjs`, and `ops/README.md` names the install commands, the file modes, and the rotate and stop steps.
    - Run `npx vitest run tests/ops.units.test.ts`. Done when it passes.
    - _Requirements: 9.5, 10.7_

- [x] 10. No-address check across every new output
  - Files: none
  - [x] 10.1 Write `tests/no-address.property.test.ts`
    - Files: `tests/no-address.property.test.ts`
    - **Property 10: No output anywhere in this milestone's new code contains an address**
    - At least 100 runs, using a generator that occasionally injects a plausible street-address-shaped string into inputs that the design does not intend to carry one, checked against the formatted summary line, every `data/` file write (including `data/sources.json`), and the TypeScript side of this milestone's new code. The Python routes carry the same check inside `backend/tests/test_routes.py` through the shape tests of task 5.4.
    - Run `npx vitest run tests/no-address.property.test.ts`. Done when it passes.
    - **Validates: Requirements 2.5, 3.6, 5.8, 12.10**

- [x] 11. Not needed: second re-vendor removed
  - Files: none
  - [x] 11.1 Not needed: the single re-vendor in task 1.1 now carries 0.9.0 and `queryFieldList`
    - Files: none
    - Nothing to do. Do not start this entry, and do not wait for the owner.


- [x] 12. Final checkpoint: all tests pass
  - Files: none
  - Run `npm ci`, `npm test`, `npm run test:py`, and `npm run build`. Every test present before this milestone must pass at its existing run count or higher. Ask the user if questions arise.

- [x] 13. Delivery verification
  - Files: none
  - [x] 13.1 Run the delivery commands and report the results
    - Files: none
    - In the repository root, run in this order: `npm ci`, `npm test`, `npm run build`, `npm ci --prefix ui`, `npm run build --prefix ui`, and `npm run test:py`. Do not run `git push`.
    - For each command, report the exact complete console output and the exit code.
    - From `npm test` and `npm run test:py`, report the test count (passed, failed, total) and name every failing test; do not mark either as passed if it exits non-zero or reports failures.
    - Run a local census against the live sources once and report that it printed one line per source and wrote `data/sources.json`, `data/census.jsonl`, and `data/fields.jsonl`. The Field_Lines should hold real fields and hashes, or a `field-list-failed` line for a source whose field list call failed.
    - State plainly that this milestone's version is 0.2.0 and that no deploy to the server happened; the head chef installs and runs it there, and confirms the agent's `@builtin` tool grant at install.
    - _Requirements: 12.1, 12.11_

## Notes

- Tasks 3.11 and 11 (with 11.1) are kept as numbered entries marked not needed, so no other task number changes. They are not actionable and are left out of the dependency graph. The single re-vendor in task 1.1 carries 0.9.0 and `queryFieldList`.
- Test files under `tests/helpers/` and `backend/tests/fixtures/` hold fixtures only. No fixture holds a family home's address.
- Every task is required. No task carries an optional marker.
- Checkpoints 7 and 12 ensure incremental validation across both the TypeScript and the Python halves of this milestone.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1", "3.1", "3.2", "3.3", "4.1", "5.1", "5.2", "6.1", "6.2"] },
    { "id": 2, "tasks": ["3.4", "3.6", "3.7", "3.8", "4.2", "5.3", "6.3"] },
    { "id": 3, "tasks": ["3.5", "3.9", "3.10", "3.12", "5.4", "6.4"] },
    { "id": 4, "tasks": ["6.5"] },
    { "id": 5, "tasks": ["6.6"] },
    { "id": 6, "tasks": ["7"] },
    { "id": 7, "tasks": ["8.1", "8.2", "8.3", "9.1", "9.3", "9.5", "9.7"] },
    { "id": 8, "tasks": ["8.4", "8.5", "9.2", "9.4", "9.6", "9.8"] },
    { "id": 9, "tasks": ["10.1"] },
    { "id": 10, "tasks": ["12"] },
    { "id": 11, "tasks": ["13.1"] }
  ]
}
```
