# aavi-watch

Once a day, on a Linux server running Kiro Crew 0.12.2, aavi-watch records a dated count of Detroit's lead water line records. It is a plain command, so it spends no model credits.

## Install

1. Copy this repository folder to the Linux server that runs Kiro Crew.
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
