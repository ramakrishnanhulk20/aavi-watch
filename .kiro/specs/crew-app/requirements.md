# Requirements Document

## Introduction

Aavi Watch is a Kiro Crew App that runs once a day on a Linux server with Kiro Crew 0.12.2. Each run takes a census of Detroit's lead water line records using the `@aavi/sources` 0.1.0 package and appends the dated result to a local JSON Lines file, so a falling unknown count shows up over time. The scheduled job is a plain command, so the App spends no model credits. The App contains no dashboard, backend, agent, skill, database, or city other than Detroit.

## Glossary

- **Aavi_Watch**: The Kiro Crew App defined by this document, named `aavi-watch`.
- **Crew**: Kiro Crew 0.12.2, the host that installs the App and runs its cron job.
- **Manifest**: The file `app.json` at the repository root.
- **Census_Command**: The bundled program `dist/census.mjs`, built from `src/census.ts`.
- **Census_Source**: The `census(spec, deps)` function and `detroitSpec` export of `@aavi/sources` 0.1.0, installed from `vendor/aavi-sources-0.1.0.tgz`.
- **Census_Result**: The value returned by Census_Source on success: `{ source, takenAt, version, total, counts, rawCounts }`, where `counts` holds `lead`, `galvanized-requiring-replacement`, `unknown`, and `non-lead`.
- **Census_Error**: The error with which Census_Source rejects on failure; its `kind` field names the failure. The Census_Command does not import a Census_Error class and recognises the error by its `kind` field only.
- **Failure_Kinds**: The fixed list of six kinds `feed-error`, `bad-json`, `transport-limit`, `bad-count`, `no-version`, and `bad-spec`.
- **Load_Failure**: A failure that occurs while the Census_Command loads `@aavi/sources`, including the validation of `detroitSpec` that `@aavi/sources` performs at load.
- **App_Folder**: The parent folder of the folder containing the running Census_Command file (the folder above `dist/`); when installed, it holds `dist/`, `data/`, and `app.json`.
- **Census_Log**: The file `data/census.jsonl` inside the App_Folder.
- **Summary_Line**: The single line printed on success in the form `<source> <takenAt> total <n> lead <n> grr <n> unknown <n> non-lead <n>`, where `grr` is the `galvanized-requiring-replacement` count.
- **Error_Line**: The single line printed to standard output on failure in the form `error: <kind>`.
- **Build**: The command `npm run build`.
- **Test_Suite**: The vitest tests run by `npm test`.
- **Fake_Transport**: A test double supplied to Census_Source in place of the network transport.
- **README**: The file `README.md` at the repository root.
- **Repository**: The source repository of the App, including `package.json`, `.gitignore`, `LICENSE`, and `dist/census.mjs`.
- **Delivery_Report**: The report given to the requester when the work is delivered.

## Requirements

### Requirement 1: Manifest

**User Story:** As a Crew operator, I want a correct App manifest, so that Crew installs the App and runs the daily job on a Linux server.

#### Acceptance Criteria

1. THE Manifest SHALL contain exactly these values and no other top-level fields or permissions: name `aavi-watch`, version `0.1.0`, displayName `Aavi Watch`, description `Keeps a dated daily count of every covered city's lead water line records, so a falling unknown count shows up.`, license `MIT`, minKiroCrewVersion `0.12.2`, platform os `["linux"]`, permissions `{ "cron": true, "storage": true, "network": true }`, and dependencies commands `["node"]`.
2. THE Manifest SHALL declare exactly one cron entry with name `daily-census`, cron_expr `0 6 * * *`, timezone `UTC`, command `node ~/.kiro/crew/apps/aavi-watch/dist/census.mjs`, timeout `120` seconds, timeout_secs `130` seconds, persistent_session `false`, and silent `true`.
3. THE Manifest SHALL declare zero agents, zero skills, and zero pages.

### Requirement 2: Successful census run

**User Story:** As a Crew operator, I want each daily run to record the census and print a short summary, so that I can see the run result in Crew's cron history.

#### Acceptance Criteria

1. WHEN the Census_Command starts, THE Census_Command SHALL call Census_Source exactly once with `detroitSpec`.
2. WHEN Census_Source returns a Census_Result, THE Census_Command SHALL append the Census_Result to the Census_Log as one JSON line terminated by a single newline, leaving existing lines unchanged.
3. WHEN the Census_Command has appended the Census_Result, THE Census_Command SHALL print exactly one Summary_Line to standard output followed by a single newline and no other lines to standard output.
4. THE Summary_Line SHALL contain at most 200 characters, excluding the trailing newline.
5. THE Summary_Line SHALL contain each of the values of `total`, `lead`, `galvanized-requiring-replacement` (as `grr`), `unknown`, and `non-lead` from the Census_Result as a base-10 integer next to its field name.
6. WHEN the Census_Command has printed the Summary_Line, THE Census_Command SHALL exit with code 0.
7. THE Census_Command SHALL make zero calls to any model service during a run, so that zero model credits are spent.
8. IF the Census_Log does not exist when the Census_Command is ready to append, THEN THE Census_Command SHALL create the Census_Log and write the Census_Result as its first line.

### Requirement 3: Census log storage

**User Story:** As a Crew operator, I want the census lines stored inside the App's own folder, so that the history survives between runs and does not depend on how the job is launched.

#### Acceptance Criteria

1. WHEN the Census_Command starts, THE Census_Command SHALL determine the App_Folder as the folder above the `dist/` folder that contains the Census_Command file.
2. THE Census_Command SHALL derive the App_Folder without reading any environment variable and without reading the current working directory, so that the same App_Folder results from any working directory.
3. IF the `data/` folder does not exist in the App_Folder, THEN THE Census_Command SHALL create the `data/` folder before appending.
4. IF the `data/` folder cannot be created or the Census_Log cannot be written, THEN THE Census_Command SHALL print the Error_Line `error: write-failed`, exit with code 1, and leave the Census_Log byte-for-byte as it was, with no partial line.
5. WHEN a line is appended, THE Census_Command SHALL append exactly one line terminated by a single newline and preserve all earlier lines byte-for-byte.
6. THE appended line SHALL parse as a single JSON object containing the fields `source`, `takenAt`, `version`, `total`, `counts`, and `rawCounts` with the values of the Census_Result.

### Requirement 4: Failure handling

**User Story:** As a Crew operator, I want a failed run to leave no trace in the data and to report only a short error kind, so that cron history stays clean and no internal details leak.

#### Acceptance Criteria

1. IF Census_Source rejects with an error whose `kind` field is exactly one of the Failure_Kinds, THEN THE Census_Command SHALL print exactly one Error_Line to standard output whose `<kind>` is that `kind`, terminated by a single newline, and print nothing else to standard output or standard error.
2. IF Census_Source fails with any other failure, including an error with a `kind` outside the Failure_Kinds, an error with a non-string `kind`, or a thrown non-Error value, THEN THE Census_Command SHALL print exactly one Error_Line `error: unexpected`, under the same output rules as criterion 1.
3. IF a failure occurs, THEN THE Census_Command SHALL exit with code 1.
4. IF a failure occurs, THEN THE Census_Command SHALL leave the Census_Log byte-for-byte identical to its state before the run, and a Census_Log that did not exist before the run SHALL still not exist.
5. IF a failure occurs, THEN THE Census_Command SHALL emit no error message text, stack trace, or URL, so that the Error_Line is the only text emitted.
6. IF the `data/` folder cannot be created or writing to the Census_Log fails, THEN THE Census_Command SHALL print exactly one Error_Line `error: write-failed`, leave existing content unchanged with no partial or truncated record, and exit with code 1.
7. IF a Load_Failure occurs, THEN THE Census_Command SHALL treat the Load_Failure under the rules of criteria 1 and 2, so that a Load_Failure whose kind is not one of the Failure_Kinds prints `error: unexpected` and a Load_Failure whose kind is one of the Failure_Kinds prints `error: <kind>`, exit with code 1, and write nothing to the Census_Log. The Census_Command SHALL load `@aavi/sources` inside its own failure handling (for example with a dynamic import inside a `try` block) while Build still produces the single file `dist/census.mjs`.

### Requirement 5: Build and bundle

**User Story:** As a Crew operator, I want a committed single-file build, so that Crew can run the App without building it at install time.

#### Acceptance Criteria

1. WHEN Build runs, THE Build SHALL bundle `src/census.ts` with esbuild into `dist/census.mjs` and exit with code 0.
2. WHEN Build runs, THE Build SHALL produce exactly one output file `dist/census.mjs`, in ESM format, with platform `node` and target `node22`, with no source map and no extra chunk files.
3. WHEN Build runs, THE Build SHALL inline `@aavi/sources` and all other non-`node:` dependencies of `src/census.ts` into `dist/census.mjs`.
4. THE file `dist/census.mjs` SHALL contain no import or require specifier other than specifiers beginning with `node:`.
5. THE Repository SHALL include `dist/census.mjs` as a committed file not excluded by any ignore rule.
6. THE package.json SHALL declare `@aavi/sources` with the exact version string `file:vendor/aavi-sources-0.1.0.tgz`.
7. IF Build fails, for example because `src/census.ts` or the vendor tarball is missing or esbuild reports an error, THEN THE Build SHALL exit with a non-zero code, print an error message identifying the cause, and leave any existing `dist/census.mjs` unmodified.
8. WHEN Crew runs `node dist/census.mjs` on Node.js 22 in a checkout where no build step or `npm install` has been run, THE Census_Command SHALL start without any module-resolution error.

### Requirement 6: Repository files

**User Story:** As a maintainer, I want the standard repository files, so that the App can be built, tested, and understood.

#### Acceptance Criteria

1. THE package.json SHALL declare `private` as true, `type` as `"module"`, a `build` script, a `test` script, and every entry in dependencies and devDependencies as an exact version string with no range prefix (`^`, `~`, `>`, `<`, `*`, `x`).
2. THE `.gitignore` SHALL contain one line each for `node_modules`, `data/`, and `.env`.
3. THE Repository SHALL include a LICENSE file in the repository root whose text is the MIT license and includes the copyright line exactly "Copyright (c) 2026 Aavi contributors".
4. THE README SHALL contain a description of what the App does in at most 3 sentences, placed before the first installation step and understandable without reading any other file.
5. THE README SHALL list these 4 steps as a numbered list in this order: (1) copy this repository folder to the Linux server that runs Kiro Crew; (2) run `kirocrew app install <folder>`; (3) in the Crew dashboard, open Apps, choose aavi-watch, click Enable, and accept the prompt to trust this app alone (`kirocrew app enable` refuses an app that is not trusted yet); (4) run `kirocrew cron list` to see the daily-census job.
6. THE README SHALL contain, after the numbered steps, a short section stating that `dist/census.mjs` is committed, so the server needs no build and no `npm install`, and that after changing `src/` the maintainer runs `npm ci`, then `npm run build`, and commits the new `dist/census.mjs`.
7. THE README SHALL state that census lines are written to `data/census.jsonl` inside the App_Folder.
8. THE README SHALL state that each run is recorded in `~/.kiro/crew/cron-history/<job id>.jsonl`, where `<job id>` is the identifier of the cron job.
9. THE Repository SHALL include a `.gitattributes` file containing the line `* text=auto eol=lf`, so that a checkout on any system gives the same bytes for `dist/census.mjs`.

### Requirement 7: Automated tests

**User Story:** As a maintainer, I want tests that check the behavior without network access, so that I can trust the App before it runs on a server.

#### Acceptance Criteria

1. THE Test_Suite SHALL use vitest as the test runner and fast-check for every property test.
2. THE Test_Suite SHALL construct Census_Source with a Fake_Transport in every test that exercises Census_Source, making 0 live network calls.
3. THE Test_Suite SHALL begin each test file with a comment block of 1 to 3 lines, placed before any import statement, stating what the file does not cover.
4. FOR ALL generated Census_Results, THE Test_Suite SHALL verify that the Summary_Line has between 1 and 200 characters inclusive and contains each of the five counts, with at least 100 generated cases (property test).
5. FOR ALL generated Census_Error kinds and non-Census_Error failures, THE Test_Suite SHALL verify with at least 100 cases that 0 bytes are written to the Census_Log, the output is exactly the Error_Line, and the exit code is 1 (property test).
6. WHEN a successful run appends a line, THE Test_Suite SHALL verify that exactly 1 line is appended, that the line parses as JSON, and that it contains every Census_Result field with each value strictly equal to the Census_Result value.
7. THE Test_Suite SHALL bundle `src/census.ts` with the same esbuild options as Build into a temporary folder, verify that every import specifier in that output begins with `node:`, verify that the output is byte-for-byte identical to the committed `dist/census.mjs`, and then delete the temporary folder, so that `npm test` needs no earlier Build and fails whenever `dist/census.mjs` is older than the source.
8. THE Test_Suite SHALL verify that every Manifest value in Requirement 1 is strictly equal to the value stated there and that `permissions.cron` is boolean true.

9. FOR ALL strings that are not one of the Failure_Kinds, THE Test_Suite SHALL verify with at least 100 cases that an error carrying the string as its `kind` makes the Census_Command print exactly `error: unexpected` and that the string appears in no output (property test).
10. THE Test_Suite SHALL make the creation of the `data/` folder fail and, separately, make the write to the Census_Log fail, and SHALL verify for each case that the output is exactly `error: write-failed`, the exit code is 1, and the Census_Log is unchanged.

### Requirement 8: Delivery verification

**User Story:** As the requester, I want evidence that the App works end to end, so that I know it is done.

#### Acceptance Criteria

1. WHEN `npm test` runs to completion, THE Test_Suite SHALL exit with code 0, report 0 failed tests, and execute at least 1 test.
2. IF `npm test` exits non-zero or reports failures, THEN THE Delivery_Report SHALL not mark `npm test` as passed and SHALL name each failing test.
3. WHEN Build runs to completion, THE Build SHALL exit with code 0 and write `dist/census.mjs` as a non-empty file.
4. IF Build exits non-zero, THEN THE Delivery_Report SHALL not mark the Build run as passed.
5. WHEN `node dist/census.mjs` runs once against the live Detroit server, THE Census_Command SHALL append exactly one line to the Census_Log, print exactly one Summary_Line to standard output, and exit with code 0 within 60 seconds.
6. IF the live Detroit server is unreachable or does not respond, THEN THE Census_Command SHALL print only the Error_Line `error: <kind>`, exit with code 1, and leave the Census_Log unchanged.
7. THE Delivery_Report SHALL include the complete console output of each of the three runs (`npm test`, Build, and `node dist/census.mjs`), the exit code of each run, and the total credits used as a non-negative number.
