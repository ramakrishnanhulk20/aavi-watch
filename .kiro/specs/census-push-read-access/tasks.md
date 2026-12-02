# Implementation Plan

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Access is restored before each push
  - **CRITICAL**: This test MUST FAIL on unfixed code. Failure confirms the bug exists.
  - **DO NOT attempt to fix the test or the code when it fails**
  - **GOAL**: Surface the missing pre-step
  - **Scoped PBT Approach**: The bug is deterministic, so scope the property to the two concrete facts
  - Create `tests/ops.grant-read.test.ts` with a text check that `ops/census-push/aavi-census-push.service` holds `ExecStartPre=+/opt/aavi-census/grant-read.sh`
  - Add a check that `ops/census-push/grant-read.sh` exists
  - Run on UNFIXED code with `npx vitest run tests/ops.grant-read.test.ts`
  - **EXPECTED OUTCOME**: Test FAILS (the unit has no `ExecStartPre` and the file is absent)
  - Document the counterexamples
  - _Requirements: 1.1, 1.2, 1.3_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 3: Preservation** - Unit, entries and install behavior unchanged
  - **IMPORTANT**: Follow observation-first methodology
  - Observe on UNFIXED code: every current line of `aavi-census-push.service`, the `install.sh` refusals (not root, folder not root-owned, link at the program path), and `uninstall.sh` removing `/opt/aavi-census`
  - Create `tests/ops.grant-read.preserve.test.ts`
  - Pin the full current unit line list. Assert every pinned line is present, `User=aavi-census` appears once, and the only line outside the pin is `ExecStartPre`
  - Assert `uninstall.sh` still holds `rm -rf /opt/aavi-census` and no `db.url` read
  - Assert the timer lines are unchanged
  - Run on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS
  - Do not touch `package.json`, `package-lock.json`, `vendor/`, `scripts/` or `dist/`
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_

- [x] 3. Fix for lost read access on the census push

  - [x] 3.1 Write `ops/census-push/grant-read.sh`
    - Start with `#!/bin/sh` and `set -eu`. Fixed literal paths only, no arguments
    - Check `stat -c '%U %F'` on `/home`, each folder down to the app folder, the data folder and each existing census file. Refuse on a link or an owner outside `ubuntu` and `root`
    - Print `grant-read: refused` to stderr and exit 1 before any change. Print no path
    - Then `setfacl -P -m u:aavi-census:x` on each folder and the data folder, and `setfacl -P -m u:aavi-census:r` on each existing census file. Never pass `-n` or `-d`
    - A failed `setfacl` prints `grant-read: fail acl` and exits 1
    - Comments explain why only (mask recalculation, why `-P`)
    - _Bug_Condition: isBugCondition(state) from design_
    - _Expected_Behavior: Property 1 and Property 2 from design_
    - _Preservation: entry set unchanged, nothing added_
    - _Requirements: 2.1, 2.2, 2.4, 3.2_

  - [x] 3.2 Add the pre-step to the unit
    - Add `ExecStartPre=+/opt/aavi-census/grant-read.sh` in `[Service]` of `aavi-census-push.service`
    - Change no other line
    - _Requirements: 2.3, 3.1_

  - [x] 3.3 Make `install.sh` install and call the script
    - Install with `install -m 0755 -o root -g root "$here/grant-read.sh" /opt/aavi-census/grant-read.sh`
    - Add `/opt/aavi-census/grant-read.sh` to the link-check list, and check `$here/grant-read.sh` exists
    - Replace the three grant blocks with one call to `/opt/aavi-census/grant-read.sh`
    - Leave `uninstall.sh` unchanged
    - _Requirements: 2.5, 3.3, 3.4_

  - [x] 3.4 Update the README and the existing tests
    - In `ops/README.md` census push section, explain that Crew's chmod resets the mask and an app update drops the entry, so the grant is re-applied before every run. Update the install and "what it can reach" text. No em-dashes
    - Extend `tests/ops.readme.test.ts` to check the README mentions the mask reset, the dropped entry and `grant-read.sh`
    - Move the grant-line checks in `tests/ops.install.test.ts` ("grants read on the two census files only", "gives the data folder traverse access only") to read `grant-read.sh`, with the same intent
    - _Requirements: 2.1, 2.2, 3.2_

  - [x] 3.5 Add the remaining tests to `tests/ops.grant-read.test.ts`
    - `sh -n` on `grant-read.sh`
    - Text: `setfacl -P` present, no `-n`, no `-d`, no `m::`
    - Table test over every path component and both failure kinds (link, foreign owner): fake `stat` reads a table, fake `setfacl` logs. Assert non-zero exit, stderr is exactly `grant-read: refused`, no `setfacl` call, no path in output. Skips on Windows
    - Property test over subsets of existing census files: the `setfacl` calls equal the expected list. Skips on Windows
    - Text: `install.sh` installs the script with `-m 0755 -o root -g root` to `/opt/aavi-census/grant-read.sh` and calls it. Add a shell-run case with fakes if the `ops.install.test.ts` pattern allows
    - Text: the unit holds the `ExecStartPre=+` line and `User=aavi-census`
    - Text: `uninstall.sh` removes `/opt/aavi-census`
    - _Requirements: 2.1, 2.3, 2.4, 2.5, 3.4_

  - [x] 3.6 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Access is restored before each push
    - **IMPORTANT**: Re-run the SAME test from task 1. Do NOT write a new test
    - **EXPECTED OUTCOME**: Test PASSES
    - _Requirements: 2.1, 2.2, 2.3_

  - [x] 3.7 Verify preservation tests still pass
    - **Property 3: Preservation** - Unit, entries and install behavior unchanged
    - **IMPORTANT**: Re-run the SAME tests from task 2. Do NOT write new tests
    - **EXPECTED OUTCOME**: Tests PASS
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_

- [x] 4. Checkpoint - Run the full checks and report counts
  - Do not touch `package.json`, `package-lock.json`, `vendor/`, `scripts/` or `dist/`. A separate spec bumps the vendored package and rebuilds `dist/`
  - Run each command on its own and read the real exit code from `$LASTEXITCODE` straight after it. Do not pipe stderr through PowerShell cmdlets
  - `node scripts/test-py.mjs` then `$LASTEXITCODE`
  - `npx vitest run` then `$LASTEXITCODE`
  - `npx tsc --noEmit` then `$LASTEXITCODE`
  - Report the exit code and the pass, fail and skip counts for the first two, and the exit code for `tsc`
  - Ensure all tests pass, ask the user if questions arise
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_
