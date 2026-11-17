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
