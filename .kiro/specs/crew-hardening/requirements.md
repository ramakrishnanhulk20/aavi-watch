# Requirements Document

## Introduction

This spec holds the fixes from the backend review of the Crew App and the census push, to land before the owner's audit. It ships as version 0.5.0 of the App. The nine numbered fixes of the review map to Requirements 1 to 11 (fix 9 is split into three). Requirements 12 to 14 cover the version, the test rule and the summary line.

The sandbox can write `data/`, so anything an agent writes there is untrusted by code that runs outside the sandbox. Several fixes follow from that.

Six Aavi invariants apply. This spec states each in its own wording.

- C14: a field change is never lost.
- C15: a sharp drop is flagged. The threshold is a fall of more than 10 percent in the lead count or the unknown count, against the previous ok line of the same source.
- C16: one bad row never stops the push for other sources.
- C34 and C47: no file in `data/` is trusted by code that runs outside the sandbox.
- C35: the caps and their counters cannot be touched by an agent. Only one agent session runs at a time, and none runs while its pull request is open.
- C46: the push keeps working as the files grow.

The spec `crew-app-complete` defines C34 and C35 differently. In this spec the meanings above apply. C40 (no address, coordinate, raw city value or connection string in any output) and C48 (the push only inserts and reads, and a differing stored row is reported and never changed) apply as in `.kiro/specs/census-push`.

Assumptions recorded for this spec:

- A count-drop flag is not raised when a source has no previous ok line, or when the previous count is 0.
- A refused-source reason code comes from a fixed list. A database message is never printed.
- Skipped bytes are one count per file in the summary line.
- The summary line is at most 200 characters.
- A failure prints a short kind only.

## Glossary

- **App**: The Aavi Watch Kiro Crew App in this repository.
- **Census_Job**: The scheduled command that runs `dist/census.mjs` once a day and writes a dated line per source.
- **Census_Push**: The program that reads `data/census.jsonl` and `data/fields.jsonl` and inserts rows into the Store.
- **Store**: The database that receives the push, with its `sources` table and the tables for census and field rows.
- **Gateway**: The Python code in `backend/autofix.py` and `backend/routes.py`, which runs outside the sandbox.
- **Onboard_Script**: `scripts/onboard.sh`.
- **Install_Script**: `ops/census-push/install.sh`.
- **Sandbox**: The Crew sandbox in which agents and the Census_Job run. It can write `data/`.
- **Data_Folder**: The `data/` folder of the App.
- **State_Folder**: `/home/ubuntu/.aavi-watch-state`, the one folder for the Ledger and the Run_Counter. The head chef seals it from the Sandbox with Crew's `sandbox_readonly_paths`.
- **State_Folder_Constant**: The single constant in the code that holds the State_Folder path.
- **Ledger**: The file `autofix.json`, which holds the caps on agent fixes.
- **Run_Counter**: The file `onboard-runs.jsonl`, which counts onboard runs.
- **Lock_File**: A lock file in the State_Folder, held while an agent session runs.
- **Agent_Session**: A running session of any aavi agent: the App's own job or an owner's onboard job.
- **FIX_Run**: A run that the App starts to fix one source.
- **Open_PR_Check**: The GitHub query, the same request the Onboard_Script uses, for an open pull request from `crew/fix-<key>` or `crew/onboard-<key>`.
- **Source_Key**: The key of a city source, for example the key used in `census.jsonl`.
- **Sources_List**: The file `dist/sources.json`, built at build time from the vendored package and shipped in the sealed app folder.
- **Vendored_Package**: The tarball `vendor/aavi-sources-0.11.1.tgz` that holds `@aavi/sources`.
- **Head_Chef**: The owner who places the Vendored_Package and gives its SHA-256.
- **Safe_Read**: Open a file with no-follow and non-blocking flags, then check by fstat on the open handle that it is a regular file owned by the app's user, then read.
- **Safe_Write**: Create a temporary file with `O_CREAT|O_EXCL|O_NOFOLLOW` under a random name in the same folder, write it, then rename it over the target.
- **Safe_Append**: Open a file for append with `O_NOFOLLOW`.
- **Refusal_Word**: One fixed word logged when a link, a FIFO or a folder is found at a path the Gateway or the Onboard_Script would open.
- **Flags_File**: `data/flags.json`, which holds the flags the dashboard shows.
- **Fields_File**: `data/fields.jsonl`, which holds one baseline line per source for the fingerprint of its published fields.
- **Field_Flag**: The flag kind that records a change in a city's data fields.
- **Count_Drop_Flag**: The second flag kind in the Flags_File, raised by a sharp drop in counts.
- **Previous_Ok_Line**: The most recent line in `data/census.jsonl` for the same source with status ok that came before the current line.
- **Refused_Source**: A source whose rows the Census_Push did not insert, for example a city in the package that is not yet in the Store's `sources` table.
- **Reason_Code**: A code from a fixed list that names why a source was refused.
- **Tail_Window**: The last 8 MB (8,388,608 bytes) of a file.
- **Summary_Line**: The one line of output of the Census_Job or the Census_Push, at most 200 characters.
- **Failure_Kind**: A short fixed word that names a failure. It never holds a message, a stack or a URL.

## Requirements

### Requirement 1: Hand-off of the vendored package (review fix 1)

**User Story:** As the head chef, I want the App to use the exact package tarball I supply, so that the one classifier Aavi uses everywhere is the one the App counts with.

#### Acceptance Criteria

1. WHEN the Head_Chef has placed the Vendored_Package and given its SHA-256, THE App build SHALL compare the SHA-256 of the tarball with the given value before any other step uses the tarball.
2. IF the SHA-256 of the tarball differs from the given value, THEN THE App build SHALL stop with the Failure_Kind `hash` and make no change to `package.json`.
3. WHEN the SHA-256 matches, THE App build SHALL check that the Vendored_Package exports `fieldFingerprint`.
4. IF the Vendored_Package does not export `fieldFingerprint`, THEN THE App build SHALL stop with the Failure_Kind `export` and make no change to `package.json`.
5. WHEN both checks pass, THE App SHALL point the `@aavi/sources` dependency in `package.json` and the lockfile at `vendor/aavi-sources-0.11.1.tgz` and rebuild `dist/census.mjs`.
6. THE App SHALL take the tarball from the Head_Chef only, without cloning any repository and without packing any source.
7. THE rebuilt `dist/census.mjs` SHALL import nothing except Node built-ins.

### Requirement 2: No file in data/ is trusted outside the sandbox (review fix 2; C34, C47)

**User Story:** As the owner, I want code that runs outside the sandbox to treat every file in `data/` as untrusted, so that an agent cannot use a planted link or FIFO to make the Gateway write or block.

#### Acceptance Criteria

1. WHEN the Gateway or the Onboard_Script reads a file in the Data_Folder, THE reader SHALL use Safe_Read.
2. WHEN the Gateway or the Onboard_Script writes a file in the Data_Folder, THE writer SHALL use Safe_Write.
3. WHEN the Gateway or the Onboard_Script appends to a file in the Data_Folder, THE writer SHALL use Safe_Append.
4. THE Gateway SHALL apply criteria 1 to 3 in `backend/autofix.py` and `backend/routes.py`, and THE Onboard_Script SHALL apply them in `scripts/onboard.sh`.
5. IF a link, a FIFO or a folder is found at a path that criteria 1 to 3 would open, THEN THE reader or writer SHALL refuse to open it and log one Refusal_Word.
6. IF the file found by Safe_Read is not owned by the app's user, THEN THE reader SHALL refuse to read it and log one Refusal_Word.
7. WHEN a link is planted at the temporary name of the Ledger, THE Gateway SHALL leave the target of the link unwritten.
8. WHEN a FIFO is planted at `flags.json`, THE Gateway SHALL finish its round without blocking.
9. THE Refusal_Word log line SHALL hold the fixed word only, with no path, no link target and no file content.

### Requirement 3: Caps and counters out of reach of agents (review fix 3; C35)

**User Story:** As the owner, I want the Ledger and the Run_Counter kept where an agent cannot write, so that an agent cannot raise its own caps or reset its own counters.

#### Acceptance Criteria

1. THE Gateway and the Onboard_Script SHALL keep the Ledger and the Run_Counter in the State_Folder and not in the Data_Folder.
2. THE App SHALL hold the State_Folder path in the one State_Folder_Constant.
3. IF the State_Folder is missing, THEN THE Gateway SHALL create it with mode 0700.
4. WHEN the build runs, THE App build SHALL write the Sources_List from the Vendored_Package into `dist/sources.json`.
5. WHEN the Gateway checks a Source_Key, THE Gateway SHALL check it against the Sources_List.
6. THE Gateway SHALL leave `data/sources.json` unread for the purpose of validating a Source_Key.
7. IF a Source_Key is not in the Sources_List, THEN THE Gateway SHALL refuse the request.
8. THE Gateway SHALL apply Safe_Read, Safe_Write and Safe_Append of Requirement 2 to files in the State_Folder.

### Requirement 4: One agent session at a time (review fix 4; C35)

**User Story:** As the owner, I want at most one agent session to run, and none while its pull request is open, so that agents never overlap or pile up pull requests.

#### Acceptance Criteria

1. WHEN the App is about to start a FIX_Run, THE App SHALL read the Agent_Sessions through `ctx.cron`, covering the App's own job and the owner's onboard jobs.
2. IF any Agent_Session is running, THEN THE App SHALL skip the FIX_Run.
3. IF the Lock_File in the State_Folder is held, THEN THE App SHALL skip the FIX_Run.
4. WHEN no Agent_Session is running and the Lock_File is free, THE App SHALL run the Open_PR_Check for the Source_Key.
5. IF the Open_PR_Check finds an open pull request from `crew/fix-<key>` or `crew/onboard-<key>`, THEN THE App SHALL skip the FIX_Run.
6. IF the Open_PR_Check fails for any reason, THEN THE App SHALL skip the FIX_Run and stay idle.
7. WHEN the Onboard_Script starts a FIX_Run, THE Onboard_Script SHALL take the same Lock_File and make the same Open_PR_Check.
8. WHEN the App sets the message of a job, THE App SHALL first confirm that the job is the App's own.
9. THE confirmation in criterion 8 SHALL check `timeout_secs` and `persistent_session` of the job.
10. IF the confirmation in criterion 8 fails, THEN THE App SHALL leave the message unset and skip the FIX_Run.

### Requirement 5: A field change is never lost (review fix 5; C14)

**User Story:** As the owner, I want a change in a city's data fields to reach the flags before the baseline moves, so that a failed save cannot hide the change.

#### Acceptance Criteria

1. WHEN the Census_Job finds that the fingerprint of a source differs from its baseline, THE Census_Job SHALL save the Field_Flag to the Flags_File before it appends the new baseline line to the Fields_File.
2. IF saving the Field_Flag fails, THEN THE Census_Job SHALL leave the Fields_File unchanged and exit with code 1.
3. THE Census_Job SHALL compute each fingerprint with `fieldFingerprint` from the Vendored_Package.
4. THE App SHALL contain no local fingerprint function in `src/`.
5. WHERE a city publishes coded values, THE fingerprint SHALL include them, as `fieldFingerprint` does.

### Requirement 6: A sharp drop is flagged (review fix 6; C15)

**User Story:** As the owner, I want a sharp fall in a city's lead or unknown count to be flagged, so that a broken or shrunken source is seen early.

#### Acceptance Criteria

1. WHEN the Census_Job writes an ok line for a source, THE Census_Job SHALL compare the lead count and the unknown count of that line with those of the Previous_Ok_Line of the same source.
2. IF either count has fallen by more than 10 percent against the Previous_Ok_Line, THEN THE Census_Job SHALL raise a Count_Drop_Flag for that source in the Flags_File.
3. IF a source has no Previous_Ok_Line, THEN THE Census_Job SHALL raise no Count_Drop_Flag for it.
4. IF the count in the Previous_Ok_Line is 0, THEN THE Census_Job SHALL raise no Count_Drop_Flag for that count.
5. IF a count has fallen by exactly 10 percent, THEN THE Census_Job SHALL raise no Count_Drop_Flag for that count.
6. THE dashboard SHALL show the Count_Drop_Flag.
7. WHEN a Count_Drop_Flag is raised, THE App SHALL start no agent.
8. THE Count_Drop_Flag SHALL hold the source key and the two counts, and no address.

### Requirement 7: One bad row never stops the push for other sources (review fix 7; C16)

**User Story:** As the owner, I want a source that the Store refuses to leave all other sources going in, so that one new city in the package does not block the daily push.

#### Acceptance Criteria

1. WHEN the Census_Push inserts rows, THE Census_Push SHALL send one INSERT per source per table.
2. IF the Store refuses the rows of a source, THEN THE Census_Push SHALL record that source as a Refused_Source and go on with the next source.
3. THE Census_Push SHALL take the Reason_Code of a Refused_Source from a fixed list.
4. THE Census_Push SHALL print no database message for a Refused_Source.
5. THE Summary_Line SHALL name each Refused_Source with its Reason_Code.
6. IF any source was refused, THEN THE Census_Push SHALL exit with code 1.
7. IF no source was refused, THEN THE Census_Push SHALL keep the exit code it had before this change for that run.
8. WHEN a city is in the Vendored_Package but not in the `sources` table of the Store, THE Census_Push SHALL insert the rows of all other sources and name that city as a Refused_Source.
9. THE Census_Push SHALL keep every statement an insert that does nothing on conflict, or a read, as C48 requires.

### Requirement 8: The push keeps working as the files grow (review fix 8; C46)

**User Story:** As the owner, I want the push to keep running as the data files grow, so that a large file does not stop it.

#### Acceptance Criteria

1. WHEN the Census_Push reads a file larger than the Tail_Window, THE Census_Push SHALL read only the Tail_Window, by position, on the open handle that was opened with no-follow.
2. WHEN the Census_Push has read a Tail_Window that starts inside a file, THE Census_Push SHALL drop the first partial line.
3. WHEN the Census_Push reads a file, THE Census_Push SHALL report the number of bytes it skipped, with 0 for a file that fits in the Tail_Window.
4. THE Summary_Line SHALL carry one skipped-bytes count per file.
5. IF a file is larger than the Tail_Window, THEN THE Census_Push SHALL go on with the lines it has read and not refuse the file.

### Requirement 9: Install script limits (review fix 9a)

**User Story:** As the owner, I want the install script to grant only the read access it needs and to refuse unsafe folders, so that installing does not widen access to `data/`.

#### Acceptance Criteria

1. WHEN the Install_Script runs, THE Install_Script SHALL set read access on `data/census.jsonl` and `data/fields.jsonl` only.
2. THE Install_Script SHALL set no default ACL on the Data_Folder.
3. IF the folder the Install_Script runs from is not owned by root, THEN THE Install_Script SHALL refuse to run and exit with a non-zero code.
4. IF a link is found at any path the Install_Script touches, THEN THE Install_Script SHALL refuse to go on and exit with a non-zero code.

### Requirement 10: The differs report (review fix 9b)

**User Story:** As the owner, I want the differs report to tell a harmless rerun from a planted row, so that I can judge a differing row quickly.

#### Acceptance Criteria

1. WHEN a stored failure row for a source and day meets a later success row for the same source and day, THE Census_Push SHALL print the differs line with a marker that says a later success exists for that day.
2. WHEN a stored row differs and no such later success exists, THE Census_Push SHALL print the differs line without that marker.
3. THE Census_Push SHALL change no stored row, as C48 requires.
4. THE differs line SHALL hold the source key, the day and the marker only.

### Requirement 11: Operations README (review fix 9c)

**User Story:** As the owner, I want `ops/README.md` to describe what the scripts now do, so that I can audit them against it.

#### Acceptance Criteria

1. THE file `ops/README.md` SHALL describe the read access of the Install_Script as the two census files only.
2. THE file `ops/README.md` SHALL state the root-owned folder rule and the link refusal of the Install_Script.
3. THE file `ops/README.md` SHALL describe the marker of the differs report.
4. THE file `ops/README.md` SHALL describe the Tail_Window and the skipped-bytes count.
5. THE file `ops/README.md` SHALL describe the Refused_Source reason codes.

### Requirement 12: Version 0.5.0

**User Story:** As the owner, I want the version to show this release, so that I can tell which build runs.

#### Acceptance Criteria

1. THE App SHALL carry the version 0.5.0 in `package.json`, `package-lock.json` and `app.json`.
2. THE rebuilt `dist/census.mjs` SHALL be committed in the same change as the version.

### Requirement 13: Every fix has a test that fails before and passes after

**User Story:** As the owner, I want each fix proven by a test, so that I know the test would catch the fault.

#### Acceptance Criteria

1. THE App SHALL have at least one test for each of Requirements 1 to 11.
2. WHEN a test for a fix runs against the code from before that fix, THE test SHALL fail.
3. WHEN a test for a fix runs against the code after that fix, THE test SHALL pass.
4. THE App SHALL have a test named "a link at the ledger's temporary name never makes the gateway write its target".
5. THE App SHALL have a test named "a FIFO at flags.json never blocks a round".
6. THE tests SHALL use vitest and fast-check for the TypeScript code.

### Requirement 14: Output limits and invariant coverage

**User Story:** As the owner, I want the output to stay short and free of private data, so that the scheduler shows it and nothing private leaks.

#### Acceptance Criteria

1. THE Summary_Line SHALL be at most 200 characters.
2. IF the names of Refused_Sources and the skipped-bytes counts do not fit in 200 characters, THEN THE Census_Push SHALL shorten the Summary_Line to 200 characters and keep the exit code.
3. WHEN a run fails, THE App SHALL print the Failure_Kind only, with no message, no stack and no URL.
4. THE App SHALL print, store and log no home address, no coordinate, no raw city value and no connection string, as C40 requires.
