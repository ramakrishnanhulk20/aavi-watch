# Aavi bot pass: ops install notes

These files run on the server, outside the Crew App. The Head_Chef installs them. The App and the agent never hold a long-lived credential.

A systemd timer runs `mint-token.mjs` as root every 30 minutes. It asks GitHub for a short-lived installation pass limited to the `aavi` repository, with `contents` write and `pull_requests` write. The pass is written to a file that the `ubuntu` user can read. Git and `open-pr.mjs` read that file. A leaked pass expires on its own, in about an hour.

## Files and modes

| Path | Owner | Mode | Holds |
| --- | --- | --- | --- |
| `/etc/aavi-bot/app.pem` | root:root | 0600 | The GitHub App private key |
| `/etc/aavi-bot/app.json` | root:root | 0600 | `{ "appId": "...", "installationId": "..." }`, both numbers |
| `/run/aavi-bot/token` | root:ubuntu | 0640 | The current pass |
| `/run/aavi-bot/token.expires` | root:ubuntu | 0640 | The pass's expiry time |
| `/opt/aavi-bot/mint-token.mjs` | root:root | 0755 | The minting script |
| `/opt/aavi-bot/git-credential-aavi-bot` | root:root | 0755 | The git credential helper |
| `/home/ubuntu/aavi-watch-tools/open-pr.mjs` | ubuntu:ubuntu | 0755 | The pull request tool |
| `/etc/systemd/system/aavi-bot-token.service` | root:root | 0644 | The minting unit |
| `/etc/systemd/system/aavi-bot-token.timer` | root:root | 0644 | The 30 minute timer |

The pass lives under `/run`, which is cleared at every boot. The timer first runs one minute after boot, so a fresh pass is written soon after the machine starts. The folder `/run/aavi-bot` is owned by root, group ubuntu, mode 0750. The agent runs as ubuntu. It can read the pass but cannot change anything in that folder.

The script creates `/run/aavi-bot` when it is missing. Before every write it checks that the folder is a real directory (not a link), owned by uid 0, group ubuntu, and not writable by group or others. If a check fails it writes nothing and prints `mint-token: fail write-failed`. Each pass file goes to a temporary name in the same folder. The script removes any leftover temporary file first, then creates the new one so that it fails if anything already exists at that name, sets the mode and group, and renames it into place. A reader never sees a half-written pass.

The systemd service may use `RuntimeDirectory=aavi-bot` only if it also keeps root:ubuntu 0750 semantics, for example with `RuntimeDirectoryMode=0750` and a group of ubuntu on the folder. By default systemd gives the folder to the service's own user and group, root:root, and ubuntu could not read it. Otherwise keep the creation in the script, as the shipped service does.

## Install

Work as root. `ubuntu` has no sudo and never logs in, so from the admin account run `sudo -s`. Every command in this file is run as root unless it starts with `sudo -u ubuntu`.

Make the source checkout as a fresh clone made by root, in `/opt/aavi-watch-src`, and run both root scripts from there:

```sh
git clone --depth 1 https://github.com/ramakrishnanhulk20/aavi-watch.git /opt/aavi-watch-src
chown -R root:root /opt/aavi-watch-src
chmod -R go-w /opt/aavi-watch-src
cd /opt/aavi-watch-src
```

The `chown` and `chmod` commands are there because the scripts refuse any checkout that a user other than root can change. The folder `dist/` is committed, so no build runs as root. A clone takes exactly what is published, while a copy brings whatever the copier's checkout holds, including its `.git` config. Never make the checkout by copying another one, and run neither script from any folder other than `/opt/aavi-watch-src`.

To update later, run these as root:

```sh
git -C /opt/aavi-watch-src pull --ff-only
chown -R root:root /opt/aavi-watch-src
chmod -R go-w /opt/aavi-watch-src
cd /opt/aavi-watch-src
```

Then run the scripts below.

```sh
install -d -m 0750 -o root -g root /etc/aavi-bot
install -m 0600 -o root -g root /path/to/app.pem /etc/aavi-bot/app.pem
printf '{"appId":"APP_ID","installationId":"INSTALLATION_ID"}\n' > /etc/aavi-bot/app.json
chmod 0600 /etc/aavi-bot/app.json

sh ops/census-push/root-copy.sh
systemctl daemon-reload
systemctl enable --now aavi-bot-token.timer
systemctl start aavi-bot-token.service
```

Replace `APP_ID` and `INSTALLATION_ID` with the numbers from the GitHub App page. Both must be digits only.

`ops/census-push/root-copy.sh` makes every copy that root takes from the checkout: `mint-token.mjs`, `git-credential-aavi-bot`, the two `aavi-bot-token` units and, from `ops/server/`, `aavi-egress.sh` and `aavi-egress.service`. Do not copy these files by hand. Before it copies anything, the script checks every source, every folder above each source up to `/`, and every target that already exists. It refuses a link, an owner other than root, and any group or other write bit or access entry. A refusal prints one short line with no path, exits non-zero and copies nothing. The script does not run `systemctl`, so the commands after it are still yours to run. The `app.pem` copy comes from outside the checkout and stays a plain `install` command.

Check the first run. The script prints `mint-token: ok` or `mint-token: fail <kind>` and never prints the pass.

```sh
journalctl -u aavi-bot-token.service -n 5 --no-pager
ls -ld /run/aavi-bot
ls -l /run/aavi-bot/
```

The folder should show `drwxr-x---` and owner `root ubuntu`. The listing should show `token` and `token.expires` with mode `-rw-r-----` and owner `root ubuntu`.

Install the pull request tool for `ubuntu` through the long form, which is the prefix `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin` followed by the full path of the program. Take the file from the clone in `/opt/aavi-watch-src`. `ubuntu` owns the folder and the file it makes.

```sh
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/install -d -m 0755 /home/ubuntu/aavi-watch-tools
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/install -m 0755 /opt/aavi-watch-src/ops/open-pr.mjs /home/ubuntu/aavi-watch-tools/open-pr.mjs
```

## Git credential helper

`git-credential-aavi-bot` answers a git `get` request for `https://github.com` with the user name `x-access-token` and the pass from the token file. It answers nothing for any other host, and it ignores `store` and `erase`. Install it for the `ubuntu` user only, scoped to GitHub:

```sh
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/git config --global credential.https://github.com.helper /opt/aavi-bot/git-credential-aavi-bot
```

By default the helper reads `/run/aavi-bot/token`. Set `AAVI_BOT_TOKEN_FILE` to read a different file, for example when testing with a temporary file:

```sh
AAVI_BOT_TOKEN_FILE=/tmp/test-token /opt/aavi-bot/git-credential-aavi-bot get
```

Production sets no override.

## Open a pull request

`open-pr.mjs` opens one pull request on `ramakrishnanhulk20/aavi` with base `main`. The fix agent runs as `ubuntu` and starts `open-pr.mjs` inside its own session, as the skill says. To run it by hand from your root shell, use the long form:

```sh
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/local/bin/node /home/ubuntu/aavi-watch-tools/open-pr.mjs <branch> <title> <body-file>
```

On the server, `/usr/local/bin/node` links to the root-owned Node in `/opt/nodejs`.

- `<branch>` is `crew/onboard-<key>` or `crew/fix-<key>`.
- `<title>` is the pull request title.
- `<body-file>` is the path of a text file holding the pull request body. It may hold at most 60,000 characters.

The body file must be readable by `ubuntu`, or `open-pr.mjs` prints `body-unreadable`.

On success it prints the pull request URL and nothing else. On failure it prints one short failure kind. It refuses a base other than `main`, a branch that does not match, a branch that already has an open pull request, and a body over the limit. It never prints the pass.

Before it opens anything, it compares `main` with the branch. It refuses with `no-spec-change` when the branch does not change `packages/sources/sources/<key>.json` (for `crew/onboard-<key>`, when that file is not newly added). It refuses with `out-of-scope` when any changed file, or any renamed-from path, is outside that file and `packages/sources/test/fixtures/<key>/`. It refuses with `request-failed` when the comparison fails, cannot be read, or lists 300 or more files.

### Branch key rule

`<key>` starts with a lowercase letter, then holds only lowercase letters and digits, and is at most 32 characters long. It has no hyphen. The whole string must match, so a key with a trailing newline is refused. As a pattern: `^[a-z][a-z0-9]{0,31}$`.

## Rotate the pass

The pass rotates itself every 30 minutes. To force a new one now:

```sh
systemctl start aavi-bot-token.service
```

To rotate the App private key:

1. In the GitHub App settings, generate a new private key.
2. Install it over the old one: `install -m 0600 -o root -g root /path/to/new.pem /etc/aavi-bot/app.pem`.
3. Run `systemctl start aavi-bot-token.service` and check the journal for `mint-token: ok`.
4. Delete the old key in the GitHub App settings and remove any copy of the downloaded files.

## Stop the pass

To stop new passes from being minted:

```sh
systemctl disable --now aavi-bot-token.timer
```

To also remove the pass on disk:

```sh
rm -f /run/aavi-bot/token /run/aavi-bot/token.expires
```

A pass already issued stays valid at GitHub until it expires, at most one hour after it was minted. To end it sooner, suspend or uninstall the GitHub App installation in GitHub's settings. To resume, run `systemctl enable --now aavi-bot-token.timer`.

## Check the agent's tool grant at install

The Onboarder_Agent in `agents/onboarder.json` asks for `"tools": ["@builtin"]`. Crew checks that grant on the server when the App is installed. After installing the App, confirm that Crew accepted it:

1. Run the Crew install for the App and read its output. It must report no error or warning about the agent's tools.
2. Crew registers the file as `/home/ubuntu/.kiro/agents/aavi-watch--aavi-onboarder.json` and starts the agent by its declared name `aavi-onboarder`. Confirm that the file exists and declares that name: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/cat /home/ubuntu/.kiro/agents/aavi-watch--aavi-onboarder.json`.
3. If Crew rejects the `@builtin` grant, do not start an onboarding run. Report the exact Crew message and stop.

## The agent lease

Only one agent session may run at a time. A file called the Lease says whether one may be running. It lives in the State_Folder, `/home/ubuntu/.aavi-watch-state/agent.lease`. An agent cannot write there, so an agent cannot forge or delete a Lease.

The Lease is one line of JSON with five fields:

| Field | Meaning |
| --- | --- |
| `kind` | `fix` or `onboard` |
| `key` | The source key the session works on |
| `startedAt` | The start time, in UTC |
| `expiresAt` | `startedAt` plus the Lease_Term |
| `by` | Who wrote it: `app` (the Gateway) or `script` (`scripts/onboard.sh`) |

The Lease_Term is 3,900 seconds. That is the 3,600 second job timeout plus 300 seconds of margin.

The expiry rule: a Lease whose `expiresAt` has not passed is held, and nobody starts a session. A Lease that has expired may be replaced. A Lease that is a link, is not a regular file, or cannot be parsed counts as held. It stays until the owner removes it by hand.

To write a Lease, the Gateway and the script both call `backend/lease.py`. It writes the record to a temporary file, then publishes it with `os.link`. `os.link` fails when the Lease already exists, so two starters cannot both win. The helper never uses `rename` to publish, because `rename` replaces a live Lease. The temporary file is removed afterwards. To replace an expired Lease, the helper reads it again and removes it only when it is still the same record (same `by`, `key` and `startedAt`).

When the helper refuses, it prints the one word `held` and exits 1. The script then stops before it creates any job.

Nobody removes a Lease by its name alone. A remover first renames the Lease to a private name, reads that file, and deletes it only when it is the record the remover meant (same `by`, `key` and `startedAt`). Any other record is linked back to the Lease path. If a different live Lease has been linked in meanwhile, it stays and the private file is removed. The Gateway, the script (through `lease.py remove <by> <key> <startedAt>`) and the clearing of an expired Lease all use this removal.

The accepted residual risk: a starter that links a new Lease in the instant between the rename and the link back wins the path. The remover's link back then fails, and the record it had renamed is dropped, although it was not the record the remover meant to remove. This needs two starters and a stale expectation. Every other race between starters is closed.

Never start the Fix_Job or an onboarding job from Crew's Run button. That start writes no Lease, so the Gateway and the script cannot see the session and may start a second one beside it. Start runs through `scripts/onboard.sh` or let the Gateway start them. Work as root (`sudo -s`), run `cd /home/ubuntu/.kiro/crew/apps/aavi-watch`, then start the script as `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh ...`, and never through a login shell, which runs start-up files from the home folder.

When Crew says a run is already in flight, the Gateway keeps its Lease until it expires, because the run that is going is not one the Gateway started. When the start call fails or is cancelled, the Gateway frees the Lease it wrote.

### The run end line

The Gateway records the end of every run that it started. When the Lease has `by` equal to `app`, the Fix_Job has a `last_run_ts` later than `startedAt`, and `last_status` is set, the Gateway appends the End_Line to the Run_Counter, `/home/ubuntu/.aavi-watch-state/onboard-runs.jsonl`. It then removes the Lease. While `last_status` is empty, the run is still going, and nothing changes. If the append fails, the Lease stays and the next round tries again.

The End_Line has five fields:

```json
{"at":"2026-01-05T12:40:10Z","key":"detroit","kind":"fix-end","status":"ok","startedAt":"2026-01-05T12:00:00Z"}
```

`at` is the time of the append. `kind` is always `fix-end`. `startedAt` comes from the Lease. The Gateway writes this line, whether or not the skill wrote its own end record. An End_Line is also counted for the daily cap, on the day of its `startedAt` and not the day of its `at`. The status in an End_Line can be the previous run's value, because Crew gives the App no status for a single run, so the outcome of a fix run is its pull request.

### The daily cap

The Gateway starts at most 3 runs a day. A run counts toward the daily cap when either its start line in the Run_Counter or its Ledger entry (`autofix.json`) exists, whoever wrote the start line, and it counts once when both exist. An End_Line counts too, by the day of its `startedAt`, so a run whose start line and Ledger entry are both missing still counts if its End_Line exists. The one gap left is a run with no record at all.

## The field fingerprint scheme

Each line in `data/fields.jsonl` records the scheme that hashed its field list. A line with no scheme was hashed with `fields-v1`. When the Baseline has the same scheme as the current package, the census compares the two hashes. When the scheme has changed, the hashes cannot be compared. The census then compares only the Common_Part of the two field lists: the names and types, plus the coded values and labels when both lines carry them.

The rule: a changed scheme moves the baseline with no flag when the Common_Part is equal. The census appends the new line and writes no Field_Flag, and the owner does nothing. When the Common_Part differs, the census saves a Field_Flag first and then appends the new line.

## Prove a fix run reads the skill

A fix run starts with no memory, lessons, skills or history. It can only follow the skill if the first words of its message point at the skill file. This proof cannot run as an automated test. The Head_Chef does it once after the install.

Work as root: from the admin account run `sudo -s`, because `ubuntu` has no sudo and never logs in.

1. Pick a source key that has a field flag, or any covered source if you accept a run with no change. Check that no Lease is held: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/ls -l /home/ubuntu/.aavi-watch-state/agent.lease` should report that the file does not exist.
2. Run `cd /home/ubuntu/.kiro/crew/apps/aavi-watch`, then start one FIX run: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh FIX <key>`.
3. Check that the script printed no `refused` line. Read the Lease with `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/cat /home/ubuntu/.aavi-watch-state/agent.lease`. It must exist with `"by":"script"` and `"kind":"fix"`.
4. Check the job: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew cron list`. The new job is named `aavi-watch-onboard-<key>-<stamp>`, and its message starts with `/home/ubuntu/.kiro/crew/apps/aavi-watch/skills/onboard-city/SKILL.md Read this file first, then follow it. FIX <key>`.
5. Wait for the run to finish. It may take up to an hour. When it is done, read the run's output in Crew.

The expected result: the run opens `skills/onboard-city/SKILL.md` first, before any other file. It then works through the skill's steps in order, and its changes stay inside `packages/sources/sources/<key>.json` and `packages/sources/test/fixtures/<key>/`. A new record for the run appears in `data/agent-runs/`, and, if the run reached the pull request step, `open-pr.mjs` opened one pull request from `crew/fix-<key>`.

If the run does not open the skill first, or acts without following its steps, the proof has failed. Do not enable the automatic fix loop. Report the run's output to the owner. Close any pull request the test run opened.

## Census push

Census push copies the daily counts from two files into the Aavi database. It runs as a systemd timer on the server, as the user `aavi-census`. The files are in `ops/census-push/`. The Head_Chef installs them, and no Crew task does.

### What it reads

It reads two files in the Staging_Folder: `census.jsonl` and `fields.jsonl`. It opens no other file, and it never opens anything under `data/agent-runs/`. It reads the database address from the systemd credential `db-url`, which comes from `/etc/aavi-census/db.url`. It ignores any `DATABASE_URL` variable.

### What it can and cannot reach

The user `aavi-census` reads two root-owned copies of the census files and nothing in `/home/ubuntu`. The unit sets `ProtectHome=yes`, so the home folder is not visible to the push at all. The install gives the user no access to any folder or file of `ubuntu`. If an earlier install gave it any, `install.sh` removes those old entries once, with `strip-acl.py`.

#### The Staging_Folder and the Staging_Script

The Staging_Folder is `/var/lib/aavi-census/staging`. It is owned by root, group `aavi-census`, mode 0750. Each staged file is owned by the uid given in `--staging-uid` (0 in the unit), has group `aavi-census` and mode 0640.

Before every push, the unit runs `stage-census.py` as root with `ExecStartPre=+`. The `+` runs that one step as root without the sandbox. The push itself still runs as `aavi-census`. The script is installed to `/opt/aavi-census/stage-census.py` and runs with `python3 -I`. It uses the standard library only. It takes all settings from its arguments and reads no environment variable. The arguments are:

| Argument | Meaning |
| --- | --- |
| `--tree` | The data folder to read from |
| `--owner-uid` | The uid that must own the source files (1000 for `ubuntu`) |
| `--staging` | The Staging_Folder |
| `--staging-uid` | The uid that owns the staged copies (0 in the unit) |
| `--group` | The group of the staged copies, a name or a number |

The script walks from `/` to the data folder one folder at a time, and opens each step relative to the one before, without following links. A link at any step is a refusal. For each census file it then checks, on the open file, that:

- it is a regular file (not a folder, a pipe or a link),
- its owner is the `--owner-uid` value, and
- it has exactly one hard link.

It checks both files before it copies either. If one file is refused, nothing is copied in that run. A folder or file that does not exist yet is skipped. The copy keeps at most the last 8,388,608 bytes of each file and is renamed into place, so the push never sees a half-written file. The optional `--max-copy` argument changes that limit and exists for tests.

A staged copy always starts at the beginning of a line. When a file is larger than the limit, the script cuts it at the limit, then moves forward to the first byte after the next newline. If the cut already falls at the start of a line, it keeps that line. If no newline follows the cut, the staged file is empty. The same rule applies to `census.jsonl` and `fields.jsonl`.

After both copies, the script writes `dropped.json` in the Staging_Folder, with the same owner, group and mode as the staged files. It holds two numbers and no path, for example `{"census": 611576, "fields": 0}`. Each number is how many bytes were cut from the front of that file. The script rewrites it on every run that stages a file.

On a refusal the script prints the single word `refused` and exits 1. On any other error it prints `failed` and exits 1. It never prints a path, a link target, file content or an error message.

The push reads the Staging_Folder only, and it accepts a staged file only when root owns it.

It can add rows to the two census tables with `INSERT ... ON CONFLICT (source, day) DO NOTHING`, and it can read them back with `SELECT`. It never updates or deletes a row. Its output holds counts, source keys and days only. It prints no address, no file line and no part of the connection string.

#### Differing rows and the later-ok marker

If a stored row differs from the file, it prints `differs <source> <day>` and leaves the stored row alone. When the file also holds a later row for that source and day with status ok, the line ends with `later-ok`: `differs <source> <day> later-ok`. The marker is a statement about the file's own lines. It means that, in `census.jsonl`, a failure line for that source and day comes before a success line for the same source and day. The push decides this from the file alone. It runs no database statement for it and uses no value from the stored row. The line holds the source key, the day and the marker, and nothing else.

#### Large files and the 8 MB tail window

The push reads at most the last 8 MB (8,388,608 bytes) of each file. A larger file is not refused. The push skips the older part, drops the partial line at the cut, and reads the complete lines after it. The summary line shows how many bytes it skipped for each file as `skipped <n>`. A `skipped` figure above 0 means older rows were not read in that run.

The push also reads `dropped.json` from the Staging_Folder, with the same checks as the staged files (regular file, no link, small size, owned by root). For each file with a count above 0, the summary line adds the dropped bytes as `skipped census <n>b` or `skipped fields <n>b`, for example `skipped census 611576b`. A missing `dropped.json` means 0. One that fails a check or does not parse is read as 0, and the push prints the single word `dropped-unreadable` and carries on. The summary line stays within 200 characters, which is all Crew keeps.

#### When one source is refused

One bad source does not stop the others. The push inserts rows for each source on its own. If the database refuses a source, the push still inserts the rest, lists the refused source in the summary as `refused-sources <source>=<reason>`, and exits with code 1. The reason is one of three fixed codes:

| Code | Meaning |
| --- | --- |
| `unknown-source` | The source key has no row in the `sources` table. |
| `constraint` | The database rejected a row for that source because of a rule on the table. |
| `db-error` | Any other database failure for that source. |

The reason never carries any part of the database's own error message.

### Install

Work as root (`sudo -s` from the admin account) and run the script from the source checkout in `/opt/aavi-watch-src`, made as a fresh clone by root:

```sh
git clone --depth 1 https://github.com/ramakrishnanhulk20/aavi-watch.git /opt/aavi-watch-src
chown -R root:root /opt/aavi-watch-src
chmod -R go-w /opt/aavi-watch-src
cd /opt/aavi-watch-src
```

To update later, run `git -C /opt/aavi-watch-src pull --ff-only`, then the same `chown` and `chmod` commands, then the script. The scripts refuse any checkout that a user other than root can change, which is why those two commands are there. The folder `dist/` is committed, so no build runs as root. A clone takes exactly what is published, while a copy brings whatever the copier's checkout holds, including its `.git` config.

1. Place the database address in `/etc/aavi-census/db.url` with mode 0600, owned by root. It is the writer login for the `aavi` database.
2. From `/opt/aavi-watch-src`, run `sh ops/census-push/install.sh` as root. It installs `stage-census.py` and `strip-acl.py` to `/opt/aavi-census/`, creates the Staging_Folder, and runs `strip-acl.py` once to remove any old access entries for `aavi-census`. The unit runs `stage-census.py` again before every push.
3. Run `systemctl start aavi-census-push.service` once, so you can check the first run before the timer fires.

The script refuses to run unless you are root. It also refuses to run if its own folder is not owned by root, because an agent can write to a folder it owns. It refuses to run if a link sits at any path it touches: the program, `stage-census.py`, `strip-acl.py`, the data files, the Staging_Folder, `/opt/aavi-census`, `/etc/aavi-census` or the unit files. Each refusal prints one short line with no path. The script does not read `db.url` and does not print it.

### Check a run

```sh
systemctl status aavi-census-push.service
journalctl -u aavi-census-push.service -n 20 --no-pager
ls -l /var/lib/aavi-census/staging
```

`systemctl status` shows whether the last run exited with 0. `journalctl -u` shows the summary line for each file. A failure prints a short kind only, such as `census-push: fail db-error <file>`. `ls -l` shows the two staged files, owned by root, group `aavi-census`, mode `-rw-r-----`. If the push prints `refused unreadable`, check `journalctl` for the word `refused` or `failed` from the staging step. A staged file that root does not own is refused by the push.

### Rotate the writer password

1. In the `aavi` repository, run `db/setup.mjs --rotate`.
2. Place the new value in `/etc/aavi-census/db.url` with mode 0600.
3. Run `systemctl start aavi-census-push.service` and check the journal.

### Remove it

From `/opt/aavi-watch-src`, run `sh ops/census-push/uninstall.sh` as root. Like the install script, it refuses to run unless its own file, the helper beside it and every folder above them are owned by root, with no write bit for others and no link, so it runs only from the root-owned clone. It stops the timer, removes the unit files, removes `/opt/aavi-census`, and removes `/etc/aavi-census` with `db.url` inside it. A reinstall after that needs a freshly rotated password, because the old value is gone.

### Why it is not a Crew job

The Crew sandbox has no write fence. A Crew job could write anywhere its user can write, and this job holds a database password that can insert rows. A systemd unit can limit the program to one user, one folder and two readable files, so the push runs there instead.
