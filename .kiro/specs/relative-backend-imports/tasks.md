# Implementation Plan

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Modules load under a Crew namespace
  - **CRITICAL**: This test MUST FAIL on unfixed code. Do not fix the code when it fails.
  - Add `backend/tests/test_crew_namespace_import.py`. No header comment is needed: `tests/headers.test.ts` only checks `*.test.ts` files.
  - setUp: snapshot `sys.modules`. Call `fake_aiohttp.install()` first, then put a decoy `backend` module (no `state`, no `safefile`) in `sys.modules` and drop the other `backend.*` entries.
  - Create `_kirocrew_app_aavi_watch` and `_kirocrew_app_aavi_watch.backend` with `importlib.util.spec_from_file_location` and `submodule_search_locations` set to the backend folder. Register both in `sys.modules`.
  - Load `autofix` and `routes` through that package. Assert both import, and `autofix.state` is `_kirocrew_app_aavi_watch.backend.state`, not anything from the decoy.
  - tearDown: restore `sys.modules` exactly from the snapshot. The real `backend` and its submodules come back, and no `_kirocrew_app_aavi_watch*` entry stays.
  - Run with `node scripts/test-py.mjs` on UNFIXED code. Expected: FAIL with `ImportError: cannot import name 'state' from 'backend'`.
  - Run the full Python suite after it and confirm no other test breaks because of the test itself.
  - _Requirements: 1.1, 1.2, 1.3, 1.4_

- [x] 2. Write preservation tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Root-level imports and behavior
  - The existing Python suite is the preservation test. Run `node scripts/test-py.mjs` on unfixed code, excluding only the new test from task 1, and record the counts (expected 97 tests, 21 skipped).
  - No new test is written.
  - _Requirements: 3.1, 3.2, 3.3_

- [x] 3. Fix relative imports in backend modules

  - [x] 3.1 Implement the fix
    - `backend/autofix.py` line 7: `from . import state`
    - `backend/autofix.py` line 8: `from .safefile import Refused, log_refusal, safe_append, safe_read, safe_read_tail, safe_write`
    - `backend/routes.py` line 10: `from .safefile import Refused, log_refusal, safe_read, safe_write`
    - `backend/state.py` line 4: `from .safefile import Refused`
    - Change nothing else. Do not touch `backend/tests/` apart from the new file.
    - _Bug_Condition: isBugCondition(line) where line imports a sibling as `backend` or `backend.<name>`_
    - _Expected_Behavior: modules import under any package name_
    - _Preservation: root-level `backend.*` imports and all behavior unchanged_
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 3.1, 3.2_

  - [x] 3.2 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Modules load under a Crew namespace
    - Re-run the SAME test from task 1. Do not write a new one.
    - **EXPECTED OUTCOME**: PASSES
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

  - [x] 3.3 Verify preservation tests still pass
    - **Property 2: Preservation** - Root-level imports and behavior
    - Re-run `node scripts/test-py.mjs`. Existing tests pass with the same counts as task 2.
    - _Requirements: 3.1, 3.2_

- [-] 4. Final check
  - Run `node scripts/test-py.mjs`, `npx vitest run` and `npx tsc --noEmit`.
  - Report exact counts. Before the fault: vitest 402 passed, 14 skipped, 416 tests in 61 files; Python 97 tests, 21 skipped. Expected now: vitest unchanged, Python one test more (or two if the file has one case per module), `tsc` clean.
  - Do not run git.
  - _Requirements: 3.3_
