# Tech

- Runs inside Kiro Crew 0.12.2 on Linux, as an app installed from this folder.
- Crew copies the app's files on install and runs no build and no `npm install`, so the built `dist/census.mjs` is committed and must import nothing except Node built-ins.
- The scheduled job is a `command` job. It runs through `/bin/sh` inside Crew's sandbox. Node 22 is found in `/usr/local/bin`. The command may use `~` but no `$(...)`, backticks, braces, loops or variables other than `$HOME`.
- The counting logic comes from `@aavi/sources`, vendored as a tarball. It is the one classifier Aavi uses everywhere; this repo never copies or re-implements it.
- TypeScript in strict mode, ES modules, Node 22 or newer. Tests with vitest and fast-check. Exact versions in the lockfile, latest stable, no pre-release.
- Output a scheduler can show: one line of at most 200 characters, because Crew keeps only the first 200 characters of a run's summary.
- Failures print a short kind only, never a message, a stack or a URL.
