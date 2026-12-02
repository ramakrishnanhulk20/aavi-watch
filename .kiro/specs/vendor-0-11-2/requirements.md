# Requirements Document

## Introduction

The head chef placed `vendor/aavi-sources-0.11.2.tgz`. This version accepts codes on field entries in field lines. This spec moves the app from the 0.11.1 tarball to the 0.11.2 tarball and proves that nothing else breaks. It uses the build hand-off that the crew-hardening spec built: `scripts/verify-vendor.mjs` and `scripts/vendor.json`.

The head chef gave this SHA-256 for the tarball: `752fed77f016631b11303f1d0d46e5786140c8345dcac953a377ca17a8f0611c`.

A separate spec, census-push-read-access, edits `ops/census-push/*`, `ops/README.md` and the ops tests at the same time. This spec does not touch those files.

## Glossary

- **Vendored_Package**: The tarball `vendor/aavi-sources-0.11.2.tgz` that holds `@aavi/sources`.
- **Given_Hash**: The SHA-256 `752fed77f016631b11303f1d0d46e5786140c8345dcac953a377ca17a8f0611c`.
- **Vendor_Config**: The file `scripts/vendor.json`, which names the tarball, its version and its SHA-256.
- **App_Build**: The command `node scripts/build.mjs`.
- **Field_Baseline**: A line in `data/fields.jsonl` that the field check compares today's fields against.
- **Dist_Files**: `dist/census.mjs`, `dist/census-push.mjs` and `dist/sources.json`.
- **Offline_Refresh**: The command `npm install --offline --ignore-scripts`, which updates `node_modules` with no registry call.

## Requirements

### Requirement 1: Verify the tarball

**User Story:** As the head chef, I want the new tarball checked against the hash I gave, so that a wrong or altered file never enters the build.

#### Acceptance Criteria

1. WHEN the upgrade starts, THE App SHALL compare the SHA-256 of the Vendored_Package with the Given_Hash.
2. WHEN the upgrade starts, THE App SHALL read the `package.json` inside the Vendored_Package and compare its `version` with `0.11.2`.
3. WHEN the upgrade starts, THE App SHALL check that the Vendored_Package exports `fieldFingerprint` and `fingerprintFields`.
4. IF any check in criteria 1 to 3 fails, THEN THE App SHALL stop, report which check failed, and leave `scripts/vendor.json`, `package.json`, `package-lock.json`, `node_modules` and the Dist_Files unchanged.
5. IF the SHA-256 of the Vendored_Package differs from the Given_Hash, THEN THE App SHALL keep the Given_Hash in the Vendor_Config unchanged and report the mismatch to the head chef.

### Requirement 2: Pin the new version

**User Story:** As the head chef, I want the build to use the 0.11.2 tarball, so that the app runs the package I placed.

#### Acceptance Criteria

1. WHEN all checks in Requirement 1 pass, THE Vendor_Config SHALL name `vendor/aavi-sources-0.11.2.tgz`, version `0.11.2` and the Given_Hash.
2. WHEN the App_Build passes its vendor checks, THE App_Build SHALL set `@aavi/sources` in `package.json` and `package-lock.json` to `file:vendor/aavi-sources-0.11.2.tgz` with no registry call.
3. WHEN the lockfile is repointed, THE App_Build SHALL record the version `0.11.2` and the sha512 integrity of the Vendored_Package bytes for `node_modules/@aavi/sources`.
4. WHEN the lockfile is repointed, THE App SHALL run the Offline_Refresh so that `node_modules/@aavi/sources/package.json` reports version `0.11.2`.
5. WHEN the Vendor_Config changes, THE App SHALL update every test that pins the file name `aavi-sources-0.11.1.tgz` or the version `0.11.1`.

### Requirement 3: Keep old field baselines working

**User Story:** As a city watcher, I want old field baselines to keep working, so that the upgrade does not flag every city as changed.

#### Acceptance Criteria

1. WHEN the App reads a Field_Baseline, THE App SHALL compare it with today's fields using the `fieldFingerprint` function of the Vendored_Package.
2. WHEN a Field_Baseline holds the same fields as today's list, THE App SHALL raise no field-change flag, whatever hash string the baseline line stores.
3. WHEN a Field_Baseline holds fields without codes and today's list holds the same fields without codes, THE App SHALL raise no field-change flag.
4. IF a test shows that `src/fields.ts` or `src/run.ts` strips or works around codes in a way that gives a wrong result with the Vendored_Package, THEN THE App SHALL change only that code, and only after the failing test exists.
5. WHEN no test shows a mismatch, THE App SHALL leave `src/fields.ts` and `src/run.ts` unchanged.

### Requirement 4: Rebuild the shipped files

**User Story:** As the head chef, I want every shipped file rebuilt, so that the sealed app folder runs the new package.

#### Acceptance Criteria

1. WHEN the App_Build succeeds, THE App_Build SHALL write `dist/census.mjs`, `dist/census-push.mjs` and `dist/sources.json` from the Vendored_Package.
2. THE rebuilt `dist/census.mjs` SHALL import nothing except `node:` built-ins.
3. THE rebuilt `dist/census.mjs` SHALL carry the package version `0.11.2` and no longer carry `0.11.1`.

### Requirement 5: Run and count the tests

**User Story:** As the head chef, I want the three test commands run and counted, so that I can trust the upgrade.

#### Acceptance Criteria

1. WHEN the upgrade is finished, THE App SHALL run `node scripts/test-py.mjs`, `npx vitest run` and `npx tsc --noEmit`.
2. WHEN each command finishes, THE App SHALL read its real exit code from `$LASTEXITCODE` without piping its stderr through a PowerShell cmdlet.
3. WHEN all three commands finish, THE App SHALL report the passed, failed and skipped counts for the Python and vitest runs, and the exit code of each command.

### Requirement 6: Stay out of the ops files

**User Story:** As the owner of the parallel census-push-read-access spec, I want the ops files left alone, so that the two specs do not collide.

#### Acceptance Criteria

1. THE App SHALL leave every file under `ops/census-push/`, the file `ops/README.md` and every ops test unchanged.
2. THE App SHALL run no git command during this spec.
