# Implementation Plan: Census push (census-push)

## Overview

The plan adds `src/push/`, a second bundle `dist/census-push.mjs`, the systemd files in `ops/census-push/`, the README section, the skill change and the version bump to 0.4.0. Task 1 is a hand-off. Nothing else starts until the Head_Chef has placed the sources tarball and the Maintainer_Agent has checked it.

Failure lines are rows. They are inserted with null counts. Only a line that breaks a rule is refused, under a Reason_Code. The table names, column lists and parameter order come only from the exports of `@aavi/sources` 0.10.0. No BEGIN and no COMMIT is sent. Each table gets one multi-row INSERT.

Language: TypeScript in strict mode, ES modules, Node 22 or newer. Shell scripts are POSIX `sh`. Tests use vitest and fast-check. Every task and every test is required.

Every task has a `Files:` line naming every file it writes. Tasks are grouped in waves. No two tasks in the same wave write the same file, and a task depends only on earlier waves. Tasks inside one wave can run in any order or together.

| Wave | Tasks | Files written |
| --- | --- | --- |
| 1 | 1.1, 1.2, 1.3, 1.4 (in order) | `package.json`, `package-lock.json`, `dist/census.mjs` |
| 2 | 2.1 to 2.8 | `build-options.mjs`, `scripts/build.mjs`, `src/push/args.ts`, `src/push/credential.ts`, `src/push/safeFile.ts`, `src/push/lines.ts`, `src/push/pick.ts`, `src/push/rows.ts`, `src/push/report.ts`, `src/push/client.ts` |
| 3 | 3.1 to 3.6 | `src/push/store.ts`, `tests/helpers/pushDoubles.ts`, `ops/census-push/*`, `ops/README.md`, `skills/onboard-city/SKILL.md`, `app.json`, `tests/manifest.test.ts` |
| 4 | 4.1 | `src/push/push.ts`, `src/push/main.ts` |
| 5 | 5.1 to 5.18, 5.20 to 5.22 | the `tests/push.*.test.ts` files named in each task |
| 6 | 6.1, 5.19, 6.2 | `dist/census-push.mjs`, `dist/census.mjs`, then `tests/push.bundle.test.ts` |

Done means, for the whole plan: `npm test` passes and `npm run build` succeeds. No task runs git. No task runs a server command. The files in `ops/census-push/` are installed by the Head_Chef, not by a task.

## Tasks

- [x] 1. Wave 1: hand-off of `@aavi/sources` 0.10.0
  - Files: none
  - [x] 1.1 Wait for the Head_Chef
    - Files: none
    - Stop and ask the Head_Chef to place `vendor/aavi-sources-0.10.0.tgz` and to state its SHA-256 in the chat. Do not clone, pack, download or build the package. Do not continue until both arrive.
    - Done when the file exists in `vendor/` and a SHA-256 was stated in the chat.
    - _Requirements: 1.1, 1.9_

  - [x] 1.2 Check the tarball
    - Files: none
    - Compute the SHA-256 of the file and compare it with the stated value. Stop and report both values on a mismatch.
    - Read the package's `package.json` and entry file from the tarball without installing it. Confirm that `parseCensusLine`, `parseFieldsLine`, `dayRows`, `parseStoredRow` and `rowValues` are exported functions, and that `CENSUS_TABLE` and `FIELDS_TABLE` are exported objects with `name` and `columns`. If any of the seven exports is missing, STOP and tell the user the missing names.
    - Confirm that `CENSUS_TABLE` is named `census_days` with the columns `source, day, taken_at, status, version, basis, total, lead, grr, unknown, non_lead`, and that `FIELDS_TABLE` is named `field_days` with the columns `source, day, taken_at, status, field_count, fields_hash`, in that order. If either list differs, STOP and tell the user both lists.
    - Record in the chat the items the design left open: the signatures and return shapes of the five functions, the Reason_Codes the two parsers give for a line that breaks a rule, which fields are null in a census Failure_Row and in a `field-list-failed` row, how `rowValues` writes an absent value (`null` or `undefined`), and the input shape `parseStoredRow` expects from a `pg` row.
    - Done when the hash matches, the seven exports and both column lists are confirmed, and the recorded items are written in the chat.
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.6, 1.7_

  - [x] 1.3 Point the package at 0.10.0 and rebuild the census bundle
    - Files: `package.json`, `package-lock.json`, `dist/census.mjs`
    - Set `@aavi/sources` to `file:vendor/aavi-sources-0.10.0.tgz`. Run `npm install` so the lockfile records the new tarball. Run `npm run build`.
    - Leave `vendor/aavi-sources-0.9.0.tgz` in place.
    - Done when `npm test` passes and `dist/census.mjs` changed only by code that comes from the new package.
    - _Requirements: 1.8, 20.3_

  - [x] 1.4 Add the database client as a build-time dependency
    - Files: `package.json`, `package-lock.json`
    - Run `npm view pg@8.23.1 version` to confirm the version exists. Add `pg` 8.23.1 and the latest stable `@types/pg` as exact dev dependencies. They are bundled, so the install on the server needs neither.
    - Done when `npm ls pg` shows 8.23.1 and `npm test` still passes.
    - _Requirements: 2.2_

- [x] 2. Wave 2: independent modules
  - Files: none
  - [x] 2.1 Add the second bundle to the build
    - Files: `build-options.mjs`, `scripts/build.mjs`
    - Add `pushBuildOptions` as described in the design: entry `src/push/main.ts`, the `createRequire` banner, and a plugin that resolves `pg-native` to an empty module. Leave `buildOptions` exactly as it is.
    - Change `build.mjs` to build both bundles with `write: false`, check each has one output file, and write both only after both succeed. Keep the existing error printing.
    - Done when `tests/build.test.ts` passes and `pushBuildOptions` has the entry, format, platform and target the design names. The full build runs in task 4.1, after `src/push/main.ts` exists.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6_

  - [x] 2.2 Write the argument parser
    - Files: `src/push/args.ts`
    - Write `parseArgs` as described in the design. It accepts `--data <absolute> --owner-uid <digits>` in either order and returns `null` for anything else. Use `path.posix.isAbsolute`.
    - Done when `tsc --noEmit` passes.
    - _Requirements: 3.1, 3.2, 3.3_

  - [x] 2.3 Write the credential reader and client config
    - Files: `src/push/credential.ts`
    - Write `readConnectionString` and `clientConfig`. Read `CREDENTIALS_DIRECTORY` only. Remove every `sslmode` parameter and set `sslmode=verify-full`. Do not pass an `ssl` option. Set the connect timeout to 10,000 ms and the statement timeout to 5,000 ms.
    - Read the pinned `pg-connection-string` source in `node_modules` and confirm that `verify-full` gives certificate and host name verification. Write the finding in a comment that states the constraint, not a narration.
    - Done when `tsc --noEmit` passes.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 5.1, 5.2, 5.3, 5.4, 13.12_

  - [x] 2.4 Write the safe file reader
    - Files: `src/push/safeFile.ts`
    - Write `readInput` as described in the design, with the open flags `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`, the `fstat` checks, the 8,388,608 byte limit, a read of at most 8,388,609 bytes through the handle, and a `finally` that closes it.
    - Done when `tsc --noEmit` passes.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.10_

  - [x] 2.5 Write the line splitter and the row cap
    - Files: `src/push/lines.ts`, `src/push/pick.ts`
    - Write `splitLines` with `MAX_LINE` and the pending count, and `capRows` with `MAX_ROWS`. `capRows` sorts by day descending and source ascending, keeps the first 2,000, and returns the number dropped as `capped`.
    - Done when `tsc --noEmit` passes.
    - _Requirements: 7.1, 7.2, 7.3, 8.4, 8.5, 8.7_

  - [x] 2.6 Write the row adapter
    - Files: `src/push/rows.ts`
    - Write the `TableSpec` type and the two specs `CENSUS` and `FIELDS`, using the signatures, Reason_Codes and absent-value behaviour recorded in task 1.2. This is the only file that imports `@aavi/sources`.
    - `def` is the package's own `CENSUS_TABLE` or `FIELDS_TABLE`. `params` calls `rowValues`. `pick` calls `dayRows`. `fromStored` calls `parseStoredRow`. The file holds no table name, no column name and no parameter order of its own. Assert `def.columns.length <= 32` when the module loads.
    - A Failure_Row returned by a parse function is accepted, not refused. Run the row checks on every returned row, allowing null counts only in a Failure_Row. Map every refusal and every thrown error to a code in a fixed list, with `bad-line` as the fallback.
    - Done when `tsc --noEmit` passes and a one-off call of `CENSUS.parse` on a line from `data/census.jsonl` returns a row.
    - _Requirements: 7.5, 7.6, 7.7, 7.9, 7.10, 7.11, 8.1, 8.2, 8.8, 9.2_

  - [x] 2.7 Write the report formatter
    - Files: `src/push/report.ts`
    - Write `summaryLine`, `differsLine` and `failLine`. The Summary_Line holds the file name, lines, refused per Reason_Code, pending, inserted, existing, differs and capped. Print a source key only when it matches `^[a-z][a-z0-9]{0,31}$`, a day only when it matches `^\d{4}-\d{2}-\d{2}$`, and a Reason_Code only when it matches `^[a-z][a-z0-9-]{0,31}$`, with `bad-line` in place of a code that does not match.
    - Done when `tsc --noEmit` passes and `summaryLine` gives the example form in the design.
    - _Requirements: 8.5, 8.6, 10.3, 11.1, 11.2, 11.3, 11.4, 11.5_

  - [x] 2.8 Write the database client factory
    - Files: `src/push/client.ts`
    - Write `createClient`. It is the only file that imports `pg`. It calls `pg.types.setTypeParser(1082, (text) => text)` before it builds the `pg.Client`, so the DATE parser is set before any query. It adds an `error` listener with an empty body.
    - Done when `tsc --noEmit` passes.
    - _Requirements: 5.6, 9.8, 9.9_

- [x] 3. Wave 3: store, test doubles, ops files and documents
  - Files: none
  - [x] 3.1 Write the store module
    - Files: `src/push/store.ts`
    - Write `DbClient`, `insertRows`, `readBack` and `sameRow` with the statement shapes in the design. Build text only from `spec.def` and `$n` markers. Send one multi-row `INSERT ... ON CONFLICT (source, day) DO NOTHING` as a single `query` call, with no `BEGIN` and no `COMMIT`. Send no statement other than `INSERT` and `SELECT`. Return the inserted count from `rowCount`.
    - `sameRow` compares the `rowValues` arrays of the stored row and the file row with `isDeepStrictEqual`, after mapping `undefined` to `null` if task 1.2 showed that `rowValues` can write `undefined`. A null count equals only a null count.
    - Done when `tsc --noEmit` passes.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 10.1, 10.2, 10.6_

  - [x] 3.2 Write the test doubles
    - Files: `tests/helpers/pushDoubles.ts`
    - Write `fakeDb`, `runWith`, the line builders and the break functions described in the design's Testing Strategy. `fakeDb` records every query text and parameter list, keeps stored rows keyed by `source|day`, and has options to throw an error that holds a given string and to drop a stored row after an insert. `runWith` writes real files into a temporary folder and spies on `process.stdout.write` and `process.stderr.write`. The line builders cover census lines, census failure lines, field lines and `field-list-failed` lines.
    - Done when `tsc --noEmit` passes.
    - _Requirements: 18.1_

  - [x] 3.3 Write the unit files
    - Files: `ops/census-push/aavi-census-push.service`, `ops/census-push/aavi-census-push.timer`
    - Copy the two files from the design exactly. The service has `Type=oneshot`.
    - Done when every line of Requirements 13 and 14 is present.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11, 14.1, 14.2, 14.3, 14.4_

  - [x] 3.4 Write the install and uninstall scripts
    - Files: `ops/census-push/install.sh`, `ops/census-push/uninstall.sh`
    - Write both as POSIX `sh` with `set -eu`, in the step order of the design. The root check is the first command and uses `id -u` through `PATH`. Neither script reads a file in `/etc/aavi-census` or prints a variable. Print `install: <step>` and `uninstall: <step>` lines.
    - `uninstall.sh` removes `/etc/aavi-census` and everything in it, `db.url` included, and `/opt/aavi-census`. Each uninstall step tolerates a missing piece, so a half-removed system finishes with exit 0.
    - Done when `sh -n` passes on both files and, run as a non-root user with a fake `id`, each script exits non-zero before any other command.
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11, 15.12, 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7_

  - [x] 3.5 Write the README section and check the agent file name
    - Files: `ops/README.md`
    - Add a section "Census push" with: what it reads, what it can and cannot reach, how to install (place `db.url` with mode 0600, run `install.sh`, run `systemctl start aavi-census-push.service` once), how to check a run (`systemctl status aavi-census-push.service`, `journalctl -u aavi-census-push.service`, `getfacl` on the two files), how to rotate the writer password (`db/setup.mjs --rotate` in `aavi`, then place the new value in `/etc/aavi-census/db.url` with mode 0600), how to remove it (`uninstall.sh`, which also removes `db.url`, so a reinstall needs a freshly rotated password), and why it is not a Crew job (the Crew sandbox has no write fence).
    - Check line 139 of the existing file. It already names `aavi-watch--aavi-onboarder.json`. Change it only if the name differs.
    - Follow the workspace writing rules.
    - Done when the section covers every item of Requirement 17.
    - _Requirements: 16.4, 17.1, 17.2, 17.3, 17.4, 17.5_

  - [x] 3.6 Update the skill and the version
    - Files: `skills/onboard-city/SKILL.md`, `app.json`, `tests/manifest.test.ts`
    - Add the Census codes instructions of Requirement 19 to the skill: a new step after the `testBuilding` choice, and the extra run record fields for the codes and the matched address. Keep the key rule and the limits as they are.
    - Set `version` to `0.4.0` in `app.json` and update the version expectation in `tests/manifest.test.ts`. Change no other field.
    - Done when the manifest test passes and the skill reads correctly.
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 20.1, 20.2_

- [x] 4. Wave 4: the program
  - Files: none
  - [x] 4.1 Write the orchestration and the entry
    - Files: `src/push/push.ts`, `src/push/main.ts`
    - Write `runPush` in the run order of the design. Per table: read the file, split lines, parse each line, pick with `dayRows`, cap, insert, read back, compare. A Failure_Row is inserted like any other row. A refused line is counted and never stops the others. A Row_Key missing from the read-back after a finished insert is a database error: print `census-push: fail db-error <file>` and exit 1. A differing stored row prints `differs <source> <day>` and changes nothing. The Summary_Line reports capped and pending. `runPush` opens only `join(data, 'census.jsonl')` and `join(data, 'fields.jsonl')`. It catches every error in a Table_Run and prints only a fail kind.
    - Write `main.ts` with the real `connect` (`createClient` from `client.ts`, then `connect()`) and the process-level handlers.
    - Done when `npm run build` succeeds and `node dist/census-push.mjs` with no arguments prints `census-push: usage` and exits with 2. Task 6.1 writes the final build output.
    - _Requirements: 3.4, 5.5, 5.6, 6.9, 6.11, 7.8, 8.6, 8.8, 9.6, 9.7, 10.3, 10.4, 10.5, 11.3, 11.5, 11.6, 12.1, 12.2, 12.3, 12.4, 13.12_

- [x] 5. Wave 5: tests
  - Files: none
  - [x] 5.1 Test the input files
    - Files: `tests/push.files.test.ts`
    - Write the example table of the design's Testing Strategy with real temporary files. Skip `symlink` and `mkfifo` cases when `process.platform` is `win32`. Use a different `--owner-uid` for the wrong owner case. Cover the final line with no newline.
    - Done when `npx vitest run tests/push.files.test.ts` passes.
    - _Requirements: 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 7.2, 7.3, 18.2_

  - [x] 5.2 Test the credential and connection settings
    - Files: `tests/push.credential.test.ts`
    - Test that the credential is read only from `CREDENTIALS_DIRECTORY/db-url`, that unset, relative, missing and empty cases exit with 1, that a `DATABASE_URL` is ignored, and that `connect` receives the timeouts.
    - Done when `npx vitest run tests/push.credential.test.ts` passes.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 5.4, 18.6_

  - [x] 5.3 Write property test for the URL rewrite
    - Files: `tests/push.credential.property.test.ts`
    - **Property 9: The URL always asks for full verification**
    - **Validates: Requirements 5.1, 5.2, 5.3**
    - Generate URLs with zero or more `sslmode` parameters of any value, 200 runs.
    - Done when `npx vitest run tests/push.credential.property.test.ts` passes.
    - _Requirements: 5.1, 5.2, 5.3_

  - [x] 5.4 Test the arguments
    - Files: `tests/push.args.test.ts`
    - **Property 1: Usage errors**
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4**
    - Generate valid and broken argument lists, 200 runs. For a broken list, `runWith` must print `census-push: usage`, return 2 and never call `connect`. Add a few fixed cases.
    - Done when `npx vitest run tests/push.args.test.ts` passes.
    - _Requirements: 3.1, 3.2, 3.3, 3.4_

  - [x] 5.5 Write property test for the unterminated tail
    - Files: `tests/push.lines.property.test.ts`
    - **Property 2: Unterminated tail is left alone**
    - **Validates: Requirements 7.1, 7.2**
    - Generate byte strings with and without a final newline, 200 runs.
    - Done when `npx vitest run tests/push.lines.property.test.ts` passes.
    - _Requirements: 7.1, 7.2_

  - [x] 5.6 Write property test for the cap
    - Files: `tests/push.cap.property.test.ts`
    - **Property 6: The cap keeps the latest days**
    - **Validates: Requirements 8.4, 8.5, 8.7**
    - Generate row sets of 0 to 2,500 rows, 200 runs. Check that at most 2,000 rows are kept, every dropped row has a day not later than every kept row, ties break by source key ascending, and `capped` equals the number dropped.
    - Done when `npx vitest run tests/push.cap.property.test.ts` passes.
    - _Requirements: 8.4, 8.5, 8.7_

  - [x] 5.7 Write property test for day selection
    - Files: `tests/push.dayrows.property.test.ts`
    - **Property 5: Day selection**
    - **Validates: Requirements 8.1, 8.2, 18.11**
    - Generate rows with the real parser output shapes, several per source and UTC day, with Success_Rows and Failure_Rows mixed at random times, 200 runs. Check the result of the selection `rows.ts` uses against a plain model: group by key, then take the earliest Success_Row, else the earliest Failure_Row.
    - Done when `npx vitest run tests/push.dayrows.property.test.ts` passes.
    - _Requirements: 8.1, 8.2, 8.3, 18.11_

  - [x] 5.8 Write property test for accepted rows only
    - Files: `tests/push.accepted.property.test.ts`
    - **Property 3: Only accepted rows are sent, once per key**
    - **Validates: Requirements 7.5, 7.6, 7.7, 7.8, 7.10, 7.11, 8.3, 18.7**
    - Generate files of random valid lines, failure lines and rule-breaking lines as the design describes, at least 200 files. The oracle calls the real `parseCensusLine` and `parseFieldsLine` itself. In half of the files, rule-breaking lines use a source and day that no accepted line uses.
    - Done when `npx vitest run tests/push.accepted.property.test.ts` passes.
    - _Requirements: 7.5, 7.6, 7.7, 7.8, 7.10, 7.11, 8.3, 18.7_

  - [x] 5.9 Test failure rows and refused lines
    - Files: `tests/push.failure-rows.test.ts`
    - A census failure line and a `field-list-failed` line each become one inserted row with null counts and the right status, for both tables, and the Summary_Line shows `refused 0`. A line with a negative count, an unknown source key or a bad day is refused, counted under its Reason_Code, and the lines after it are still inserted.
    - Done when `npx vitest run tests/push.failure-rows.test.ts` passes.
    - _Requirements: 7.6, 7.8, 7.9, 7.11, 8.8, 18.10_

  - [x] 5.10 Write property test for failure lines
    - Files: `tests/push.failure.property.test.ts`
    - **Property 4: Failure lines are rows**
    - **Validates: Requirements 7.9, 8.8, 18.10**
    - Generate failure lines with valid sources and times, 200 runs. Check that the parser returns a row with status equal to the failure kind (or `field-list-failed`), that the push inserts it with null counts, and that the refused count does not change.
    - Done when `npx vitest run tests/push.failure.property.test.ts` passes.
    - _Requirements: 7.9, 8.8, 18.10_

  - [x] 5.11 Write property test for statement shape
    - Files: `tests/push.sql.property.test.ts`
    - **Property 7: Statements are fixed in shape**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 18.3, 18.12**
    - Use the generated files of 5.8 through the shared builders, 200 runs. Compare each statement with `CENSUS_TABLE`, `FIELDS_TABLE` and `rowValues` imported in the test. Check that no statement is `BEGIN` or `COMMIT`, every `INSERT` ends with `ON CONFLICT (source, day) DO NOTHING`, no statement text holds a row value, and the parameter count equals the highest `$n`.
    - Done when `npx vitest run tests/push.sql.property.test.ts` passes.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 18.3, 18.12_

  - [x] 5.12 Test table and column fidelity in the source
    - Files: `tests/push.fidelity.test.ts`
    - Read `src/push/rows.ts` as text and expect none of the table names or column names to appear in it. Check that `CENSUS.def` and `FIELDS.def` are the package's `CENSUS_TABLE` and `FIELDS_TABLE`, that `params` equals `rowValues`, and that `src/push/client.ts` is the only file in `src/push/` that imports `pg` and `rows.ts` the only one that imports `@aavi/sources`.
    - Done when `npx vitest run tests/push.fidelity.test.ts` passes.
    - _Requirements: 9.2, 18.12_

  - [x] 5.13 Write property test for clean output
    - Files: `tests/push.output.property.test.ts`
    - **Property 8: Output holds no content**
    - **Validates: Requirements 5.6, 11.1, 11.2, 11.4, 18.4, 18.5**
    - Plant a marker in accepted, failure, refused, too long and unterminated lines, in a thrown database error and in the connection string. 200 runs. Check that no output line holds the marker or any part of the connection string, and that every line holds only allowed text.
    - Done when `npx vitest run tests/push.output.property.test.ts` passes.
    - _Requirements: 5.6, 11.1, 11.2, 11.4, 18.4, 18.5_

  - [x] 5.14 Test the read-back
    - Files: `tests/push.differs.test.ts`
    - Test a stored row with one changed field, a stored row equal to the file row, a stored success row against a file Failure_Row for the same key (prints `differs`), a stored Failure_Row equal to the file row (prints nothing), and a Row_Key missing from the `SELECT` result after the insert (prints `census-push: fail db-error <file>`, exit 1). Check that a differing stored row is never updated and that no statement other than one `INSERT` and one `SELECT` per table was sent.
    - Done when `npx vitest run tests/push.differs.test.ts` passes.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 18.13_

  - [x] 5.15 Write property test for differing rows
    - Files: `tests/push.differs.property.test.ts`
    - **Property 10: Differing rows are reported, not changed**
    - **Validates: Requirements 10.2, 10.3, 10.5, 10.6, 18.13**
    - Generate a file row (Success_Row or Failure_Row) and a stored row that equals it or differs in one random field, 200 runs.
    - Done when `npx vitest run tests/push.differs.property.test.ts` passes.
    - _Requirements: 10.2, 10.3, 10.5, 10.6, 18.13_

  - [x] 5.16 Test the DATE parser
    - Files: `tests/push.client.test.ts`
    - After `createClient` runs, `pg.types.getTypeParser(1082)('2025-07-01')` returns the string `2025-07-01`. With a fake `pg` client class, record the call order and check that the parser is set before the first query. Check that the client has an `error` listener that prints nothing.
    - Done when `npx vitest run tests/push.client.test.ts` passes.
    - _Requirements: 5.6, 9.8, 9.9, 18.12_

  - [x] 5.17 Test capped, pending and clean summary lines
    - Files: `tests/push.summary.test.ts`
    - A file with more than 2,000 distinct source and day keys shows `capped` equal to the number dropped, and the rows kept are the latest days. A file ending with no newline shows `pending 1`. No output line holds an address, a coordinate or a raw city value.
    - Done when `npx vitest run tests/push.summary.test.ts` passes.
    - _Requirements: 8.4, 8.5, 8.6, 8.7, 11.3, 18.14_

  - [x] 5.18 Test that only the two data files are opened
    - Files: `tests/push.paths.test.ts`
    - Spy on `fs/promises` `open` and record every path during a run, including a run with a `data/agent-runs/` folder present. The only paths are the Census_File and the Fields_File of the Data_Folder, and none lies under `agent-runs`.
    - Done when `npx vitest run tests/push.paths.test.ts` passes.
    - _Requirements: 6.2, 6.11, 13.12, 18.15_

  - [x] 5.19 Test the bundle
    - Files: `tests/push.bundle.test.ts`
    - Build `pushBuildOptions` to a temporary folder. Check that every import and `require` specifier is a Node built-in (with or without the `node:` prefix), that no `pg-native` import remains, and that the bytes equal the committed `dist/census-push.mjs`. Check that `pushBuildOptions` has format `esm`, platform `node` and target `node22`.
    - Done when `npx vitest run tests/push.bundle.test.ts` passes after task 6.1.
    - _Requirements: 2.2, 2.3, 2.7, 18.9_

  - [x] 5.20 Test the ops files
    - Files: `tests/push.ops.test.ts`
    - Run `sh -n` on both scripts. Run `install.sh` with a temporary `PATH` that holds only a fake `id` printing `1000`, and check that it exits non-zero, prints a refusal and runs nothing else. Do the same for `uninstall.sh`. Check that the `uninstall.sh` text holds a step that removes `/etc/aavi-census` and no command that reads `db.url`. Check each line of Requirements 13 and 14 in the unit files, and check that `Environment` and `MemoryDenyWriteExecute` are absent. Skip the shell cases on `win32`.
    - Done when `npx vitest run tests/push.ops.test.ts` passes.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 14.1, 14.2, 14.3, 14.4, 15.1, 16.1, 16.4, 18.8_

  - [x] 5.21 Test the documents
    - Files: `tests/push.docs.test.ts`
    - Check that `ops/README.md` holds the census-push section phrases (`systemctl status`, `journalctl -u`, `db/setup.mjs --rotate`, `no write fence`, `freshly rotated password`) and the name `aavi-watch--aavi-onboarder.json`. Check that the skill holds `geocoding.geo.census.gov`, `Public_AR_Current`, `Current_Current`, `stateFips`, `placeGeoids`, `countyGeoids`, `cityField` and `zipField`.
    - Done when `npx vitest run tests/push.docs.test.ts` passes.
    - _Requirements: 16.4, 17.2, 17.3, 17.4, 17.5, 19.2, 19.3, 19.4, 19.5, 19.6_

  - [x] 5.22 Test the five invariants as traced in the design
    - Files: `tests/push.invariants.test.ts`
    - One `describe` per invariant, each following the "Invariant traceability" table of the design and running `runWith` with the fake database.
    - C16: a file with a bad line among good lines inserts the good rows, counts the bad line under a Reason_Code and goes on. A Failure_Row with null counts passes. A Success_Row with a null count is refused.
    - C40: no output line holds an address, a coordinate, a raw city value, a planted marker or the connection string, including after a thrown database error.
    - C46: a symbolic link, a wrong owner, a file over 8,388,608 bytes and a line over 65,536 bytes are refused. The unterminated last line is left pending. At most 2,000 rows are sent per table. The credential comes from `CREDENTIALS_DIRECTORY` only. The unit files run as `aavi-census` with the program in `/opt/aavi-census`.
    - C47: the only paths opened are the two data files. A forged line is bounded: it gives at most one row per key, no more than 2,000 rows, and an insert-only statement with `DO NOTHING`.
    - C48: every statement is `INSERT ... ON CONFLICT (source, day) DO NOTHING` or `SELECT`. A differing stored row is printed as `differs <source> <day>` and never updated. A key missing after the insert exits with 1.
    - Done when `npx vitest run tests/push.invariants.test.ts` passes.
    - _Requirements: 4.1, 6.1, 6.2, 6.3, 6.7, 6.8, 6.11, 7.2, 7.3, 7.6, 7.9, 7.10, 7.11, 8.4, 8.7, 9.3, 9.5, 10.3, 10.4, 10.5, 11.1, 11.2, 13.1, 13.11, 18.3, 18.13_

- [x] 6. Wave 6: build and final check
  - Files: none
  - [x] 6.1 Build both bundles
    - Files: `dist/census-push.mjs`, `dist/census.mjs`
    - Run `npm run build`. Do not edit the output by hand.
    - Done when both files exist and `node dist/census-push.mjs` prints `census-push: usage` and exits with 2.
    - _Requirements: 2.1, 2.7_

  - [x] 6.2 Run the whole suite and hand over
    - Files: none
    - Run `npm test`. Fix any failure in the files this plan wrote. Then list for the Head_Chef the server checks that no test covers: place `db.url` at mode 0600, run `ops/census-push/install.sh` as root, run `systemctl start aavi-census-push.service`, read `journalctl -u aavi-census-push.service`, and run `getfacl` on the two files.
    - Done when `npm test` passes and the list is given. Do not run any server command and do not run git.
    - _Requirements: 15.11, 17.2_

## Notes

- Every task is required. No task carries an optional marker.
- The graph splits Wave 1 into four steps because tasks 1.1 to 1.4 must run in order. It moves task 5.19 after task 6.1, because the bundle test compares with the committed `dist/census-push.mjs`.
- Task 1.2 can stop the plan. If a required export is missing or a column list differs from the one in the requirements, the Maintainer_Agent stops and tells the user. Tasks 2.6, 3.1 and 3.2 are written against the signatures, Reason_Codes, null-count behaviour and absent-value behaviour that task 1.2 records.
- The tarball is placed by the Head_Chef. No task clones, packs or downloads the package.
- Tests that need `mkfifo`, symbolic links or `sh` skip themselves on Windows. The Head_Chef or a Linux runner runs them.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["1.4"] },
    { "id": 4, "tasks": ["2.1", "2.2", "2.3", "2.4", "2.5", "2.6", "2.7", "2.8"] },
    { "id": 5, "tasks": ["3.1", "3.2", "3.3", "3.4", "3.5", "3.6"] },
    { "id": 6, "tasks": ["4.1"] },
    { "id": 7, "tasks": ["5.1", "5.2", "5.3", "5.4", "5.5", "5.6", "5.7", "5.8", "5.9", "5.10", "5.11", "5.12", "5.13", "5.14", "5.15", "5.16", "5.17", "5.18", "5.20", "5.21", "5.22"] },
    { "id": 8, "tasks": ["6.1"] },
    { "id": 9, "tasks": ["5.19"] },
    { "id": 10, "tasks": ["6.2"] }
  ]
}
```
