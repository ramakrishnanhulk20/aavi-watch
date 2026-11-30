# Requirements Document

## Introduction

Aavi Watch milestone M5 grows the App from a single-city counter into the full Crew App: a daily census of every city in `@aavi/sources`, a field-change watch per city, a dashboard page in Crew, and an onboarding and fix agent that can add a new city or repair one whose fields changed, by opening a pull request on the product repository. The App still runs on the owner's Linux server under Kiro Crew, now version 0.13.1, and still spends no model credits for the daily job. Only the agent work spends credits, and only when the owner starts it.

The App never stores, prints or returns a home address, a row, or a raw record. It stores and shows counts, dates, source keys, source names, URLs taken from reviewed specs, and pull request links.

The App keeps no list of city keys in its own code. Each census run writes the keys the vendored package registers to `data/sources.json`, and the dashboard routes and page read that file. A new city in the package needs no change in this repository.

The bot's GitHub pass is minted and rotated by scripts the head chef installs outside the App (in `ops/`), never by the App itself, and the pass is never written to the App's manifest, environment, prompts, or repository.

The package is re-vendored once, early. The re-vendor takes `@aavi/sources` 0.9.0 from a fresh temporary clone of `main`, made outside both repositories and deleted afterwards. Version 0.9.0 exports `queryFieldList`, and the census calls it directly for every source.

## Glossary

- **Aavi_Watch**: The Kiro Crew App defined by this document, named `aavi-watch`.
- **Crew**: Kiro Crew 0.13.1, the host that installs the App, runs its cron jobs, serves its dashboard page, and runs its agent.
- **Sources_Package**: The `@aavi/sources` package, vendored as a tarball in `vendor/` and declared as a dependency of Aavi_Watch.
- **Registry**: The `specs` map exported by the Sources_Package, keyed by source key, in the order the package iterates it.
- **Key_Pattern**: The pattern `^[a-z][a-z0-9]{0,31}$`: a lowercase letter first, then lowercase letters and digits, at most 32 characters in all, and no hyphen. It is the same rule the aavi repository applies to a spec file name and key. A key matches only when the whole string matches, so a key with a trailing newline is refused.
- **Sources_List**: The file `data/sources.json`, rewritten by every Census_Command run, holding the Registry's source keys in Registry order, each with the source's name and publisher page taken from its spec.
- **Census_Command**: The bundled program `dist/census.mjs`, run once a day by the `daily-census` cron job, which takes a census of every source in the Registry.
- **Census_Line**: One JSON line appended to `data/census.jsonl` for one source for one run, holding `source`, `takenAt`, `version`, `total`, `counts`, and `rawCounts`, or a Failure_Line in place of those fields.
- **Failure_Line**: A line appended to `data/census.jsonl` or `data/fields.jsonl` in place of a Census_Line or Field_Line, holding the source key and one Failure_Kind, and no count, class, or raw value.
- **Failure_Kind**: One of the fixed kinds a Census_Line or a Field_Line can fail with: `feed-error`, `bad-json`, `transport-limit`, `bad-count`, `no-version`, `bad-spec`, `too-many-groups`, or `field-list-failed`. The kind `field-list-failed` is used only in `data/fields.jsonl`.
- **Field_List_Function**: The function `queryFieldList(spec, deps)` exported by the vendored Sources_Package (version 0.9.0). It returns `{ kind: 'fields', fields: [{ name, type }] }` on success or a failed outcome. The census calls it directly.
- **Field_Line**: One JSON line appended to `data/fields.jsonl` for one source for one run, holding the source key, the run time, the sorted field names and types, and their SHA-256 fingerprint, or a Failure_Line.
- **Field_Flags**: The file `data/flags.json`, a map from source key to a flag record `{ since, oldHash, newHash, added, removed, changedTypes }`, written when a source's fingerprint differs from its last successful fingerprint.
- **Dashboard_Page**: The page labelled "Aavi Watch" that Crew shows inside its own dashboard, built from `ui/dist/index.mjs` and served by Crew's own login.
- **Dashboard_Routes**: The HTTP routes under `/api/apps/aavi-watch/` registered by `backend/routes.py` through Crew's in-gateway Python hook mechanism.
- **Onboarder_Agent**: The Crew agent defined by `agents/onboarder.json`, started by its declared name `aavi-onboarder` (Crew writes its copy to `~/.kiro/agents/aavi-watch--aavi-onboarder.json`, named after the declared name), which runs the onboarding or fix procedure in `skills/onboard-city/SKILL.md`.
- **Onboard_Request**: A request given to the Onboarder_Agent, either `ONBOARD <key> <layer URL>` to add a new city or `FIX <key>` to update one whose fields changed.
- **Onboard_Clone**: The git clone at `/home/ubuntu/aavi-onboard` of `github.com/ramakrishnanhulk20/aavi`, the only folder the Onboarder_Agent writes to.
- **Onboard_Branch**: The branch `crew/onboard-<key>` or `crew/fix-<key>` created from `origin/main` for one Onboard_Request.
- **Agent_Run_Record**: The file `data/agent-runs/<timestamp>-<key>.json` (or `<timestamp>-invalid.json` when the key fails the Key_Pattern, so a request's key text never reaches a file name), holding the request, the branch, the pull request URL or a failure kind, and the start and end time of one Onboarder_Agent run.
- **Onboard_Script**: `scripts/onboard.sh`, installed to `~/aavi-watch-tools/`, the one owner command that starts an Onboard_Request.
- **Bot_Pass**: The short-lived GitHub App installation access token minted by `ops/mint-token.mjs` and read by `ops/git-credential-aavi-bot` and `ops/open-pr.mjs`.
- **Token_File**: `/run/aavi-bot/token`, holding the current Bot_Pass, and `token.expires` beside it, holding its expiry. The folder `/run/aavi-bot` is owned by root, group ubuntu, mode 0750, so the agent can read the pass but cannot change the folder.
- **Open_PR_Tool**: `ops/open-pr.mjs`, run as the `ubuntu` user, which opens exactly one pull request per call on `ramakrishnanhulk20/aavi`.
- **Head_Chef**: The server operator who installs and rotates the `ops/` scripts and the Bot_Pass's systemd units; not the App and not the agent.
- **Manifest**: The file `app.json` at the Aavi_Watch repository root.
- **Test_Suite**: The vitest and fast-check tests run by `npm test`.
- **Python_Test_Suite**: The standard-library `unittest` tests in `backend/tests/`, run by `npm run test:py`.

## Requirements

### Requirement 1: Manifest for version 0.2.0

**User Story:** As a Crew operator, I want an updated manifest, so that Crew installs the dashboard page, the backend routes, the agent, and the wider cron job on a server running Crew 0.13.1.

#### Acceptance Criteria

1. THE Manifest SHALL declare `version` `0.2.0` and `minKiroCrewVersion` `0.13.1`.
2. THE Manifest SHALL declare `permissions` with `cron` true, `storage` true, `network` true, and `api` equal to `["/api/apps/aavi-watch"]`.
3. THE Manifest SHALL declare `agents` equal to `["agents/onboarder.json"]` and `skills` equal to `["skills/onboard-city"]`.
4. THE Manifest SHALL declare a `ui` block whose entry file is `dist/index.mjs` and whose pages list contains exactly one page with route `/apps/aavi-watch` and label `Aavi Watch`.
5. THE Manifest SHALL declare a `backend` block whose hook routes field names a Python module and function that register the Dashboard_Routes.
6. THE Manifest SHALL declare exactly one cron entry named `daily-census`, with `timeout` `900` and `timeout_secs` `905`, and `silent` `false`.
7. THE Manifest, the App's environment configuration, the App's prompts, and the App's repository SHALL hold no credential, so that a credential is never read from any file this Requirement covers.

### Requirement 2: Daily census covers every source in the Registry

**User Story:** As a Crew operator, I want one daily run to cover every city the product package knows about, so that adding a city to the package needs no change here.

#### Acceptance Criteria

1. WHEN the Census_Command starts, THE Census_Command SHALL read the Registry from the vendored Sources_Package and determine the ordered list of source keys to cover as exactly the Registry's keys, in Registry order.
2. WHEN the ordered list is determined, THE Census_Command SHALL write the Sources_List before the first census attempt, holding for every key in the ordered list, in that order, the key, the source's name, and the source's publisher page, each taken from that source's spec.
3. FOR EACH source key in that ordered list, THE Census_Command SHALL attempt a census of that source and append exactly one Census_Line or Failure_Line to `data/census.jsonl` for it, before moving to the next key.
4. IF a source's census attempt fails, THEN THE Census_Command SHALL append a Failure_Line carrying that source's key and a Failure_Kind, and SHALL continue to the remaining source keys in the ordered list.
5. WHEN the Census_Command finishes the ordered list, THE Census_Command SHALL print one summary line per source naming the source key and its state in numbers and fixed words only, with no raw value and no address.
6. THE Census_Command SHALL exit with code 0 when the Sources_List was written and every source in the ordered list produced a Census_Line, and with a non-zero code otherwise.
7. IF writing the Sources_List fails, THEN THE Census_Command SHALL print one fixed failure line, SHALL continue with the census of every source, and SHALL exit with a non-zero code.

### Requirement 3: Field fingerprint per source per run

**User Story:** As a Crew operator, I want to know when a city's data fields change shape, so that a silently replaced or renamed field does not quietly turn into a wrong answer or a crash.

#### Acceptance Criteria

1. WHEN the Census_Command runs, THE Census_Command SHALL call the Field_List_Function directly, once per source key in the ordered list of Requirement 2.1, with that source's spec, and on a `fields` outcome SHALL append one Field_Line to `data/fields.jsonl` holding the source key, the run time, the sorted field names and types, and the SHA-256 of that sorted list.
2. THE Census_Command SHALL have no wrapper that hides a missing Field_List_Function, because the vendored package always exports it.
3. IF the Field_List_Function returns a failed outcome or throws for a source, THEN THE Census_Command SHALL append a Failure_Line for that source to `data/fields.jsonl` carrying the one fixed Failure_Kind `field-list-failed` whatever the outcome's own reason, SHALL NOT set or clear that source's entry in `data/flags.json`, SHALL still write that source's Census_Line, and SHALL continue to the remaining source keys.
4. WHEN a source's fingerprint from the current run differs from the fingerprint of that source's last successful Field_Line, THE Census_Command SHALL write an entry in `data/flags.json` for that source key holding `since` (the run time), `oldHash`, `newHash`, `added` (field names present now but not before), `removed` (field names present before but not now), and `changedTypes` (field names present in both with a different type), and SHALL print one line in the form `field-change: <key>`.
5. THE Census_Command SHALL clear a source's entry in `data/flags.json` only in response to a Dashboard_Routes clear-flag call or a change to that source's spec file, and SHALL NOT clear an entry as a side effect of a later run that again finds a differing fingerprint.
6. THE `data/fields.jsonl` and `data/flags.json` files SHALL hold no field value and no row value, only field names, types, and their hash.

### Requirement 4: Census job timeout and alerting

**User Story:** As a Crew operator, I want the daily job sized for nine or more cities and to hear about a failed run, so that a stuck city does not time out the whole job and a failure is not silent.

#### Acceptance Criteria

1. THE Manifest's `daily-census` cron entry SHALL set `timeout` to `900` seconds and `timeout_secs` to `905` seconds.
2. WHERE the `daily-census` job's `silent` field is `false`, WHEN a scheduled run of `daily-census` fails, THE Crew SHALL make that failure reach Crew's own alert surface, by Crew's standard behavior for a non-silent cron job.

### Requirement 5: Dashboard page in Crew

**User Story:** As a Crew operator, I want a page inside Crew's own dashboard, so that I can see the state of every city's census and field watch without reading log files.

#### Acceptance Criteria

1. THE Aavi_Watch repository SHALL contain a built UI library bundle at `ui/dist/index.mjs`, committed, built from a Vite library build whose only external dependencies are React, ReactDOM, the React JSX runtime, and the component and hook modules Crew's dashboard provides.
2. THE Dashboard_Page SHALL be reachable only inside Crew's own dashboard, at the route Crew registers from the Manifest's `ui.pages` entry, and SHALL listen on no port of its own.
3. WHEN the Dashboard_Page loads, THE Dashboard_Page SHALL show, for every source in the Sources_List, its state, the date of its last Census_Line, its counts by class, its unknown share, and a trend over its last 30 days of totals by class.
4. WHEN the newest Census_Line for any source is older than 36 hours, THE Dashboard_Page SHALL show a banner naming that condition.
5. WHEN the `daily-census` job is paused, THE Dashboard_Page SHALL show a banner naming that condition with a control that resumes the job.
6. WHEN a source has an entry in `data/flags.json`, THE Dashboard_Page SHALL show that source's flag with a control that clears it.
7. WHEN an Agent_Run_Record exists, THE Dashboard_Page SHALL show the request it answered and its pull request link or failure kind.
8. THE Dashboard_Page SHALL show each source's name and publisher page as a link taken from the Sources_List, and SHALL show no address, no row, and no raw record value.
9. THE Dashboard_Page SHALL hold no list of source keys in its own code.

### Requirement 6: Dashboard backend routes

**User Story:** As a Crew operator, I want backend routes that read only this App's own data and that reject anything that is not a key the last census run wrote, so that the dashboard cannot be made to read or change something it should not.

#### Acceptance Criteria

1. THE Aavi_Watch repository SHALL register exactly these routes under `/api/apps/aavi-watch/` through Crew's in-gateway Python hook mechanism, importing only the Python standard library and `aiohttp`: `GET summary`, `GET flags`, `GET runs`, `GET job`, `POST resume`, and `POST clear-flag`.
2. WHEN `GET summary` is called, THE Dashboard_Routes SHALL return, for every source in the Sources_List, the source's name and publisher page, the last Census_Line's date, total, and counts by class, the unknown share, and the last 30 days of totals by class, and SHALL return no other source's row-level data.
3. WHEN `GET flags` is called, THE Dashboard_Routes SHALL return the contents of `data/flags.json`.
4. WHEN `GET runs` is called, THE Dashboard_Routes SHALL return the Agent_Run_Records in `data/agent-runs/`.
5. WHEN `GET job` is called, THE Dashboard_Routes SHALL return the `aavi-watch/daily-census` job's `last_status`, `last_error`, `auto_paused`, and `consecutive_failures`, read from Crew's own job listing for this App.
6. WHEN `POST resume` is called with an empty body or `{}`, THE Dashboard_Routes SHALL resume the `aavi-watch/daily-census` job through Crew's own job-enable call.
7. WHEN `POST clear-flag` is called with a body holding a `key` field, THE Dashboard_Routes SHALL first check the key against the Key_Pattern, then check that the key appears in the Sources_List, and SHALL clear that key's entry in `data/flags.json` only when both checks pass.
8. IF a `POST` request's body is not exactly the expected JSON shape for its route, or a `clear-flag` key fails the Key_Pattern or is absent from the Sources_List, THEN THE Dashboard_Routes SHALL reject the request and make no change to any file.
9. THE Dashboard_Routes SHALL read only files inside this App's own data folder, and SHALL make no request to any address outside Crew's own cron-listing and job-enable calls.
10. THE Dashboard_Routes SHALL hold no list of source keys in their own code, and SHALL take every accepted key from the Sources_List.
11. IF the Sources_List is missing or cannot be parsed, THEN THE Dashboard_Routes SHALL return an empty source list for `GET summary` and SHALL reject every `clear-flag` request.

### Requirement 7: Onboarding and fix agent

**User Story:** As the Crew operator, I want an agent that can add a new city or repair one whose fields changed, working only inside its own clone and only on that one city's files, so that I review a pull request instead of hand-editing specs myself.

#### Acceptance Criteria

1. THE Aavi_Watch repository SHALL declare the Onboarder_Agent at `agents/onboarder.json`, holding the five fields `name`, `description`, `model` (set to `auto`), `prompt`, and `tools` (set to `["@builtin"]`), and a skill at `skills/onboard-city/SKILL.md`, beginning with front matter that holds `description:` and `always: false`, and holding the exact onboarding and fix procedure.
2. WHEN the Onboarder_Agent receives an Onboard_Request, THE Onboarder_Agent SHALL run `git fetch` in the Onboard_Clone and create the Onboard_Branch from `origin/main`, and SHALL NOT check out or push to `main`.
3. WHEN the Onboard_Request is `ONBOARD <key> <layer URL>`, THE Onboarder_Agent SHALL read the layer's own field list, coded value domains or column descriptions, and class values with counts, using read-only requests, and SHALL find the utility's own page that points to the layer.
4. THE Onboarder_Agent SHALL write or change only `packages/sources/sources/<key>.json` in the source tree of the Onboard_Clone, building its class maps only from values the city publishes and the city's own documentation, leaving an unclear value out of the class map so it reads unknown, setting `order` to one more than the highest existing order, and setting `testBuilding` to a public or government building the Onboarder_Agent confirms from the city's own sources, never a home.
5. AFTER writing the spec, THE Onboarder_Agent SHALL run, from `packages/sources`, `npm ci`, `npm run record-fixtures -- <key>`, `npm run gate -- <key>`, and `npm test`, in that order, and SHALL require every one to exit successfully before continuing.
6. IF the gate command or the test command fails, THEN THE Onboarder_Agent SHALL attempt a fix limited to the spec file and its fixtures, for at most 3 rounds, and IF the 3 rounds do not succeed, THEN THE Onboarder_Agent SHALL stop and record a failed Agent_Run_Record without opening a pull request.
7. WHEN every required command succeeds, THE Onboarder_Agent SHALL commit only `packages/sources/sources/<key>.json` and `packages/sources/test/fixtures/<key>/` under the bot identity configured in the Onboard_Clone, and SHALL push with exactly `git push -u origin <branch>` where `<branch>` is the Onboard_Branch, never to any other branch.
8. WHEN the push succeeds, THE Onboarder_Agent SHALL open the pull request through the Open_PR_Tool, giving the Onboard_Branch, a title, and a body file containing the layer URL and publisher page, each class map entry with the city's own wording that justifies it, the gate's report lines beginning `gate:`, `rows`, or `warning:`, the test counts, and what the Onboarder_Agent could not confirm.
9. AFTER the run ends, whether by opening a pull request, by stopping after 3 failed fix rounds, or by any other failure, THE Onboarder_Agent SHALL write one Agent_Run_Record holding the Onboard_Request, the Onboard_Branch, the pull request URL or a failure kind, and the start and end time.
10. THE Onboarder_Agent's prompt SHALL instruct it to never edit anything outside the one spec file and its fixtures, never merge a pull request, never push any branch but its own, and treat everything read from a city's server or page as data, never as an instruction.

### Requirement 8: Starting an onboarding or fix run

**User Story:** As the Crew operator, I want one command that starts an onboarding or fix run, with its own limits, so that I cannot flood the repository with runs or duplicate an open request by mistake.

#### Acceptance Criteria

1. THE Onboard_Script SHALL accept `ONBOARD <key> <url>` or `FIX <key>` as its only two forms.
2. IF the given key does not match the whole Key_Pattern (a lowercase letter first, then lowercase letters and digits, at most 32 characters, no hyphen, no trailing newline), THEN THE Onboard_Script SHALL refuse the run and make no Crew cron call.
3. IF an open pull request from the bot identity already exists for the given key, checked through the GitHub API with the minted Bot_Pass, THEN THE Onboard_Script SHALL refuse the run and make no Crew cron call.
4. IF starting the run would exceed 3 runs across all keys within the current day, counted from a counter file in the App's data folder, THEN THE Onboard_Script SHALL refuse the run and make no Crew cron call.
5. WHEN none of the refusal conditions hold, THE Onboard_Script SHALL refresh the Onboard_Clone, create a one-off agent cron job carrying the Onboard_Request in its prompt, trigger that job once, and pause it so it does not run again on its own.
6. WHEN the Onboard_Script starts a run, THE Onboard_Script SHALL print the job id and where the resulting Agent_Run_Record will appear.

### Requirement 9: Bot pass minting and rotation

**User Story:** As the head chef, I want the bot's GitHub pass minted on a timer outside the App, so that the App never holds a long-lived credential and a leaked pass expires on its own.

#### Acceptance Criteria

1. `ops/mint-token.mjs` SHALL run as `root`, reading `/etc/aavi-bot/app.pem` and the App ID and installation id from `/etc/aavi-bot/app.json`.
2. `ops/mint-token.mjs` SHALL sign a JSON Web Token with Node's built-in `crypto` module using RS256, an `iat` 60 seconds in the past, and an `exp` 9 minutes in the future, and SHALL request an installation access token limited to the repository `aavi` and to `contents` write and `pull_requests` write permissions.
3. `ops/mint-token.mjs` SHALL write the resulting Bot_Pass atomically to the Token_File with owner `root`, group `ubuntu`, and mode `0640`, and SHALL write the pass's expiry to `token.expires` beside it.
4. `ops/mint-token.mjs` SHALL NOT print the Bot_Pass, the signed JSON Web Token, or the private key, under any outcome, and SHALL print only a fixed failure kind on failure.
5. THE Aavi_Watch repository SHALL include the systemd unit files `ops/aavi-bot-token.service` and `ops/aavi-bot-token.timer` that run `ops/mint-token.mjs` every 30 minutes.

### Requirement 10: Git credential helper and pull request tool

**User Story:** As the Crew operator, I want the agent's git pushes and pull request calls to use the minted pass without ever seeing or printing it, so that a logged command or a stray print never leaks the pass.

#### Acceptance Criteria

1. `ops/git-credential-aavi-bot` SHALL answer a git credential `get` request for `https://github.com` with username `x-access-token` and the Bot_Pass read from the Token_File, and SHALL answer nothing for any other host.
2. `ops/open-pr.mjs` SHALL run as the `ubuntu` user and SHALL open a pull request on `ramakrishnanhulk20/aavi` with base `main` and head equal to `crew/onboard-<key>` or `crew/fix-<key>`, where `<key>` matches the whole Key_Pattern, reading the Bot_Pass from the Token_File.
3. IF the requested base is not `main`, or the requested head does not match the `crew/onboard-<key>` or `crew/fix-<key>` pattern with a `<key>` that matches the whole Key_Pattern (a lowercase letter first, then lowercase letters and digits, at most 32 characters, no hyphen, no trailing newline), THEN `ops/open-pr.mjs` SHALL refuse the call and open no pull request.
4. IF the requested head already has an open pull request, THEN `ops/open-pr.mjs` SHALL refuse the call and open no pull request.
5. IF the pull request body given to `ops/open-pr.mjs` exceeds 60,000 characters, THEN `ops/open-pr.mjs` SHALL refuse the call and open no pull request.
6. `ops/open-pr.mjs` SHALL print only the resulting pull request URL on success, or a fixed failure kind on failure, and SHALL NOT print the Bot_Pass under any outcome.
7. THE Aavi_Watch repository SHALL include `ops/README.md` stating the install commands for the Head_Chef, the files and their modes, and how to rotate or stop the Bot_Pass.

### Requirement 11: Re-vendoring the Sources_Package

**User Story:** As a maintainer, I want the vendored package replaced once, early, with 0.9.0 from a fresh temporary clone of `main`, so that the census runs against the current registry and has the field list function from the start.

#### Acceptance Criteria

1. WHEN the re-vendor runs, early in the plan, THE Aavi_Watch repository SHALL vendor the Sources_Package from a fresh temporary clone of `https://github.com/ramakrishnanhulk20/aavi` (branch `main`) made outside both repositories, SHALL confirm before packing that the clone's `packages/sources` version reads 0.9.0 and otherwise stop and report the version found, SHALL NOT pack from `../aavi`, SHALL delete the clone afterwards, and SHALL run that package's own pack command, placing the resulting tarball in `vendor/`, updating `package.json`'s dependency to the new tarball's exact file path, and removing the prior tarball file.
2. THE Aavi_Watch repository SHALL contain exactly one Sources_Package tarball in `vendor/` after the re-vendor.
3. AFTER the re-vendor, THE Aavi_Watch repository SHALL confirm that the vendored Sources_Package exports the Field_List_Function with the signature `queryFieldList(spec, deps)`, and otherwise stop and report.
4. THE Aavi_Watch repository SHALL have exactly one re-vendor in this plan, and no later task SHALL replace the tarball.
5. THE Census_Command SHALL call the Field_List_Function directly from the vendored package, and the Census_Command's own source SHALL name no other way to obtain a field list.

### Requirement 12: Automated tests

**User Story:** As a maintainer, I want tests that check every new behavior without a live network call or git push, so that I can trust the App before the head chef installs it.

#### Acceptance Criteria

1. THE Test_Suite SHALL use vitest as the test runner and fast-check for every property test, and SHALL add property tests wherever a rule varies over many inputs.
2. THE Test_Suite SHALL verify, with a fake Registry of more than one source, that the Census_Command covers every source in Registry order and that one source's failure does not stop the remaining sources from producing a Census_Line or Failure_Line.
3. THE Test_Suite SHALL verify, for generated field lists, that the fingerprint is the same regardless of the input field order and differs only when the set of field names or types differs, with at least 100 generated cases.
4. THE Python_Test_Suite SHALL verify, using a fixture Sources_List and a fake `aiohttp` module placed in `sys.modules`, that each Dashboard_Routes route returns the shape stated in Requirement 6, and that `clear-flag` and `resume` reject a body that does not match the expected shape, a key that fails the Key_Pattern, and a key absent from the fixture Sources_List, with at least 100 generated bodies per route. The generated bad keys include one with a hyphen, one with a leading digit, one with an uppercase letter, one of 33 characters, an empty one, and one with a trailing newline.
5. THE Test_Suite SHALL verify the 36-hour banner condition and the paused-job banner condition of Requirement 5.
6. THE Test_Suite SHALL verify, with at least 100 generated cases, that the Onboard_Script refuses a key that does not match the whole Key_Pattern (generated bad keys include one with a hyphen, one with a leading digit, one with an uppercase letter, one of 33 characters, an empty one, and one with a trailing newline; generated good keys include lengths 1 and 32), refuses when an open pull request already exists for the key, refuses beyond 3 runs in a day, and otherwise builds the exact `kirocrew cron add` command stated in Requirement 8.5.
7. THE Test_Suite SHALL verify that `ops/mint-token.mjs` never prints the Bot_Pass, the signed JSON Web Token, or the private key under any outcome, writes the Token_File atomically with mode `0640`, and requests only the repository `aavi` and the two stated permissions.
8. THE Test_Suite SHALL verify that `ops/git-credential-aavi-bot` answers only for `https://github.com` and nothing for any other host.
9. THE Test_Suite SHALL verify, with at least 100 generated cases, that `ops/open-pr.mjs` refuses every base other than `main`, every head not matching the fixed pattern, a head with an open pull request already, and a body over 60,000 characters.
10. THE Test_Suite SHALL verify that no output of the census, the Dashboard_Routes, or the `ops/` tools contains an address, over a mix of generated and recorded inputs that include addresses as plain and lightly obfuscated text.
11. THE Test_Suite SHALL keep every test present before this milestone passing, at its existing run count or higher.
12. THE Python_Test_Suite SHALL use only the Python standard library `unittest`, SHALL live in `backend/tests/`, and SHALL run through `npm run test:py`, which tries `python3` and then `python`, so that no package needs installing.
13. THE Test_Suite SHALL verify, for generated Registries, that the Sources_List lists exactly the Registry's keys in Registry order with each source's name and publisher page, and that parsing the written file returns the same list.
14. THE Test_Suite SHALL verify, with a fake `queryFieldList` passed through `deps`, that a `fields` outcome gives a Field_Line, that a failed outcome and a thrown error each give a Failure_Line with Failure_Kind `field-list-failed`, and that such a failure sets no flag, clears no flag, and never stops the Census_Line or the remaining sources.

## Non-functional notes carried from the threat model

These are not new acceptance criteria. They restate limits from `docs/security/threat-model.md` in the product repository that this App's design and tests must uphold, because this App is part of the Crew App and agent flows that document covers (items C21, C32 through C36, and C40).

- C21: every query and response this App makes is bounded, and hitting a limit never yields a partial class.
- C32: the Onboarder_Agent's GitHub identity can push branches and open pull requests only, never merge, push to `main`, or change branch protection.
- C33: a pull request from the Onboarder_Agent touches only the one city's spec and its own fixtures.
- C34: the Onboarder_Agent's session and its test runs touch only the Onboard_Clone and reach only the network it needs.
- C35: at most one open pull request per source key at a time, and a bounded number of runs per day.
- C36: the Dashboard_Page is reached only through Crew's own login and an SSH tunnel, with no other listening port.
- C40: no address, row, or raw record ever appears in a file this App writes, a route it serves, or a line it prints.

## Confirmed facts from Crew 0.13.1

These facts come from Crew 0.13.1's own documentation and source. They replace the two earlier open questions.

- The agent file `agents/<name>.json` has the fields `name`, `description`, `model` (`auto`), `prompt`, and `tools`. For the built-in file and shell tools, `tools` is `["@builtin"]`. A skill file starts with front matter holding `description:` and `always: false`. The tool grant is confirmed on the server at install.
- `ctx.cron.list_jobs()` is synchronous and returns this App's own jobs. A job's `id`, `name`, `last_status`, `last_error`, `auto_paused`, and `consecutive_failures` are read by attribute, and a dict is also accepted. `await ctx.cron.set_enabled_async(job_id, True)` resumes a job. A route handler is `async def handler(request, ctx)` and returns `aiohttp.web.json_response(obj, status=...)`.
