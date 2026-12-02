# Design Document

## Overview

This is a version bump through an existing path. The crew-hardening build hand-off already hashes the tarball, loads it, checks the two exports `fieldFingerprint` and `fingerprintFields`, and then points `package.json` and `package-lock.json` at it. The only data that changes is `scripts/vendor.json`. The work is to verify the new tarball first, change the pins, prove the old field baselines still compare equal, and rebuild.

The language is TypeScript for tests and source, with plain Node `.mjs` for the scripts.

## Architecture

```
vendor/aavi-sources-0.11.2.tgz  (placed by the head chef)
        |
        v
 step A: hash + manifest version + exports   (read only, no writes)
        |  any failure: stop and report
        v
 step B: scripts/vendor.json -> 0.11.2 + given hash
        |
        v
 step C: node scripts/build.mjs
           verifyAndPoint -> package.json, package-lock.json
           esbuild -> dist/census.mjs, dist/census-push.mjs
           dist/sources.json
        |
        v
 step D: npm install --offline --ignore-scripts  (refresh node_modules)
```

## Components and Interfaces

### Verification before any write (Requirement 1)

Step A is a read-only check run before `scripts/vendor.json` is edited. It does three things:

- Hash the tarball with `Get-FileHash -Algorithm SHA256` or `node:crypto` and compare with `752fed77f016631b11303f1d0d46e5786140c8345dcac953a377ca17a8f0611c`.
- Read `package/package.json` from the tarball and compare `version` with `0.11.2`.
- Load the package through `importTarball` and check `typeof mod.fieldFingerprint === 'function'` and `typeof mod.fingerprintFields === 'function'`.

`verifyVendor` in `scripts/verify-vendor.mjs` already checks both exports through `REQUIRED_EXPORTS`, so the script needs no change. If any check fails, the task stops and reports the failed check. The hash in `vendor.json` is never edited to match the file. The version check is a new, separate step because `verifyVendor` does not read the manifest version.

### Pins (Requirement 2)

- `scripts/vendor.json` becomes `{ "file": "vendor/aavi-sources-0.11.2.tgz", "version": "0.11.2", "sha256": "<Given_Hash>" }`.
- `scripts/build.mjs` is not edited. `pointPackage` rewrites the dependency string in `package.json`. `pointLockfile` rewrites the root dependency, `version`, `resolved` and the sha512 `integrity` from the tarball bytes.
- Files that pin the old name or version: `tests/manifest.test.ts` (line 94), `tests/vendor.verify.property.test.ts` (lines 82 and 83) and `tests/build.test.ts` (line 109, which copies the tarball into a temporary app folder). All three move to 0.11.2. The older tarballs in `vendor/` stay in place.
- `npm install --offline --ignore-scripts` then refreshes `node_modules`. The lockfile already holds the integrity, so no registry call is needed.

### Field baselines (Requirement 3)

Current behavior, read from the source:

- `src/fields.ts` `fieldLine` copies `name`, `type` and `codes` from each field and passes the list to `fieldFingerprint`. It does not strip codes. A field with `codes` undefined is stored without a `codes` key.
- `src/run.ts` `baselineHash` re-hashes the stored fields of an old line with `fieldFingerprint`, and falls back to the stored hash only if that throws. The comparison therefore uses the 0.11.2 function on both sides.

So a mismatch is not expected. Step 3 is a check, not a change: a new test feeds an old baseline into `runCensus` with a source that returns the same fields and expects no `field-change` line. The test covers fields with codes and fields without codes. If it passes, `src/fields.ts` and `src/run.ts` stay unchanged. If it fails, only the line that causes the mismatch changes, and the failing test comes first.

### Rebuild and check (Requirement 4 and 5)

`node scripts/build.mjs` writes all three Dist_Files. After it, a scan of the import specifiers of `dist/census.mjs` confirms that every one starts with `node:`. The bundle holds the package manifest, so a search for `version: "0.11.2"` confirms the new package is inside.

The three test commands run one at a time. For each, the exit code is read from `$LASTEXITCODE` in the next statement, and stderr is not piped through a cmdlet such as `Select-Object` or `Out-String`, because that turns a native stderr line into an error record and hides the real code.

## Data Models

`scripts/vendor.json`:

```ts
interface VendorConfig {
  file: string;    // "vendor/aavi-sources-0.11.2.tgz"
  version: string; // "0.11.2"
  sha256: string;  // the Given_Hash, lowercase hex, 64 characters
}
```

## Error Handling

- Hash, version or export mismatch in step A: stop, print the name of the failed check, change nothing.
- The existing build prints `build: fail hash` or `build: fail export` and exits 1 without writing `package.json`. This does not change.
- A failed Offline_Refresh is reported with its exit code. The task does not retry against the registry.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: A failed vendor check never repoints the package

For any tarball bytes and any expected hash that is not the SHA-256 of those bytes, and for any package that lacks `fieldFingerprint` or `fingerprintFields`, `verifyAndPoint` returns a failure and never calls the point function.

**Validates: Requirements 1.3, 1.4, 1.5**

### Property 2: Old baselines do not flag unchanged fields

For any list of fields, with or without codes, and any stored hash string on a baseline line holding that list, a run whose source returns the same list raises no field-change flag.

**Validates: Requirements 3.1, 3.2, 3.3**

### Property 3: Lockfile integrity matches the tarball bytes

For any tarball bytes, `pointLockfile` sets `integrity` to the sha512 of exactly those bytes and `resolved` to the file path in the Vendor_Config.

**Validates: Requirements 2.2, 2.3**

## Testing Strategy

- Property tests with fast-check, at least 100 runs each, tagged `Feature: vendor-0-11-2, Property N`.
- Property 1 extends the existing `tests/vendor.verify.property.test.ts` to cover `fingerprintFields`.
- Property 2 is a new test in `tests/fields.baseline.property.test.ts`.
- Property 3 is a new case in `tests/vendor.verify.property.test.ts`.
- Example tests: the real tarball against `vendor.json`, the manifest pin, the temporary-folder build in `tests/build.test.ts`, and the `node:`-only import scan.
- Run the full Python, vitest and `tsc` commands at the end.
