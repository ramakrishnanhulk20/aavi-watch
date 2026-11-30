# Requirements Document

## Introduction

Aavi Watch version 0.3.0 starts the fix agent by itself. Today the daily census writes a field-change flag for a city, and the owner then runs `onboard.sh FIX <key>` by hand. With this feature the App's own backend watches the flags and starts the fix agent for one flagged city at a time, inside fixed limits: one start per city per new fingerprint, one start per city per UTC day, and three agent runs per UTC day in total, owner runs included.

The App does this with Crew 0.13.1's backend hooks. A new module, `backend/autofix.py`, declares `on_startup` and `on_shutdown`. On startup it makes sure one disabled job named `aavi-fix` exists, then starts one background task. Every 10 minutes the task reads the flags, picks at most one city, sets the job's message to `FIX <key>`, and runs the job once. The job never fires on its own schedule, because it stays disabled.

The agent runs with automatic approval, so the limits are the spend cap. The agent's own scope rules and GitHub branch protection still bound what it can change. The App never clears a flag. The owner clears it on the dashboard after reviewing the agent's pull request.

The App stores and logs no address, no row, and no city text. The new data file holds a fingerprint and a time per city key.

## Glossary

- **Aavi_Watch**: The Kiro Crew App named `aavi-watch`.
- **Crew**: Kiro Crew 0.13.1, the host that runs the App's backend hooks, jobs, and agent.
- **Manifest**: The file `app.json` at the repository root.
- **Autofix_Module**: The Python module `backend/autofix.py`, which holds `on_startup`, `on_shutdown`, and the loop they manage. It uses only the Python standard library and `aiohttp`.
- **Context**: The `ctx` object Crew passes to a hook. It gives the Autofix_Module `data_dir`, `cron`, and `logger`.
- **Cron_Handle**: `ctx.cron`, scoped to this App. `list_jobs()` is synchronous and read only. The mutators `add_job_async`, `update_job_async`, and `run_job_async` are asynchronous. A synchronous mutator raises on the event loop, so the Autofix_Module calls only the asynchronous ones.
- **Fix_Job**: The one Crew job this App owns for automatic fixes. Its name is `aavi-fix`, and Crew may list it as `aavi-watch/aavi-fix`. No other name counts.
- **Fix_Agent**: The Crew agent declared as `aavi-onboarder` in `agents/onboarder.json`.
- **Fix_Folder**: The absolute folder `/home/ubuntu/aavi-onboard`, the Fix_Agent's project folder.
- **Fix_Request**: The text `FIX <key>`, where `<key>` is one source key.
- **Fix_Loop**: The single background asyncio task that the Autofix_Module starts and that runs one Round every Round_Interval.
- **Round**: One pass of the Fix_Loop: read the inputs, choose at most one key, and start at most one Fix_Agent run.
- **Round_Interval**: 600 seconds.
- **Key_Pattern**: The pattern `^[a-z][a-z0-9]{0,31}$`. A key matches only when the whole string matches, so a key that ends in a newline does not match.
- **Field_Flags**: The file `data/flags.json`, a map from source key to `{since, oldHash, newHash, added, removed, changedTypes}`, written by the census and cleared only by the owner on the dashboard.
- **Sources_List**: The file `data/sources.json`, which lists the valid source keys.
- **Autofix_Ledger**: The file `data/autofix.json`, a map from source key to `{newHash, startedAt}`. It records the latest automatic start for each key.
- **Runs_Log**: The file `data/onboard-runs.jsonl`. `scripts/onboard.sh` appends one line per owner-started run. The Autofix_Module appends one line per automatic start, marked `"by":"app"`.
- **UTC_Day**: One calendar day in UTC, written `YYYY-MM-DD`.
- **Day_Cap**: Three Fix_Agent runs started in one UTC_Day, owner runs and automatic starts together.
- **Owner_Run**: A Runs_Log line without `"by":"app"`.
- **Automatic_Start**: A run the Autofix_Module started, recorded in the Autofix_Ledger and in the Runs_Log.
- **Skill**: The file `skills/onboard-city/SKILL.md`.
- **Agent_Run_Record**: The file the Skill tells the Fix_Agent to write to `data/agent-runs/`, one flat JSON object per run.
- **Fake_Context**: The test double for the Context, with a fake Cron_Handle, a fake clock, a fake sleep, a temporary `data_dir`, and a recording logger.
- **Python_Test_Suite**: The `unittest` tests in `backend/tests/`, run by `npm run test:py`.
- **Test_Suite**: The vitest and fast-check tests run by `npm test`.

## Requirements

### Requirement 1: Manifest for version 0.3.0

**User Story:** As a Crew operator, I want the manifest to declare the new hooks and version, so that Crew loads the autofix module when the App is enabled.

#### Acceptance Criteria

1. THE Manifest SHALL declare `version` `0.3.0`.
2. THE Manifest SHALL declare `backend.hooks.routes` as `backend.routes:register_routes`, `backend.hooks.on_startup` as `backend.autofix:on_startup`, and `backend.hooks.on_shutdown` as `backend.autofix:on_shutdown`.
3. THE Manifest SHALL keep every other field it declares at version 0.2.0, including `minKiroCrewVersion` `0.13.1` and the single `daily-census` cron entry.
4. THE Test_Suite SHALL assert the Manifest values in criteria 1 and 2.
5. THE Autofix_Module SHALL import only the Python standard library and `aiohttp`.

### Requirement 2: One disabled Fix_Job

**User Story:** As the owner, I want exactly one fix job that never runs on a schedule, so that only the App's own loop can start the agent.

#### Acceptance Criteria

1. WHEN `on_startup` runs, THE Autofix_Module SHALL read `ctx.cron.list_jobs()` and select the first job whose name equals `aavi-fix` or equals `aavi-watch/aavi-fix`.
2. THE Autofix_Module SHALL treat a job with any other name, including `aavi-fix2`, `AAVI-FIX`, `aavi-fix ` with a trailing space, and `other-app/aavi-fix`, as not being the Fix_Job.
3. IF `ctx.cron.list_jobs()` holds no Fix_Job, THEN THE Autofix_Module SHALL call `add_job_async` once with name `aavi-fix`, message `FIX none`, `every_secs` 86400, agent `aavi-onboarder`, `approval_mode` `auto`, `timeout_secs` 3600, `enabled` false, `persistent_session` false, and `silent` false.
4. WHEN the Fix_Job exists after the step in criterion 3, THE Autofix_Module SHALL call `update_job_async` with the job's id and `project_path` set to the Fix_Folder.
5. WHEN `on_startup` runs a second time and `ctx.cron.list_jobs()` holds the Fix_Job, THE Autofix_Module SHALL call `add_job_async` zero times.
6. THE Autofix_Module SHALL pass neither `enabled` nor `user_paused` to `update_job_async`, and SHALL call no function that enables or resumes a job.
7. THE Autofix_Module SHALL call no synchronous mutator on the Cron_Handle.
8. IF reading, creating, or updating the Fix_Job raises an error, THEN THE Autofix_Module SHALL log the fixed word `setup-failed` through `ctx.logger`, SHALL still start the Fix_Loop as in Requirement 3, and SHALL return from `on_startup` without raising.

### Requirement 3: One background task

**User Story:** As the owner, I want exactly one loop, so that two loops cannot start two agent runs for the same city.

#### Acceptance Criteria

1. WHEN `on_startup` finishes the job setup, THE Autofix_Module SHALL start one Fix_Loop as a background asyncio task and return without waiting for any Round.
2. WHEN `on_startup` runs while a Fix_Loop task from an earlier call has not finished, THE Autofix_Module SHALL start no further task.
3. THE Fix_Loop SHALL run its first Round at once and then one Round every Round_Interval.
4. WHEN `on_shutdown` runs, THE Autofix_Module SHALL cancel the Fix_Loop task and wait until the task has ended.
5. IF `on_shutdown` runs while no Fix_Loop task exists, THEN THE Autofix_Module SHALL return without raising.
6. WHEN `on_startup` runs after `on_shutdown` has ended the earlier task, THE Autofix_Module SHALL start a new Fix_Loop task.

### Requirement 4: Inputs fail closed

**User Story:** As the owner, I want a missing or damaged file to stop the round, so that a bad file never causes an unplanned agent run.

#### Acceptance Criteria

1. WHEN a Round starts, THE Fix_Loop SHALL read the Field_Flags and the Sources_List from `ctx.data_dir`.
2. IF the Field_Flags file or the Sources_List file is missing, larger than 1 MiB, or not valid JSON of the expected shape, THEN THE Fix_Loop SHALL start no run in that Round.
3. IF the Autofix_Ledger file exists and is larger than 1 MiB or is not a JSON object, THEN THE Fix_Loop SHALL start no run in that Round.
4. IF the Autofix_Ledger file does not exist, THEN THE Fix_Loop SHALL treat the ledger as empty.
5. IF the Runs_Log exists and cannot be read, THEN THE Fix_Loop SHALL start no run in that Round.
6. IF the Runs_Log does not exist, THEN THE Fix_Loop SHALL count zero Owner_Run lines.
7. THE Fix_Loop SHALL read at most the last 8 MiB and the last 20000 lines of the Runs_Log.
8. IF the Fix_Job is not listed by `ctx.cron.list_jobs()`, THEN THE Fix_Loop SHALL start no run in that Round.

### Requirement 5: Choosing a key

**User Story:** As the owner, I want only real, flagged cities to be picked, oldest first, so that the agent works on valid requests in a fair order.

#### Acceptance Criteria

1. THE Fix_Loop SHALL consider a Field_Flags key only when the key matches the Key_Pattern in full and the Sources_List lists the key.
2. THE Fix_Loop SHALL ignore a Field_Flags entry whose value is not an object, whose `since` is not a string, or whose `newHash` is not a non-empty string of at most 128 characters.
3. THE Fix_Loop SHALL order the considered keys by `since` from oldest to newest, and by key in ascending order when two `since` values are equal.
4. WHEN the Autofix_Ledger holds a `newHash` for a key that equals the flag's `newHash`, THE Fix_Loop SHALL skip that key.
5. WHEN the Autofix_Ledger holds a `startedAt` on the current UTC_Day for a key, THE Fix_Loop SHALL skip that key.
6. WHEN the Runs_Log holds a line for a key with an `at` on the current UTC_Day, THE Fix_Loop SHALL skip that key.

### Requirement 6: Daily cap

**User Story:** As the owner, I want at most three agent runs a day in total, so that automatic starts and my own runs cannot spend more than the cap.

#### Acceptance Criteria

1. THE Fix_Loop SHALL compute the day's run count as the number of Owner_Run lines whose `at` begins with the current UTC_Day, plus the number of Autofix_Ledger entries whose `startedAt` begins with the current UTC_Day.
2. THE Fix_Loop SHALL leave Runs_Log lines marked `"by":"app"` out of the Owner_Run count, so that an Automatic_Start is counted once.
3. THE Fix_Loop SHALL count a Runs_Log line that is not valid JSON but contains the text `"at":"<UTC_Day>` as one Owner_Run.
4. IF the day's run count is 3 or more, THEN THE Fix_Loop SHALL start no run in that Round.
5. WHEN the UTC date changes, THE Fix_Loop SHALL count only runs that began on the new date.

### Requirement 7: Starting one run

**User Story:** As the owner, I want one start per round with a clear record, so that I can see what the App started and when.

#### Acceptance Criteria

1. WHEN a key remains after Requirements 5 and 6, THE Fix_Loop SHALL call `update_job_async` with the Fix_Job id and `message` set to the Fix_Request for the first remaining key, and then call `run_job_async` with the same id.
2. IF `run_job_async` returns False, THEN THE Fix_Loop SHALL write no record and SHALL try again in the next Round.
3. WHEN `run_job_async` returns True, THE Fix_Loop SHALL write the Autofix_Ledger with `{newHash, startedAt}` for the key, by writing a temporary file and then renaming it over the ledger.
4. WHEN `run_job_async` returns True, THE Fix_Loop SHALL append one line to the Runs_Log with the fields `at`, `key`, `kind` equal to `fix`, and `by` equal to `app`, written as compact JSON in that order.
5. THE Fix_Loop SHALL start at most one run in each Round.
6. THE Fix_Loop SHALL set the job message only to `FIX ` followed by a key that satisfied Requirement 5 criterion 1.
7. IF writing the Autofix_Ledger fails after `run_job_async` returned True, THEN THE Fix_Loop SHALL keep the entry in memory for the life of the task, SHALL log the fixed word `record-failed`, and SHALL still append the Runs_Log line.

### Requirement 8: The loop never stops on an error

**User Story:** As the owner, I want one bad round to cost nothing more than that round, so that the loop keeps working after a transient error.

#### Acceptance Criteria

1. IF a Round raises an error other than cancellation, THEN THE Fix_Loop SHALL log the fixed word `round-failed` through `ctx.logger` and SHALL run the next Round after the Round_Interval.
2. THE Autofix_Module SHALL pass `ctx.logger` only a fixed word, and no key, no city text, no file content, no exception message, and no path.
3. IF `ctx.logger` itself raises, THEN THE Autofix_Module SHALL continue without raising.
4. WHEN the Fix_Loop task is cancelled, THE Fix_Loop SHALL end and SHALL not start another Round.

### Requirement 9: Flags stay for the owner

**User Story:** As the owner, I want the flag to stay until I have reviewed the pull request, so that the dashboard keeps showing the city until a person has looked.

#### Acceptance Criteria

1. THE Autofix_Module SHALL never write, change, or delete the Field_Flags file or the Sources_List file.
2. THE Autofix_Ledger SHALL hold, per key, only `newHash` and `startedAt`.
3. THE Fix_Loop SHALL put nothing from a flag record except the key into the job message.
4. THE Autofix_Module SHALL write only the Autofix_Ledger, its temporary file, and the Runs_Log.

### Requirement 10: Skill stops when nothing changed

**User Story:** As the owner, I want the agent to stop early when the live fields still match the spec, so that no empty branch or pull request is made.

#### Acceptance Criteria

1. WHEN the request is `FIX <key>` and the live field list of the city's layer already matches the fields the spec on `origin/main` uses, and nothing in the spec needs to change, THE Skill SHALL tell the Fix_Agent to stop without making a branch, a commit, or a pull request.
2. WHEN the Fix_Agent stops under criterion 1, THE Skill SHALL tell the Fix_Agent to write an Agent_Run_Record with `failureKind` `no-change`, an empty `branch`, and no `pullRequestUrl`.
3. THE Skill SHALL place the check in criterion 1 before the step that creates the branch.
4. THE Skill SHALL keep its existing rules, including the key rule and the sentence about key text in file names, unchanged.

### Requirement 11: Tests

**User Story:** As a maintainer, I want the loop proven without a network or a real clock, so that a change to it is caught on the next test run.

#### Acceptance Criteria

1. THE Python_Test_Suite SHALL use only `unittest` and the standard library, SHALL use a Fake_Context, and SHALL make no network call and no real sleep.
2. THE Python_Test_Suite SHALL verify that two calls to `on_startup` create one job, and that `add_job_async` receives exactly the arguments in Requirement 2 criterion 3.
3. THE Python_Test_Suite SHALL verify that `update_job_async` sets `project_path` to the Fix_Folder, and that no call sets or enables the job.
4. THE Python_Test_Suite SHALL verify that a job stored as `aavi-watch/aavi-fix` is found and that each name in Requirement 2 criterion 2 is not found.
5. THE Python_Test_Suite SHALL verify that the message is set to the Fix_Request before each `run_job_async` call.
6. THE Python_Test_Suite SHALL verify the per-key cap, the per-fingerprint cap, and the Day_Cap, including a case where Owner_Run lines fill part of the Day_Cap.
7. THE Python_Test_Suite SHALL verify that keys failing the Key_Pattern and keys absent from the Sources_List are never started.
8. THE Python_Test_Suite SHALL verify that a False from `run_job_async` is retried in the next Round and leaves no record.
9. THE Python_Test_Suite SHALL verify that a fake that raises in one Round does not stop the Fix_Loop, and that the log holds only the fixed word.
10. THE Python_Test_Suite SHALL verify that `on_shutdown` cancels the task, and that only one task exists after two calls to `on_startup`.
11. THE Python_Test_Suite SHALL verify that the Runs_Log line an Automatic_Start appends is matched by the pattern `"at":"<UTC_Day>` that `scripts/onboard.sh` counts with.
12. THE Python_Test_Suite SHALL include property tests over at least 100 generated Field_Flags files, with generated Sources_Lists, Autofix_Ledgers, and Owner_Run lines, and SHALL verify that no UTC_Day has more than three starts, that no key starts twice for the same `newHash`, and that no started key is outside the Sources_List.
13. THE Test_Suite SHALL keep every test present before this milestone passing, with the Manifest and Skill tests updated for Requirements 1 and 10.

## Non-functional notes carried from the threat model

These notes restate limits from `docs/security/threat-model.md` in the product repository. They are not new acceptance criteria.

- C32: the Fix_Agent's GitHub identity can push branches and open pull requests only, never merge, push to `main`, or change branch protection.
- C33: a pull request from the Fix_Agent touches only the one city's spec and its own fixtures.
- C35: a bounded number of agent runs per day. For automatic starts, Requirements 5 and 6 are this cap, because the job runs with automatic approval.
- C40: no address, row, or raw record appears in a file this feature writes, a log line it emits, or the message it sends to the agent.

## Confirmed facts from Crew 0.13.1

- An app declares hooks in `app.json` under `backend.hooks`: `routes`, `on_startup`, and `on_shutdown`, each as `module:function`.
- `on_startup` runs when the app is enabled and at every gateway start. A long async `on_startup` keeps running, so the hook starts one background task and returns. A change to hook code takes effect only after a gateway restart.
- `ctx.cron.list_jobs()` is synchronous, read only, and lists only jobs this App created. `add_job_async` has no `project_path` argument. `update_job_async(job_id, **fields)` can set `project_path` to an existing absolute folder and can set `message`, and it refuses `enabled` and `user_paused`. `run_job_async(job_id)` returns True when it dispatched and False when a run is already in flight, and it runs a paused job.
- Disabling the App removes all its jobs.
- The Fix_Agent starts by its declared name `aavi-onboarder`, and its project folder is the Fix_Folder.
- `scripts/onboard.sh` counts a day's runs with `grep -c "\"at\":\"$today"` on the Runs_Log, so a line must hold `"at":"` with no space after the colon.
