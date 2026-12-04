# aavi-watch

This is version 0.6.0 of aavi-watch. It needs Kiro Crew 0.13.1 or newer.

Once a day, on a Linux server running Kiro Crew, aavi-watch records a dated count of lead water line records for each of the ten sources it covers. It is a plain command, so it spends no model credits.

## Install

1. Copy this repository folder to the Linux server that runs Kiro Crew.

   Run these as the user Kiro Crew runs as. If that user cannot log in, use the long form in ops/README.md.

2. Run `kirocrew app install <folder>`.
3. In the Crew dashboard, open Apps, choose aavi-watch, click Enable, and accept the prompt to trust this app alone (`kirocrew app enable` refuses an app that is not trusted yet).
4. Run `kirocrew cron list` to see the daily-census job.

## Build

`dist/census.mjs` is committed, so the server needs no build and no `npm install`. After changing `src/`, run `npm ci`, then `npm run build`, and commit the new `dist/census.mjs`.

## Where results go

- Census lines are written to `data/census.jsonl` inside the app's folder (the folder above `dist/`). Each successful run adds one JSON line.
- Each run is recorded in `~/.kiro/crew/cron-history/<job id>.jsonl`, where `<job id>` is the identifier of the cron job.

## Output

On success the command prints one summary line. On failure it prints `error: <kind>` and exits with code 1. The kinds are `feed-error`, `bad-json`, `transport-limit`, `bad-count`, `no-version`, `bad-spec`, `write-failed`, and `unexpected`.

## Automatic fixes

When a city's census flag is raised, an agent can start on its own to look into it. The App's own backend checks the census flags every 10 minutes and starts the agent when a flag needs attention.

Three limits keep this small:

- One start per city for each new fingerprint. The same change never starts the agent twice.
- One start per city per UTC day.
- Three agent runs per UTC day in total. Runs the owner starts by hand count toward this number.

A flag stays up until the owner clears it on the dashboard. An agent run does not clear it.

The agent's job stays disabled. It never fires on a schedule. Only the backend check or the owner starts it.

After you change the hook code, restart the gateway. The old code keeps running until you do.

### The Lease

Only one agent session may run at a time. To keep that rule, a session first writes a small file called the Lease. The Lease says who started the session, for which source, and when. It runs out 65 minutes after it starts. While a Lease is live, no other session can start. A Lease that has run out can be replaced.

### The End_Line

When an agent run finishes, the App's backend adds one line to the run counter. This is the End_Line. It records the time, the source, the status and the start time of the run. The backend then frees the Lease. The End_Line counts toward the three runs a day, on the UTC day of the run's start time, and a run with several records counts once. The status in an End_Line can be the previous run's value, because Crew gives the App no status for a single run, so the outcome of a fix run is its pull request.

### Starting the onboarding script

To start an agent run by hand, work as root from the admin account, because `ubuntu` has no sudo and never logs in. Change to the app's folder, then run the script with the source key after its name. Root can enter `/home/ubuntu` even though its mode is 0750.

```sh
sudo -s
cd /home/ubuntu/.kiro/crew/apps/aavi-watch
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh FIX <key>
```

Do not start it through a login shell. A login shell runs start-up files from the home folder, and the script must start with only the settings on its command line.

## Server hardening

Four settings outside the App close gaps in Crew's sandbox: blocked private network addresses, no root access for the Crew user, a read-only app folder, and persistent memory off. They are in [ops/server/README.md](ops/server/README.md).

## How it was built

Kiro wrote this app from the specs in `.kiro/specs`, with the steering files in `.kiro/steering`, up to task 16.10 of `crew-fixes-2` on 3 December. From 3 December at about 19:00 UTC the founder moved the rest of the work to Claude Code, another AI coding tool: the rest of `crew-fixes-2`, which moved the app onto engine 0.12.0, and the changes since, this README's included. Claude Code also wrote the server hardening files in `ops/server`, drafted the prompts the founder gave Kiro, and made a one-line build fix on 1 December. The engine copies in `vendor/` were packed from the product repo outside Kiro. The full account is at https://aavi.vercel.app/docs/kiro.
