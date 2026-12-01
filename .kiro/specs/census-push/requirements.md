# Requirements Document

## Introduction

Aavi Watch writes one census line per city per day into `census.jsonl`, and one field-list line per city per day into `fields.jsonl`, on the Crew server. The Aavi website keeps the same rows in its Postgres store. This feature adds a small program, Census_Push, that copies those rows into the store twice a day.

Census_Push runs as a systemd service under its own system user, not as a Crew job. The Crew sandbox has no write fence, so a job inside Crew could reach a database credential. Under systemd the credential reaches only Census_Push, through systemd's credential store.

Census_Push stores counts only. It never prints the content of a line, a raw value or the connection string.

The classifier, the row parsers, the table names and the column lists come from `@aavi/sources` 0.10.0. This repository never copies or re-implements them.

A failure line, which records that a city's server could not be read, is a row like any other. The website shows each city's health from these rows, so Census_Push inserts them. Only a line that breaks a rule is refused.

Anything running as the `ubuntu` user can write the two input files, the onboarding agent included. That is a named non-goal: Census_Push does not try to prove a line is true. The Store's own constraints and the checks of Census_Push bound what a forged line can do.

Five Aavi threat model invariants apply to this job: C16, C40, C46, C47 and C48. The section "Invariant traceability" at the end of this document maps each one to the requirements that uphold it.

Version 0.4.0 of the App ships this feature.

## Glossary

- **Census_Push**: The program built from `src/push/` into the single file `dist/census-push.mjs`.
- **Push_Bundle**: The file `dist/census-push.mjs`.
- **Census_Bundle**: The file `dist/census.mjs`, the existing daily census command.
- **Build_Script**: `scripts/build.mjs`, run by `npm run build`.
- **Row_Module**: The functions `parseCensusLine`, `parseFieldsLine`, `dayRows`, `parseStoredRow` and `rowValues` exported by `@aavi/sources` 0.10.0.
- **Table_Exports**: The constants `CENSUS_TABLE` and `FIELDS_TABLE` exported by `@aavi/sources` 0.10.0. Each is `{ name, columns }`, with the columns in a fixed order. For `CENSUS_TABLE` the name is `census_days` and the columns are `source, day, taken_at, status, version, basis, total, lead, grr, unknown, non_lead`. For `FIELDS_TABLE` the name is `field_days` and the columns are `source, day, taken_at, status, field_count, fields_hash`.
- **Rows_Module**: `src/push/rows.ts`, the file that builds statement text and parameter lists.
- **Failure_Row**: A row that `parseCensusLine` returns for a census failure line `{ source, takenAt, failure }`, with `status` set to the failure kind and every count null, or that `parseFieldsLine` returns for `{ source, takenAt, failure: "field-list-failed" }`, with `status` set to `field-list-failed`.
- **Success_Row**: A row that is not a Failure_Row.
- **Head_Chef**: The human owner who installs the server pieces as root.
- **Maintainer_Agent**: The coding agent that carries out the tasks of this spec.
- **Source_Tarball**: The file `vendor/aavi-sources-0.10.0.tgz`.
- **Data_Folder**: The absolute folder given by the `--data` argument. It holds the Census_File and the Fields_File.
- **Census_File**: `census.jsonl` inside the Data_Folder.
- **Fields_File**: `fields.jsonl` inside the Data_Folder.
- **Owner_Uid**: The number given by the `--owner-uid` argument. It is the user id that must own each input file.
- **Credential_File**: The file `db-url` inside the folder named by the `CREDENTIALS_DIRECTORY` environment variable.
- **Store**: The Postgres database of the Aavi website.
- **Table_Run**: One pass of Census_Push over one input file and its one Store table. Census_Push has two Table_Runs per execution, one for each file.
- **Row_Key**: The pair of a source key and a UTC day.
- **Reason_Code**: A short fixed lowercase word that names why a file or a line was refused. A Failure_Row is not refused and has no Reason_Code.
- **Summary_Line**: The one stdout line that Census_Push prints for each Table_Run.
- **Service_Unit**: `ops/census-push/aavi-census-push.service`.
- **Timer_Unit**: `ops/census-push/aavi-census-push.timer`.
- **Install_Script**: `ops/census-push/install.sh`.
- **Uninstall_Script**: `ops/census-push/uninstall.sh`.
- **Ops_Readme**: `ops/README.md`.
- **Onboard_Skill**: `skills/onboard-city/SKILL.md`.
- **Manifest**: `app.json`.

## Requirements

### Requirement 1: Hand-off of the sources package

**User Story:** As the Head_Chef, I want the new `@aavi/sources` version placed by me and checked before use, so that no code in this repository depends on a package nobody verified.

#### Acceptance Criteria

1. THE Maintainer_Agent SHALL leave the Source_Tarball absent from the repository until the Head_Chef places it and states its SHA-256 in the chat.
2. WHEN the Head_Chef has placed the Source_Tarball and stated its SHA-256, THE Maintainer_Agent SHALL compute the SHA-256 of the file and compare it with the stated value before any other change.
3. IF the computed SHA-256 differs from the stated value, THEN THE Maintainer_Agent SHALL stop and report both values to the Head_Chef.
4. WHEN the SHA-256 values match, THE Maintainer_Agent SHALL confirm that the package exports `parseCensusLine`, `parseFieldsLine`, `dayRows`, `parseStoredRow` and `rowValues` as functions, and `CENSUS_TABLE` and `FIELDS_TABLE` as objects with a `name` and a `columns` list.
5. IF the package lacks any of those seven exports, THEN THE Maintainer_Agent SHALL stop and tell the Head_Chef the missing names.
6. WHEN the exports are confirmed, THE Maintainer_Agent SHALL check that `CENSUS_TABLE.columns` and `FIELDS_TABLE.columns` hold the column lists named in the Glossary, in that order.
7. IF a column list differs from the Glossary, THEN THE Maintainer_Agent SHALL stop and tell the Head_Chef both lists.
8. WHEN the exports and column lists are confirmed, THE Maintainer_Agent SHALL set the `@aavi/sources` dependency in `package.json` to `file:vendor/aavi-sources-0.10.0.tgz`, update `package-lock.json`, and rebuild the Census_Bundle.
9. THE Maintainer_Agent SHALL run no clone, no pack and no download of `@aavi/sources` source code.

### Requirement 2: Build output

**User Story:** As the Head_Chef, I want one self-contained file for the push program, so that nothing is resolved from any home folder when the service runs.

#### Acceptance Criteria

1. WHEN `npm run build` runs, THE Build_Script SHALL write `dist/census.mjs` and `dist/census-push.mjs`.
2. THE Push_Bundle SHALL hold the Row_Module code and the code of `pg` 8.23.1.
3. THE Push_Bundle SHALL import only Node built-in modules.
4. THE Push_Bundle SHALL start from the entry file `src/push/main.ts`.
5. THE Census_Bundle SHALL keep the entry file `src/census.ts` and the build options it has today.
6. IF either build fails, THEN THE Build_Script SHALL exit non-zero and leave both existing output files unchanged.
7. WHEN the Push_Bundle is rebuilt from the committed sources, THE Build_Script SHALL produce bytes equal to the committed `dist/census-push.mjs`.

### Requirement 3: Arguments

**User Story:** As the Head_Chef, I want strict arguments, so that a typo cannot point the program at the wrong folder.

#### Acceptance Criteria

1. THE Census_Push SHALL require exactly one `--data` argument followed by an absolute folder path.
2. THE Census_Push SHALL require exactly one `--owner-uid` argument followed by a non-negative whole number written in digits.
3. IF an argument is missing, repeated, unknown, positional, or has a value that fails criterion 1 or 2, THEN THE Census_Push SHALL print `census-push: usage` and exit with code 2.
4. WHEN the arguments are invalid, THE Census_Push SHALL read no credential, open no file and open no connection.

### Requirement 4: Credential

**User Story:** As the Head_Chef, I want the connection string read from exactly one place, so that no other variable, argument or file can supply or leak it.

#### Acceptance Criteria

1. THE Census_Push SHALL read the connection string only from the Credential_File.
2. IF `CREDENTIALS_DIRECTORY` is unset, empty or not an absolute path, THEN THE Census_Push SHALL print `census-push: fail no-credential` and exit with code 1.
3. IF the Credential_File is missing, unreadable or empty after removing trailing whitespace, THEN THE Census_Push SHALL print `census-push: fail no-credential` and exit with code 1.
4. WHILE `DATABASE_URL` or any other environment variable holds a connection string, THE Census_Push SHALL ignore it.
5. THE Census_Push SHALL accept a connection string from no argument and from no file other than the Credential_File.

### Requirement 5: Connection settings

**User Story:** As the Head_Chef, I want the connection to verify the server and to give up quickly, so that a bad network cannot hang the job or send rows to an impostor.

#### Acceptance Criteria

1. THE Census_Push SHALL set `sslmode=verify-full` on the connection string in code, replacing any `sslmode` value the string already holds.
2. THE Census_Push SHALL set a connect timeout of 10 seconds.
3. THE Census_Push SHALL set a statement timeout of 5 seconds.
4. IF the connection string cannot be parsed as a URL, THEN THE Census_Push SHALL print `census-push: fail bad-credential` and exit with code 1.
5. IF the connection fails, THEN THE Census_Push SHALL print `census-push: fail db-error` and exit with code 1 after the file checks have been logged.
6. WHEN the client emits an error event at any time, THE Census_Push SHALL handle it so that no error text is printed.

### Requirement 6: Opening the input files

**User Story:** As the Head_Chef, I want the input files opened defensively, so that a planted link, pipe or oversized file cannot make the program read the wrong thing or run out of memory.

#### Acceptance Criteria

1. WHEN a Table_Run starts, THE Census_Push SHALL open its input file in the Data_Folder with the flags `O_RDONLY`, `O_NOFOLLOW` and `O_NONBLOCK`.
2. THE Census_Push SHALL read the input file only through the handle it opened.
3. IF the open fails because the path is a symbolic link, THEN THE Census_Push SHALL refuse the file with Reason_Code `symlink`.
4. IF the open fails because the file does not exist, THEN THE Census_Push SHALL refuse the file with Reason_Code `missing`.
5. IF the open fails for any other cause, THEN THE Census_Push SHALL refuse the file with Reason_Code `unreadable`.
6. IF `fstat` on the handle reports anything other than a regular file, including a FIFO or a folder, THEN THE Census_Push SHALL refuse the file with Reason_Code `not-regular`.
7. IF `fstat` on the handle reports an owner other than the Owner_Uid, THEN THE Census_Push SHALL refuse the file with Reason_Code `wrong-owner`.
8. IF `fstat` on the handle reports more than 8,388,608 bytes, or the read returns more than 8,388,608 bytes, THEN THE Census_Push SHALL refuse the file with Reason_Code `too-large`.
9. WHEN a file is refused, THE Census_Push SHALL print one line holding the file name and the Reason_Code, skip that file, and still run the Table_Run of the other file.
10. THE Census_Push SHALL close every handle it opened.
11. THE Census_Push SHALL read only the Census_File and the Fields_File, and SHALL open no file in `data/agent-runs/` and no file in the onboarding agent's repository clone.

### Requirement 7: Splitting and parsing lines

**User Story:** As the Head_Chef, I want only well-formed lines to reach the database, so that a damaged line cannot corrupt the store.

#### Acceptance Criteria

1. WHEN a file has been read, THE Census_Push SHALL split its bytes at each newline byte.
2. WHEN the last bytes of the file have no newline after them, THE Census_Push SHALL leave those bytes unread for the next run and count them as one pending line.
3. IF a line holds more than 65,536 bytes, THEN THE Census_Push SHALL refuse the line with Reason_Code `line-too-long` without parsing it.
4. IF a line is not valid UTF-8, THEN THE Census_Push SHALL refuse the line with Reason_Code `bad-utf8` without parsing it.
5. THE Census_Push SHALL pass each remaining Census_File line to `parseCensusLine` and each remaining Fields_File line to `parseFieldsLine`.
6. IF the parse function refuses a line because the line breaks a rule, THEN THE Census_Push SHALL count the line as refused under a Reason_Code taken from a fixed list in the code.
7. THE Census_Push SHALL send no line to the Store that the parse function refused.
8. WHEN a line is refused, THE Census_Push SHALL keep reading the remaining lines, so that one bad line never stops the others.
9. WHEN `parseCensusLine` or `parseFieldsLine` returns a Failure_Row, THE Census_Push SHALL accept the row and SHALL NOT count it as refused.
10. WHEN a row has been returned by the parse function, THE Census_Push SHALL check before it is written that each count is a whole number of zero or above, or null in a Failure_Row, that the count keys are exactly `lead`, `grr`, `unknown` and `non_lead`, that the source key is one the Row_Module accepts, that the day parses as a UTC date, and that each text value is within its length cap.
11. IF a row fails a check of criterion 10, THEN THE Census_Push SHALL count the line as refused under a Reason_Code taken from the fixed list and SHALL NOT write the row.

### Requirement 8: Row selection

**User Story:** As the Head_Chef, I want one row per city per day and a bounded batch, so that a long file cannot overload the store.

#### Acceptance Criteria

1. WHEN the accepted rows of a file are known, THE Census_Push SHALL pass them to `dayRows` to pick one row per source and UTC day.
2. THE `dayRows` function SHALL keep, for each Row_Key, the earliest Success_Row, or the earliest Failure_Row when that Row_Key has no Success_Row.
3. THE Census_Push SHALL send at most one row for each Row_Key in a Table_Run.
4. IF `dayRows` returns more than 2,000 rows, THEN THE Census_Push SHALL keep the 2,000 rows with the latest day, breaking a tie by source key in ascending order.
5. WHEN rows are dropped by the cap of criterion 4, THE Census_Push SHALL report their number as capped in the Summary_Line.
6. WHEN the file ends with bytes that have no newline, THE Census_Push SHALL report them as pending in the Summary_Line.
7. THE Census_Push SHALL send at most 2,000 rows per table in one execution.
8. WHEN a Failure_Row is selected, THE Census_Push SHALL insert it with its null counts.

### Requirement 9: Writing to the store

**User Story:** As the Head_Chef, I want inserts that cannot overwrite or delete anything, so that a bad file can never damage stored history.

#### Acceptance Criteria

1. THE Census_Push SHALL send every statement with its values as parameters and with no value written into the statement text.
2. THE Rows_Module SHALL take each table name, each column list and the parameter order only from the Table_Exports and from `rowValues`, and SHALL hold no copy of them.
3. WHEN a Table_Run has at least one row, THE Census_Push SHALL send one multi-row `INSERT` statement for that table, ending in `ON CONFLICT (source, day) DO NOTHING`.
4. THE Census_Push SHALL send that `INSERT` as a single statement, which is its own transaction, and SHALL send no `BEGIN` and no `COMMIT`.
5. THE Census_Push SHALL send no statement other than `INSERT` and `SELECT`.
6. IF the `INSERT` fails, THEN THE Census_Push SHALL print `census-push: fail db-error` with the table name, finish the other Table_Run, and exit with code 1.
7. WHEN a Table_Run has no rows, THE Census_Push SHALL send no `INSERT` for that table.
8. WHEN the Census_Push creates its database client, THE Census_Push SHALL set the `pg` type parser for the DATE type, OID 1082, to return the stored text unchanged, before it sends any query.
9. THE Census_Push SHALL read each stored day as text in the form `YYYY-MM-DD`.

### Requirement 10: Read-back and comparison

**User Story:** As the Head_Chef, I want to learn when the store already holds a different row for the same city and day, so that a silent mismatch is noticed.

#### Acceptance Criteria

1. WHEN the `INSERT` of a Table_Run has finished, THE Census_Push SHALL send one parameterized `SELECT` that reads the stored rows for the Row_Keys of that Table_Run.
2. THE Census_Push SHALL convert each stored row with `parseStoredRow` and compare every field with the row from the file.
3. IF a stored row differs from the file row in any field, THEN THE Census_Push SHALL print `differs <source> <day>` for that Row_Key.
4. IF a Row_Key is absent from the `SELECT` result after a finished `INSERT`, THEN THE Census_Push SHALL treat it as a database error, print `census-push: fail db-error` with the table name and exit with code 1.
5. WHEN a stored row differs, THE Census_Push SHALL report it as differs and SHALL leave the stored row unchanged.
6. WHEN the file row is a Failure_Row, THE Census_Push SHALL compare its null counts with the stored values like any other field.

### Requirement 11: Output

**User Story:** As the Head_Chef, I want the journal to show what happened without showing any data, so that the log is safe to share.

#### Acceptance Criteria

1. THE Census_Push SHALL print only file names, source keys, days, counts and Reason_Codes, and no other text derived from a file line or a Store value.
2. THE Census_Push SHALL print no part of the connection string, no address, no coordinate, no raw city value and no part of any error message, error stack or URL.
3. WHEN a Table_Run ends, THE Census_Push SHALL print one Summary_Line holding the file name, lines read, refused lines per Reason_Code, pending lines, inserted rows, rows already there, differing rows and capped rows.
4. THE Census_Push SHALL print a source key or a day only when it matches the key pattern `^[a-z][a-z0-9]{0,31}$` or the day pattern `^\d{4}-\d{2}-\d{2}$`.
5. THE Census_Push SHALL write all output to stdout.
6. IF any step throws an unexpected error, THEN THE Census_Push SHALL print `census-push: fail unexpected` and exit with code 1.

### Requirement 12: Exit codes

**User Story:** As the Head_Chef, I want systemd to mark a bad run as failed, so that `systemctl status` shows it.

#### Acceptance Criteria

1. WHEN both files were read and both inserts finished, THE Census_Push SHALL exit with code 0.
2. IF any file was refused or any database step failed, THEN THE Census_Push SHALL exit with code 1.
3. IF the arguments are invalid, THEN THE Census_Push SHALL exit with code 2.
4. WHEN the only problems of a run are refused lines or differing rows, THE Census_Push SHALL exit with code 0.

### Requirement 13: Service unit

**User Story:** As the Head_Chef, I want the service to hold nothing it does not need, so that a flaw in Census_Push has little to reach.

#### Acceptance Criteria

1. THE Service_Unit SHALL set `User` and `Group` to `aavi-census`.
2. THE Service_Unit SHALL set `LoadCredential=db-url:/etc/aavi-census/db.url`.
3. THE Service_Unit SHALL set `ExecStart=/usr/local/bin/node /opt/aavi-census/census-push.mjs --data /home/ubuntu/.kiro/crew/apps/aavi-watch/data --owner-uid 1000`.
4. THE Service_Unit SHALL hold no `Environment` line and no `EnvironmentFile` line.
5. THE Service_Unit SHALL set `NoNewPrivileges=yes`, `ProtectSystem=strict`, `ProtectHome=read-only`, `PrivateTmp=yes`, `PrivateDevices=yes`, `ProtectKernelTunables=yes`, `ProtectKernelModules=yes`, `ProtectControlGroups=yes`, `RestrictSUIDSGID=yes` and `LockPersonality=yes`.
6. THE Service_Unit SHALL set `RestrictAddressFamilies=AF_INET AF_INET6`, an empty `CapabilityBoundingSet=` and `SystemCallFilter=@system-service`.
7. THE Service_Unit SHALL set `UMask=0077`, `MemoryMax=256M` and `TimeoutStartSec=120`.
8. THE Service_Unit SHALL leave `MemoryDenyWriteExecute` unset, because Node needs memory that is both writable and executable for its compiler.
9. THE Service_Unit SHALL set `Type=oneshot`, so that the timer sees the run end.
10. THE Service_Unit SHALL load the credential only through `LoadCredential`, which places it in systemd's credential store.
11. THE Service_Unit SHALL run Census_Push from `/opt/aavi-census/census-push.mjs`, a path that is root-owned and not writable by `ubuntu`.
12. THE Census_Push SHALL load no module, no configuration and no file from the home folder of `ubuntu` or from its environment, other than reading the Census_File and the Fields_File.

### Requirement 14: Timer unit

**User Story:** As the Head_Chef, I want the push to run after the daily census, so that each day's rows arrive the same morning.

#### Acceptance Criteria

1. THE Timer_Unit SHALL run the Service_Unit at 07:30 UTC and at 12:30 UTC every day.
2. THE Timer_Unit SHALL set `OnBootSec=5min`.
3. THE Timer_Unit SHALL set `Persistent=true`.
4. THE Timer_Unit SHALL hold an `[Install]` section with `WantedBy=timers.target`.

### Requirement 15: Install script

**User Story:** As the Head_Chef, I want one script that sets up the user, folders, access and units, so that a second run changes nothing.

#### Acceptance Criteria

1. IF the Install_Script is not run as root, THEN THE Install_Script SHALL print a refusal and exit non-zero before it changes anything.
2. WHEN the Install_Script runs, THE Install_Script SHALL create the system user `aavi-census` with no home folder and no login shell, only when that user does not exist.
3. THE Install_Script SHALL create `/etc/aavi-census` owned by root with mode 0700 and leave `db.url` in it untouched.
4. THE Install_Script SHALL create `/opt/aavi-census` owned by root with mode 0755 and install `census-push.mjs` into it owned by root with mode 0644, so that `ubuntu` cannot write the program.
5. THE Install_Script SHALL grant `aavi-census` search permission (`x`) by ACL on `/home/ubuntu`, `/home/ubuntu/.kiro`, `/home/ubuntu/.kiro/crew`, `/home/ubuntu/.kiro/crew/apps` and `/home/ubuntu/.kiro/crew/apps/aavi-watch`.
6. THE Install_Script SHALL grant `aavi-census` read and search permission by ACL on the Data_Folder, with a matching default ACL.
7. WHERE `census.jsonl` or `fields.jsonl` exists in the Data_Folder, THE Install_Script SHALL grant `aavi-census` read permission on that file by ACL.
8. THE Install_Script SHALL install the Service_Unit and the Timer_Unit into `/etc/systemd/system` owned by root with mode 0644, reload systemd, and enable the timer.
9. WHEN each step runs, THE Install_Script SHALL print one line that names the step.
10. THE Install_Script SHALL print no credential and no content of any file in `/etc/aavi-census`.
11. WHEN the Install_Script runs a second time, THE Install_Script SHALL leave the system in the same state as after the first run.
12. IF the file `census-push.mjs` is missing from `dist/`, THEN THE Install_Script SHALL exit non-zero before it changes anything.

### Requirement 16: Uninstall script

**User Story:** As the Head_Chef, I want one script that removes everything the installer added, so that retiring the feature leaves no credential behind.

#### Acceptance Criteria

1. IF the Uninstall_Script is not run as root, THEN THE Uninstall_Script SHALL print a refusal and exit non-zero before it changes anything.
2. WHEN the Uninstall_Script runs, THE Uninstall_Script SHALL disable and stop the timer, remove both units, and reload systemd.
3. WHEN the Uninstall_Script runs, THE Uninstall_Script SHALL remove the ACL entries of `aavi-census` that the Install_Script added, including the default ACL entry.
4. WHEN the Uninstall_Script runs, THE Uninstall_Script SHALL remove `/opt/aavi-census` and `/etc/aavi-census`, including `db.url`, so that a reinstall needs a freshly rotated password.
5. WHEN the Uninstall_Script runs, THE Uninstall_Script SHALL remove the user `aavi-census`.
6. WHEN the Uninstall_Script runs on a system where some pieces are already gone, THE Uninstall_Script SHALL finish the remaining steps and exit zero.
7. WHEN each step runs, THE Uninstall_Script SHALL print one line that names the step, and print no credential.

### Requirement 17: Operator notes

**User Story:** As the Head_Chef, I want written notes for this feature next to the existing server notes, so that I can check, rotate and explain it later.

#### Acceptance Criteria

1. THE Ops_Readme SHALL gain a section for Census_Push that states what it reads, what it can reach and what it cannot reach.
2. THE Ops_Readme SHALL state how to check a run with `systemctl status aavi-census-push.service` and `journalctl -u aavi-census-push.service`.
3. THE Ops_Readme SHALL state how to rotate the writer password with `db/setup.mjs --rotate` in the `aavi` repository, and that the new value is then placed in `/etc/aavi-census/db.url` with mode 0600.
4. THE Ops_Readme SHALL state why Census_Push is not a Crew job: the Crew sandbox has no write fence, so a job inside Crew could reach the credential.
5. THE Ops_Readme SHALL name the registered agent file as `aavi-watch--aavi-onboarder.json`.

### Requirement 18: Test coverage

**User Story:** As the Head_Chef, I want tests that use real files and a recording fake database, so that the safety rules are proven without a network.

#### Acceptance Criteria

1. THE test suite SHALL use real temporary files and a fake database client that records every query text and every parameter list, and SHALL open no network connection.
2. THE test suite SHALL cover a symbolic link, a FIFO, a folder, a file owned by a different uid, a file of 8,388,609 bytes, a line of 65,537 bytes and a final line with no newline, each handled as Requirements 6 and 7 state.
3. THE test suite SHALL check that every recorded statement is an `INSERT` or a `SELECT`, that every statement text holds no row value, and that every `INSERT` holds `ON CONFLICT (source, day) DO NOTHING`.
4. THE test suite SHALL plant a marker string inside census lines of every fate (accepted, refused by the parser, too long, unterminated) and check that the marker appears in no stdout or stderr output.
5. THE test suite SHALL check that the connection string appears in no stdout or stderr output, including when the fake client throws an error that holds it.
6. THE test suite SHALL check that the credential is read from `CREDENTIALS_DIRECTORY` only and that a `DATABASE_URL` in the environment changes nothing.
7. FOR ALL files generated from random valid and broken lines, in at least 200 generated files, THE Census_Push SHALL send no row that `parseCensusLine` or `parseFieldsLine` refused and no more than one row per Row_Key.
8. THE test suite SHALL run `sh -n` on `install.sh` and `uninstall.sh`, and SHALL check that `install.sh` refuses when the user id is not 0.
9. THE test suite SHALL check that the Push_Bundle imports only Node built-in modules and matches a fresh build.
10. THE test suite SHALL check that Failure_Rows with null counts are inserted for both tables, and that a line which breaks a rule is refused and counted under a Reason_Code.
11. FOR ALL generated sets of rows with several rows per Row_Key, THE `dayRows` selection used by Census_Push SHALL keep the earliest Success_Row, or the earliest Failure_Row when the Row_Key has no Success_Row.
12. THE test suite SHALL check that table names, column lists and parameter order in each statement equal the Table_Exports and `rowValues` output, that no statement is `BEGIN` or `COMMIT`, and that the DATE type parser returns text unchanged.
13. THE test suite SHALL check that a Row_Key missing from the `SELECT` result after an `INSERT` gives exit code 1, and that a stored row that differs is reported as differs and never updated.
14. THE test suite SHALL check that the capped and pending numbers appear in the Summary_Line, and that a log line holds no address, coordinate or raw city value.
15. THE test suite SHALL check that the program opens no path outside the Census_File and the Fields_File.

### Requirement 19: City onboarding codes

**User Story:** As the Head_Chef, I want the onboarding agent to record Census codes for each city, so that I can check them against the source.

#### Acceptance Criteria

1. THE Onboard_Skill SHALL state that, from `@aavi/sources` 0.10.0, every spec's locality needs Census codes.
2. THE Onboard_Skill SHALL instruct the agent to read the codes from the Census geographies call for the city's test building, at `https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress` with `benchmark` `Public_AR_Current`, `vintage` `Current_Current` and `format` `json`.
3. THE Onboard_Skill SHALL instruct the agent to take `stateFips` from the `States` result.
4. THE Onboard_Skill SHALL instruct the agent to take `placeGeoids` from the `Incorporated Places` result for a city utility.
5. WHEN a utility serves a whole county or a whole state, THE Onboard_Skill SHALL instruct the agent to use `countyGeoids` or no list, and to give the spec a `cityField` or a `zipField`.
6. THE Onboard_Skill SHALL instruct the agent to write the codes it read, and the matched address from the response, into the run record.
7. THE Onboard_Skill SHALL keep the existing key rule, steps and limits unchanged except for the added instructions and the run record fields.

### Requirement 20: Version

**User Story:** As the Head_Chef, I want the App version to change with this release, so that Crew shows which build is installed.

#### Acceptance Criteria

1. THE Manifest SHALL set `version` to `0.4.0`.
2. THE Manifest SHALL keep every other field unchanged.
3. THE Census_Bundle SHALL differ from the 0.3.0 build only by the code that comes from the new `@aavi/sources` version.

## Invariant traceability

| Invariant | What it requires of this job | Requirements that uphold it |
| --- | --- | --- |
| C16 | Before any row is written: counts are whole numbers of zero or above, class keys are the four classes, the source key exists, dates parse and text is capped. A failing line is not written and is counted under a Reason_Code. One bad line never stops the others. | 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11, 8.1, 8.2, 18.7, 18.10 |
| C40 | No address, coordinate or raw city value is written to a log. Logs hold file names, source keys, dates, counts and Reason_Codes only. | 5.6, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 18.4, 18.5, 18.14 |
| C46 | The push holds nothing it does not need: its own system user, the credential from systemd's credential store only, regular files owned by the given uid only, no link followed, file, line and row caps, a partial last line left for later, a root-owned program and units that `ubuntu` cannot write, nothing loaded from the home folder or environment of `ubuntu`, and logs with Reason_Codes and never line content. | 4.1 to 4.5, 6.1 to 6.8, 7.2, 7.3, 8.4, 8.7, 11.2, 13.1, 13.2, 13.4, 13.10, 13.11, 13.12, 15.2, 15.4 |
| C47 | The push reads only `data/census.jsonl` and `data/fields.jsonl`, never `data/agent-runs/` and never the agent's repository clone. Anything running as `ubuntu` can write those two files. That is a named non-goal, so the Store's constraints and the checks of this job bound what a forged line can do. | 3.1, 6.2, 6.11, 7.10, 7.11, 8.4, 8.7, 9.5, 13.12, 18.15 |
| C48 | The Store enforces its own rules: one row per source and UTC day, known sources only, counts that sum, no future or too-early times. The writer role can only insert and read. A stored row that differs from the file is reported as differs and never changed. | 9.3, 9.5, 10.3, 10.4, 10.5, 18.3, 18.13 |
