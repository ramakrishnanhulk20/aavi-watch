# Requirements Document

## Introduction

This spec holds the second round of fixes from the owner's review of the Crew App, the census push and the server files. It ships as version 0.6.0 of the App and needs Kiro Crew 0.13.1 or newer. The twelve numbered items of the review map to Requirements 1 to 13. Requirement 14 covers the docs, Requirement 15 the version, Requirements 16 and 17 the test rule and the output limits, and Requirement 18 the order of the work. Requirements 19 to 31 hold the review fixes A to M that came after the first waves, and Requirement 32 places them in a new wave right after the checkpoint at task 11 and before the vendor STOP. Requirements 33 to 40 hold the eight items of the owner's third review, one requirement per item in the owner's order (item 6 is a design text fix only). Requirement 41 places them in a second fix wave right after the checkpoint at task 13 and before the vendor STOP, ends that wave with a checkpoint at task 15, and sets the test rule for the wave. Requirements 42 to 46 hold the five items of the owner's fourth review, one requirement per item in the owner's order: one root install path (42), the daily cap counting a run when either of its records exists (43), owner commands that run as written (44), the server hardening text (45), and proof and test leftovers (46). Requirement 47 places them in a third fix wave, task 16, right after the checkpoint at task 15 and before the vendor STOP, ends that wave with a checkpoint, and sets the test rule for the wave. The vendor hand-off and every task after it move down by three task numbers in total: two from the second fix wave and one from the third. Requirements 48 to 53 hold a fourth fix wave, tasks 16.11 to 16.17: the shared doc rules and their fixtures (48), the End_Line counted toward the daily cap (49), PATH set and exported in every root script with exact refusal messages (50), the settings and the proof of `ops/server/README.md` (51), the PR tool install and the home folder wording (52), and the order of the wave with its checkpoint (53). Requirements 54 to 57 hold a fifth fix wave, tasks 16.18 to 16.23: general doc rules in place of fixed windows and fixed lists (54), the gate in `uninstall.sh` (55), the wording of the three doc files (56), and the order of the wave with its checkpoint (57). Requirements 58 and 59 hold a sixth fix wave, tasks 16.24 and 16.25: four text fixes in `ops/README.md` with their tests (58), and the order of the wave with its checkpoint (59). Where a later requirement names an earlier criterion that it replaces, the later one governs.

The sealed server gives the Sandbox a read-only view of `/home/ubuntu`, except for the folders that Requirement 45 lists. The folder `data/` is one of those exceptions, so the Sandbox can write `data/`, and so can any process that runs as `ubuntu`. Anything an agent writes there is untrusted by code that runs outside the Sandbox. Several fixes follow from that.

Seven Aavi threat model invariants apply. This spec states each in its own wording, which is the meaning used in the earlier specs `census-push`, `census-push-read-access`, `crew-app`, `crew-app-complete`, `crew-autofix`, `crew-hardening`, `relative-backend-imports` and `vendor-0-11-2`.

- C14: a field change is never lost, and a change of method is not a change of city.
- C15: a sharp drop is flagged by one rule, the one in `@aavi/sources`. The dashboard shows every flag the App can write.
- C34 and C47: no file the Sandbox can write is trusted by code that runs outside the Sandbox. Every such read is bounded in size, does not follow a link, does not block, and does not hold up the event loop.
- C35: an agent cannot touch the caps and their counters, and only one agent session runs at a time, whoever started it. A fix run reads nothing another session left behind.
- C46: root never acts by name on a path that `ubuntu` can write.
- C48: the push only inserts and reads. A differing stored row is reported and never changed. The label on that report never comes from the row under suspicion.

C16 (one bad row never stops the push for other sources) and C40 (no address, coordinate, raw city value or connection string in any output) apply as in `census-push`.

Assumptions recorded for this spec:

- The Vendored_Package `vendor/aavi-sources-0.12.0.tgz` does not exist yet. It comes after the aavi spec `m8-fixes-2` is built. The Head_Chef supplies the tarball and its SHA-256. No placeholder value stands in for either.
- The contract of `countDrops` comes from the aavi spec `m8-fixes-2`: `countDrops(days)` lists each day on which the lead count or the unknown count, each judged on its own, fell by more than 10 percent from the nearest earlier ok day of the same package version. For each listed day it says which counts fell, with the base value, the new value and the base day. This spec does not assume any other signature.
- The lease file is `agent.lease` in the State_Folder. A second field, `by`, holds `app` or `script`, so the App can tell its own lease from the script's.
- One residual risk is accepted for the Lease: two starters that find the same expired Lease within the same instant. Every other race between starters is closed.
- `scripts/onboard.sh` is an operator script that the owner runs by hand. It is not a scheduled job command. The rule against `$(...)`, backticks, braces, loops and variables other than `$HOME` applies only to the command string that a Crew job runs, so the script keeps its plain shell. The Crew call that the script makes is `kirocrew cron add`.
- A lease that is a link, is not a regular file, or does not parse counts as held. Only the owner removes such a lease.
- The lease has no field for the job id. The App finds its own job by name, as it does today.
- The `last_run_ts` of a job and the start time of a lease are compared as instants in time, whatever form Crew reports them in.
- A refused file never blocks the other file of the staging pair: an absent file is skipped, and any other refusal stops the push for that run with the unit failing.
- The staging tests need Linux (`O_NOFOLLOW`, `dir_fd`). On another platform they are skipped with a stated reason, and they run on the server and in the check that precedes each release.
- The owner proof of Requirement 11 is a manual check after install. Code cannot run a FIX run in a test.
- The Summary_Line is at most 200 characters.
- A failure prints a short kind only.

## Glossary

- **App**: The Aavi Watch Kiro Crew App in this repository.
- **Census_Job**: The scheduled command that runs `dist/census.mjs` once a day and writes a dated line per source.
- **Census_Push**: The program that reads the staged copies of `census.jsonl` and `fields.jsonl` and inserts rows into the Store.
- **Store**: The database that receives the push.
- **Gateway**: The Python code in `backend/autofix.py` and `backend/routes.py`, which runs outside the Sandbox.
- **Onboard_Script**: `scripts/onboard.sh`.
- **Install_Script**: `ops/census-push/install.sh`.
- **Uninstall_Script**: `ops/census-push/uninstall.sh`.
- **Sandbox**: The Crew sandbox in which agents and the Census_Job run. It can write the Data_Folder.
- **Data_Folder**: The `data/` folder of the App.
- **State_Folder**: `/home/ubuntu/.aavi-watch-state`, the folder for the Ledger, the Run_Counter and the Lease. The Sandbox cannot write it.
- **Ledger**: The file `autofix.json` in the State_Folder, which holds the caps on agent fixes.
- **Run_Counter**: The file `onboard-runs.jsonl` in the State_Folder. It holds start lines and, from this version, end lines.
- **Lease**: The one file `agent.lease` in the State_Folder that says an agent session may be running. It holds JSON with `kind`, `key`, `startedAt`, `expiresAt` and `by`.
- **Lease_Helper**: `backend/lease.py`. It imports the standard library only, runs as a script, and writes or removes a Lease. The Gateway and the Onboard_Script both use it.
- **LeaseHeld**: The refusal that the Lease_Helper reports when a live Lease already exists.
- **Count_Drops_Output**: The list that `countDrops` returns. Each entry names a day, which counts fell (`lead`, `unknown` or both), the base value, the new value and the base day.
- **Lease_Term**: 3,900 seconds, which is the 3,600 second job timeout plus a margin of 300 seconds. `expiresAt` is `startedAt` plus the Lease_Term.
- **Agent_Session**: A running session of any aavi agent: the App's own FIX job or a job the Onboard_Script created.
- **FIX_Run**: A run that the App or the Onboard_Script starts to fix one source.
- **End_Line**: A line in the Run_Counter with the fields `at`, `key`, `kind` (the fixed word `fix-end`), `status` and `startedAt`.
- **Fix_Job**: The App's own cron job `aavi-fix`, which stays disabled and runs only when the Gateway or the owner starts it.
- **Minimal_Context**: The Crew job setting `minimal_context`, which makes a run skip memory, lessons, skills and history. The Onboard_Script passes it as `--minimal-context`.
- **Skill_Path**: `/home/ubuntu/.kiro/crew/apps/aavi-watch/skills/onboard-city/SKILL.md`.
- **Vendored_Package**: The tarball `vendor/aavi-sources-0.12.0.tgz` that holds `@aavi/sources`.
- **Head_Chef**: The owner who places the Vendored_Package and gives its SHA-256.
- **Fingerprint_Scheme**: The value of `FINGERPRINT_SCHEME` exported by the Vendored_Package. It names the method that `fieldFingerprint` uses. A fields line does not record its scheme: a line with any coded value written as a plain string was hashed with `fields-v1`, and a line with no coded values hashes the same under both schemes.
- **Fields_File**: `data/fields.jsonl`, which holds one baseline line per source and run.
- **Baseline**: The newest line of a source in the Fields_File that holds a hash.
- **Field_Flag**: A flag in `data/flags.json` that records a change in a city's data fields. It has the lists `added`, `removed`, `changedTypes` and `changedCodes`.
- **Count_Drop_Flag**: A flag in `data/flags.json` that records a sharp drop in the lead count or the unknown count.
- **Flags_File**: `data/flags.json`.
- **Common_Part**: The part of two field lines that both schemes cover: the names, the types, and the code of each coded value. Labels are left out, because a `fields-v1` line has none.
- **Safe_Read**: Open a file with no-follow and non-blocking flags, check by fstat on the open handle that it is a regular file owned by the expected user, then read at most a given number of bytes.
- **MAX_JSON_BYTES**: The size bound in `routes.py` and `autofix.py` for a JSON file, 1,048,576 bytes.
- **Staging_Folder**: `/var/lib/aavi-census/staging`, owned by root with group `aavi-census` and mode 0750.
- **Staging_Script**: The root-owned Python script `stage-census.py` that copies the two census files into the Staging_Folder. It runs with `python3 -I` and uses the standard library only.
- **Source_Tree**: `/home/ubuntu/.kiro/crew/apps/aavi-watch/data` and every folder above it, which `ubuntu` can write or replace.
- **Refusal_Word**: One fixed word, printed when the Staging_Script or another checker refuses. It holds no path, no link target and no file content.
- **Differs_Line**: The line `differs <source> <day>` that the Census_Push prints for a stored row that differs from the file row.
- **Later_Ok_Label**: The marker `later-ok` at the end of a Differs_Line.
- **Open_PR_Check**: The GitHub query for an open pull request from `crew/fix-<key>` or `crew/onboard-<key>`.
- **Bot_Token_File**: `/run/aavi-bot/token`, minted by root.
- **FakeCron**: The test double for `ctx.cron` in `backend/tests/autofix_fakes.py`.
- **Summary_Line**: The one line of output of the Census_Job or the Census_Push, at most 200 characters.
- **Failure_Kind**: A short fixed word that names a failure. It holds no message, no stack and no URL.
- **Gate_1**: The shell check at the top of the Install_Script and of the Root_Copy_Script. It uses plain shell and `stat` only, and reads, runs and sources nothing from the checkout. It refuses a path that is a link, has an owner other than uid 0, or has any group or other write bit in its mode.
- **Gate_2**: The check `python3 -I "$here/root-only.py"` on the same list of paths as Gate_1. It runs after Gate_1 and before any copy, and it also catches a default ACL.
- **Install_Gates**: Gate_1 and Gate_2 together.
- **Root_Copy_Script**: `ops/census-push/root-copy.sh`, a sibling of the Install_Script that carries the Install_Gates inline and makes the copies from the checkout that the READMEs used to tell the owner to make by hand.
- **Run_Start_Record**: The evidence that the App started the run for a Lease: an entry for the key in the Ledger, or in the Gateway's in-memory record, whose `startedAt` equals the `startedAt` of the Lease. The Gateway writes it only after `run_job_async` answered `True`.
- **Cap_Decision**: The one function in `backend/dailycap.py` that takes the day, the lines of the Run_Counter and the Ledger, and answers whether the daily cap is reached.
- **Sandbox_Writable_Config**: A file or folder under `/home/ubuntu` that a tool outside the Sandbox reads as configuration or finds by search path, for example `/home/ubuntu/.curlrc` and `/home/ubuntu/.local/bin`. The sealed Sandbox sees `/home/ubuntu` read-only except for the folders that Requirement 45 lists, so these two are not among the folders it can write. A process that runs as `ubuntu` outside the Sandbox can write them, so the Onboard_Script still reads none of them.
- **Run_Identity**: The pair of a run's key and its start time. The App writes the same start time string to the `at` field of the start line and to the `startedAt` field of the Ledger entry.
- **Root_Table**: The one inline list of source and target pairs that each of the Install_Script and the Root_Copy_Script holds. The Gate_1 list and the copies loop of that script both read it.
- **Root_Variable**: A variable set once at the top of a root script that holds one target root: `opt`, `state`, `units`, `sbin`, `bot`, and any other target root the script uses.
- **Source_Checkout**: `/opt/aavi-watch-src`, a fresh clone made by root, and the one folder from which root runs the Install_Script and the Root_Copy_Script.
- **Ubuntu_Form**: The command prefix `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin`, with which the owner, working as root, runs one command as `ubuntu` without a login session.
- **Kirocrew_Path**: `/home/ubuntu/.kiro/crew-venv-current/bin/kirocrew`, the one path by which a document calls `kirocrew`.
- **Doc_Rules**: The module `tests/helpers/docRules.ts`. It holds the constant `UBUNTU_FORM` and the four functions that every README test uses to check owner commands and wording.
- **Root_Scripts**: The three scripts that root runs: `ops/census-push/install.sh`, `ops/census-push/root-copy.sh` and `ops/census-push/uninstall.sh`.
- **Home_Path**: One of `/home/ubuntu`, `~ubuntu`, `~/` and `$HOME` (with or without braces).
- **Long_Form**: The Ubuntu_Form followed by the full path of the program to run. A document defines it once, at its first use.
- **Shell_Block**: A fenced block, opened with three backticks or three tildes, whose info string is not `json`, `yaml` or `toml`. A block with the info string `console` or with no info string is a Shell_Block.
- **Root_Install_Folder**: One of `/usr/local/sbin`, `/opt/aavi-census` and `/opt/aavi-bot`, the folders that root owns and installs scripts into.

## Requirements

### Requirement 1: Hand-off of the Vendored_Package (item 1)

**User Story:** As the Head_Chef, I want the App to use the exact package tarball I supply, so that the one classifier Aavi uses everywhere is the one the App counts with.

#### Acceptance Criteria

1. THE Head_Chef SHALL supply the Vendored_Package and its SHA-256, and THE App work SHALL use no other tarball and no other hash.
2. WHEN the work on the Vendored_Package is about to start and the Head_Chef has not supplied both the tarball and its SHA-256, THE agent SHALL stop and ask the Head_Chef for them before it changes any file.
3. THE App SHALL write no placeholder, dummy or guessed hash to `scripts/vendor.json`, `package.json` or `package-lock.json`, at any step.
4. THE App SHALL contain no text in a script, a test, a document or a task that allows a placeholder hash or a placeholder tarball.
5. WHEN the Head_Chef has placed the Vendored_Package and given its SHA-256, THE App build SHALL compare the SHA-256 of the tarball with the given value before any other step uses the tarball.
6. IF the SHA-256 of the tarball differs from the given value, THEN THE App build SHALL stop with the Failure_Kind `hash` and change no file.
7. WHEN the SHA-256 matches, THE App build SHALL check that the Vendored_Package exports `fieldFingerprint`, `FINGERPRINT_SCHEME` and `countDrops`.
8. IF the Vendored_Package lacks any of the three exports, THEN THE App build SHALL stop with the Failure_Kind `export` and change no file.
9. WHEN both checks pass, THE App SHALL point the `@aavi/sources` dependency in `package.json` and `package-lock.json` at `vendor/aavi-sources-0.12.0.tgz`, record the supplied SHA-256 in `scripts/vendor.json`, and rebuild `dist/census.mjs` and `dist/sources.json`.
10. THE App SHALL take the tarball from the Head_Chef only, with no clone of any repository and no packing of any source.
11. THE rebuilt `dist/census.mjs` SHALL import nothing except Node built-ins.
### Requirement 2: A change of method is not a change of city (item 2; C14)

**User Story:** As the owner, I want a new fingerprint method to move the baseline without raising a flag, so that a package upgrade does not look like ten cities changing their fields.

#### Acceptance Criteria

1. WHEN the Census_Job writes a line to the Fields_File, THE Census_Job SHALL write only the keys the Vendored_Package's `parseFieldsLine` accepts, with each coded value as a code and label pair.
2. WHEN the Census_Job reads a Baseline in which any coded value is a plain string, THE Census_Job SHALL treat the scheme of that Baseline as `fields-v1`, and otherwise as the current Fingerprint_Scheme.
3. WHILE the scheme of the Baseline equals the current Fingerprint_Scheme, THE Census_Job SHALL compare the hash of the Baseline with the new hash, as it does today.
4. WHILE the scheme of the Baseline differs from the current Fingerprint_Scheme, THE Census_Job SHALL compare only the Common_Part of the Baseline and the new field list.
5. WHILE the scheme of the Baseline differs from the current Fingerprint_Scheme, WHEN the Common_Part is equal, THE Census_Job SHALL append the new Baseline line and write no Field_Flag.
6. WHILE the scheme of the Baseline differs from the current Fingerprint_Scheme, WHEN the Common_Part differs, THE Census_Job SHALL save a Field_Flag before it appends the new Baseline line.
7. THE function `diffFields` SHALL report `added`, `removed`, `changedTypes` and `changedCodes`.
8. IF every one of the four lists of a Field_Flag is empty, THEN THE Census_Job SHALL write no Field_Flag.
9. IF all four lists of a Field_Flag are empty, THEN THE `choose_key` function SHALL skip that flag and not select its source for a FIX_Run.
10. IF saving a Field_Flag fails, THEN THE Census_Job SHALL leave the Fields_File unchanged and exit with code 1, as it does today.

### Requirement 3: One count-drop rule (item 3; C15)

**User Story:** As the owner, I want the App to use the package's own count-drop rule, so that a drop means the same thing in the App and in every other place Aavi counts.

#### Acceptance Criteria

1. WHEN the Census_Job has the ok days of a source, THE Census_Job SHALL decide whether to raise a Count_Drop_Flag by calling `countDrops` from the Vendored_Package with those days, and SHALL build the Count_Drop_Flag only from the Count_Drops_Output.
2. THE App SHALL contain no local count-drop comparison in `src/`, and SHALL never recompute the rule locally, including as a fallback.
3. THE Count_Drop_Flag SHALL record, for each count that the Count_Drops_Output reports as fallen on a day, the count name (`lead` or `unknown`), the base value, the new value, the base day and the day of the new value.
4. IF the Count_Drops_Output of the Vendored_Package does not say which count fell, THEN THE App work SHALL stop and report the fault to the Head_Chef, and THE Census_Job SHALL raise no Count_Drop_Flag by any other means.
5. THE Count_Drop_Flag SHALL hold the source key and counts only, with no address.
6. WHEN a Count_Drop_Flag is raised, THE App SHALL start no agent.
7. THE App SHALL add no package version comparison of its own, because `countDrops` takes its base from the nearest earlier ok day of the same package version.
### Requirement 4: One lease for every agent session (item 4; C35)

**User Story:** As the owner, I want one lease file that every starter checks and writes, so that the App and the Onboard_Script never run two agent sessions at once, even though the App cannot list the jobs the script made.

#### Acceptance Criteria

1. THE Gateway SHALL replace the file `fix.lock` and the job-list check in `_any_running` with the Lease.
2. WHEN the Gateway is about to start a FIX_Run, THE Gateway SHALL write the Lease before it starts the run.
3. WHEN the Onboard_Script is about to start an ONBOARD run or a FIX_Run, THE Onboard_Script SHALL write the Lease before it creates the job.
4. THE Lease_Helper SHALL create a temporary file in the State_Folder with `O_CREAT`, `O_EXCL` and `O_NOFOLLOW`, write the JSON to it, publish it with `os.link(temp, lease)`, and then unlink the temporary file.
   - IF `os.link` fails with `EEXIST`, THEN THE Lease_Helper SHALL report LeaseHeld and write nothing over the existing file.
   - THE Lease_Helper SHALL never publish a Lease with `rename`, because `rename` replaces a live Lease.
5. THE writer of a Lease SHALL set `expiresAt` to `startedAt` plus the Lease_Term, and set `kind` to `fix` or `onboard`.
6. WHILE an unexpired Lease exists, THE Gateway SHALL refuse to start a FIX_Run.
7. WHILE an unexpired Lease exists, THE Onboard_Script SHALL refuse to start an ONBOARD run or a FIX_Run.
8. WHEN the Lease has expired, THE Lease_Helper SHALL re-read the Lease, confirm that it is still the same expired record (same `by`, `key` and `startedAt`), remove it, and then publish the new Lease with `os.link` as in criterion 4.
   - IF the re-read record differs from the expired record, THEN THE Lease_Helper SHALL report LeaseHeld.
9. IF the Lease is a link, is not a regular file, or does not parse, THEN THE Gateway and THE Onboard_Script SHALL treat the Lease as held.
10. WHEN the Gateway or the Onboard_Script refuses because a Lease is held, THE refuser SHALL print or log one fixed word only.
11. IF the Gateway cannot write the Lease, THEN THE Gateway SHALL not start the FIX_Run.
12. THE Onboard_Script SHALL not remove a Lease that it did not write.
13. THE Gateway SHALL remove a Lease only when `by` is `app` and `startedAt` equals the value that the Gateway wrote.
14. THE Onboard_Script SHALL call the Lease_Helper by its full path, in the form `python3 -I /home/ubuntu/.kiro/crew/apps/aavi-watch/backend/lease.py write <kind> <key> script`, because `python3 -I -m backend.lease` cannot find the package when `-I` removes the current folder from the import path.
15. THE Lease_Helper SHALL import the standard library only and SHALL run as a script.
16. THE file `ops/README.md` SHALL state the one accepted residual risk: two starters that find the same expired Lease within the same instant.

### Requirement 5: The Gateway records every run's end (item 5; C35)

**User Story:** As the owner, I want the Gateway to record when a fix run ends and to free the Lease, so that the record does not depend on the agent following its skill.

#### Acceptance Criteria

1. WHEN a round finds that the Lease has `by` equal to `app`, that the Fix_Job has a `last_run_ts` later than the `startedAt` of the Lease, and that `last_status` is set, THE Gateway SHALL append an End_Line to the Run_Counter and then remove the Lease.
2. WHILE `last_status` of the Fix_Job is `None`, THE Gateway SHALL leave the Lease and the Run_Counter unchanged, because Crew reports no status while a run is in progress.
3. WHEN the Gateway starts, THE Gateway SHALL apply criterion 1 to a Lease left from before the restart.
4. THE End_Line SHALL hold `at` (the time of the append), `key`, `kind` with the value `fix-end`, `status` and `startedAt` (from the Lease).
5. THE Gateway SHALL append the End_Line with the no-follow append of the State_Folder.
6. IF the append of the End_Line fails, THEN THE Gateway SHALL keep the Lease and log one fixed word, so that the next round tries again.
7. THE skill's own end record SHALL stay as it is, and THE Gateway SHALL record the end whether or not the skill wrote its record.
8. WHEN the dashboard asks for the runs view, THE Gateway SHALL read the End_Lines from the Run_Counter and return them with the run records of `data/agent-runs/`.
9. THE Gateway SHALL not count an End_Line toward the runs of the day.

### Requirement 6: Reads outside the Sandbox are bounded and do not block (item 6; C34, C47)

**User Story:** As the owner, I want every Gateway read of a file the Sandbox can write to be bounded and off the event loop, so that a planted huge file, link or FIFO cannot stall the dashboard or the fix loop.

#### Acceptance Criteria

1. WHEN `routes.py` reads a JSON file in the Data_Folder, THE Gateway SHALL use Safe_Read with MAX_JSON_BYTES, which reads at most MAX_JSON_BYTES plus 1 byte.
2. WHEN `routes.py` reads `census.jsonl` or `fields.jsonl`, THE Gateway SHALL use `safe_read_tail`.
3. THE Gateway SHALL run each read of criteria 1 and 2 through `asyncio.to_thread`.
4. THE Gateway SHALL apply criteria 1 and 3 to the reads of `flags.json` in `autofix.py`.
5. IF a JSON file is larger than MAX_JSON_BYTES, THEN THE route SHALL answer with a fixed refusal body that holds no path and no file content.
6. WHEN a file of 2 MB is planted at `flags.json`, THE Gateway SHALL read at most MAX_JSON_BYTES plus 1 byte of it.
7. IF a link, a FIFO, a folder or a file with a foreign owner is found at a path that criteria 1 and 2 would open, THEN THE Gateway SHALL answer with the fixed refusal body and log one Refusal_Word.
8. THE `/flags` route and the `/clear-flag` route SHALL answer the fixed refusal body for an unreadable `flags.json`, and THE `/clear-flag` route SHALL write nothing in that case.

### Requirement 7: The dashboard shows both kinds of flag (item 7; C15)

**User Story:** As the owner, I want the flag list to show a field change and a count drop, so that no flag the App writes goes unseen.

#### Acceptance Criteria

1. WHEN a flag is a Field_Flag, THE FlagList SHALL show the source name, the day, and the names under `added`, `removed`, `changedTypes` and `changedCodes`, each under its own label and only when its list is not empty.
2. WHEN a flag is a Count_Drop_Flag, THE FlagList SHALL show the source name, which count fell (`lead` or `unknown`), the value before, the value after, and the two days.
3. IF a flag record has any other shape, THEN THE FlagList SHALL show the text `unrecognized flag` for that source and keep rendering the other flags.
4. THE FlagList SHALL not throw for any record, including a record that is `null`, a string, an array or an object with fields of the wrong type.
5. WHEN the owner clicks Clear on any of the three displays, THE FlagList SHALL call `onClear` with the source key.
6. THE App SHALL rebuild `ui/dist/index.mjs` after the change and commit it.

### Requirement 8: The differs label never comes from the row under suspicion (item 8; C48)

**User Story:** As the owner, I want the `later-ok` label to rest on the file's own lines, so that a planted stored row cannot make a difference look harmless.

#### Acceptance Criteria

1. WHEN the file holds a failure line and a later success line for the same source and day, THE Census_Push SHALL end the Differs_Line of that source and day with the Later_Ok_Label.
2. WHEN the file holds no such pair, THE Census_Push SHALL print the Differs_Line without the Later_Ok_Label.
3. THE Census_Push SHALL compute the Later_Ok_Label from the lines of the file it read, and from no value of the stored row.
4. THE Census_Push SHALL run no database statement to decide the Later_Ok_Label.
5. THE Census_Push SHALL change no stored row, as C48 requires.
6. THE file `ops/README.md` SHALL describe the Later_Ok_Label as a statement about the file's own lines.

### Requirement 9: Root stages the census files without acting by name on ubuntu's tree (item 9; C46)

**User Story:** As the owner, I want a root-owned script to copy the two census files into a root-owned folder, so that root never opens, changes or grants access by name on a path that `ubuntu` can swap.

#### Acceptance Criteria

1. THE Staging_Script SHALL be a root-owned Python script that runs with `python3 -I` and imports the standard library only.
2. WHEN the Staging_Script walks to the data folder, THE Staging_Script SHALL start at `/` and open each component of `/home/ubuntu/.kiro/crew/apps/aavi-watch/data` one at a time with `O_NOFOLLOW` and `O_DIRECTORY`, using the handle of the parent folder as `dir_fd`.
3. WHEN the Staging_Script opens `census.jsonl` and `fields.jsonl`, THE Staging_Script SHALL open each with `O_NOFOLLOW` and `O_NONBLOCK` relative to the handle of the data folder.
4. THE Staging_Script SHALL require by `fstat` on the open handle that each file is a regular file, is owned by uid 1000, and has `st_nlink` equal to 1.
5. WHEN a file passes criterion 4, THE Staging_Script SHALL copy at most the last 8,388,608 bytes into a temporary file in the Staging_Folder and rename it to `census.jsonl` or `fields.jsonl`, with the owner set to the `--staging-uid` value, the group set to the staging group argument and mode 0640. In production the owner is root and the group is `aavi-census`.
6. IF any component is a link, any file is a hard link, a FIFO, a folder or a device, or any file has a foreign owner, THEN THE Staging_Script SHALL print the Refusal_Word, copy nothing for that run and exit with a non-zero code.
7. IF a component of the walk or a data file does not exist, THEN THE Staging_Script SHALL skip that file and exit with code 0 when nothing else is refused.
8. THE Staging_Script SHALL print no path, no link target, no file content and no error text.
9. THE Staging_Script SHALL read the tree root, the owner uid of the source files, the Staging_Folder, the staging owner uid (`--staging-uid`) and the staging group from its command-line arguments, which the unit file sets to the production values (`--staging-uid` is 0), and SHALL read no environment variable.
10. THE unit file SHALL run the Staging_Script as `ExecStartPre=+` and SHALL not run `grant-read.sh`.

### Requirement 10: The push reads the staged copy and the install removes the old grants (item 9; C46)

**User Story:** As the owner, I want the push to read only root-owned staged files and the installer to take every old access grant off `ubuntu`'s tree, so that the old ACL path cannot be used any more.

#### Acceptance Criteria

1. THE Census_Push SHALL read `census.jsonl` and `fields.jsonl` from the Staging_Folder with its existing checks (regular file, no link, size cap) and with the required owner set to root.
2. THE push unit SHALL pass the Staging_Folder as its data folder and `0` as its owner uid.
3. THE push unit SHALL have no read access to `/home`.
4. WHEN the Install_Script runs, THE Install_Script SHALL create the Staging_Folder with owner root, group `aavi-census` and mode 0750.
5. WHEN the Install_Script runs, THE Install_Script SHALL remove every ACL entry for `aavi-census` that it or `grant-read.sh` ever set on the Source_Tree, and SHALL remove those entries through handles opened with no-follow, not by path name.
6. WHEN the Install_Script runs, THE Install_Script SHALL remove `/opt/aavi-census/grant-read.sh`.
7. THE repository SHALL not contain `grant-read.sh` or its tests.
8. THE Install_Script SHALL check that every file it installs, and every parent folder of its own checkout up to `/`, is owned by root and is not a link, and SHALL refuse with a non-zero exit code and one short line with no path otherwise.
9. WHEN the Uninstall_Script runs, THE Uninstall_Script SHALL remove the Staging_Folder and its files.
10. THE tests for Requirements 9 and 10 SHALL run the real Staging_Script as a normal user, with that user's own uid and gid passed as the source owner, `--staging-uid` and the staging group, because `fchown` to root fails for a normal user. THE tests SHALL use a temporary tree with each of these cases: a link at each path component, a hard link, a FIFO, a folder, an oversized file, and a good pair.

### Requirement 11: A fix run reads nothing another session left (item 10; C35)

**User Story:** As the owner, I want every fix and onboard run to start with no memory, lessons, skills or history, so that text one run read from a city cannot reach the next run.

#### Acceptance Criteria

1. THE function `ensure_job` SHALL create the Fix_Job with `minimal_context=True`.
2. THE function `ensure_job` SHALL update an existing Fix_Job with `minimal_context=True`.
3. THE functions `_has_our_shape` and `_is_ours` SHALL require `minimal_context` to be exactly `True`, SHALL treat a job whose `minimal_context` is any other value or is missing as not ours, and the Gateway SHALL then skip the FIX_Run.
4. THE Onboard_Script SHALL pass `--minimal-context` on its `kirocrew cron add` call, which is the call at about line 155 of `scripts/onboard.sh`.
5. THE ONBOARD message and THE FIX message SHALL each start with the Skill_Path and the instruction to read that file first, because a minimal turn gets no skill index.
6. THE FIX message SHALL carry the Skill_Path, the read-first instruction and the key, and no other text from a flag.
7. THE tests SHALL include a text test on `scripts/onboard.sh` that checks that the `kirocrew cron add` call carries `--minimal-context` and that the ONBOARD message starts with the Skill_Path and the read-first instruction.
8. WHEN the install is complete, THE file `ops/README.md` SHALL tell the Head_Chef to start one FIX run and confirm that the run follows the skill.
### Requirement 12: The open-PR check reads the token as root's file (item 11)

**User Story:** As the owner, I want the open-PR check to accept the token that root minted, so that the check runs with the token and not without it.

#### Acceptance Criteria

1. WHEN the Gateway reads the Bot_Token_File, THE Gateway SHALL require that the file is owned by root.
2. IF the Bot_Token_File is a link, is not a regular file, or has an owner other than root, THEN THE Gateway SHALL refuse to read it and run the Open_PR_Check as it does for a missing token.
3. WHEN the Bot_Token_File is a regular file owned by root, THE Gateway SHALL send its content as the bearer token in the Open_PR_Check.
4. THE Gateway SHALL print and log no part of the token.

### Requirement 13: The skill writes a fieldsHash (item 12)

**User Story:** As the owner, I want a fresh ONBOARD run to produce a spec that passes aavi's spec check, so that a new city does not fail validation for a missing hash.

#### Acceptance Criteria

1. THE file `skills/onboard-city/SKILL.md` SHALL hold a step that runs after the spec's fields are final and before the gate.
2. THE step SHALL tell the agent to run `npm run fingerprint -- <key>` in the clone and write the printed value into the `fieldsHash` field of the spec.
3. THE step SHALL state that the value is 64 characters long.
4. THE gate step SHALL come after the fingerprint step in the order of steps.

### Requirement 14: Documentation (docs)

**User Story:** As the owner, I want the README files to match what the App does, so that I can audit the code against them.

#### Acceptance Criteria

1. THE file `ops/README.md` SHALL describe the Lease, its fields, the Lease_Term and the expiry rule.
2. THE file `ops/README.md` SHALL describe the End_Line and which side writes it.
3. THE file `ops/README.md` SHALL describe the Staging_Script, the Staging_Folder, the checks of the walk and the single Refusal_Word.
4. THE file `ops/README.md` SHALL describe the Fingerprint_Scheme rule: a changed scheme moves the baseline with no flag when the Common_Part is equal.
5. THE file `ops/README.md` SHALL no longer describe `grant-read.sh`, the ACL grants or the reasons for re-applying them.
6. THE file `README.md` SHALL state version 0.6.0, the minimum Kiro Crew version 0.13.1, and that the App covers ten sources.
7. THE file `README.md` SHALL describe the Lease and the End_Line in plain words.
8. THE file `README.md` SHALL no longer say Crew 0.12.2 or that the App counts Detroit only.
9. THE file `README.md` SHALL hold a short section named "Server hardening" that points to `ops/server/README.md`.

### Requirement 15: Version 0.6.0

**User Story:** As the owner, I want the version to show this release, so that I can tell which build runs.

#### Acceptance Criteria

1. THE App SHALL carry the version 0.6.0 in `package.json`, `package-lock.json` and `app.json`.
2. THE rebuilt `dist/census.mjs`, `dist/sources.json` and `ui/dist/index.mjs` SHALL be committed in the same change as the version.
3. THE file `app.json` SHALL keep `minKiroCrewVersion` at 0.13.1.

### Requirement 16: Every fix has a test that fails before and passes after

**User Story:** As the owner, I want each fix proven by a test, so that I know the test would catch the fault.

#### Acceptance Criteria

1. THE App SHALL have at least one test for each of Requirements 1 to 13.
2. WHEN a test for a fix runs against the code from before that fix, THE test SHALL fail.
3. WHEN a test for a fix runs against the code after that fix, THE test SHALL pass.
4. THE FakeCron SHALL return from `list_jobs` only the jobs that the App created, as Crew does.
5. THE FakeCron SHALL report `last_status` as `None` while a run is in progress, as Crew does.
6. THE tests SHALL use vitest and fast-check for the TypeScript code, and the existing Python test setup for the Gateway.
7. THE tests for Requirement 11 SHALL check that the job the App creates and the job it updates carry `minimal_context` `True`, that a job without it is not ours, and that both messages name the Skill_Path.
8. THE test for Requirement 6 SHALL plant a file of 2 MB at `flags.json` and check that at most MAX_JSON_BYTES plus 1 byte are read and that the route answers the fixed refusal body.
9. THE test for Requirement 7 SHALL render each of the two flag kinds and a malformed record.
10. THE test for Requirement 13 SHALL check that the skill names the command `npm run fingerprint` and the field `fieldsHash`.
11. THE test for Requirement 4 SHALL start two real threads that write a Lease at the same time in a real temporary folder, and SHALL check that exactly one succeeds and the other reports LeaseHeld.
12. THE test for Requirement 4 SHALL check that an expired Lease is replaced only after the re-read confirms the same `by`, `key` and `startedAt`, and that a live Lease is never replaced.
13. THE test for Requirement 4 SHALL run the command form `python3 -I <app folder>/backend/lease.py write <kind> <key> script` from a different working folder against a temporary app folder.
14. THE test for Requirement 1 SHALL check that no placeholder hash appears in `scripts/vendor.json`, `package.json` or `package-lock.json`.
15. THE test for Requirement 3 SHALL check that the flag record is built from the Count_Drops_Output alone and that the work stops when the output does not say which count fell.

### Requirement 17: Output limits and invariant coverage

**User Story:** As the owner, I want the output to stay short and free of private data, so that the scheduler shows it and nothing private leaks.

#### Acceptance Criteria

1. THE Summary_Line SHALL be at most 200 characters.
2. WHEN a run fails, THE App SHALL print the Failure_Kind only, with no message, no stack and no URL.
3. THE App SHALL print, store and log no home address, no coordinate, no raw city value and no connection string, as C40 requires.
4. THE Lease, the End_Line and the Count_Drop_Flag SHALL hold no address and no raw city value.

### Requirement 18: Order of the work

**User Story:** As the owner, I want the tasks in an order that never needs later work, so that each wave builds and tests on its own.

#### Acceptance Criteria

1. THE task list SHALL group tasks into waves, and every task SHALL depend only on tasks in earlier waves.
2. THE work of Requirement 1, together with the use of `FINGERPRINT_SCHEME`, `fieldFingerprint` and `countDrops` (Requirements 2 and 3), SHALL run after the documentation work of Requirement 14 and before the version bump of Requirement 15.
3. THE version bump of Requirement 15 SHALL be the last wave.
4. THE task list SHALL place the second fix wave of Requirement 41 after the checkpoint at the end of the first fix wave (task 13) and before the vendor hand-off of Requirement 1, and SHALL end that wave with a checkpoint of its own (task 15).
5. THE vendor hand-off, the tasks that use the package, the version bump and the final verification SHALL keep their order and SHALL run after the checkpoint of criterion 4.
### Requirement 19: Fakes match Crew exactly (fix A)

**User Story:** As the owner, I want the test doubles to take exactly the parameters Crew 0.13.1 takes, so that a call Crew would reject also fails in the tests and the App sets up on a fresh install.

#### Acceptance Criteria

1. THE function `ensure_job` SHALL call `add_job_async` without `minimal_context`, because `CronSDK.add_job_async` in Crew 0.13.1 takes `(name, message, *, every_secs, cron_expr, agent, command, script, agent_sequence, env, persistent_session, silent, enabled, timezone, skip_dates, approval_mode, timeout_secs, timeout)` and no `**kwargs`.
2. WHEN `ensure_job` has created the Fix_Job, THE function `ensure_job` SHALL call `update_job_async` with `minimal_context=True`, which Crew accepts as `update_job_async(job_id, **kwargs)`.
3. THE FakeCron `add_job_async` SHALL take exactly the parameters listed in criterion 1 and no others, and SHALL raise `TypeError` for an unknown keyword.
4. THE FakeCron `update_job_async` SHALL take `(job_id, **kwargs)`, `run_job_async` SHALL take `(job_id)` and return a bool, `set_enabled_async` SHALL take `(job_id, enabled)` and return a bool, `remove_job_async` SHALL take `(job_id)` and return a bool, and `list_jobs` SHALL take no parameters.
5. THE tests SHALL check every call that the Gateway makes on `ctx.cron`, not only `add_job_async`, against the FakeCron signatures, so that any other call with a keyword or a count of arguments that Crew rejects fails in a test.
6. THE test for criterion 3 SHALL pass an unknown keyword to `add_job_async` and expect `TypeError`, and SHALL fail on the code from before this fix because that code passes `minimal_context=True` to `add_job_async`.
7. THE test for a fresh install SHALL run `ensure_job` against the FakeCron with no existing job and check that it logs no `setup-failed`, creates the job, and leaves the job with `minimal_context` equal to `True`.
8. THIS requirement SHALL replace Requirement 11 criterion 1, which said that `ensure_job` creates the Fix_Job with `minimal_context=True`. Requirement 11 criteria 2 and 3 stay in force.

### Requirement 20: A flag names no change only in the new form (fix B; C14, C15)

**User Story:** As the owner, I want a field change recorded by the 0.11.2 census to start a fix, so that a change of coded values is never lost.

#### Acceptance Criteria

1. THE function `choose_key` SHALL treat a Field_Flag as empty only when the record has a `changedCodes` list and all four lists (`added`, `removed`, `changedTypes`, `changedCodes`) are empty.
2. WHEN a Field_Flag has no `changedCodes` list and its `oldHash` differs from its `newHash`, THE function `choose_key` SHALL treat the flag as a change and make its source eligible for a FIX_Run.
3. WHEN a Field_Flag has no `changedCodes` list and its `oldHash` equals its `newHash`, THE function `choose_key` SHALL treat the flag as not a change.
4. THE rule of criteria 1 to 3 SHALL apply in every place that decides whether a Field_Flag names a change, including `choose_key`, the Census_Job where it reads an existing flag, and the FlagList where it decides how to show a flag.
5. THE design Property 8 SHALL state the rule of criteria 1 to 3.
6. THE test for this rule SHALL use the flags `{"alpha":{"since":"2025-03-01T00:00:00Z","oldHash":"a","newHash":"b","added":[],"removed":[],"changedTypes":[]}}` with the sources `[alpha]` and check that a run starts, and SHALL fail on the code from before this fix.
7. THIS requirement SHALL replace the part of Requirement 2 criterion 9 that skips a flag whose four lists are empty, so that the skip applies only under criterion 1 of this requirement.

### Requirement 21: One rule counts the daily cap (fix C; C35)

**User Story:** As the owner, I want the script and the Gateway to count the day's runs by the same code, so that one finished App run uses one slot and not two.

#### Acceptance Criteria

1. THE Onboard_Script SHALL ask the daily count from the same Python code that the Gateway uses, through a call in the form `python3 -I /home/ubuntu/.kiro/crew/apps/aavi-watch/backend/<module>.py <command>`, the form of the Lease_Helper call.
2. THE Onboard_Script SHALL refuse with the one word `daily-limit` only when that code says that the cap is reached.
3. THE Onboard_Script SHALL contain no `grep` or other count of Run_Counter lines of its own.
4. THE Python code of criterion 1 SHALL count only start lines, and SHALL not count an End_Line.
5. IF the Python code of criterion 1 fails or prints an answer other than the two it defines, THEN THE Onboard_Script SHALL refuse with one fixed word and start no run.
6. THE Python module of criterion 1 SHALL import the standard library only and SHALL run as a script.
7. THE test with the ledger `{app start, app end, owner start}` SHALL show that the owner may run, with a count of 2 of 3, and SHALL fail on the code from before this fix.
8. THE property test SHALL generate random ledgers and check that the shell path and the Gateway agree on whether the cap is reached.

### Requirement 22: An End_Line is not a failure (fix D; C35)

**User Story:** As the owner, I want the runs view to show a finished run as finished, so that I do not read a normal run as a failure.

#### Acceptance Criteria

1. WHEN a record of the runs view is an End_Line, THE RunList SHALL show it as the end of that run, with the key, the `kind` and the end time.
2. THE RunList SHALL never show an End_Line as failed, as `unknown request`, or with any wording that says the run succeeded or failed.
3. THE RunList SHALL decide the kind of every record by its own fields, so that a record of any other shape is shown by a rule that names that shape and not by the rule of the pull request records.
4. THE RunList SHALL not throw for any record, as Requirement 7 criterion 4 requires for the FlagList.
5. THE `status` of an End_Line SHALL not be shown as the outcome of the run, because Crew 0.13.1 gives the App no status for a single run. WHEN a run is cancelled or interrupted, Crew moves `last_run_ts` to the start of that run and puts back the `last_status` of the previous run, so the `status` of an End_Line can be the value of the previous run.
6. THE file `README.md` SHALL state in one sentence that the `status` of an End_Line can be the previous run's value and that the outcome of a fix run is its pull request.
7. THE file `ops/README.md` SHALL state the same in one sentence.
8. THE test SHALL render the RunList with one `fix-end` record whose `status` is `ok` and check that the text holds neither `failed` nor `unknown request`, and SHALL fail on the code from before this fix.

### Requirement 23: A staged census starts on a line (fix E; C34, C46)

**User Story:** As the owner, I want a staged copy of a large census to start at the beginning of a line and to say how much was dropped, so that a cut line is not counted as a bad row and the report does not hide lost rows.

#### Acceptance Criteria

1. WHEN a source file is larger than 8,388,608 bytes, THE Staging_Script SHALL start the staged copy after the first newline at or after the cut point, and SHALL not start it inside a line.
2. WHEN the cut point falls exactly at the start of a line, THE Staging_Script SHALL start the copy at the cut point.
3. IF the copy from the cut point holds no newline, THEN THE Staging_Script SHALL stage an empty file.
4. THE Staging_Script SHALL apply criteria 1 to 3 to both `census.jsonl` and `fields.jsonl`.
5. THE Staging_Script SHALL tell the Census_Push how many bytes it dropped from the front of each file, through a root-owned record in the Staging_Folder that holds a count only, with no path.
6. WHEN the Census_Push reads a staged file with a dropped count above zero, THE Census_Push SHALL include the dropped bytes in its report as skipped, in the Summary_Line form that fits 200 characters.
7. THE Census_Push SHALL read the dropped count with the same checks it applies to the staged files (regular file, no link, size cap, owner root).
8. THE file `ops/README.md` SHALL describe the line-start rule and the dropped bytes in the report.
9. THE test SHALL stage a census of 9,000,184 bytes and check that the staged file starts with `{"source"` and that the report shows the dropped bytes as skipped, and SHALL fail on the code from before this fix.

### Requirement 24: No lease is removed unless the remover checked it (fix F; C35)

**User Story:** As the owner, I want every removal of a Lease to check the record it removes, and no Lease freed while a run may be in flight, so that one starter never deletes another starter's Lease.

#### Acceptance Criteria

1. THE function `remove_lease` SHALL rename the Lease to a unique name in the State_Folder, read the renamed file with Safe_Read, and delete it only when it is the record the caller expected, meaning the same `by`, `key` and `startedAt`, or an expired record where the caller removes an expired Lease.
2. IF the renamed record is not the record the caller expected, THEN THE function `remove_lease` SHALL link the renamed file back to the Lease path with `os.link`, remove the unique name, and report that it removed nothing.
3. IF `os.link` back to the Lease path fails with `EEXIST`, THEN THE function `remove_lease` SHALL leave the live Lease that is there in place and remove the unique name.
4. THE rule of criteria 1 to 3 SHALL apply to every remover of a Lease: the Gateway when it frees its own Lease, the Onboard_Script through the Lease_Helper, and the clearing of an expired Lease in Requirement 4 criterion 8.
5. THE design SHALL name the remaining window, which is a starter that links a new Lease in the instant between the rename and the link back, as a residual risk, and SHALL name all three removers: the App, the Onboard_Script and the expiry clear.
6. WHEN `run_job_async` returns `False` in `run_round`, THE Gateway SHALL keep the Lease until it expires, because Crew returns `False` when a run is already in flight.
7. WHEN `run_job_async` raises an exception or is cancelled in `run_round`, THE Gateway SHALL free the Lease it wrote.
8. THE file `ops/README.md` SHALL tell the owner never to start the Fix_Job or the onboarding job from Crew's Run button, because that start writes no Lease.
9. THE design SHALL list the start from the Run button as a residual risk.
10. THE test for criterion 1 SHALL interleave a script Lease linked in between the Gateway's read and its removal and check that the script Lease stays in place, and SHALL fail on the code from before this fix.
11. THE test for criterion 6 SHALL check that a `False` answer keeps the Lease, and THE test for criterion 7 SHALL check that an exception frees it.

### Requirement 25: Every Gateway read under the Data_Folder walks without links (fix G; C34, C47)

**User Story:** As the owner, I want every read of a Sandbox-writable path to check every part of the path, so that a link swapped in between a check and an open cannot make the Gateway read files elsewhere.

#### Acceptance Criteria

1. WHEN the Gateway reads a path the Sandbox can write, THE Gateway SHALL open each part of the path, starting from the app folder, with `O_NOFOLLOW`, and SHALL add `O_DIRECTORY` for each folder.
2. WHEN the Gateway lists a folder the Sandbox can write, THE Gateway SHALL list it through the open folder handle and not by path name.
3. WHEN the Gateway opens a file in such a folder, THE Gateway SHALL open it relative to the open folder handle, with `O_NOFOLLOW` and `O_NONBLOCK`, check it by `fstat` on the handle, and bound the read as Requirement 6 requires.
4. THE Gateway SHALL apply criteria 1 to 3 to every read of a Sandbox-writable path in `routes.py`, `autofix.py`, `state.py` and `safefile.py`, including the listing and the reads of `data/agent-runs`, `flags.json`, `census.jsonl`, `fields.jsonl` and the run records, and not only the `/runs` route.
5. THE Gateway SHALL contain no check by `lstat` on a path followed by an open of the same path by name for a Sandbox-writable path.
6. IF any part of the path is a link, THEN THE Gateway SHALL read nothing from it and answer with the fixed refusal body, as Requirement 6 criterion 7 requires.
7. THE design SHALL hold a list of every read of a Sandbox-writable path in the Gateway, with the helper that each read uses, so that a read that the list misses is found in review.
8. THE test SHALL make `data/agent-runs` a link to a folder of JSON files and check that `/runs` returns nothing from that folder, and SHALL fail on the code from before this fix.
9. THE tests SHALL also cover a link at `data`, a link at a file inside `data/agent-runs`, and a link swapped in after the check, for the `/runs` route and for each other read of the list in criterion 7.

### Requirement 26: Nothing outside the Sandbox runs git in a folder the Sandbox can write (fix H; C46)

**User Story:** As the owner, I want the Onboard_Script to run no git command in the onboarding clone, so that hooks and config the agent wrote there never run as the unsandboxed owner.

#### Acceptance Criteria

1. THE Onboard_Script SHALL run no `git` command in the onboarding clone or in any other folder the Sandbox can write.
2. THE App SHALL contain no script, run by the owner or by root outside the Sandbox, that runs `git` in a folder the Sandbox can write, including `scripts/onboard.sh` and every script in `ops/`.
3. THE ONBOARD message SHALL tell the agent to fetch `origin main` and start from it before anything else, so that the refresh happens inside the sandboxed onboarding session.
4. THE Onboard_Script SHALL contain no handling of the file `fix.lock` and no comment about it, because nothing reads that file since Requirement 4.
5. THE Onboard_Script SHALL contain no numbered step comment such as `# 4.` or `# 5.`, as the writing rules require.
6. THE test SHALL run `scripts/onboard.sh` with a fake `git` first on `PATH` and check that the fake records no call, and SHALL fail on the code from before this fix.
7. THE message text test SHALL check that the ONBOARD message holds the fetch instruction and that the instruction comes after the Skill_Path and the read-first instruction of Requirement 11 criterion 5.
8. THE test SHALL scan the scripts of criterion 2 and fail for any `git` call outside a comment, so that a later script cannot add one.

### Requirement 27: Root acts only on paths no other user can write (fix I; C46)

**User Story:** As the owner, I want every path that root runs, reads or copies through to be writable by root only, so that a root-owned folder with a group or world write bit cannot be used to swap files.

#### Acceptance Criteria

1. THE Install_Script SHALL refuse a path when any user other than root can write it, whether by the group write bit, the world write bit, or an ACL entry that grants write to a user or group other than root.
2. THE rule of criterion 1 SHALL apply to every file the Install_Script installs, to every parent folder of its own checkout up to `/`, and to every other file or folder that root runs, reads or copies through, including the Staging_Script, the unit files, the Staging_Folder, `mint-token.mjs` and the files under `ops/server/`.
3. THE Install_Script SHALL treat a sticky bit on a world-writable folder as not safe, because any user can still create entries there.
4. IF the Install_Script refuses, THEN THE Install_Script SHALL exit with a non-zero code and print one short line with no path.
5. THE check SHALL use `fstat` or `getfacl` results from a handle opened with no-follow, and not a check by path name followed by a use by path name.
6. THE test SHALL give the check a root-owned folder with the group write bit set and expect a refusal, and SHALL fail on the code from before this fix.
7. THE tests SHALL also cover a world-writable folder, a folder with an ACL entry that grants write to another user, a group-writable file, and a root-owned folder with mode 0755 and no ACL that passes.

### Requirement 28: Stripping an ACL leaves the right mode (fix J; C46)

**User Story:** As the owner, I want removing an ACL to leave the mode the owner set, so that a private folder is not left readable by its group.

#### Acceptance Criteria

1. WHEN `strip-acl.py` removes the ACL entries of a file or folder, THE `strip-acl.py` script SHALL write the minimal three-entry ACL (`user::`, `group::`, `other::`) built from the original owner, group and other permission bits, and not delete the ACL.
2. THE `strip-acl.py` script SHALL leave the group bits equal to the group permission bits the file had before any named entry or mask was added, so that a mode of 0700 with an entry for another user ends as `drwx------`.
3. THE `strip-acl.py` script SHALL apply criteria 1 and 2 to every folder and file it strips, and to the default ACL of a folder.
4. THE `strip-acl.py` script SHALL act through handles opened with no-follow, as Requirement 10 criterion 5 requires.
5. THE test SHALL strip a 0700 folder that has an entry for another user and check that the mode is `drwx------`, and SHALL fail on the code from before this fix.
6. THE tests SHALL also strip a 0750 folder with an entry for another user, a 0600 file with an entry for another user, and a folder with a default ACL.

### Requirement 29: The lease property test runs a copy in a temporary app folder (fix K)

**User Story:** As the owner, I want the lease test to run the same command form as production, so that the test proves the form that the Onboard_Script uses.

#### Acceptance Criteria

1. THE property test for the Lease SHALL copy `backend/lease.py` into a temporary app folder, in the layout `<app folder>/backend/lease.py`, and run the copy with `python3 -I <app folder>/backend/lease.py write <kind> <key> script` from a different working folder, as Requirement 16 criterion 13 requires.
2. THE property test SHALL not run the repository's own `backend/lease.py`.
3. THE property test SHALL fail when the copy needs an import from the repository, so that a hidden import of `backend` is found.
4. THE test SHALL fail on the code from before this fix.

### Requirement 30: Every Node test that starts a process sets its own timeout (fix L)

**User Story:** As the owner, I want the tests that start a shell or a process to have their own timeout, so that the full suite on Windows does not fail on vitest's 5-second default.

#### Acceptance Criteria

1. EVERY Node test that starts a shell or a process SHALL set a timeout of 30,000 milliseconds on that test.
2. THE rule of criterion 1 SHALL cover every file under `tests/` that calls `spawn`, `spawnSync`, `exec`, `execSync`, `execFile`, `execFileSync` or `fork`, including `tests/onboard.lock.test.ts`.
3. THE test SHALL scan `tests/` and fail for any test in a file that starts a process and has no timeout of 30,000 milliseconds.
4. THE timeout SHALL be set on each test or on a `describe` block, and not by a change of the global vitest setting.
5. THE scan test SHALL fail on the code from before this fix.

### Requirement 31: Leftovers from waves 1 to 10 (fix M)

**User Story:** As the owner, I want dead code and a wrong test title removed, so that the repository holds only what it uses.

#### Acceptance Criteria

1. THE file `src/push/store.ts` SHALL not contain `laterSuccessExists`, because no code calls it since Requirement 8.
2. THE tests SHALL contain no test of `laterSuccessExists`.
3. THE test in `tests/push.docs.test.ts` whose title says `getfacl` SHALL have a title that says what the test checks.
4. THE repository SHALL contain no other function or test that nothing calls or that a wave replaced, found by a search of `src/`, `backend/`, `ops/`, `scripts/` and `tests/` for each name that waves 1 to 10 removed from use.
5. THE test SHALL scan `src/push/store.ts` for `laterSuccessExists` and fail while the name is present, and SHALL fail on the code from before this fix.

### Requirement 32: Order of the fix wave

**User Story:** As the owner, I want the fixes of Requirements 19 to 31 to run at a known point, so that the vendor hand-off still waits for the Head_Chef.

#### Acceptance Criteria

1. THE task list SHALL place the work of Requirements 19 to 31 in a new wave that runs right after the checkpoint at task 11 and before the checkpoint at task 13, which itself comes before the vendor STOP of Requirement 1.
2. THE new wave SHALL depend only on tasks in earlier waves, as Requirement 18 criterion 1 requires.
3. THE new wave SHALL not need the Vendored_Package, so that it can finish before the Head_Chef supplies the tarball.
4. THE task list SHALL give each fix of Requirements 19 to 31 its own task, with the test of that fix written before the code of that fix.
5. WHEN a test of this wave runs on the code from before the wave, THE test SHALL fail, as Requirement 16 criterion 2 requires.
6. THE second fix wave of Requirement 41 SHALL run after the checkpoint at task 13, and WHERE Requirement 41 and this requirement name the same point of the plan, Requirement 41 SHALL govern for that second wave.

### Requirement 33: The Install_Gates run before any output or copy (owner item 1; C46)

**User Story:** As the owner, I want the Install_Script to check every path it will read, run or copy before it prints or copies anything, so that a tampered file in the checkout never reaches `/opt`, where the timer from an earlier install runs it with the store credential.

#### Acceptance Criteria

1. WHEN the Install_Script starts, THE Install_Script SHALL run Gate_1 before it prints any output, creates any folder or copies any file.
2. THE Gate_1 SHALL use plain shell and `stat`, and SHALL read, run and source no file from the checkout.
3. THE Gate_1 SHALL cover every checkout path that the Install_Script reads, runs or copies, every target that already exists (`$opt` and its files, `$state`, `$state/staging` and both unit files in `/etc/systemd/system`), and every parent folder of each of those paths up to `/`. A target that does not exist is skipped, and its parent folders are still checked.
4. IF a path of criterion 3 is a link (`[ -L ]`), has an owner other than 0 (`stat -c %u`, which does not follow links), or has any group or other write bit in its mode (the mode ANDed with 022 is not 0), THEN THE Gate_1 SHALL refuse.
5. WHILE a path has an ACL, THE Gate_1 SHALL read the group bits of its mode as the ACL mask, so that a named entry that can write also sets the group write bit and is refused by the mode test.
6. WHEN Gate_1 passes, THE Install_Script SHALL run Gate_2 on the same list of paths before it copies any file.
7. THE Gate_1 list SHALL include `root-only.py` of the checkout, because Gate_2 runs it from there.
8. WHEN Gate_2 passes, THE Install_Script SHALL copy the files and then check the installed copies as Requirement 27 criteria 1 to 3 describe.
9. IF Gate_1 or Gate_2 refuses, THEN THE Install_Script SHALL print one short line with no path as its first output, exit with a non-zero code, and make no `install`, `setfacl` or `systemctl` call and no copy.
10. THE design SHALL state the limit of the gates: a tampered `install.sh` skips every gate, so the gates protect a checkout in which only part of the files can be written by other users.
11. THE tests SHALL run the 13 cases named "refuses when %s can be written by another user" on Linux through a harness that supplies a fake `stat` beside the fake `python3`, and SHALL check that a refused run leaves no `install`, `setfacl` or `systemctl` line in the calls log.
12. THIS requirement SHALL replace, for `install.sh`, the order of the checks of Requirement 27 criterion 2 (copy first, check the installed copies after) and the method of Requirement 27 criterion 5 for the first check (Gate_1 works by name with `stat`, and Gate_2 and the check of the installed copies keep the handle method). Requirement 27 criteria 1, 3, 4, 6 and 7 and Requirement 10 criterion 8 stay in force.

### Requirement 34: Every root copy from the checkout goes through the Install_Gates (owner item 2; C46)

**User Story:** As the owner, I want every copy that root makes from the checkout to pass the same two gates, so that a copy made by following a README is as safe as the installer.

#### Acceptance Criteria

1. THE Root_Copy_Script SHALL carry Gate_1 and Gate_2 inline and SHALL source no file from the checkout.
2. THE Root_Copy_Script SHALL make the copies that the READMEs tell the owner to make by hand: `mint-token.mjs` (with the App key), `git-credential-aavi-bot`, the units `aavi-bot-token.service` and `aavi-bot-token.timer`, and the server files `aavi-egress.sh` and `aavi-egress.service`.
3. WHEN the Root_Copy_Script runs, THE Root_Copy_Script SHALL run Gate_1 and Gate_2 on every source, every parent folder of each source up to `/`, and every target that already exists, before it makes any copy.
4. IF either gate refuses, THEN THE Root_Copy_Script SHALL print one short line with no path, exit with a non-zero code and copy no file.
5. THE files `ops/README.md` and `ops/server/README.md` SHALL tell the owner to run the Root_Copy_Script and SHALL no longer tell the owner to copy those files from the checkout by hand.
6. THE tests SHALL refuse each moved copy for a group-writable source and check that no copy was made.
7. THE test SHALL check that the gate functions in the Root_Copy_Script and in the Install_Script have the same text, and that only the list of paths differs.

### Requirement 35: A run end is written only for a run the App started (owner item 3; C35)

**User Story:** As the owner, I want the Gateway to write an End_Line and free the Lease only for a run it started, so that the end of another run never frees a Lease early.

#### Acceptance Criteria

1. WHEN `run_job_async` answers `True`, THE Gateway SHALL write a Run_Start_Record for the key and the `startedAt` of the Lease, and SHALL write no Run_Start_Record for any other answer.
2. WHEN `_finish_if_ended` finds a Lease with `by` equal to `app`, a Fix_Job `last_run_ts` later than the `startedAt` of the Lease and a set `last_status`, THE Gateway SHALL append the End_Line and remove the Lease only when a Run_Start_Record shows that the key started at the `startedAt` of the Lease.
3. IF no Run_Start_Record matches the Lease, THEN THE Gateway SHALL write no End_Line and SHALL keep the Lease until it expires.
4. WHEN the Gateway starts, THE Gateway SHALL apply criteria 2 and 3 to a Lease left from before the restart, and SHALL read the Run_Start_Record from the Ledger because the in-memory record is gone.
5. THE test SHALL run a round with `FakeCron(run_script=[False])` at time T, then `cron.finish("job-1", "ok", run_ts=T+60s)`, then `_finish_if_ended` at T+600s, and check that no End_Line is written and the Lease is still there. THE test SHALL fail on the code from before this fix.
6. THIS requirement SHALL add the condition of criterion 2 to Requirement 5 criteria 1 and 3, and SHALL leave Requirement 24 criteria 6 and 7 as they are.

### Requirement 36: One function decides the daily cap (owner item 4; C35)

**User Story:** As the owner, I want the Gateway and the Onboard_Script to decide the daily cap by the same function on the same files, so that a failed write or a restart cannot make the two answers differ.

#### Acceptance Criteria

1. THE Cap_Decision SHALL take the day, the lines of the Run_Counter and the Ledger, and SHALL answer whether the cap is reached.
2. THE Cap_Decision SHALL count the runs of the day by the rule of Requirement 43: the union of the runs named by start lines of any writer and by Ledger entries, no End_Line counted, and the cap reached at a total of 3 or more. Requirement 43 replaces the earlier wording of this criterion, which ignored the start lines that the App wrote.
3. THE function `run_round` and the command `dailycap.py check` SHALL both call the Cap_Decision with the contents of the same two files in the State_Folder (`onboard-runs.jsonl` and `autofix.json`), and no other code SHALL count runs for the cap.
4. THE Gateway SHALL decide from the two files at the moment of the decision and SHALL use no count held in memory, so that the answer is the same after a restart and after a failed write.
5. THE command `dailycap.py check` SHALL read both files with Safe_Read and a size bound, SHALL read an absent file as empty, and IF either file is unreadable, too big or malformed, THEN THE command SHALL print nothing and exit with code 1, which the Onboard_Script turns into the word `cap-unknown`.
6. THE test of Property 46 SHALL run the Gateway's own decision (`run_round` with a FakeCron) and the script on the same random files and compare the two answers, and SHALL fail when the Gateway's call is replaced by any other count.
7. THE design SHALL name the remaining gap: a run with no record at all, meaning no start line and no Ledger entry, is counted by neither path. Requirement 43 narrows this gap from the earlier wording, which also left out a run with one record only.
8. THIS requirement SHALL replace Requirement 21 criterion 8 (the test form: the Gateway's function is now run, not only imported) and SHALL restate the ledger example of Requirement 21 criterion 7 as `{app start, app end, owner start}` in the Run_Counter with the Ledger entry of the App's run, which still counts 2 of 3.

### Requirement 37: Tests prove the lease, RunList and reader fixes by behaviour (owner item 5)

**User Story:** As the owner, I want the tests of the earlier fixes F1, D and G to fail on the old behaviour for the right reason, so that a pass proves the behaviour and not a new name.

#### Acceptance Criteria

1. THE test for F1 SHALL wrap `lease.os.unlink` so that its first call plants a script Lease at `agent.lease` before it unlinks, and SHALL check that the Lease stays. THE old `lease.py` deletes the planted Lease and fails the test, and the new one keeps it.
2. THE RunList test in `tests/runview.property.test.ts` SHALL have its own `beforeAll`, so that the old RunList output `unknown request` and `failed` for an End_Line fails it without help from another test file.
3. AT LEAST ONE link-swap test for fix G SHALL fail on the old code because the old code follows a link, and not because of a new test seam or the new 503 reply.
4. THE failing proof for F1, D and G SHALL be made with a temporary mutated copy of the code in a temporary folder outside the repository that recreates the old behaviour, because the fixes are already in place, and no repository code SHALL be edited for it.

### Requirement 38: The design matches the lease removal as built (owner item 6)

**User Story:** As the owner, I want the design text to describe the checked removal as it was built, so that I can audit the code against the design.

#### Acceptance Criteria

1. THE design SHALL describe the removal of an expired Lease inside `write_lease` as the checked removal of component 20, and SHALL not describe it as a re-read followed by an unlink of the path.
2. THE design SHALL describe the argument `expect` of `remove_lease` as the record `by`, `key` and `startedAt`, with `expired_at` (a time) added for an expiry clear.
3. THE design SHALL describe the script form of `lease.py` as `write <kind> <key> <by>` and `remove <by> <key> <startedAt>`.
4. THE design SHALL describe the removal as: rename the Lease to a unique name, read it, delete it only when `by`, `key` and `startedAt` match (and the Lease is expired, for an expiry clear), otherwise link it back with `os.link`, and on `EEXIST` keep the live Lease.
5. THE design SHALL name the remaining window and the three removers as Requirement 24 criteria 5 and 9 require.
6. THE design SHALL hold no statement that contradicts Requirement 24.

### Requirement 39: The Onboard_Script takes nothing from `ubuntu`'s home folder (owner item 7; C34)

**User Story:** As the owner, I want the Onboard_Script to find its tools by absolute path and to read no configuration from `ubuntu`'s home, so that no `.curlrc` and no tool in that folder runs outside the Sandbox, whatever the Sandbox settings are.

#### Acceptance Criteria

1. THE Onboard_Script SHALL set `PATH=/usr/bin:/bin` as its first command.
2. THE Onboard_Script SHALL call `/usr/bin/curl` with `-q` as the first argument, so that curl reads no `.curlrc`.
3. THE Onboard_Script SHALL call `/usr/bin/python3 -I` for every Python call.
4. THE Onboard_Script SHALL call `kirocrew` by the absolute path that the Gateway service uses, `/home/ubuntu/.kiro/crew-venv-current/bin/kirocrew`.
5. THE Onboard_Script SHALL read no Sandbox_Writable_Config.
6. THE App SHALL contain no other script under `scripts/` or `ops/` that runs as `ubuntu` outside the Sandbox, or reads from `/home/ubuntu`, and finds a tool through `PATH` or reads a Sandbox_Writable_Config, and the task SHALL fix each instance that the search finds. A file that another task of the same wave writes SHALL be reported and left to that task.
7. THE files `README.md` and `ops/README.md` SHALL tell the owner to start the Onboard_Script as `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh ...` and never through a login shell.
8. THE test SHALL place a fake `curl`, `python3` and `kirocrew` first on `PATH` and a `.curlrc` in a fake `HOME`, and check that none of the fakes runs and that the first argument of the curl call is `-q`. The tests that need fake tools SHALL run a copy of the script in a temporary folder in which the absolute tool paths are rewritten to the fakes. ONE test SHALL check the absolute paths in the unmodified script text.
9. THIS requirement SHALL replace the command words `python3` and `kirocrew` by their absolute forms in Requirements 4.14, 11.4 and 21.1. The meaning of those criteria stays.

### Requirement 40: Leftovers of the third review (owner item 8)

**User Story:** As the owner, I want the last wrong wording and the last disagreement between Python and TypeScript removed, so that docs and code say one thing.

#### Acceptance Criteria

1. THE file `README.md` SHALL call the status of an End_Line the previous run's value, as `ops/README.md` does, and SHALL not call it the final status.
2. THE task list SHALL list `backend/tests/test_routes.py` in the Files line of task 12.1 and in its wave entry. This is a text correction and changes no status mark.
3. A flag record whose `oldHash` or `newHash` is not a string SHALL be malformed and SHALL never be eligible, including the record `{"oldHash":[],"newHash":[]}`, which `names_change` in Python treats as no change and `flagNamesChange` in TypeScript treats as a change.
4. THE rule of criterion 3 SHALL apply in every place that Requirement 20 criterion 4 names.
5. THE shared fixture SHALL hold arbitrary JSON values for the two hashes, and THE tests in both languages SHALL read it and agree on every case.
6. THIS requirement SHALL replace Requirement 20 criteria 1, 2 and 3 where they apply to a record whose `oldHash` or `newHash` is not a string: those criteria apply only to a record whose two hashes are strings. THE design Properties 8 and 45 SHALL state the rule.

### Requirement 41: Order of the second fix wave, and the test rule (owner items 1 to 8)

**User Story:** As the owner, I want the second fix wave at a known point and every fix proven by a test that failed first, so that the vendor hand-off still waits and no fix rests on a test that cannot fail.

#### Acceptance Criteria

1. THE task list SHALL place the work of Requirements 33 to 40 in task 14, right after the checkpoint at task 13 and before the vendor STOP, in three groups of waves (A, B and C, in waves 13 to 15), and SHALL end it with the checkpoint at task 15 in wave 16.
2. THE second fix wave SHALL depend only on tasks in earlier waves, and SHALL not need the Vendored_Package.
3. NO two tasks in one wave SHALL write the same file. The one exception is the bullet `Failing line:` of the task itself in `tasks.md`: each task SHALL re-read `tasks.md` immediately before that edit and change only its own bullet.
4. THE task list SHALL give each fix its own task, and each fix task SHALL name a class of bug, give the search to run, and fix every instance of the class.
5. IN each fix task, THE agent SHALL write the tests first, run them against the code as it is now, and record the failing line in the bullet `Failing line:` of the task before any code edit.
6. A test that fails only because a name, a signature, a test seam or a reply code is new SHALL not count as failing.
7. WHERE a fix is already in place (owner item 5), THE failing proof SHALL be made with a temporary mutated copy of the code in a temporary folder outside the repository that recreates the old behaviour, and no repository code SHALL be edited.
8. THE checkpoint at task 15 SHALL run `npm test`, `npm run test:py` and `npm run build`, SHALL list by file and test name every test that this wave added or changed and that is skipped on Windows, so that the owner can run them on Linux, and no vendor work SHALL start before it passes.
9. THE old tasks 14, 15, 16 and 17 SHALL become tasks 16, 17, 18 and 19, with their sub-tasks renumbered the same way, and every reference to an old number in `tasks.md`, `design.md` and `requirements.md` SHALL be updated. Requirement 47 moves these four tasks down once more, to 17, 18, 19 and 20.
10. THIS wave SHALL replace no earlier requirement, criterion, property or task except where a requirement of 33 to 40 says so. The replacements are: Requirement 27 criteria 2 and 5 for `install.sh` (Requirement 33); the condition on Requirement 5 criteria 1 and 3 (Requirement 35); Requirement 21 criteria 7 and 8 (Requirement 36); the command words in Requirements 4.14, 11.4 and 21.1 (Requirement 39); Requirement 20 criteria 1, 2 and 3 for records with a non-string hash, and the Files line of task 12.1 (Requirement 40); and the wording of Requirements 18 and 32 (this requirement).

### Requirement 42: One root install path (owner item 1; C46)

**User Story:** As the owner, I want root to run both install scripts from one folder, and each script to hold one table of what it gates and what it copies, so that a path that is checked and a path that is copied cannot differ, and the tests can reach every root path.

#### Acceptance Criteria

1. THE Install_Script and THE Root_Copy_Script SHALL each hold one inline Root_Table of source and target pairs.
2. THE Gate_1 list of each script SHALL be built by iterating its Root_Table, and THE copies loop of each script SHALL iterate the same Root_Table, so that a gated path and a copied path cannot differ.
3. THE Install_Script and THE Root_Copy_Script SHALL each set every target root once, at the top of the script, as a Root_Variable (`opt`, `state`, `units` for `/etc/systemd/system`, `sbin` for `/usr/local/sbin`, `bot`, and any other target root the script uses), and SHALL name no target root anywhere else in the script.
4. THE Install_Script and THE Root_Copy_Script SHALL each set `PATH=/usr/sbin:/usr/bin:/sbin:/bin` before their first command.
5. THE tests SHALL run a copy of each script in which the Root_Variable lines and the PATH line are rewritten to temporary folders and to the fakes, in the way `tests/helpers/onboardCopy.ts` rewrites `onboard.sh`, and ONE test SHALL check the production values in the unmodified script text.
6. FOR EVERY target in the Root_Table of each script, THE case "refuses an unsafe target that already exists, before any copy" SHALL create that target in the temporary root and repeat for each of four faults: a link, an owner other than root (by the fake `stat`), a group write bit and an other write bit. THE case SHALL check that the script prints one short line with no path, exits with a non-zero code, makes no copy, and leaves no `install`, `setfacl` or `systemctl` line in the calls log.
7. THE four Linux-only cases of `tests/ops.install.test.ts` and `tests/ops.rootcopy.test.ts` that fail on a Linux host today SHALL pass on Linux after this requirement, and SHALL pass because the script refuses or copies as the case title says, not because the case skips or the host lacks a root path.
8. THE files `ops/README.md` and `ops/server/README.md` SHALL tell the owner, in every place that runs the Install_Script or the Root_Copy_Script, to make the Source_Checkout as a fresh clone made by root, and never as a copy of any other checkout, and to run both scripts from there. A clone takes exactly what is published, while a copy brings whatever the copier's checkout holds, including its `.git` config. WHERE `README.md` runs either script, it SHALL give the same instruction.
9. THE same places SHALL give these exact commands, to be run as root (`sudo -s` from the admin account), in this order, followed by the existing `install.sh` or `root-copy.sh` line:
   `git clone --depth 1 https://github.com/ramakrishnanhulk20/aavi-watch.git /opt/aavi-watch-src`
   `chown -R root:root /opt/aavi-watch-src`
   `chmod -R go-w /opt/aavi-watch-src`
   `cd /opt/aavi-watch-src`
   To update later, THE same places SHALL give `git -C /opt/aavi-watch-src pull --ff-only`, then the same `chown` and `chmod` commands, then the script.
10. THE same places SHALL say why the `chown` and `chmod` commands are there, in one sentence: the scripts refuse any checkout that a user other than root can change. THEY SHALL also say that `dist/` is committed, so no build runs as root.
11. THE readme test for `ops/README.md` and for `ops/server/README.md` SHALL check for the `git clone`, `chown`, `chmod` and `cd` commands above and for the update line, and SHALL check that the file tells the owner to run neither script from any folder other than `/opt/aavi-watch-src`. THE readme test for `README.md` SHALL check the last rule wherever `README.md` runs either script.
12. THIS requirement SHALL replace the structure of the gate lists of Requirement 33 criterion 3 and Requirement 34 criterion 3 (one list per script that the copies loop also reads). The checks themselves stay as those requirements state them.

### Requirement 43: The cap counts a run if either of its records exists (owner item 2; C35)

**User Story:** As the owner, I want the daily cap to count a run when either of its two records exists, so that a failed write of one record cannot let a fourth run start.

#### Acceptance Criteria

1. THE Cap_Decision, which is the function `cap_decision` in `backend/dailycap.py`, SHALL take, for the day, the union of the runs named by the start lines of the Run_Counter, whoever wrote them (the App included), and the runs named by the entries of the Ledger.
2. THE Cap_Decision SHALL identify a run by its Run_Identity: the key and the start time, which is the `at` field of a start line and the `startedAt` field of a Ledger entry.
3. WHEN a run has both a start line and a Ledger entry with the same Run_Identity, THE Cap_Decision SHALL count that run once.
4. WHEN a run has only a start line, or only a Ledger entry, THE Cap_Decision SHALL count that run.
5. THE Cap_Decision SHALL count no End_Line, SHALL count only the runs whose start time falls on the day, and SHALL report the cap as reached at a total of 3 or more.
6. THE function `run_round` and the command `dailycap.py check` SHALL both call the Cap_Decision with the contents of the same two files, as Requirement 36 criterion 3 requires. THE function `cap_for_state` in `backend/dailycap.py` SHALL stay as the wrapper that `run_round` calls, and SHALL return the answer of `cap_decision` for the same files, so that the count of the Gateway agrees with `cap_decision`.
7. THE design SHALL name the only gap that is left: a run with no record at all.
8. THE ledger `{app start, app end, owner start}` in the Run_Counter with the Ledger entry of the App's run SHALL still count 2 of 3, because the App's start line and its Ledger entry are one run.
9. THE test of Property 46 SHALL cover each of these cases: three App start lines and no Ledger entry (the cap is reached), a Ledger entry only (the run counts), a start line and a Ledger entry for the same run (the run counts once), and random files on which the Gateway and `dailycap.py check` give the same answer.
10. THE oracle of the test of criterion 9 SHALL be a count that the test builds from the runs it generated, and SHALL NOT call the Cap_Decision or any function that the Cap_Decision calls.
11. THIS requirement SHALL replace Requirement 36 criterion 2, which ignored the start lines that the App wrote. Requirement 36 criteria 1 and 3 to 6 stay in force, and criterion 7 is restated by criterion 7 of this requirement.

### Requirement 44: Every owner command in the docs runs as written (owner item 3; Requirement 39 criterion 7)

**User Story:** As the owner, I want every command in the READMEs to run on the server exactly as written, so that I never meet a command that fails because `ubuntu` has no sudo, never logs in, or lives in a home folder with mode 0750.

#### Acceptance Criteria

1. THE files `README.md`, `ops/README.md` and `ops/server/README.md` SHALL tell the owner to work as root from the admin account (`sudo -s`) for every server owner command (in `README.md`, the Onboard_Script step, and not the general steps of criterion 4), because `ubuntu` has no sudo and never logs in.
2. THE same files SHALL tell the owner to start the Onboard_Script by changing to `/home/ubuntu/.kiro/crew/apps/aavi-watch` and then running `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh FIX <key>`, because `/home/ubuntu` has mode 0750 and root can enter it.
3. THE files `ops/README.md` and `ops/server/README.md`, and the Onboard_Script command of `README.md` (about line 53, which already has this form), SHALL give every `kirocrew` command in the form `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew ...`, which is the Ubuntu_Form followed by the Kirocrew_Path.
4. THE files `ops/README.md` and `ops/server/README.md` SHALL hold no bare `kirocrew` command, and none of the three files SHALL hold a versioned venv path such as `/home/ubuntu/.kiro/crew-venv-0.13.1/bin/kirocrew`. THE steps of `README.md` at about lines 10 to 12 (`kirocrew app install`, `kirocrew app enable` and `kirocrew cron list`) are general steps for anyone's own Crew server, and SHALL keep the bare `kirocrew` form. THE `README.md` SHALL hold one line before step 2: "Run these as the user Kiro Crew runs as. If that user cannot log in, use the long form in ops/README.md."
5. THE same three files SHALL hold no line that says "Run as `ubuntu`".
6. THE fix SHALL cover the Onboard_Script step of `README.md`, lines 191 to 196 of `ops/README.md`, and every other owner command of the three files, found by search and not only the lines named here.
7. THE tests SHALL check each rule of criteria 1 to 5 with a readme test in `ops/README.md` and `ops/server/README.md`, and in `README.md` for its Onboard_Script command. THE readme test for `README.md` SHALL also check the added line of criterion 4, and SHALL NOT forbid the bare `kirocrew` in its general steps.
8. THIS requirement SHALL complete Requirement 39 criterion 7 with the `sudo -s` and `cd` steps and SHALL leave the command form of that criterion as it is.

### Requirement 45: The server README matches the server as sealed on 3 December (owner item 4; C34)

**User Story:** As the owner, I want section c of `ops/server/README.md` to match the server as I sealed it on 3 December, so that I can rebuild or audit the server from the file.

#### Acceptance Criteria

1. THE section c of `ops/server/README.md` SHALL describe the setting as hardening only: it SHALL state what the sandbox sees read-only and what stays writable, and SHALL give no account of what an agent could do without the setting.
2. THE section c SHALL list under `agent.sandbox_readonly_paths` exactly these paths: `/home/ubuntu`, `/home/ubuntu/.kiro/crew/apps/aavi-watch` and `/home/ubuntu/.aavi-watch-state`.
3. THE section c SHALL list under `agent.sandbox_readonly_exceptions` exactly these paths: `/home/ubuntu/.kiro/crew/apps/aavi-watch/data`, `/home/ubuntu/.kiro/sessions`, `/home/ubuntu/.kiro/session-index`, `/home/ubuntu/.kiro/session-leases`, `/home/ubuntu/.kiro/session-relationships`, `/home/ubuntu/.kiro/logs`, `/home/ubuntu/.kiro/memories`, `/home/ubuntu/.kiro/identities`, `/home/ubuntu/.kiro/settings`, `/home/ubuntu/.kiro/mates`, `/home/ubuntu/aavi-onboard`, `/home/ubuntu/.npm`, `/home/ubuntu/.cache` and `/home/ubuntu/.local/share/vitest`.
4. THE section c SHALL say that Crew 0.13.1 holds any edit of `config.json` made outside Crew for review and keeps using its own copy, and SHALL give these steps after the edit: `kirocrew config pending list`, then `kirocrew config pending apply config.json <hash>`, each in the form of Requirement 44 criterion 3.
5. THE section c SHALL give a proof: a short command job that tries to write inside a sealed folder and inside an exception, followed by the removal of that job.
6. THE section c SHALL leave `~/.kiro/crew` out of the exceptions, and SHALL say that Crew refuses an exception that holds its own guards.
7. THE lines of `ops/server/README.md` at 71 and 104 to 105 SHALL use the form of Requirement 44 criterion 3.
8. THE design component 33 and every other line of `requirements.md`, `design.md` and `tasks.md` that says the Sandbox can write `/home/ubuntu` SHALL say instead that the Sandbox sees `/home/ubuntu` read-only except for the exceptions of criterion 3. THE agent SHALL find these lines by search.
9. THE readme test for `ops/server/README.md` SHALL check that section c holds both lists exactly and the `config pending apply` step.

### Requirement 46: Proof and test leftovers (owner item 5)

**User Story:** As the owner, I want the missing proof recorded and the remaining test gaps closed, so that each earlier fix rests on a test that can fail.

#### Acceptance Criteria

1. THE bullet `Failing line:` of task 14.4 SHALL name `tests/runview.property.test.ts:133`, `expect(line).toContain("Run ended")`, and a task of the third fix wave SHALL confirm that line by re-running the test against a temporary mutated copy of the old behaviour in a temporary folder outside the repository.
2. THE property test of `tests/push.args.test.ts` SHALL carry the shared `PROCESS_TEST_TIMEOUT`, because it timed out at 5,000 ms under load on Windows.
3. EVERY other property test under `tests/` with `numRuns` over 100 that still uses the default timeout SHALL carry an explicit timeout, found by search.
4. THE scan test `tests/process-timeout.test.ts` SHALL fail for any property test with `numRuns` over 100 and no explicit timeout.
5. THE property test p20 in `backend/tests/test_finish_run_property.py` SHALL compare the Gateway's keys-started-today helper (`keys_started_today` after task 14.7, checked against the current name in `backend/autofix.py`) with an oracle that the test builds without calling that helper, so that the End_Line skip in `autofix.py` is tested.
6. THE design SHALL hold no mention of `summarize_runs`, `count_starts` or `cap_reached`, and no old text of Property 46. Component 31 and the new Property 46 are the truth.
7. THIS requirement SHALL extend Requirement 30 criteria 1 to 3 to property tests with `numRuns` over 100.

### Requirement 47: Order of the third fix wave, and the test rule (owner items 1 to 5)

**User Story:** As the owner, I want the third fix wave at a known point, every fix proven by a test that failed first, and a checkpoint that runs the Linux-only tests on Linux, so that no fix rests on a test that has never run where it matters.

#### Acceptance Criteria

1. THE task list SHALL place the work of Requirements 42 to 46 in task 16, right after the checkpoint at task 15 and before the vendor STOP (task 17.1), in waves 17 to 20, and SHALL end task 16 with a checkpoint task in a wave of its own.
2. THE third fix wave SHALL depend only on tasks in earlier waves, and SHALL not need the Vendored_Package.
3. NO two tasks in one wave SHALL write the same file. The one exception is the bullet `Failing line:` of the task itself in `tasks.md`: each task SHALL re-read `tasks.md` immediately before that edit and change only its own bullet.
4. EACH fix task SHALL name a class of bug, give the search to run, and fix every instance of the class that the search finds, not only the cases that the task names.
5. IN each fix task, THE agent SHALL write the tests first, run them against the code as it is now, and record the failing line in the bullet `Failing line:` of the task before any code edit.
6. A test that fails only because a name, a signature or a test seam is new SHALL not count as failing, and THE oracle of a test SHALL never be the function under test.
7. WHERE a fix is already in place, THE failing proof SHALL be made with a temporary mutated copy of the old behaviour in a temporary folder outside the repository, and no repository code SHALL be edited for it.
8. THE last task of task 16 SHALL run `npm test`, `npm run test:py` and `npm run build`.
9. THE same task SHALL list, by file and test name, every test that this wave added or changed and that is skipped on Windows.
10. THE same task SHALL run each listed Linux-only file on the Ubuntu distribution of WSL on this machine: it SHALL write a script file under the user's Windows temp folder that copies the repository into `~/k17d` inside WSL (never `/tmp`) with `rsync`, excluding `node_modules`, `.vitest`, `.pytest_cache` and `__pycache__` and keeping `.git` because a test may read it, runs `npm ci`, then runs `npx vitest run` on each listed file and writes each exit code to a log on the Windows side. A Python file in the list SHALL run there with the repository's Python test command. Node 22.23.2 is installed in WSL Ubuntu through nvm, and `bash -l` puts it on `PATH`. THE script SHALL begin with `. "$HOME/.nvm/nvm.sh"` and SHALL write `node -v` to its log. THE script SHALL write `no-node` to the log only if `node` is still missing after that, and SHALL install nothing.
11. THE same task SHALL start that script with `wsl.exe -d Ubuntu -- bash -l <the script's /mnt path>` and never with an inline command string, and SHALL report the result of each file.
12. THE old tasks 16 to 19 SHALL become tasks 17 to 20, with their sub-tasks renumbered the same way, and every reference to an old number in `tasks.md`, `design.md` and `requirements.md` SHALL be updated, including the Notes section, the dependency lines, the wave tables and the Task Dependency Graph.
13. THIS wave SHALL replace no earlier requirement, criterion, property or task except where a requirement of 42 to 46 says so. The replacements are: the gate list structure of Requirements 33 and 34 (Requirement 42); Requirement 36 criterion 2 (Requirement 43); the statements that the Sandbox can write `/home/ubuntu` (Requirement 45); Requirement 39 criterion 7, completed by Requirement 44; Requirement 30 criteria 1 to 3, extended by Requirement 46; and the task numbers of Requirement 41 criterion 9 (this requirement).

### Requirement 48: Shared doc rules and their fixtures (fourth fix wave, group D; C46)

**User Story:** As the owner, I want one set of document checks that every README test uses, each shown to fail on a bad text, so that a doc check cannot pass because it matches nothing.

#### Acceptance Criteria

1. THE Doc_Rules module `tests/helpers/docRules.ts` SHALL export the constant `UBUNTU_FORM` and the four functions `rootCommandsOnHome`, `runAsUbuntu`, `rootScriptRunsOutsideOpt` and `homeWritableWording`.
2. THE constant `UBUNTU_FORM` SHALL equal the Ubuntu_Form followed by one space: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin `.
3. THE function `rootCommandsOnHome(markdown)` SHALL return every line in a fenced block with the info string `sh`, `bash`, `shell` or none (never `json`) that still names `/home/ubuntu` after the removal of each Ubuntu_Form command, where an Ubuntu_Form command runs from the form to the next `&&`, `||`, `;`, `|` or the end of the line.
4. THE function `rootCommandsOnHome` SHALL allow a line that is only `cd <path>`, and SHALL require every later line of the same block to be an Ubuntu_Form command after a `cd` into `/home/ubuntu`.
5. THE function `rootCommandsOnHome` SHALL also return every line anywhere that holds `chown` and a `/home/ubuntu` path.
6. THE function `rootCommandsOnHome` SHALL also return every prose sentence outside fenced blocks that holds "as root" and also holds a `/home/ubuntu` path (other than a `cd /home/ubuntu...` command or `HOME=/home/ubuntu`) or one of `config.json`, `proof-sealed`, `proof-home`, `proof-open` and `aavi-watch-tools`.
7. THE function `runAsUbuntu(text)` SHALL return every line in which the word run, check, start or execute is followed within 20 characters by "as" and `ubuntu` (with or without backticks, with or without "the" and "user"), and every line in which "as `ubuntu`" is followed by a comma and the word run, check or start.
8. THE function `rootScriptRunsOutsideOpt(markdown)` SHALL walk the fenced shell blocks in document order, track the target of the last `cd`, and return each line that runs `install.sh` or `root-copy.sh` unless the line names `/opt/aavi-watch-src` itself or the last `cd` was to `/opt/aavi-watch-src`.
9. THE function `rootScriptRunsOutsideOpt` SHALL also return each prose sentence whose first word, after any list marker, is "Run" or "run" and that names either script without `/opt/aavi-watch-src` in the same sentence.
10. THE function `homeWritableWording(text)` SHALL return every line that says the Sandbox can write the home folder or the files in it, in any of the wordings that the current README.md, ops/README.md and scripts/onboard.sh use.
11. THE test `tests/docRules.test.ts` SHALL hold, for each of the four functions, one list of fixtures that the function flags and one list that it allows, as design component 39 gives them.
12. THE failing proof SHALL run the old checks on the fixtures: the old pattern for "Run as `ubuntu`" misses "Run as the `ubuntu` user.", and the old check of `tests/readme.test.ts` lines 80 to 89 passes the block that holds `cd /home/ram/aavi-watch` and `sh ops/census-push/install.sh`.
13. THE readme tests of Requirements 51 and 52 SHALL call these functions on their files and SHALL hold no pattern of their own for the same rule.

### Requirement 49: An End_Line counts toward the daily cap (fourth fix wave, group D; C35)

**User Story:** As the owner, I want the daily cap to count a run when its End_Line exists, so that a run whose other two records failed to write still counts.

#### Acceptance Criteria

1. THE Cap_Decision SHALL count a run once when any of its three records exists: a start line (identity `key` and `at`), a Ledger entry (identity `key` and `startedAt`) or an End_Line (identity `key` and `startedAt`).
2. THE Cap_Decision SHALL count an End_Line on the UTC day of its `startedAt` and never on the day of its `at`.
3. WHEN an End_Line holds no `startedAt` string, THE Cap_Decision SHALL count nothing for that End_Line.
4. WHEN an End_Line holds no usable `key` and holds a `startedAt` string, THE Cap_Decision SHALL count it under its start time alone, as it counts a start line with no usable key.
5. THE Cap_Decision SHALL give a result that is never looser for a larger set of records: adding a record to the files can only keep or raise the count.
6. THE docstring of `cap_decision` SHALL state the rule of criteria 1 to 4.
7. THE function `keys_started_today` in `backend/autofix.py` SHALL stay as it is, because it chooses keys and is not a cap.
8. THE three records of one run SHALL carry the same start time text: the `at` of the start line, the `startedAt` of the Ledger entry and the `startedAt` of the End_Line (taken from the Lease). THE task SHALL check each writer. WHERE a writer formats the time differently, THE Cap_Decision SHALL compare parsed instants and not text.
9. THE test SHALL build its expected count from the generated records with its own JSON parse and day check, and SHALL NOT call `cap_decision` or any function that `cap_decision` calls.
10. THE test SHALL cover random mixes of start lines, Ledger entries and End_Lines over several days, and these named cases: only an End_Line holds a run, so the run counts; a start line, a Ledger entry and an End_Line of one run count once; an End_Line with `startedAt` yesterday and `at` today does not count today; an End_Line with no `startedAt` counts zero.
11. THE End_Lines that the existing tests build without a `startedAt` SHALL carry one where the case is about counting, and one case SHALL keep an End_Line without it.
12. THIS requirement SHALL replace every earlier sentence that says an End_Line is not counted toward the cap: Requirement 5 criterion 9, Requirement 21 criterion 4 and Requirement 43 criterion 5, and any test that asserts it. THE tests that assert it SHALL assert the rule of this requirement.

### Requirement 50: PATH is set and exported in every root script, and Property 57 checks the exact message (fourth fix wave, group D; C46)

**User Story:** As the owner, I want every root script to fix its own tool path, and the refusal tests to check the exact message, so that a script does not depend on the caller and a test cannot pass on either answer.

#### Acceptance Criteria

1. THE files `ops/census-push/install.sh`, `ops/census-push/root-copy.sh` and `ops/census-push/uninstall.sh` SHALL each hold the shebang on line 1, `PATH=/usr/sbin:/usr/bin:/sbin:/bin` on line 2 and `export PATH` on line 3.
2. THE root check of each script SHALL be the first command after those two lines.
3. THE comment in `uninstall.sh` about its tool lookup SHALL say that the script sets and exports its own `PATH`.
4. THE text test SHALL check, for each of the three scripts, that line 1 is the shebang, that the first two non-comment lines are exactly the two lines of criterion 1, and that the next command is the root check.
5. THE test copies of the scripts SHALL keep working: `rewriteRootScript` SHALL still put the fake bin folder on `PATH` in each copy with the `export PATH` line present, and `tests/helpers/rootScriptCopy.ts` SHALL change only where that needs it.
6. WHEN the fault is a link, THE test of Property 57 SHALL check that the whole of stderr is exactly `install: refused, a link is in the way` followed by a newline.
7. WHEN the fault is an owner other than root, a group write bit or an other write bit, THE test of Property 57 SHALL check that the whole of stderr is exactly `install: refused, unsafe` followed by a newline.
8. THE checks of criteria 6 and 7 SHALL be in both `tests/ops.install.test.ts` and `tests/ops.rootcopy.test.ts`.
9. THE proof that the new check can fail SHALL be a temporary copy of `install.sh` outside the repository in which `refuse_link` prints the unsafe line. THE old check SHALL pass on that copy and the new check SHALL fail on it. THE copy SHALL be deleted afterwards.
10. WHERE a real link case prints the unsafe line, THE two scripts SHALL run `refuse_links` before the owner and mode checks for every path, and THE final message of the task SHALL say so.
11. THE shell cases SHALL skip on Windows with a stated reason, and the checkpoint of Requirement 53 SHALL run them on WSL Ubuntu.

### Requirement 51: `ops/server/README.md` sets the settings as `ubuntu` and holds a proof that waits (fourth fix wave, group E; C34)

**User Story:** As the owner, I want section c to set the sandbox settings through Crew itself and to prove them with a job that I wait for, so that I never edit a file Crew holds for review and never count a proof that did not run.

#### Acceptance Criteria

1. THE section c of `ops/server/README.md` SHALL set `agent.sandbox_readonly_paths` and `agent.sandbox_readonly_exceptions` with two `config set` commands, each in the Ubuntu_Form followed by the Kirocrew_Path and the option `--value-base64=<token>`.
2. EACH token SHALL be the standard Base64 of the compact JSON (no spaces) of the exact list of Requirement 45 criterion 2 or 3.
3. THE section c SHALL follow the two `config set` commands with the two matching `config get` commands, each in the same form, and SHALL keep the JSON block as "the result looks like this".
4. THE section c SHALL hold the sentence: "Do not edit config.json by hand: Crew 0.13.1 holds an edit made outside Crew for review until it is applied with `config pending apply`."
5. THE section c SHALL hold no `chown` of `config.json`, no sentence that tells the owner to edit that file as root, and no `config pending list` or `config pending apply` step.
6. THE proof block SHALL hold these seven lines in this order, every one in the Ubuntu_Form, where K stands for the Ubuntu_Form followed by the Kirocrew_Path, written out in full in the file: `K cron add aavi-sandbox-proof "sandbox proof" --every 3600 --command "touch /home/ubuntu/.aavi-watch-state/proof-sealed /home/ubuntu/proof-home /home/ubuntu/.kiro/crew/apps/aavi-watch/data/proof-open" --no-persistent-session --minimal-context`; `K cron pause <job_id>`; `K cron trigger <job_id>`; a loop `for i in $(seq 30)` that runs `/usr/bin/test -e` on the `proof-open` path in the Ubuntu_Form and breaks when it exists, with `sleep 2`; an Ubuntu_Form `/usr/bin/ls -l` of the three paths; an Ubuntu_Form `/usr/bin/rm -f` of the `proof-open` path; and `K cron remove <job_id>`.
7. THE prose after the proof block SHALL say, in this order: the `cron add` line prints the new job's id after `Added job:` and the owner puts it in place of `<job_id>`; the pause stops the job from running again on its own; Crew still runs a paused job when it is triggered; the loop waits up to 60 seconds for the run, which writes `proof-open` last; then `ls` must report that `proof-sealed` and `proof-home` do not exist and must list `proof-open`; the run itself ends as failed, because `touch` exits non-zero when it cannot create a file, and that is the expected result; if `proof-open` is still missing after the loop, the job did not run, so the owner reads `cron list` and does not count the proof as passed; if `proof-sealed` or `proof-home` exists, the setting is not in force, so the owner removes the file with the same long form and checks the settings again.
8. THE readme test SHALL decode each token in the README and compare the result with its own `READONLY_PATHS` and `EXCEPTIONS` lists, and SHALL check that the JSON block still equals them.
9. THE readme test SHALL check that the seven lines of criterion 6 appear in that order, that the three `touch` paths are present, and that no `ls`, `rm` or `test` of a `/home/ubuntu` path stands outside the Ubuntu_Form.
10. THE readme test SHALL apply the four Doc_Rules functions to the whole file with an empty result for each, SHALL use `runAsUbuntu` in place of its own check for the run-as wording, and SHALL assert that the file holds at least one line that runs `install.sh` or `root-copy.sh`, so that `rootScriptRunsOutsideOpt` has a line to check.
11. THIS requirement SHALL replace Requirement 45 criteria 4, 5 and 9 and the checks of task 16.7 that match the `config pending` steps.

### Requirement 52: The PR tool is installed as `ubuntu`, and the home folder wording is exact (fourth fix wave, group E; C34 and C47)

**User Story:** As the owner, I want the install of the pull request tool, the run steps and the wording about the home folder to be correct and checked, so that no step makes a root-owned file in `ubuntu`'s home and no sentence says the home folder is writable.

#### Acceptance Criteria

1. THE file `ops/README.md` SHALL replace the sentence before the install block and the two install lines with the sentence "Install the pull request tool as `ubuntu`, through the long form, from the clone in `/opt/aavi-watch-src`. `ubuntu` owns the folder and the file it makes." and these two commands: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/install -d -m 0755 /home/ubuntu/aavi-watch-tools` and `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/install -m 0755 /opt/aavi-watch-src/ops/open-pr.mjs /home/ubuntu/aavi-watch-tools/open-pr.mjs`.
2. THE file `ops/README.md` SHALL say at its line 187 "which runs start-up files from the home folder" in place of "which reads files that the Sandbox can write".
3. THE step at about line 309 of `ops/README.md` SHALL name `/opt/aavi-watch-src` and say that it runs as root, for example "2. From `/opt/aavi-watch-src`, run `sh ops/census-push/install.sh` as root."
4. THE file `README.md` SHALL say at its line 64: "Do not start it through a login shell. A login shell runs start-up files from the home folder, and the script must start with only the settings on its command line."
5. THE comment of `scripts/onboard.sh` at lines 9 to 11 SHALL read: "# Runs as ubuntu outside the Sandbox. The Sandbox can write a few folders under ubuntu's home, the exceptions in ops/server/README.md section c. So the tools are named by absolute path, PATH is fixed first, curl is told to read no .curlrc, and no file under the home is read as a setting." THE change SHALL be to the comment only and SHALL touch no code.
6. THE tests `tests/ops.readme.test.ts` and `tests/readme.test.ts` SHALL apply the four Doc_Rules functions to their files with an empty result for each, SHALL use `runAsUbuntu` in place of their own run-as checks, and `tests/ops.readme.test.ts` SHALL assert that its file holds at least one line that runs a root script. `tests/readme.test.ts` is exempt from that assertion, because `README.md` holds no root script run line; the four Doc_Rules functions still apply to `README.md` (Requirement 56 criterion 12).
7. THE test `tests/ops.readme.test.ts` SHALL replace each check that matched the old two install lines with a check of the two commands of criterion 1.
8. THE test `tests/readme.test.ts` SHALL replace the check at its lines 80 to 89 with `rootScriptRunsOutsideOpt(readme)` equal to `[]`, and SHALL check `homeWritableWording` on `README.md` and on `scripts/onboard.sh`, each equal to `[]`.
9. THE failing proof SHALL record, on the files as they were: `rootCommandsOnHome` returns lines 82 and 83 of `ops/README.md`, `rootScriptRunsOutsideOpt` returns the sentence of line 309, and `homeWritableWording` returns line 187 of `ops/README.md`, line 64 of `README.md` and line 9 of `scripts/onboard.sh`.

### Requirement 53: Order of the fourth fix wave, and the checkpoint (owner review of the doc and root script checks)

**User Story:** As the owner, I want the fourth fix wave at a known point with a checkpoint that runs the Linux-only tests on Linux, so that the vendor hand-off starts only after every fix of the wave is proven.

#### Acceptance Criteria

1. THE task list SHALL place the work of Requirements 48 to 52 in tasks 16.11 to 16.17 of task 16, after task 16.10 and before task 17.1: tasks 16.11 to 16.13 in wave 21, tasks 16.14 to 16.16 in wave 22, and task 16.17, the checkpoint, in wave 23 on its own.
2. THE tasks 16.14, 16.15 and 16.16 SHALL depend on task 16.11, which writes the Doc_Rules. THE task 16.17 SHALL depend on tasks 16.11 to 16.16.
3. THE waves of tasks 17, 18, 19 and 20 SHALL move up by three, and the task numbers from 17.1 on SHALL not change. THE tasks 17.x SHALL depend on task 16.17 as task 17.1 depended on task 16.10.
4. NO two tasks in one wave SHALL write the same file. The one exception is the `Failing line:` bullet of the task itself in `tasks.md`, under Requirement 47 criterion 3.
5. EACH fix task of tasks 16.11 to 16.16 SHALL follow Requirement 47 criteria 4 to 7: a named class of bug with its search, tests written first, a recorded failing line, and an oracle that is never the function under test.
6. THE task 16.17 SHALL run `npm test`, `npm run test:py` and `npm run build` and report each result.
7. THE task 16.17 SHALL list, by file and test name, every test that this wave added or changed and that is skipped on Windows. THE shell cases of `tests/ops.install.test.ts` and `tests/ops.rootcopy.test.ts` are expected on the list.
8. THE task 16.17 SHALL run each listed file on WSL Ubuntu as Requirement 47 criteria 10 and 11 describe, with the copy in `~/k17f` in place of `~/k17d`, and SHALL report the result of each file.
9. NO vendor work SHALL start before task 16.17 passes. THE task 16.10 stays completed and is no longer the gate.
10. THIS requirement SHALL replace Requirement 47 criterion 1 where it ends task 16 with the checkpoint 16.10, and the gate sentence of task 16.10. Every other criterion of Requirement 47 stays in force.

### Requirement 54: General doc rules in place of fixed windows and fixed lists (fifth fix wave, group F; C46)

**User Story:** As the owner, I want each doc check to be a general rule, so that a command or a wording that no fixed window or fixed list names is still caught, and no unclosed fence can hide the rest of a file.

#### Acceptance Criteria

1. THE Doc_Rules SHALL read fenced blocks opened with three backticks and fenced blocks opened with three tildes, and SHALL read every Shell_Block as shell.
2. IF a fence opens and never closes, THEN `rootCommandsOnHome` and `rootScriptRunsOutsideOpt` SHALL each return the hit `unclosed fence`, and SHALL read the lines from that fence to the end of the file as one block, so that an unclosed fence never hides the rest of the file.
3. WHEN a line ends in a backslash, THE Doc_Rules SHALL join it with the next line before any check, and SHALL return a hit on the joined line as the joined text.
4. EVERY rule of the Doc_Rules that looks for `/home/ubuntu` SHALL look for every Home_Path.
5. THE function `rootCommandsOnHome` SHALL return, for the lines of a Shell_Block, every line that still names a Home_Path after the removal of each Ubuntu_Form command. A line that is only `cd <path>` is allowed, and after a `cd` into a Home_Path every later line of the same block must be an Ubuntu_Form command. Criteria 6 to 8 change this rule.
6. WHEN a Home_Path follows a redirection (`>`, `>>`, `<` or `2>`) or stands inside `$(...)` or backticks, THE function `rootCommandsOnHome` SHALL return the line, even when the line is an Ubuntu_Form command, because the shell of root opens that path.
7. THE function `rootCommandsOnHome` SHALL split each line of a Shell_Block on `&&`, `||`, `;` and `|`, SHALL check the parts in order, and SHALL let a `cd` into a Home_Path earlier on the line count for the parts after it.
8. THE function `rootCommandsOnHome` SHALL not return a line for `HOME=/home/ubuntu` inside the Ubuntu_Form.
9. OUTSIDE fenced blocks, THE function `rootCommandsOnHome` SHALL return every inline code span whose first word is a command (not a path and not a `NAME=value` assignment) and that names a Home_Path, unless the span starts with the Ubuntu_Form or is a bare `cd <path>`. A span that starts with a path, such as `/home/ubuntu/.kiro/crew/config.json`, is a reference and not a command. This rule has no "as root" condition.
10. THE function `rootCommandsOnHome` SHALL keep the rule of Requirement 48 criterion 5 for `chown` anywhere, and the rule of Requirement 48 criterion 6 for a prose sentence that holds "as root", with Home_Path in place of `/home/ubuntu`.
11. THE function `runAsUbuntu(text)` SHALL return every line that holds "as", then an optional "the", then `ubuntu` (with or without backticks), then an optional "user", with no window and no list of verbs, unless the word right before "as" is "runs" or "running". The match is case-insensitive.
12. THE function `rootScriptRunsOutsideOpt` SHALL treat every file name that ends in `.sh` as a root script, and SHALL not return a line that is an Ubuntu_Form command.
13. WHEN a Shell_Block line runs a `.sh` file by a relative path, THE function `rootScriptRunsOutsideOpt` SHALL return the line unless the last `cd` before it, on the same line or on an earlier line, is `cd /opt/aavi-watch-src`.
14. WHEN a Shell_Block line runs a `.sh` file by an absolute path, THE function `rootScriptRunsOutsideOpt` SHALL return the line unless the path is under `/opt/aavi-watch-src` or under a Root_Install_Folder, and SHALL return every run under a Home_Path.
15. THE function `rootScriptRunsOutsideOpt` SHALL return every prose sentence that holds the word "run" (in any position and in any case) and names a `.sh` file outside an Ubuntu_Form span, unless `/opt/aavi-watch-src` is in the same sentence.
16. THE test `tests/docRules.test.ts` SHALL hold these fixtures that the Doc_Rules flag: "run these Crew commands as `ubuntu` from your root shell"; "Log in as `ubuntu`."; "As `ubuntu` run:"; "Check that no Lease is held: `ls /home/ubuntu/.aavi-watch-state/agent.lease` should report..."; `node ~/aavi-watch-tools/open-pr.mjs <branch>` in a sh block; `cat $HOME/x` and `ls ~ubuntu/x` in a sh block; `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/id > /home/ubuntu/f`; a `~~~` block with `rm /home/ubuntu/x`; a block with the info string `console` that holds `rm /home/ubuntu/x`; an unclosed fence; a two-line command joined by a backslash that names `/home/ubuntu` on the second line; "Run `ops/census-push/uninstall.sh` as root."; "Then run `sh ops/census-push/install.sh`."; and `cd /home/ubuntu/x && sh ops/census-push/install.sh` after an earlier `cd /opt/aavi-watch-src`.
17. THE test `tests/docRules.test.ts` SHALL hold, as fixtures that the Doc_Rules allow, every allowed fixture of design component 39, and also: "`open-pr.mjs` runs as `ubuntu`."; "The settings are in `/home/ubuntu/.kiro/crew/config.json`."; a step that says to run `cd /home/ubuntu/.kiro/crew/apps/aavi-watch` and then the onboard script in the Ubuntu_Form; "From `/opt/aavi-watch-src`, run `sh ops/census-push/uninstall.sh` as root."; and `sh /usr/local/sbin/aavi-egress.sh`.
18. THE failing proof of task 16.18 SHALL run the four functions over `README.md`, `ops/README.md` and `ops/server/README.md`, and `runAsUbuntu` and `homeWritableWording` also over `scripts/onboard.sh`, and SHALL list every hit by file and line in the bullet `Failing line:`. Tasks 16.20 to 16.22 fix the hits.
19. WHERE a hit is a true false positive, THE task SHALL narrow the rule with a fixture that shows why, and SHALL list the hit and the fixture in its final message.
20. THE test `tests/docRules.test.ts` SHALL not hold the old-check test at its lines 159 to 165. THE `Failing line:` bullets of tasks 16.11 and 16.18 record what the old checks missed.
21. THIS requirement SHALL replace Requirement 48 criteria 3, 4, 7, 8 and 9 and the rule text of design component 39. Requirement 48 criteria 5 and 6 stay, as criterion 10 of this requirement states them, and Requirement 48 criteria 10 to 13 stay in force.

### Requirement 55: `uninstall.sh` checks where it runs from (fifth fix wave, group F; C46)

**User Story:** As the owner, I want `uninstall.sh` to refuse to run from a place that `ubuntu` can write, so that root never runs a file that another user can change.

#### Acceptance Criteria

1. THE Uninstall_Script SHALL set each folder that it uses on a variable once at the top, with the same names as the Install_Script uses for the same folders, and SHALL name no such folder anywhere else, so that a test copy can point each variable into a temporary root.
2. THIS requirement SHALL replace every earlier choice that the Uninstall_Script keeps literal paths, including the literal `rm -rf /var/lib/aavi-census` of design component 9.
3. AFTER the two `PATH` lines and the root check, THE Uninstall_Script SHALL run a gate on its own file and on every folder above it up to `/`.
4. IF the script's own file or any folder above it is a link, THEN THE Uninstall_Script SHALL print exactly `uninstall: refused, a link is in the way` and a newline, SHALL exit with status 1, and SHALL remove nothing.
5. IF the script's own file or any folder above it is owned by anyone but root, holds a group or other write bit, or holds an access entry, THEN THE Uninstall_Script SHALL print exactly `uninstall: refused, unsafe` and a newline, SHALL exit with status 1, and SHALL remove nothing.
6. THE gate SHALL use the gate text of the Install_Script, with `uninstall` in place of `install` in the message. THE message SHALL hold no path.
7. THE gate SHALL run before the first `rm`, `systemctl` or `rmdir` of the script.
8. THE test `tests/ops.uninstall.test.ts` (new) SHALL be built like Property 57, with the rewrite helper and a fake bin, and SHALL cover each fault (a link, an owner other than root, a group write bit and an other write bit) on the script's own folder chain. For each fault the test SHALL check the exact message, exit status 1, and no `rm`, `systemctl` or `rmdir` line in the calls log.
9. WHEN the folder chain is clean, THE test SHALL check that the script passes the gate and removes only paths inside the temporary root.
10. THE `tests/helpers/rootScriptCopy.ts` SHALL change only where a copy of `uninstall.sh` needs it.
11. THE shell cases SHALL skip on Windows with a stated reason, and the checkpoint of Requirement 57 SHALL run them on WSL Ubuntu.
12. THE failing proof of task 16.19 SHALL be the owner fault case of `tests/ops.uninstall.test.ts` run against `uninstall.sh` as it is, before any edit of the script.

### Requirement 56: The wording of the three doc files (fifth fix wave, group G; C34 and C47)

**User Story:** As the owner, I want the three doc files to pass the general rules of Requirement 54, so that every command in them runs as written and no step makes a root-owned file in the home of `ubuntu`.

#### Acceptance Criteria

1. THE file `ops/server/README.md` SHALL say at its line 168: "Crew's config belongs to `ubuntu`, so run each Crew command below through the long form from your root shell."
2. THE file `ops/server/README.md` SHALL say at its line 72: "It must fail: sudo prints `sudo: a password is required` and exits 1." THE test `tests/ops.server.readme.test.ts` SHALL check that sentence.
3. THE file `ops/server/README.md` SHALL not hold the sentence "Keep any other keys already in the config." at its line 143, and the rest of that paragraph SHALL stay.
4. EACH of `ops/server/README.md` and `ops/README.md` SHALL define the long form once, at its first use in the file, in these words: the prefix `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin` followed by the full path of the program.
5. THE file `ops/README.md` SHALL say at its line 219, step 1: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/ls -l /home/ubuntu/.aavi-watch-state/agent.lease` should report that the file does not exist.
6. THE file `ops/README.md` SHALL say at its line 221, step 3, that the command that reads the Lease is `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/cat /home/ubuntu/.aavi-watch-state/agent.lease`.
7. THE file `ops/README.md` SHALL say at its line 104: "`open-pr.mjs` opens one pull request on `ramakrishnanhulk20/aavi` with base `main`. The fix agent runs as `ubuntu` and starts `open-pr.mjs` inside its own session, as the skill says. To run it by hand from your root shell, use the long form:" and SHALL hold in the sh block that follows: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/local/bin/node /home/ubuntu/aavi-watch-tools/open-pr.mjs <branch> <title> <body-file>`. On the server, `/usr/local/bin/node` links to the root-owned Node in `/opt/nodejs`.
8. THE file `ops/README.md` SHALL say at its line 332: "From `/opt/aavi-watch-src`, run `sh ops/census-push/uninstall.sh` as root." The rest of that paragraph SHALL stay.
9. THE test `tests/readme.test.ts` SHALL assert `rootCommandsOnHome(readme)` equal to `[]`, and SHALL import the function.
10. THE file `README.md` SHALL keep its pointer at line 11 to "the long form in ops/README.md", because `ops/README.md` defines the long form after criterion 4.
11. EACH hit that task 16.18 lists SHALL be fixed in the file that holds it: in `ops/server/README.md` by task 16.20, in `ops/README.md` by task 16.21, and in `README.md` and `scripts/onboard.sh` by task 16.22. THE change to `scripts/onboard.sh` SHALL be to comments only and SHALL touch no code.
12. THE four Doc_Rules functions SHALL return `[]` on the whole of `ops/server/README.md` and of `ops/README.md`, and `ops/README.md` SHALL hold at least one line that runs a root script. THE four functions SHALL return `[]` on the whole of `README.md`, which is exempt from the run-line assertion because it holds no root script run line.
13. THE text added or changed by this requirement SHALL describe the hardening as it stands, in the present tense, and SHALL not say what an agent could do before or without it.

### Requirement 57: Order of the fifth fix wave, and the checkpoint (owner review of the doc rules and `uninstall.sh`)

**User Story:** As the owner, I want the fifth fix wave at a known point with a checkpoint that runs the Linux-only tests on Linux, so that the vendor hand-off starts only after every fix of the wave is proven.

#### Acceptance Criteria

1. THE task list SHALL place the work of Requirements 54 to 56 in tasks 16.18 to 16.23 of task 16, after task 16.17 and before task 17.1: tasks 16.18 and 16.19 in wave 24, tasks 16.20 to 16.22 in wave 25, and task 16.23, the checkpoint, in wave 26 on its own.
2. THE tasks 16.20, 16.21 and 16.22 SHALL depend on task 16.18, which writes the Doc_Rules. THE task 16.23 SHALL depend on tasks 16.18 to 16.22.
3. THE waves of tasks 17, 18, 19 and 20 SHALL move up by three again, and the task numbers from 17.1 on SHALL not change. THE tasks 17.x SHALL depend on task 16.23 as task 17.1 depended on task 16.17. Task 17.1 is in wave 27, 17.2 in wave 28, 17.3 in wave 29, 18.1 and 18.2 in wave 30, 18.3 in wave 31, 18.4 in wave 32, 19.1 in wave 33 and 20.1 in wave 34.
4. NO two tasks in one wave SHALL write the same file. The one exception is the `Failing line:` bullet of the task itself in `tasks.md`, under Requirement 47 criterion 3.
5. EACH fix task of tasks 16.18 to 16.22 SHALL follow Requirement 47 criteria 4 to 7: a named class of bug with its search, tests written first, a recorded failing line, and an oracle that is never the function under test.
6. THE task 16.23 SHALL run `npm test`, `npm run test:py` and `npm run build` and report each result.
7. THE task 16.23 SHALL list, by file and test name, every test that this wave added or changed and that is skipped on Windows. THE shell cases of `tests/ops.uninstall.test.ts` SHALL be on the list.
8. THE task 16.23 SHALL run each listed file on WSL Ubuntu as Requirement 47 criteria 10 and 11 describe, with the copy in `~/k17g` in place of `~/k17d`, and SHALL report the result of each file. WHEN the script is started from Git Bash, THE command SHALL begin with `MSYS_NO_PATHCONV=1` in front of `wsl.exe`, because Git Bash otherwise rewrites the `/mnt` path.
9. NO vendor work SHALL start before task 16.23 passes. THE tasks 16.10 and 16.17 stay completed and are no longer the gate.
10. THIS requirement SHALL replace Requirement 53 criteria 3 and 9 where they name task 16.17 as the gate, and the gate sentences of tasks 16.10 and 16.17. Every other criterion of Requirement 53 stays in force.

### Requirement 58: Four text fixes in `ops/README.md` (sixth fix wave, group H; C34 and C47)

**User Story:** As the owner, I want the last four wording faults of `ops/README.md` fixed and checked, so that every command in the file names its program by a full path and no step points at a file that Crew does not create.

#### Acceptance Criteria

1. THE file `ops/README.md` SHALL say at its line 160, step 2: "Crew registers the file as `/home/ubuntu/.kiro/agents/aavi-watch--aavi-onboarder.json` and starts the agent by its declared name `aavi-onboarder`. Confirm that the file exists and declares that name: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/cat /home/ubuntu/.kiro/agents/aavi-watch--aavi-onboarder.json`."
2. THE file `ops/README.md` SHALL hold at its line 91: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/git config --global credential.https://github.com.helper /opt/aavi-bot/git-credential-aavi-bot`.
3. THE file `ops/README.md` SHALL say after its line 114: "The body file must be readable by `ubuntu`, or `open-pr.mjs` prints `body-unreadable`."
4. THE file `ops/README.md` SHALL say at its line 334, after the first sentence: "Like the install script, it refuses to run unless its own file, the helper beside it and every folder above them are owned by root, with no write bit for others and no link, so it runs only from the root-owned clone."
5. THE line numbers of criteria 1, 2 and 4 are the lines of the file before this requirement is applied, and the insertion of criterion 3 moves the later lines down by one.
6. THE test `tests/ops.readme.test.ts` SHALL check that step 2 holds the `cat` command of criterion 1 exactly, and that the sentences of criteria 3 and 4 are present.
7. THE test `tests/ops.readme.test.ts` SHALL check that every Ubuntu_Form command in the fenced blocks and the inline code spans of `ops/README.md` names its program by a full path, in the way that `tests/ops.server.readme.test.ts` already checks the file `ops/server/README.md`.
8. THE four Doc_Rules functions SHALL still return `[]` on the whole of `ops/README.md`.
9. THE failing proof SHALL record, on the file as it was, the failing check of criterion 6 for step 2 and for the two sentences, and the failing check of criterion 7 on line 91. THE check of criterion 8 passes on the file as it was and is a guard, not a fix proof.
10. THE text added or changed by this requirement SHALL describe the hardening as it stands, in the present tense, and SHALL not say what an agent could do before or without it.

### Requirement 59: Order of the sixth fix wave, and the checkpoint (owner review of `ops/README.md`)

**User Story:** As the owner, I want the sixth fix wave at a known point with a checkpoint that runs the doc tests on Linux, so that the vendor hand-off starts only after the last text fixes are proven.

#### Acceptance Criteria

1. THE task list SHALL place the work of Requirement 58 in tasks 16.24 and 16.25 of task 16, after task 16.23 and before task 17.1: task 16.24 in wave 27 and task 16.25, the checkpoint, in wave 28 on its own.
2. THE task 16.24 SHALL depend on tasks 16.21 and 16.23, and THE task 16.25 SHALL depend on task 16.24.
3. THE waves of tasks 17, 18, 19 and 20 SHALL move up by two, and the task numbers from 17.1 on SHALL not change. THE task 17.1 SHALL depend on task 16.25. Task 17.1 is in wave 29, 17.2 in wave 30, 17.3 in wave 31, 18.1 and 18.2 in wave 32, 18.3 in wave 33, 18.4 in wave 34, 19.1 in wave 35 and 20.1 in wave 36.
4. NO two tasks in one wave SHALL write the same file. The one exception is the `Failing line:` bullet of the task itself in `tasks.md`, under Requirement 47 criterion 3.
5. THE task 16.24 SHALL follow Requirement 47 criteria 4 to 7: a named class of bug with its search, tests written first, a recorded failing line, and an oracle that is never the function under test.
6. THE task 16.25 SHALL run `npm test`, `npm run test:py` and `npm run build` on Windows and report each result.
7. THE task 16.25 SHALL run `tests/ops.readme.test.ts` and `tests/docRules.test.ts` on WSL Ubuntu as Requirement 57 criterion 8 describes, with the copy in `~/k17h` in place of `~/k17g`, and SHALL report the exit code of each file.
8. NO vendor work SHALL start before task 16.25 passes. THE tasks 16.10, 16.17 and 16.23 stay completed and are no longer the gate.
9. THIS requirement SHALL replace Requirement 57 criterion 3 where it gives the waves of tasks 17 to 20, and Requirement 57 criterion 9 where it names task 16.23 as the gate. Every other criterion of Requirement 57 stays in force.
## Invariant traceability

| Invariant | Requirements |
| --- | --- |
| C14 | 2, 20, 40 |
| C15 | 3, 7, 20, 40 |
| C34 and C47 | 6, 12, 23, 25, 39, 45, 51, 52, 56, 58 |
| C35 | 4, 5, 11, 21, 22, 24, 35, 36, 37, 43, 49 |
| C46 | 9, 10, 23, 26, 27, 28, 33, 34, 39, 42, 48, 50, 54, 55 |
| C48 | 8 |
| C40 | 17 |
| Task order | 18, 32, 41, 47, 53, 57, 59 |
| Test fidelity (no invariant) | 19, 29, 30, 31, 37, 38, 40, 41, 46, 47, 48, 53, 54, 57, 59 |
| Docs (no invariant) | 14, 44 |
