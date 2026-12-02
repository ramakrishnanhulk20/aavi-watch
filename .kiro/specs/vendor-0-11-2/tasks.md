# Implementation Plan: Vendor 0.11.2

## Overview

This plan moves the app from the 0.11.1 tarball to the 0.11.2 tarball through the existing build hand-off. The language is TypeScript for tests and source, and plain Node for the scripts.

- Task 1 only reads. Nothing is written until the hash, the version and the exports all pass. If a check fails, stop and report. Never change the hash to match the file.
- No task runs git.
- No task touches `ops/census-push/*`, `ops/README.md` or the ops tests. The census-push-read-access spec owns them.
- Tests are not marked optional, because the upgrade has to be proven.
- Command rule for every run: read the real exit code from `$LASTEXITCODE` in the next statement, and do not pipe stderr through a PowerShell cmdlet.

## Tasks

- [x] 1. Verify the tarball before any write
  - Files: none written.
  - Hash `vendor/aavi-sources-0.11.2.tgz` and compare with `752fed77f016631b11303f1d0d46e5786140c8345dcac953a377ca17a8f0611c`.
  - Read `package/package.json` from the tarball and check that `version` is `0.11.2`.
  - Load the package with `importTarball` from `scripts/verify-vendor.mjs` and check that `fieldFingerprint` and `fingerprintFields` are both functions.
  - If any check fails, stop the whole plan and report which check failed and the actual value. Do not edit `scripts/vendor.json`.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_

- [x] 2. Move the pins to 0.11.2
  - [x] 2.1 Update the Vendor_Config and every test that pins 0.11.1
    - Files: `scripts/vendor.json`, `tests/manifest.test.ts`, `tests/vendor.verify.property.test.ts`, `tests/build.test.ts`
    - Set `scripts/vendor.json` to file `vendor/aavi-sources-0.11.2.tgz`, version `0.11.2` and the given hash.
    - In `tests/manifest.test.ts` change the expected dependency to `file:vendor/aavi-sources-0.11.2.tgz`.
    - In `tests/vendor.verify.property.test.ts` change the expected version and file name in the real-tarball test.
    - In `tests/build.test.ts` change the tarball name copied into the temporary app folder (line 109).
    - Do not edit `scripts/build.mjs` or `scripts/verify-vendor.mjs`. Do not delete the older tarballs in `vendor/`.
    - _Requirements: 2.1, 2.5_

  - [x] 2.2 Write property test for failed vendor checks
    - Files: `tests/vendor.verify.property.test.ts`
    - **Property 1: A failed vendor check never repoints the package**
    - For any buffer and any hash that is not its SHA-256, and for a fake package that lacks `fieldFingerprint` or lacks `fingerprintFields`, `verifyAndPoint` fails and the point function is never called. Most of this exists for the hash and for `fieldFingerprint`. Add the `fingerprintFields` case.
    - **Validates: Requirements 1.3, 1.4, 1.5**

  - [x] 2.3 Write property test for lockfile integrity
    - Files: `tests/vendor.verify.property.test.ts`
    - **Property 3: Lockfile integrity matches the tarball bytes**
    - For any bytes, `pointLockfile` sets `integrity` to the sha512 of those bytes and `resolved` to `file:` plus the Vendor_Config file name.
    - **Validates: Requirements 2.2, 2.3**

- [x] 3. Repoint, refresh and rebuild
  - Files: `package.json`, `package-lock.json`, `node_modules` (by npm), `dist/census.mjs`, `dist/census-push.mjs`, `dist/sources.json`
  - Run `node scripts/build.mjs`. It checks the hash and exports again, repoints `package.json` and `package-lock.json` at `file:vendor/aavi-sources-0.11.2.tgz`, and rebuilds the three Dist_Files.
  - Run `npm install --offline --ignore-scripts` and check that `node_modules/@aavi/sources/package.json` reports `0.11.2`. If it fails, report the exit code. Do not retry against the registry.
  - Check that every import specifier in `dist/census.mjs` starts with `node:`, and that the file carries `version: "0.11.2"` and no `0.11.1`.
  - _Requirements: 2.2, 2.3, 2.4, 4.1, 4.2, 4.3_

- [x] 4. Check field baselines against 0.11.2
  - [x] 4.1 Write property test for old baselines
    - Files: `tests/fields.baseline.property.test.ts`
    - **Property 2: Old baselines do not flag unchanged fields**
    - For any list of fields, with or without codes, write a `fields.jsonl` baseline line holding that list with an arbitrary stored hash string. Run the field check with a source that returns the same list. Expect no `field-change` line and no flag. Use the helpers in `tests/helpers` and the style of `tests/fields.order.property.test.ts`.
    - Run it against the current `src/fields.ts` and `src/run.ts`.
    - **Validates: Requirements 3.1, 3.2, 3.3**

  - [x] 4.2 Change src only if 4.1 fails
    - Files: `src/fields.ts`, `src/run.ts` (only if needed)
    - If 4.1 passes, change nothing in `src/` and note that in the final report. Reading the code says it should pass, because `baselineHash` re-hashes stored fields with the package function and `fieldLine` keeps `codes`.
    - If 4.1 fails, change only the line that causes the mismatch, keep the 4.1 test as the proof, and rebuild with `node scripts/build.mjs`.
    - _Requirements: 3.4, 3.5_

- [x] 5. Final checkpoint: run the three commands
  - Run `node scripts/test-py.mjs`, then read `$LASTEXITCODE`.
  - Run `npx vitest run`, then read `$LASTEXITCODE`.
  - Run `npx tsc --noEmit`, then read `$LASTEXITCODE`.
  - Report the exit code of each command and the passed, failed and skipped counts for the Python and vitest runs. Ensure all tests pass, ask the user if questions arise.
  - Confirm that no file under `ops/census-push/`, no `ops/README.md` and no ops test was changed by this plan.
  - _Requirements: 5.1, 5.2, 5.3, 6.1, 6.2_

## Notes

- The head chef's hash is the authority. A mismatch stops the plan.
- `scripts/build.mjs` and `scripts/verify-vendor.mjs` are not edited. `verifyVendor` already requires both exports.
- Task 2.2 and 2.3 write the same file as 2.1, so they run in later waves.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2"] },
    { "id": 3, "tasks": ["2.3"] },
    { "id": 4, "tasks": ["3"] },
    { "id": 5, "tasks": ["4.1"] },
    { "id": 6, "tasks": ["4.2"] },
    { "id": 7, "tasks": ["5"] }
  ]
}
```
