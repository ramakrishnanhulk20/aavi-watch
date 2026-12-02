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

Run as root, from the root of this repository.

```sh
install -d -m 0750 -o root -g root /etc/aavi-bot
install -m 0600 -o root -g root /path/to/app.pem /etc/aavi-bot/app.pem
printf '{"appId":"APP_ID","installationId":"INSTALLATION_ID"}\n' > /etc/aavi-bot/app.json
chmod 0600 /etc/aavi-bot/app.json

install -d -m 0755 /opt/aavi-bot
install -m 0755 ops/mint-token.mjs /opt/aavi-bot/mint-token.mjs
install -m 0755 ops/git-credential-aavi-bot /opt/aavi-bot/git-credential-aavi-bot

install -m 0644 ops/aavi-bot-token.service /etc/systemd/system/aavi-bot-token.service
install -m 0644 ops/aavi-bot-token.timer /etc/systemd/system/aavi-bot-token.timer
systemctl daemon-reload
systemctl enable --now aavi-bot-token.timer
systemctl start aavi-bot-token.service
```

Replace `APP_ID` and `INSTALLATION_ID` with the numbers from the GitHub App page. Both must be digits only.

Check the first run. The script prints `mint-token: ok` or `mint-token: fail <kind>` and never prints the pass.

```sh
journalctl -u aavi-bot-token.service -n 5 --no-pager
ls -ld /run/aavi-bot
ls -l /run/aavi-bot/
```

The folder should show `drwxr-x---` and owner `root ubuntu`. The listing should show `token` and `token.expires` with mode `-rw-r-----` and owner `root ubuntu`.

Run as the `ubuntu` user.

```sh
install -d -m 0755 ~/aavi-watch-tools
install -m 0755 ops/open-pr.mjs ~/aavi-watch-tools/open-pr.mjs
```

## Git credential helper

`git-credential-aavi-bot` answers a git `get` request for `https://github.com` with the user name `x-access-token` and the pass from the token file. It answers nothing for any other host, and it ignores `store` and `erase`. Install it for the `ubuntu` user only, scoped to GitHub:

```sh
git config --global credential.https://github.com.helper /opt/aavi-bot/git-credential-aavi-bot
```

By default the helper reads `/run/aavi-bot/token`. Set `AAVI_BOT_TOKEN_FILE` to read a different file, for example when testing with a temporary file:

```sh
AAVI_BOT_TOKEN_FILE=/tmp/test-token /opt/aavi-bot/git-credential-aavi-bot get
```

Production sets no override.

## Open a pull request

`open-pr.mjs` runs as `ubuntu`. It opens one pull request on `ramakrishnanhulk20/aavi` with base `main`.

```sh
node ~/aavi-watch-tools/open-pr.mjs <branch> <title> <body-file>
```

- `<branch>` is `crew/onboard-<key>` or `crew/fix-<key>`.
- `<title>` is the pull request title.
- `<body-file>` is the path of a text file holding the pull request body. It may hold at most 60,000 characters.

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
2. Crew registers the file as `~/.kiro/agents/aavi-watch--aavi-onboarder.json` and starts the agent by its declared name `aavi-onboarder`. Confirm that this file exists and declares that name.
3. If Crew rejects the `@builtin` grant, do not start an onboarding run. Report the exact Crew message and stop.

## Census push

Census push copies the daily counts from two files into the Aavi database. It runs as a systemd timer on the server, as the user `aavi-census`. The files are in `ops/census-push/`. The Head_Chef installs them, and no Crew task does.

### What it reads

It reads two files in the data folder: `census.jsonl` and `fields.jsonl`. It opens no other file, and it never opens anything under `data/agent-runs/`. It reads the database address from the systemd credential `db-url`, which comes from `/etc/aavi-census/db.url`. It ignores any `DATABASE_URL` variable.

### What it can and cannot reach

The user `aavi-census` has read access on `census.jsonl` and `fields.jsonl` only. It also has traverse access (`x`, no listing) on each folder from `/home/ubuntu` down to the data folder. The grant script `grant-read.sh` gives it nothing else in the data folder, and it sets no default access rule on that folder, so a new file there stays closed to `aavi-census`.

#### Why the grant is re-applied before every run

The grant is not a one-time install step, because two things undo it after the install:

- Crew's restart runs `chmod` on `~/.kiro/crew`. That resets the ACL mask on the folder to `---`. The mask caps every named-user entry, so the `x` entry for `aavi-census` is still listed but no longer works.
- An app update replaces the app folder with a new one. The new folder has no entry for `aavi-census`, so the entry is dropped.

So the unit runs `ExecStartPre=+/opt/aavi-census/grant-read.sh` before each push. The `+` makes systemd run that one step as root without the sandbox, while the push itself still runs as `aavi-census`. The script sets the `x` and `r` entries again and lets `setfacl` recalculate the mask, so the entries work. It uses `setfacl -P`, so it never follows a link at the last path component.

The script refuses when a folder on the path, or a census file, is a link or is owned by anyone except `ubuntu` and `root`. It then prints `grant-read: refused`, with no path, changes nothing and exits 1. A failed `setfacl` prints `grant-read: fail acl` and exits 1. A census file that does not exist yet is skipped.

It can add rows to the two census tables with `INSERT ... ON CONFLICT (source, day) DO NOTHING`, and it can read them back with `SELECT`. It never updates or deletes a row. Its output holds counts, source keys and days only. It prints no address, no file line and no part of the connection string.

#### Differing rows and the later-ok marker

If a stored row differs from the file, it prints `differs <source> <day>` and leaves the stored row alone. When the file also holds a later row for that source and day with status ok, the line ends with `later-ok`: `differs <source> <day> later-ok`. The marker means a later run succeeded, so the difference is probably an older failed line. The line holds the source key, the day and the marker, and nothing else.

#### Large files and the 8 MB tail window

The push reads at most the last 8 MB (8,388,608 bytes) of each file. A larger file is not refused. The push skips the older part, drops the partial line at the cut, and reads the complete lines after it. The summary line shows how many bytes it skipped for each file as `skipped <n>`. A `skipped` figure above 0 means older rows were not read in that run. The summary line stays within 200 characters, which is all Crew keeps.

#### When one source is refused

One bad source does not stop the others. The push inserts rows for each source on its own. If the database refuses a source, the push still inserts the rest, lists the refused source in the summary as `refused-sources <source>=<reason>`, and exits with code 1. The reason is one of three fixed codes:

| Code | Meaning |
| --- | --- |
| `unknown-source` | The source key has no row in the `sources` table. |
| `constraint` | The database rejected a row for that source because of a rule on the table. |
| `db-error` | Any other database failure for that source. |

The reason never carries any part of the database's own error message.

### Install

Run as root, from the root of this repository.

1. Place the database address in `/etc/aavi-census/db.url` with mode 0600, owned by root. It is the writer login for the `aavi` database.
2. Run `ops/census-push/install.sh`. It installs `grant-read.sh` to `/opt/aavi-census/` and runs it once. The unit runs it again before every push.
3. Run `systemctl start aavi-census-push.service` once, so you can check the first run before the timer fires.

The script refuses to run unless you are root. It also refuses to run if its own folder is not owned by root, because an agent can write to a folder it owns. It refuses to run if a link sits at any path it touches: the program, `grant-read.sh`, the data files, `/opt/aavi-census`, `/etc/aavi-census` or the unit files. Each refusal prints one short line with no path. The script does not read `db.url` and does not print it.

### Check a run

```sh
systemctl status aavi-census-push.service
journalctl -u aavi-census-push.service -n 20 --no-pager
getfacl /home/ubuntu/.kiro/crew/apps/aavi-watch/data/census.jsonl /home/ubuntu/.kiro/crew/apps/aavi-watch/data/fields.jsonl
```

`systemctl status` shows whether the last run exited with 0. `journalctl -u` shows the summary line for each file. A failure prints a short kind only, such as `census-push: fail db-error <file>`. `getfacl` shows that `aavi-census` can read the two files and nothing else in the data folder. If the push prints `refused unreadable`, check `journalctl` for a `grant-read: refused` or `grant-read: fail acl` line from the pre-step. Also check that the `mask::` line on each folder is not `---`.

### Rotate the writer password

1. In the `aavi` repository, run `db/setup.mjs --rotate`.
2. Place the new value in `/etc/aavi-census/db.url` with mode 0600.
3. Run `systemctl start aavi-census-push.service` and check the journal.

### Remove it

Run `ops/census-push/uninstall.sh` as root. It stops the timer, removes the unit files, removes `/opt/aavi-census`, and removes `/etc/aavi-census` with `db.url` inside it. A reinstall after that needs a freshly rotated password, because the old value is gone.

### Why it is not a Crew job

The Crew sandbox has no write fence. A Crew job could write anywhere its user can write, and this job holds a database password that can insert rows. A systemd unit can limit the program to one user, one folder and two readable files, so the push runs there instead.
