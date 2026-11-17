# Design Document

## Overview

Aavi Watch is one small Node program. Once a day Crew runs `node dist/census.mjs`. The program loads `@aavi/sources`, takes a census of Detroit's lead water line records, appends the result as one line to `data/census.jsonl`, and prints a one-line summary. On any failure it prints `error: <kind>` and leaves the log as it was.

The design rests on one split. All behavior lives in `run(deps)` in `src/run.ts`. `run` never reads `process`, the environment or the working directory. Every outside thing it touches (the package loader, the app folder, the output line, the log file) arrives through `deps`. The entry file `src/census.ts` is a few lines that build the real `deps` and set `process.exitCode`. Tests import `src/run.ts` and pass fakes, so every failure is injected through `deps`. No test changes file permissions, so the same tests pass on Windows.

Research and facts that shaped the design:

- `@aavi/sources` 0.1.0 (read from `vendor/aavi-sources-0.1.0.tgz`) exports `census(spec, deps?)` and `detroitSpec`. `census` rejects with a `CensusError` whose only detail is `kind`, one of the six Failure_Kinds. The class is exported from the internal file `src/census.js` but not from the package index, so the program recognises errors by the `kind` field only.
- Importing the package validates `detroitSpec` at load, so a bad spec can fail at import time. That is why the import is dynamic and sits inside the `try` block.
- The package's own `scripts/census.js` prints only a kind and uses the same `kind` rule. This design follows it, except that it prints to standard output as Crew's summary needs.
- The package imports only `node:crypto` and a JSON file with an import attribute. esbuild inlines both, so a bundle with only `node:` specifiers is achievable.
- Crew keeps only the first 200 characters of a run summary, so the Summary_Line is capped by construction (see Data Models). Steering files `tech.md` and `product.md` also require: failures print a short kind only, and no address is ever stored or printed.

Design decisions and reasons:

| Decision | Reason |
| --- | --- |
| `run(deps)` returns the exit code and the entry sets `process.exitCode` | Tests call `run` directly and read the code as a value. No `process.exit` call can cut off output. |
| `loadSources` is a dep, called inside `try` | A load failure and a census failure follow the same rules, and a test can make the loader throw. |
| A small file seam instead of `node:fs` in `run` | Tests inject a failure at a chosen step without permissions tricks. |
| Write sequence: build line, record size, one append, check bytes, roll back on any failure | Requirement 3.4 needs "no partial line" even when the disk fails halfway. |
| Print only after the log line is safely written | A summary on screen then always means a line exists in the log. |
| esbuild options in `build-options.mjs` | The build script and the stale-build test cannot drift apart. |

## Architecture

### Files

| File | Role |
| --- | --- |
| `src/run.ts` | Exports `run(deps)`, `appFolderFromUrl(metaUrl)`, `formatSummary(result)`, `realFiles()` and the types. Does all the work. Imports only `node:fs/promises`, `node:path` and `node:url`. |
| `src/census.ts` | Entry. Builds the real `deps`, calls `run` inside a try/catch that sets exit code 1 on any rejection without printing, and sets `process.exitCode`. |
| `build-options.mjs` | Exports `buildOptions`, the single esbuild options object. |
| `scripts/build.mjs` | Runs esbuild with `buildOptions`, in memory, and writes `dist/census.mjs` only when esbuild reports no error. |
| `dist/census.mjs` | Committed bundle of `src/census.ts`. |
| `tsconfig.json` | Strict TypeScript settings with `noEmit`, used only by `tsc --noEmit` (content in Repository files). |
| `app.json`, `package.json`, `.gitignore`, `.gitattributes`, `LICENSE`, `README.md` | Repository files from Requirements 1 and 6. |
| `tests/*.test.ts` | vitest and fast-check tests, listed in the Testing Strategy. |

### Structure

```mermaid
flowchart LR
    Crew[Crew scheduler] -->|node dist/census.mjs| Entry[src/census.ts]
    Entry -->|real deps| Run[src/run.ts run]
    Run -->|dynamic import| Pkg["@aavi/sources (inlined in bundle)"]
    Run -->|file seam| Log[(data/census.jsonl)]
    Run -->|out| Stdout[standard output]
    Tests[tests] -->|fake deps| Run
```

### Order of a run

1. Load the package: `await deps.loadSources()`.
2. Run the census: `await sources.census(sources.detroitSpec)`.
3. Build the Summary_Line and the log line, both as strings.
4. Write the log line (sequence below).
5. Print the Summary_Line with `deps.out`.

Steps 1 to 3 sit in one `try`. Step 4 sits in a second `try`. Step 5 is last and outside both. Nothing is printed before step 4 succeeds. Every failure prints exactly one Error_Line and returns 1.

### Log write sequence

```mermaid
sequenceDiagram
    participant R as run
    participant F as file seam
    participant O as out
    R->>R: build whole line = JSON.stringify(result) + newline
    R->>F: makeDataFolder(dataDir)
    R->>F: size(logPath)
    F-->>R: n bytes, or null when the file does not exist
    R->>F: append(logPath, line) in one write
    F-->>R: bytes written
    R->>R: check bytes written equals byte length of line
    alt every step succeeded
        R->>O: out(summary line)
        R-->>R: return 0
    else any step threw, or bytes written differs
        alt size was a number n
            R->>F: truncate(logPath, n)
        else size was null
            R->>F: remove(logPath)
        end
        R->>O: out("error: write-failed")
        R-->>R: return 1
    end
```

Details of the sequence:

- The line is built before any file call, so a serialization error cannot leave a half-written file.
- `size` is read after `makeDataFolder`. If `makeDataFolder` fails, nothing was written and nothing needs rolling back, so the rollback step is skipped when no size was recorded yet.
- The rollback runs for a thrown error and for a short write, because a short write can leave bytes in the file.
- If the rollback itself throws, `run` still prints `error: write-failed` and returns 1. The rollback is best effort and is the last line of defence, not a guarantee against a dead disk.
- `remove` ignores "file not found", since a failed append may not have created the file.

## Components and Interfaces

### `run` and its deps

```ts
export interface Files {
  makeDataFolder(dir: string): Promise<void>;
  // Resolves to the size in bytes, or null when the file does not exist.
  size(path: string): Promise<number | null>;
  // One write. Resolves to the number of bytes written.
  append(path: string, text: string): Promise<number>;
  truncate(path: string, size: number): Promise<void>;
  remove(path: string): Promise<void>;
}

export interface Sources {
  census(spec: unknown): Promise<CensusResult>;
  detroitSpec: unknown;
}

export interface Deps {
  loadSources(): Promise<Sources>;
  appFolder: string;
  out(line: string): void;
  files: Files;
}

export function run(deps: Deps): Promise<number>;
```

`out` writes one line and adds the newline itself. The real `out` is `(line) => console.log(line)`. `run` returns 0 or 1.

`Sources` is a structural type, so `run.ts` has no import of `@aavi/sources`. The real loader is `() => import('@aavi/sources')`, which satisfies the type. A test loader returns `{ census: (spec) => realCensus(spec, { fetch: fakeFetch }), detroitSpec }` after importing the real package, or a plain stub for tests that do not need the real classifier. The Fake_Transport is passed as `deps.fetch` (see Test doubles).

### Other exports of `src/run.ts`

| Export | Behavior |
| --- | --- |
| `appFolderFromUrl(metaUrl: string): string` | `dirname(dirname(fileURLToPath(metaUrl)))`. For `file:///x/aavi-watch/dist/census.mjs` it returns `/x/aavi-watch`. Reads no environment variable and not the working directory. |
| `formatSummary(result): string` | Builds the Summary_Line. |
| `realFiles(): Files` | The real seam over `node:fs/promises`. `append` opens the file with flag `a`, calls `handle.write(text)` once, closes the handle, and returns `bytesWritten`. `size` uses `stat` and maps `ENOENT` to `null`. `remove` uses `rm` with `force: true`. |

`realFiles` lives in `run.ts` so a test can import it without running the entry. `run` itself uses only the `files` it is given.

### Entry `src/census.ts`

```ts
import { run, appFolderFromUrl, realFiles } from './run.js';

try {
  process.exitCode = await run({
    loadSources: () => import('@aavi/sources'),
    appFolder: appFolderFromUrl(import.meta.url),
    out: (line) => console.log(line),
    files: realFiles(),
  });
} catch {
  // Any rejection from run (for example out throwing on the success line)
  // sets exit code 1 and prints nothing.
  process.exitCode = 1;
}
```

The static import of `./run.js` and the dynamic import of `@aavi/sources` both end up in the one bundled file. esbuild inlines a dynamic import with a literal specifier when code splitting is off, so Build still produces the single file `dist/census.mjs`. A load failure rejects the promise inside `run`'s first `try`, not at module load.

### Failure classification

```ts
const KINDS = ['feed-error', 'bad-json', 'transport-limit', 'bad-count', 'no-version', 'bad-spec'] as const;

function errorLine(e: unknown): string {
  try {
    const kind = typeof e === 'object' && e !== null ? (e as { kind?: unknown }).kind : undefined;
    if (typeof kind === 'string' && (KINDS as readonly string[]).includes(kind)) return `error: ${kind}`;
  } catch {
    // A getter that throws is treated like any other unknown failure.
  }
  return 'error: unexpected';
}
```

Only the matched constant from the fixed list is ever interpolated, never the thrown value, its message, its stack or a URL. The same function handles load failures and census failures, so Requirement 4.7 holds by construction.

### Build

`build-options.mjs`:

```js
export const buildOptions = {
  absWorkingDir: new URL('.', import.meta.url).pathname, // resolved with fileURLToPath in the real file
  entryPoints: ['src/census.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  sourcemap: false,
  splitting: false,
  legalComments: 'none',
  logLevel: 'silent',
};
```

`absWorkingDir` is fixed to the repository root so the bundle holds the same relative path comments no matter where esbuild is called from. The output path is not in the options. The build script passes `write: false` and writes `dist/census.mjs` itself when `errors` is empty. The stale-build test passes `outfile` inside a temp folder with `write: true`. Both bundles have the same bytes because every other option is shared. A failed build in the script throws before any write, so an existing `dist/census.mjs` is left alone (Requirement 5.7). The script prints the esbuild error text and exits non-zero.

### Repository files

`app.json`, `package.json`, `.gitignore`, `LICENSE`, `README.md` and `.gitattributes` take their content from Requirements 1 and 6. `.gitattributes` holds the single line `* text=auto eol=lf`, so a checkout on any system has the same bytes for `dist/census.mjs`. `.gitignore` does not list `dist/`.

`tsconfig.json` is strict and emits nothing, because esbuild builds the bundle and `tsc` only checks types:

```json
{
  "compilerOptions": {
    "strict": true,
    "noEmit": true,
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "skipLibCheck": true
  },
  "include": ["src", "tests"]
}
```

`package.json` lists `typescript` 7.0.2 as a devDependency (exact version, with the other exact versions). The test script is `tsc --noEmit && vitest run`, so a type error fails the test run. `tsc --noEmit` already checks the same things through `src/census.ts`, which passes the real `import('@aavi/sources')` as `loadSources` (so the package's census result is checked against the `CensusResult` copy), and through `tests/helpers/doubles.ts`, which passes the fake as `fetch`. The package's `census` takes deps `{ fetch?, now?, randomInt? }`, and the Fake_Transport is passed as `fetch`.

## Data Models

```ts
export interface CensusResult {
  source: string;
  takenAt: string;            // ISO 8601
  version: string;
  total: number;
  counts: {
    lead: number;
    'galvanized-requiring-replacement': number;
    unknown: number;
    'non-lead': number;
  };
  rawCounts: Record<string, number>;
}
```

The types match the package's `Census` type. `run.ts` declares its own copy so it imports nothing from the package.

### Log line

`JSON.stringify(result) + '\n'`. One object, no pretty printing, so there is exactly one newline and it is the last character. The object has `source`, `takenAt`, `version`, `total`, `counts` and `rawCounts` with the values of the result. `JSON.stringify` of numbers up to `Number.MAX_SAFE_INTEGER` round-trips exactly. The log is plain text in UTF-8.

### Summary_Line

```
<source> <takenAt> total <total> lead <lead> grr <grr> unknown <unknown> non-lead <non-lead>
```

Example: `detroit 2026-03-01T06:00:00.000Z total 123456 lead 1200 grr 300 unknown 40000 non-lead 81956`.

Length bound: with `source` `detroit` (7 characters), `takenAt` of 24 characters and five counts of at most 16 digits each (the length of `Number.MAX_SAFE_INTEGER`), the line has at most 149 characters. That is under 200, so no truncation code is needed. Counts print with `String(n)`, which is base 10 for safe integers.

### Error_Line

`error: <kind>`, where `<kind>` is one of `feed-error`, `bad-json`, `transport-limit`, `bad-count`, `no-version`, `bad-spec`, `unexpected` or `write-failed`. It goes to standard output through `out`. Nothing goes to standard error.

### Paths

`dataDir = join(appFolder, 'data')` and `logPath = join(dataDir, 'census.jsonl')`. `appFolder` is the folder above `dist/`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Reflection on the prework: the testable criteria merge as follows. 2.2, 2.8, 3.5 and 3.6 all describe the same append and are one property. 2.3 to 2.6 describe one successful run seen from outside, and 2.4 and 2.5 about the Summary_Line text are better as a pure-function property, so they form a second property. 3.4 and 4.6 are the same rule and form one property. 4.1 to 4.5 and 4.7 (and the test requirements 7.5 and 7.9) form one failure-mapping property, because a loader failure and a census failure go through the same function. Ordering ("nothing printed before the log line is written") is a different claim and gets its own property. 3.1 and 3.2 form one property. Manifest, build, repository and README criteria are examples or smoke checks and have no property. That leaves six properties.

Generators used by the properties:

- `genResult`: `source` is the constant `"detroit"`. `takenAt` is `fc.date({ min, max, noInvalidDate: true }).map(d => d.toISOString())`. `version` is a non-empty string. Each of `total`, `lead`, `galvanized-requiring-replacement`, `unknown` and `non-lead` is `fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER })`. `rawCounts` is a record from short strings to the same integers.
- `genPriorLog`: either `null` (no file) or a string of zero or more complete lines, including multi-byte characters.
- `genFailure`: a mix of an error object whose `kind` is one of the six kinds (with an extra `message`, `stack` and `url` holding a marker string), an object whose `kind` is any other string, an object whose `kind` is not a string, a plain `Error`, and thrown non-Error values (string, number, `null`, `undefined`).

### Property 1: A successful run appends exactly the result as one line

*For any* Census_Result and any prior log state (absent, empty, or holding any complete lines), a run whose census resolves with that result ends with the log equal to the prior content followed by `JSON.stringify(result)` and one newline. The appended text has exactly one newline, at its end, and parses to an object strictly equal to the result. When the log was absent it now exists and holds only that line. The `makeDataFolder` call happens before the append.

**Validates: Requirements 2.2, 2.8, 3.3, 3.5, 3.6, 7.6**

### Property 2: Summary line holds every count and fits in 200 characters

*For any* Census_Result, `formatSummary(result)` has between 1 and 200 characters, contains no newline, and a parser that reads `<source> <takenAt> total <n> lead <n> grr <n> unknown <n> non-lead <n>` recovers exactly the source, the time and the five counts of the result as base-10 integers.

**Validates: Requirements 2.4, 2.5, 7.4**

### Property 3: A successful run prints exactly one line, after the log write, and exits 0

*For any* Census_Result and prior log state, a run whose census resolves records exactly one `out` call, whose argument is `formatSummary(result)`, returns 0, and the recorded events show that the `append` call returned before the `out` call was made. The census function is called exactly once, with `detroitSpec`, and nothing is written to standard error.

**Validates: Requirements 2.1, 2.3, 2.6**

### Property 4: Any failure before the write prints one fixed error line and touches no file

*For any* failure thrown by `loadSources` or rejected by `census` (drawn from `genFailure`), and any prior log state, the run records exactly one `out` call. Its argument is `error: <kind>` when the failure is an object whose `kind` property is exactly one of the six Failure_Kinds, and `error: unexpected` otherwise. The run returns 1. The file seam receives zero calls, so the log is byte-for-byte as before and an absent log is still absent. No marker string placed in the failure's `message`, `stack`, `url` or in an unrecognised `kind` appears in any output. When `loadSources` fails, `census` is never called.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.7, 7.5, 7.9**

### Property 5: A failed write rolls the log back and prints write-failed

*For any* Census_Result, any prior log state, and any failing step among `makeDataFolder` throws, `size` throws, `append` throws before writing, `append` throws after writing part of the line, and `append` returns fewer bytes than the line holds, the run records exactly one `out` call with the argument `error: write-failed`, returns 1, and leaves the log equal to the prior state: the same bytes when it existed, still absent when it did not. The summary line is never printed.

**Validates: Requirements 3.4, 4.4, 4.6, 7.10**

### Property 6: App folder is the folder above dist

*For any* generated absolute folder path, `appFolderFromUrl` applied to the file URL of `<folder>/dist/census.mjs` returns `<folder>`. The test calls `appFolderFromUrl` alone, with no working directory change and no environment change.

**Validates: Requirements 3.1, 3.2**

## Error Handling

| Failure | Where it is caught | Output | Exit code | Log |
| --- | --- | --- | --- | --- |
| `loadSources` throws or rejects (including a bad `detroitSpec` at load) | First `try` in `run` | `errorLine(e)` | 1 | Untouched, zero file calls |
| `census` rejects with a recognised `kind` | First `try` | `error: <kind>` | 1 | Untouched |
| `census` rejects with anything else | First `try` | `error: unexpected` | 1 | Untouched |
| Serialization or formatting throws | First `try` | `error: unexpected` | 1 | Untouched |
| `makeDataFolder`, `size`, `append` throws, or short write | Second `try` | `error: write-failed` | 1 | Rolled back to prior size, or removed if absent before |
| Rollback throws | Second `try`, inner | `error: write-failed` | 1 | Best effort |
| `run` rejects (for example `out` throws on the success line) | entry | nothing | 1 | line already written |

Rules that every row shares:

- Exactly one line reaches standard output per run. Nothing reaches standard error from the program's own code.
- The text of a failure never leaves `errorLine`. Only the constant for a recognised kind is printed.
- A failure before step 4 makes no file call at all, so the first four rows leave the log untouched by construction and not by rollback.

## Invariants

Each rule below has one place in the code that upholds it and one test that proves it.

| Rule | File and function | Test that proves it |
| --- | --- | --- |
| No address or message text in any output | `src/run.ts`: `errorLine` (prints only a constant from `KINDS`, `unexpected` or `write-failed`) and `formatSummary` (prints only `source`, `takenAt` and integers) | `tests/run.failure.property.test.ts`, Property 4: marker strings in `message`, `stack`, `url` and unrecognised `kind` never appear in output. `tests/summary.property.test.ts`, Property 2, checks the success line holds only the listed fields. |
| Only the six kinds or `unexpected` for a census or load failure | `src/run.ts`: `errorLine` | `tests/run.failure.property.test.ts`, Property 4, checks the output is one of seven exact strings, and that unrecognised `kind` strings give `unexpected`. |
| `write-failed` with the log unchanged | `src/run.ts`: `writeLine` (record size, single append, byte check, `truncate` or `remove`) | `tests/run.write.property.test.ts`, Property 5, with the in-memory file seam failing at each step. |
| No output before the log line is written | `src/run.ts`: `run` (the only `out` call for success sits after `writeLine` returns) | `tests/run.success.property.test.ts`, Property 3, checks that `append` returned before `out` in the event trace. Property 5 and Property 4 check that no summary is printed on failure. |
| `run` reads no process, working directory or environment | `src/run.ts`: all outside things arrive through `deps` | `tests/no-process.test.ts`: scans `src/run.ts` and fails on any reference to `process`, `cwd` or `env`. |
| One bundled file with `node:` imports only | `build-options.mjs`: `buildOptions` (`bundle`, `splitting: false`, `platform: 'node'`); `scripts/build.mjs` | `tests/build.test.ts`: bundles into a temp folder, asserts the folder holds one file, and scans static imports, dynamic imports and `require` calls for any specifier not starting with `node:`. |
| The bundle matches the source | `build-options.mjs` (shared options); `scripts/build.mjs` writes the committed file | `tests/build.test.ts`: compares the temp bundle's bytes to the committed `dist/census.mjs` and fails when they differ. |

## Testing Strategy

### Why property tests apply

`run` takes all of its inputs and effects as `deps`, `formatSummary` and `appFolderFromUrl` are pure, and behavior varies with the census result, the prior log and the failure. That fits property-based testing. The manifest, repository files, build output and README are fixed content, so they get example tests or delivery checks, not property tests.

### Libraries and settings

- Test runner: vitest. Property testing: fast-check. No property test is written by hand.
- Each property is one fast-check test with `numRuns` of at least 100.
- Each property test carries a comment tag in this format: `Feature: crew-app, Property N: <property text>`.
- Each test file starts with a comment block of 1 to 3 lines, before any import, stating what the file does not cover.

### Test doubles

- In-memory file seam: holds `{ exists, content }`. It records every call in an event list shared with `out`, so ordering can be asserted. It takes an option naming the step to fail: `makeDataFolder`, `size`, `append-before-write`, `append-after-partial-write`, `append-short`. Partial and short writes change the content as the real disk would, so the rollback is genuinely tested.
- Loader doubles: one that throws or rejects with a generated failure, one that resolves to `{ census, detroitSpec }` with a stub census, and one that resolves to the real `census` wrapped with a Fake_Transport. The Fake_Transport is passed as `deps.fetch`. It answers only the statistics query whose URL holds `groupByFieldsForStatistics=FEDERALCLASSIFICATION`, with a real Response built with `new Response(body, { status: 200, headers: { "content-type": "application/json" } })` and a body of the form `{ "features": [ { "attributes": { "FEDERALCLASSIFICATION": ..., "n": ... } } ] }` using the keys Lead, Galvanized, Lead Status Unknown and Non-Lead. It counts its calls and fails the test for any other URL, so no test makes a network call.
- `out` double: pushes each line to the event list.
- Failures are always injected through these doubles. No test changes file permissions, so the suite runs the same on Windows and Linux.

### Test files

| File | Covers |
| --- | --- |
| `tests/run.success.property.test.ts` | Properties 1 and 3 |
| `tests/summary.property.test.ts` | Property 2 |
| `tests/run.failure.property.test.ts` | Property 4 |
| `tests/run.write.property.test.ts` | Property 5 |
| `tests/app-folder.test.ts` | Property 6, over generated absolute folders, calling `appFolderFromUrl` alone |
| `tests/real-files.test.ts` | Real-disk example for `realFiles` (section below) |
| `tests/no-process.test.ts` | Scan: `src/run.ts` contains no reference to `process`, `cwd` or `env` |
| `tests/run.examples.test.ts` | Example tests: census called once with `detroitSpec`; each of the six kinds prints its exact line; a rollback that itself fails still prints `error: write-failed`; the real census with the Fake_Transport passed as `fetch` calls the fake exactly once and produces a Census_Result whose line parses |
| `tests/build.test.ts` | Stale-build test (below), the build-failure example, and the options check |
| `tests/manifest.test.ts` | Requirement 1 values, `permissions.cron === true`, `package.json` fields, exact versions, `.gitignore`, `.gitattributes` and `LICENSE` |
| `tests/headers.test.ts` | Each test file begins with a comment block of 1 to 3 lines |

### Real-disk rollback example

`tests/real-files.test.ts` creates a temp folder with `fs.mkdtemp`, uses `realFiles()`, and removes the folder in a `finally`. It checks:

1. `size` of a missing file is `null`.
2. For a file that already holds content: record `size`, `append` one line, then `truncate` back to the recorded size. The file's bytes equal the original bytes.
3. `remove` of a missing file does not throw.

### Stale-build test

1. Create a temp folder with `fs.mkdtemp` under the OS temp directory.
2. Call esbuild with `buildOptions` from `build-options.mjs` plus `outfile` in the temp folder and `write: true`.
3. Assert the temp folder holds exactly one file.
4. Read the output and assert every import and require specifier starts with `node:`.
5. Read the output and the committed `dist/census.mjs` as bytes, and assert they are equal.
6. Delete the temp folder in a `finally`.

The test needs `npm ci` to have run but not `npm run build`, and it fails whenever the committed bundle is older than `src/` or the vendored package.

### Criteria checked without a property test

- Requirements 1, 5.6, 6.1 to 6.3 and 6.9 are checked by example tests on the files.
- Requirement 5.1 to 5.3 is covered by the stale-build test. 5.5 is checked at delivery with `git ls-files dist/census.mjs` and `git check-ignore`. 5.7 is an example test that runs the build script against a missing entry in a temp folder and checks that an existing output file is unchanged.
- Requirement 5.8 and 8.5 are checked at delivery by running `node dist/census.mjs`.
- Requirements 6.4 to 6.8 (README) and 8.1 to 8.7 (delivery report) are reviewed at delivery.
- Requirement 2.7 (no model calls) holds because the program imports no model client. The bundle's `node:`-only imports make that checkable.
- Requirements 7.1 to 7.3 describe the tests themselves and are met by the layout above.

### Gaps for the reviewer

- The real `files` seam's success and rollback calls (size, append, truncate, remove) are tested on a real disk in a temp folder. Only its failure triggers come from the in-memory seam.
