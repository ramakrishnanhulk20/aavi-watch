# Implementation Plan: Aavi Watch (crew-app)

## Overview

The plan builds the repository from the bottom up. Each piece of code lands together with the tests that prove it. The pure functions of `src/run.ts` come first, then the test doubles, then `run(deps)` with its property and example tests. The entry file, `build-options.mjs`, the build script and the committed `dist/census.mjs` come after the code they bundle, and the stale-build test comes after the bundle exists. The last task runs the delivery commands and reports the results.

Language: TypeScript in strict mode, ES modules, Node 22 (from the design and `tech.md`). Build scripts are plain `.mjs`.

Every task and sub-task below is required. None is optional.

## Tasks

- [x] 1. Set up the repository scaffold
  - [x] 1.1 Create `package.json` and `tsconfig.json`
    - `package.json`: `name` `aavi-watch`, `private` true, `type` `"module"`, `scripts.build` = `node scripts/build.mjs`, `scripts.test` = `tsc --noEmit && vitest run`.
    - Dependency `@aavi/sources` with the exact string `file:vendor/aavi-sources-0.1.0.tgz`.
    - devDependencies with these exact versions: `typescript` `7.0.2`, `vitest` `5.1.0`, `fast-check` `4.10.2`, `esbuild` `0.28.2` and `@types/node` `22.20.5` (the server runs Node 22). Write each as an exact version string with no `^`, `~`, `>`, `<`, `*` or `x`. Do not use ranges anywhere in dependencies or devDependencies.
    - `tsconfig.json`: `strict` true, ES module output, `target`/`module` for Node 22, `moduleResolution` suited to Node ESM, `allowJs` so tests can import `build-options.mjs`, `include` covering `src` and `tests`, `noEmit` true.
    - Run `npm install` once to create `package-lock.json` so that `npm ci` works, and confirm `npm ci` succeeds.
    - _Requirements: 5.6, 6.1, 7.1_

  - [x] 1.2 Create `.gitignore`, `.gitattributes` and `LICENSE`
    - `.gitignore`: one line each for `node_modules`, `data/` and `.env`. Do not list `dist/`.
    - `.gitattributes`: the single line `* text=auto eol=lf`.
    - `LICENSE`: the MIT license text, with the line exactly `Copyright (c) 2026 Aavi contributors`.
    - _Requirements: 5.5, 6.2, 6.3, 6.9_

- [x] 2. Add the Manifest and its tests
  - [x] 2.1 Create `app.json`
    - Exactly the values of Requirement 1.1 and 1.2, with no other top-level fields, one cron entry `daily-census`, and zero agents, skills and pages.
    - _Requirements: 1.1, 1.2, 1.3_

  - [x] 2.2 Write `tests/manifest.test.ts`
    - Begin the file with a 1 to 3 line comment block, before any import, stating what the file does not cover.
    - Check every Manifest value for strict equality with Requirement 1, that the Manifest has no other top-level fields, that `permissions.cron === true`, and that there is exactly one cron entry with all of its fields.
    - Check `package.json`: `private`, `type`, `build` and `test` scripts, `@aavi/sources` equal to `file:vendor/aavi-sources-0.1.0.tgz`, and every dependency and devDependency version matches an exact-version pattern with no range prefix.
    - Check `.gitignore` lines, the `.gitattributes` line, and the LICENSE copyright line.
    - _Requirements: 1.1, 1.2, 1.3, 5.6, 6.1, 6.2, 6.3, 6.9, 7.1, 7.3, 7.8_

- [x] 3. Implement the pure parts of `src/run.ts`, with tests
  - [x] 3.1 Create `src/run.ts` with types and pure functions
    - Export the `CensusResult`, `Files`, `Sources` and `Deps` types exactly as in the design.
    - Export `formatSummary(result)` producing `<source> <takenAt> total <n> lead <n> grr <n> unknown <n> non-lead <n>`, with counts through `String(n)`.
    - Export `appFolderFromUrl(metaUrl)` as `dirname(dirname(fileURLToPath(metaUrl)))`. It must not read the environment or the working directory.
    - Import only `node:fs/promises`, `node:path` and `node:url`. Do not import `@aavi/sources`.
    - _Requirements: 2.4, 2.5, 3.1, 3.2_

  - [x] 3.2 Write property test for the Summary_Line
    - File `tests/summary.property.test.ts`, with the leading comment block before any import.
    - **Property 2: Summary line holds every count and fits in 200 characters**
    - Use `genResult` from the design, at least 100 runs, comment tag `Feature: crew-app, Property 2: ...`.
    - Define `genResult` in this file for now. Task 4.1 provides the shared copy, and this file may import it once task 4.1 exists.
    - **Validates: Requirements 2.4, 2.5, 7.4**

  - [x] 3.3 Add `realFiles()` to `src/run.ts`
    - `makeDataFolder` uses recursive `mkdir`. `size` uses `stat` and maps `ENOENT` to `null`. `append` opens with flag `a`, calls `handle.write(text)` once, closes the handle in a `finally`, and returns `bytesWritten`. `truncate` uses `truncate`. `remove` uses `rm` with `force: true`.
    - _Requirements: 2.8, 3.3, 3.5_

  - [x] 3.4 Write `tests/app-folder.test.ts`, `tests/real-files.test.ts` and `tests/no-process.test.ts`
    - Each of the three files begins with a 1 to 3 line comment block before any import.
    - `tests/app-folder.test.ts`: **Property 6: App folder is the folder above dist, from any working directory**
    - Property 6 checks `appFolderFromUrl` alone over generated absolute folder paths, at least 100 runs, tag `Feature: crew-app, Property 6: ...`. Use `pathToFileURL` to build the URL from the generated folder. Use no `process.chdir` and make no environment changes.
    - `tests/real-files.test.ts`: one real-disk rollback example of `realFiles()` in a temp folder from `fs.mkdtemp`, deleted in a `finally`. `size` of a missing file is null. Append a line to a file that already holds content, `truncate` back to the earlier size, and the bytes equal the original. `remove` of a missing file does not throw.
    - `tests/no-process.test.ts`: a scan test that reads `src/run.ts` and asserts it contains no reference to `process`, `cwd` or `env`.
    - _Requirements: 3.1, 3.2, 3.3, 3.5_
    - **Validates: Requirements 3.1, 3.2**

- [x] 4. Create the shared test doubles
  - [x] 4.1 Create `tests/helpers/doubles.ts`
    - In-memory file seam holding `{ exists, content }`, recording every call in an event list shared with `out`. It takes the failing step option: `makeDataFolder`, `size`, `append-before-write`, `append-after-partial-write`, `append-short`. Partial and short writes change the content as a real disk would.
    - `out` double that pushes each line to the event list.
    - Loader doubles: one that throws or rejects with a given failure, one resolving to `{ census, detroitSpec }` with a stub census that records its calls, and one resolving to the real `census` from `@aavi/sources`. The Fake_Transport is passed to `census` as `deps.fetch` and returns a real `Response` built with `new Response(body, { status: 200, headers: { "content-type": "application/json" } })`. `census` makes exactly one call, a statistics query whose URL holds `groupByFieldsForStatistics=FEDERALCLASSIFICATION`. The fake answers that URL with `{ "features": [ { "attributes": { "FEDERALCLASSIFICATION": "Lead", "n": <n> } }, ... ] }` using the four classMap keys `Lead`, `Galvanized`, `Lead Status Unknown` and `Non-Lead`, counts its calls, and fails the test for any other URL.
    - Generators `genResult`, `genPriorLog` and `genFailure` as defined in the design (failure objects carry marker strings in `message`, `stack` and `url`).
    - Update `tests/summary.property.test.ts` to import `genResult` from here and remove its local copy.
    - This helper file is not a test file and holds no `test` calls.
    - _Requirements: 7.1, 7.2_

- [x] 5. Implement `run(deps)`, with tests
  - [x] 5.1 Add `run`, `errorLine` and `writeLine` to `src/run.ts`
    - `errorLine(e)` as in the design: reads `kind` inside a `try`, prints only a constant from `KINDS`, else `error: unexpected`.
    - First `try`: `await deps.loadSources()`, one `census(detroitSpec)` call, build the Summary_Line and the log line (`JSON.stringify(result) + '\n'`). Any failure outputs `errorLine(e)` once, returns 1, and makes no file call.
    - `writeLine`: `makeDataFolder(dataDir)`, then `size(logPath)`, then one `append`, then compare bytes written with the UTF-8 byte length of the line. On any throw or short write, roll back with `truncate(logPath, n)` when a size was recorded and a number, `remove(logPath)` when it was null, and skip rollback when no size was recorded. A throwing rollback is swallowed. Output `error: write-failed` once and return 1.
    - After `writeLine` returns, call `deps.out(summary)` once and return 0. Use `dataDir = join(appFolder, 'data')` and `logPath = join(dataDir, 'census.jsonl')`.
    - Nothing is ever written to standard error by this code.
    - _Requirements: 2.1, 2.2, 2.3, 2.6, 2.7, 2.8, 3.3, 3.4, 3.5, 3.6, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7_

  - [x] 5.2 Write `tests/run.success.property.test.ts`
    - Leading comment block before any import.
    - **Property 1: A successful run appends exactly the result as one line**
    - **Property 3: A successful run prints exactly one line, after the log write, and exits 0**
    - Each property is its own test with at least 100 runs and its own `Feature: crew-app, Property N: ...` tag. Property 1 checks prior content plus the new line, a single trailing newline, JSON parse with every field strictly equal to the result, an absent log now holding only that line, and `makeDataFolder` before `append`. Property 3 checks one `out` call equal to `formatSummary(result)`, return 0, `append` returned before `out` in the event trace, one `census` call with `detroitSpec`, and no standard error output.
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.6, 2.8, 3.3, 3.5, 3.6, 7.6**

  - [x] 5.3 Write `tests/run.failure.property.test.ts`
    - Leading comment block before any import.
    - **Property 4: Any failure before the write prints one fixed error line and touches no file**
    - At least 100 runs with `genFailure` and `genPriorLog`, injected both through `loadSources` and through `census`. Check the output is exactly one of the seven exact strings, `error: <kind>` for a recognised kind and `error: unexpected` otherwise, return 1, zero file-seam calls, `census` never called when the loader fails, and no marker string in any output.
    - Add a second test of the same property for 7.9: for any string that is not one of the six kinds (generated with `fc.string()` filtered against the list), an error carrying it as `kind` prints exactly `error: unexpected` and the string appears in no output, at least 100 runs.
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.7, 7.5, 7.9**

  - [x] 5.4 Write `tests/run.write.property.test.ts`
    - Leading comment block before any import.
    - **Property 5: A failed write rolls the log back and prints write-failed**
    - At least 100 runs over `genResult`, `genPriorLog` and each failing step from the file seam. Check one `out` call equal to `error: write-failed`, return 1, the log equal to the prior state (same bytes, or still absent), and no summary printed.
    - **Validates: Requirements 3.4, 4.4, 4.6, 7.10**

  - [x] 5.5 Write `tests/run.examples.test.ts`
    - Leading comment block before any import.
    - Example tests: `census` is called once with `detroitSpec`; each of the six kinds prints its exact `error: <kind>` line, returns 1 and writes no file call; a rollback that itself throws still prints `error: write-failed` and returns 1; `makeDataFolder` failing and, separately, `append` failing each give exactly `error: write-failed`, return 1 and leave the log unchanged; the real `census` loaded through the Fake_Transport produces a Census_Result whose appended line parses as JSON with the six fields, and the test asserts the fake was called exactly once, checking the call count through the Fake_Transport's counter.
    - Make zero live network calls.
    - _Requirements: 2.1, 3.6, 4.1, 4.6, 7.2, 7.10_

- [x] 6. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Entry file, build, and bundle
  - [x] 7.1 Create `src/census.ts`
    - Exactly the entry in the design, wrapping `run`: `try { process.exitCode = await run({ loadSources: () => import('@aavi/sources'), appFolder: appFolderFromUrl(import.meta.url), out: (line) => console.log(line), files: realFiles() }); } catch { process.exitCode = 1; }`. Any rejection from `run` sets exitCode 1 and prints nothing.
    - If TypeScript cannot find types for `@aavi/sources`, fix this with a type annotation or a small `.d.ts` file, not with a change to `run.ts`.
    - _Requirements: 2.1, 2.7, 3.1, 4.7_

  - [x] 7.2 Create `build-options.mjs`
    - Export `buildOptions` with `absWorkingDir` set to the repository root (use `fileURLToPath` of `import.meta.url`), `entryPoints: ['src/census.ts']`, `bundle` true, `format` `esm`, `platform` `node`, `target` `node22`, `sourcemap` false, `splitting` false, `legalComments` `none`, `logLevel` `silent`. No output path in the options.
    - _Requirements: 5.1, 5.2, 5.3_

  - [x] 7.3 Create `scripts/build.mjs`
    - Run esbuild with `buildOptions`, `write: false` and `outfile` set to `dist/census.mjs` under the repository root, so output is in memory. When `errors` is empty, create `dist/` and write the single output file. When esbuild throws or reports errors, print the error text that identifies the cause, exit non-zero, and write nothing, leaving any existing `dist/census.mjs` unmodified.
    - Exit 0 on success.
    - _Requirements: 5.1, 5.2, 5.3, 5.7_

  - [x] 7.4 Generate the committed `dist/census.mjs`
    - Run `npm run build` and confirm `dist/census.mjs` exists, is non-empty and every import specifier starts with `node:`. This file is committed and is not ignored.
    - _Requirements: 5.1, 5.4, 5.5, 8.3_

  - [x] 7.5 Write `tests/build.test.ts`
    - Leading comment block before any import.
    - Stale-build test: create a temp folder with `fs.mkdtemp` under the OS temp directory; call esbuild with `buildOptions` plus `outfile` in the temp folder and `write: true`; assert the folder holds exactly one file; read the output and assert every static import, dynamic import and `require` specifier starts with `node:`; assert the output bytes equal the committed `dist/census.mjs` bytes; delete the temp folder in a `finally`. This test needs `npm ci` but no earlier build.
    - Options check: assert `buildOptions` has the Requirement 5.2 values.
    - Build-failure example: run `scripts/build.mjs` against a temp copy whose `src/census.ts` is missing (or an esbuild error), with a pre-existing output file there, and assert a non-zero exit code, a message naming the cause, and the existing output file unchanged.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.7, 7.7_

- [x] 8. README and test-file header check
  - [x] 8.1 Create `README.md`
    - A description of at most 3 sentences, before the first installation step, readable without other files.
    - The numbered list of 4 steps in the order of Requirement 6.5: copy the folder to the Linux server running Kiro Crew; `kirocrew app install <folder>`; in the Crew dashboard open Apps, choose aavi-watch, click Enable, accept the prompt to trust this app alone (`kirocrew app enable` refuses an app not yet trusted); `kirocrew cron list` to see the daily-census job.
    - After the steps: a short section saying `dist/census.mjs` is committed, so the server needs no build and no `npm install`, and that after changing `src/` the maintainer runs `npm ci`, then `npm run build`, and commits the new `dist/census.mjs`.
    - A statement that census lines go to `data/census.jsonl` inside the App_Folder, and that each run is recorded in `~/.kiro/crew/cron-history/<job id>.jsonl`.
    - _Requirements: 6.4, 6.5, 6.6, 6.7, 6.8_

  - [x] 8.2 Write `tests/headers.test.ts`
    - Leading comment block before any import.
    - For every file matching `tests/**/*.test.ts`, assert the file begins with a comment block of 1 to 3 lines placed before any import statement.
    - _Requirements: 7.3_

- [x] 9. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Delivery verification
  - [x] 10.1 Run the delivery commands and report the results
    - In the repository root, run in this order: `npm ci`, `npm test`, `npm run build`, then `node dist/census.mjs` once against the live Detroit server. Do not run git.
    - For each of the four commands, report the exact complete console output and the exit code.
    - From `npm test`, report the test count (tests passed, failed, total) and name every failing test. Do not mark `npm test` or the build as passed if either exits non-zero or reports failures.
    - From the live run, report whether exactly one line was appended to `data/census.jsonl`, the one Summary_Line, and the time taken (must finish within 60 seconds). If the server is unreachable, report the `error: <kind>` line and that the log is unchanged.
    - Report the total credits used as a non-negative number.
    - _Requirements: 5.8, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7_

## Notes

- Every task and sub-task is required. No task carries the optional `*` marker.
- Each task references the requirements it covers. Each property test names its property number from `design.md`.
- Checkpoints 6 and 9 ensure incremental validation.
- Unit and example tests check specific cases. Property tests check the universal properties.
- The exact dependency versions are fixed in task 1.1, and the lockfile records them.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "7.2"] },
    { "id": 1, "tasks": ["2.1", "3.1"] },
    { "id": 2, "tasks": ["2.2", "3.2", "3.3", "4.1"] },
    { "id": 3, "tasks": ["3.4", "5.1"] },
    { "id": 4, "tasks": ["5.2", "5.3", "5.4", "5.5", "7.1"] },
    { "id": 5, "tasks": ["7.3"] },
    { "id": 6, "tasks": ["7.4"] },
    { "id": 7, "tasks": ["7.5", "8.1"] },
    { "id": 8, "tasks": ["8.2"] },
    { "id": 9, "tasks": ["10.1"] }
  ]
}
```
