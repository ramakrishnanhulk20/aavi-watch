# Design Document: census-push

## Overview

Census_Push is a one-shot Node program. A systemd timer starts it at 07:30 and 12:30 UTC. It reads `census.jsonl` and `fields.jsonl` from the App's data folder, turns each line into a row, picks one row per source and UTC day, inserts the rows into two Postgres tables with `ON CONFLICT (source, day) DO NOTHING`, reads the stored rows back, and prints one summary line per table.

A line that records a failed read of a city's server is a row like any other. It goes into the table with its status set to the failure kind and its counts null, because the website shows each city's health from those rows. Only a line that breaks a rule is refused, and it is counted under a reason code.

The program runs under the system user `aavi-census`, outside Crew. The database connection string reaches it only as a systemd credential file. The program has no state of its own. A run that sees the same files twice inserts nothing the second time, so a missed or repeated run is harmless.

### Decisions

| Decision | Reason |
| --- | --- |
| Table names, column lists and parameter order come only from `CENSUS_TABLE`, `FIELDS_TABLE` and `rowValues` of `@aavi/sources` 0.10.0 | One source of truth. `rows.ts` keeps no copy, so a package change cannot leave the program writing to a stale column list. |
| The client sets the `pg` DATE type parser (OID 1082) to return text unchanged, before any query | Without it `pg` turns a stored day into a local `Date`, which can move the day by one in a time zone west of UTC. With it, a stored day reads as `YYYY-MM-DD`. |
| One multi-row `INSERT` per table, with all rows as parameters | Requirement 9 allows only `INSERT` and `SELECT`. A multi-row `INSERT` is one transaction by itself, so the program sends no `BEGIN` and no `COMMIT`. The 2,000 row cap and a column count of at most 32 keep the parameter count under the Postgres limit of 65,535 (census: 11 columns, so 22,000 parameters at most). |
| One `SELECT` per table after the insert, using `unnest` over two array parameters | The statement stays two parameters long however many rows there are. |
| Failure lines are rows, not refusals | The website shows each city's health from them. `parseCensusLine` and `parseFieldsLine` return a Failure_Row, and the program inserts it like a Success_Row. |
| `dayRows` keeps, per source and UTC day, the earliest Success_Row, or the earliest Failure_Row when that day has no Success_Row | A later success on the same day is never hidden by an earlier failure, and a day with only failures still shows the failure. |
| When a table has more than 2,000 rows, keep the latest days | The program keeps no state. Taking the oldest rows would insert the same 2,000 rows forever and never reach newer days. Capped rows are counted in the summary so the owner sees the cap. |
| A differing stored row changes neither the store nor the exit code | Requirement 10.5 and 12.4. The `differs` line carries the signal. |
| A Row_Key missing after the insert is a database error | The insert finished, so a missing row means the store did not do what it reported. Exit code 1. |
| Both tables run even if one fails | The files are independent. One bad file or one failed insert must not hide the other table. |
| Files are checked and parsed before the connection opens | Refused files are logged even when the database is down. |
| Owner check uses the `--owner-uid` argument | A test can make a file look foreign by passing a different uid. No fake `fstat` seam is needed. |
| The only dependency seams are `argv`, `env`, `out` and `connect` | Tests use real files and a fake client. |
| `rows.ts` is the only file that imports `@aavi/sources`, and `client.ts` is the only file that imports `pg` | A change in either API touches one file. |
| The Service_Unit sets `Type=oneshot` | A timer-started service of the default type counts as started at once, and `TimeoutStartSec` would not cover the run. |
| `uninstall.sh` removes `/etc/aavi-census`, `db.url` included | Retiring the feature leaves no credential on disk. A reinstall needs a freshly rotated password. |

### Facts the design rests on

- `src/run.ts` appends one census line or one failure line per source per day to `census.jsonl`, and one field-list line or a `field-list-failed` line to `fields.jsonl`. A census line holds `source`, `takenAt`, `version`, optional `basis`, `total`, four `counts` and `rawCounts`. A failure line holds `source`, `takenAt` and `failure`.
- `@aavi/sources` 0.10.0 exports `CENSUS_TABLE` and `FIELDS_TABLE`, each `{ name, columns }`:
  - `census_days`: `source, day, taken_at, status, version, basis, total, lead, grr, unknown, non_lead`
  - `field_days`: `source, day, taken_at, status, field_count, fields_hash`
- `parseCensusLine` returns a row for a census failure line `{ source, takenAt, failure }`, with `status` set to the failure kind and every count null. `parseFieldsLine` returns a row for `{ source, takenAt, failure: "field-list-failed" }`, with `status` set to `field-list-failed`.
- `build-options.mjs` exports the Census_Bundle options. `tests/build.test.ts` pins them, including `entryPoints: ['src/census.ts']`, so the push options are a second export and the first stays as it is.
- `tests/no-process.test.ts` scans only `src/run.ts`, so `src/push/main.ts` may use `process`. The other `src/push` files get no `process` reference anyway, so tests can drive them.
- The agent file name `aavi-watch--aavi-onboarder.json` is already correct in `ops/README.md` (line 139). Task 6.1 checks it and changes it only if it differs.

### Open items to confirm in task 1.2

The `@aavi/sources` 0.10.0 tarball is not in the repository, so these are not known yet:

1. The exact signatures and return shapes of `parseCensusLine`, `parseFieldsLine`, `dayRows`, `parseStoredRow` and `rowValues`, and the Reason_Codes the two parsers give for a line that breaks a rule.
2. Which count fields are null in a census Failure_Row besides `lead`, `grr`, `unknown` and `non_lead` (for example `total`, `version`, `basis`), and how `rowValues` writes an absent optional value (`null` or `undefined`).
3. The input shape `parseStoredRow` expects from a `pg` result row. With the DATE parser from this design, `day` arrives as text. The `taken_at` column still arrives as a `Date` unless the package expects otherwise.

## Architecture

```mermaid
flowchart LR
  timer[aavi-census-push.timer] --> svc[aavi-census-push.service]
  cred[/etc/aavi-census/db.url] -->|LoadCredential| svc
  svc --> main[main.ts]
  main --> args[args.ts]
  main --> credential[credential.ts]
  main --> safe[safeFile.ts]
  safe --> lines[lines.ts]
  lines --> rows[rows.ts adapter]
  rows --> pkg[(@aavi/sources)]
  main --> store[store.ts]
  main --> client[client.ts]
  client --> pg[(pg Client)]
  store --> client
  main --> report[report.ts]
  report --> out[stdout / journal]
```

### Run order

1. Parse arguments. On failure, print `census-push: usage` and exit 2.
2. Read the credential. On failure, print `census-push: fail no-credential` and exit 1.
3. Build the client config from the credential. On failure, print `census-push: fail bad-credential` and exit 1.
4. For each of the two tables: open and check the file, split lines, parse and check each line into a row or a refusal, pick one row per source and day with `dayRows`, apply the cap. A refused file prints its refusal line and gives no rows. The run's exit code becomes 1. A refused line is counted and never stops the others. A Failure_Row is a row and is kept.
5. Create the client (this sets the DATE parser first) and open the connection. On failure, print `census-push: fail db-error` and exit 1.
6. For each table that has rows: send the `INSERT`, send the `SELECT`, compare, print the `differs` lines. A database error prints `census-push: fail db-error <table file name>` and sets exit code 1. The other table still runs. A table with no rows sends nothing.
7. Print one Summary_Line per table that was not refused. Close the connection. Exit with the code.

Output order inside step 6 and 7: `differs` lines first, then the Summary_Line of that table.

### Line fates

```mermaid
flowchart TD
  L[line] --> T{over 65,536 bytes?}
  T -- yes --> R1[refused: line-too-long]
  T -- no --> U{valid UTF-8?}
  U -- no --> R2[refused: bad-utf8]
  U -- yes --> P{parse function}
  P -- breaks a rule --> R3[refused: parser code or bad-line]
  P -- row --> C{row checks of C16}
  C -- fails --> R4[refused: check code]
  C -- passes --> A[accepted row, Success_Row or Failure_Row]
  A --> D[dayRows: one per source and day]
  D --> K[cap at 2,000, latest days]
  K --> I[INSERT]
```

## Components and Interfaces

All files are in `src/push/`.

### `main.ts` (entry, the only file that touches `process`)

```ts
import { runPush } from './push.js';
process.exitCode = await runPush({
  argv: process.argv.slice(2),
  env: process.env,
  out: (line) => process.stdout.write(line + '\n'),
  connect: realConnect,
});
```

`runPush` lives in `push.ts` so tests can call it. `main.ts` wraps the call in `try/catch` and prints `census-push: fail unexpected` with exit code 1 on any throw. It also installs `process.on('uncaughtException')` and `process.on('unhandledRejection')` handlers that print the same line and exit with 1, so Node never prints a stack.

### `args.ts`

```ts
export type Args = { data: string; ownerUid: number };
export function parseArgs(argv: readonly string[]): Args | null;
```

Accepts exactly the shape `--data <abs> --owner-uid <digits>` in either order. Returns `null` for anything else. `--data=x` is not accepted. The folder is absolute when `path.posix.isAbsolute` is true, and the check does not depend on the host OS.

### `credential.ts`

```ts
export async function readConnectionString(env): Promise<string | null>;
export function clientConfig(connectionString: string): ClientConfig | null;
```

`readConnectionString` reads `env.CREDENTIALS_DIRECTORY` only, requires an absolute path, reads `<dir>/db-url` (at most 4,096 bytes), and removes trailing whitespace. It returns `null` for a missing, unreadable or empty file. It touches no other key of `env`.

`clientConfig` parses the string with `new URL`, deletes every `sslmode` parameter, sets `sslmode=verify-full`, and returns:

```ts
{ connectionString: url.toString(), connectionTimeoutMillis: 10_000, statement_timeout: 5_000 }
```

No `ssl` option is passed, because an `ssl` option would override the string's mode. Task 3.3 reads the pinned `pg-connection-string` to confirm that `verify-full` gives full certificate and host name verification in this version, and records the result in the test.

### `client.ts` (the only importer of `pg`)

```ts
import pg from 'pg';
export function createClient(config: ClientConfig): DbClient {
  pg.types.setTypeParser(1082, (text: string) => text);
  const client = new pg.Client(config);
  client.on('error', () => {});
  return client;
}
```

The type parser is set inside `createClient`, before the client exists and so before any query. OID 1082 is the Postgres DATE type. The parser returns the text as it arrives, so a stored day reads as `YYYY-MM-DD` and no `Date` object is ever built from it. `realConnect` in `main.ts` calls `createClient` and then `client.connect()`. The empty `error` listener is the one required by Requirement 5.6: it has no body that prints.

### `safeFile.ts`

```ts
export type FileRefusal = 'missing' | 'symlink' | 'not-regular' | 'wrong-owner' | 'too-large' | 'unreadable';
export async function readInput(path: string, ownerUid: number):
  Promise<{ ok: true; bytes: Buffer } | { ok: false; reason: FileRefusal }>;
```

Flow: `open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)`. `ELOOP` gives `symlink`, `ENOENT` gives `missing`, any other error gives `unreadable`. Then `handle.stat()`: not a regular file gives `not-regular`, `uid !== ownerUid` gives `wrong-owner`, `size > 8_388_608` gives `too-large`. Then read at most 8,388,609 bytes from the handle. If the read returns 8,388,609 bytes, the result is `too-large` (the file grew after `fstat`). The handle is closed in `finally`.

`O_NONBLOCK` keeps `open` on a FIFO from waiting for a writer. The FIFO is then refused by the `fstat` check. On a folder, `open` succeeds and the `fstat` check refuses it.

The caller builds `path` as `join(args.data, spec.file)`, where `spec.file` is one of two literals. No other path is ever passed to `readInput`.

### `lines.ts`

```ts
export const MAX_LINE = 65_536;
export function splitLines(bytes: Buffer): { lines: Buffer[]; pending: number };
```

Splits at byte `0x0A`. Bytes after the last newline are not returned and give `pending: 1`. An empty line is skipped and not counted. Splitting works on bytes, so a line's length is its byte length.

### `rows.ts` (adapter, the only importer of `@aavi/sources`)

```ts
import { CENSUS_TABLE, FIELDS_TABLE, parseCensusLine, parseFieldsLine, dayRows, parseStoredRow, rowValues } from '@aavi/sources';

export type Parsed<R> = { ok: true; row: R } | { ok: false; reason: string };
export interface TableSpec<R> {
  file: 'census.jsonl' | 'fields.jsonl';
  def: { name: string; columns: readonly string[] };  // CENSUS_TABLE or FIELDS_TABLE itself
  parse(line: string): Parsed<R>;   // parse function, then the row checks
  pick(rows: R[]): R[];             // dayRows
  keyOf(row: R): { source: string; day: string };
  params(row: R): unknown[];        // rowValues(row), in the order of def.columns
  fromStored(dbRow: unknown): R;    // parseStoredRow
}
export const CENSUS: TableSpec<CensusRow>;
export const FIELDS: TableSpec<FieldsRow>;
```

`rows.ts` holds no table name, no column list and no parameter order. `def` is the package's own constant, and `params` is a call to `rowValues`. `store.ts` reads `spec.def.name` and `spec.def.columns` and nothing else about the schema. The file asserts `def.columns.length <= 32` when the module loads, and the assertion failing is an `unexpected` failure.

`parse(line)` does two things in order:

1. It calls `parseCensusLine` or `parseFieldsLine`. Three outcomes are possible:
   - A Success_Row.
   - A Failure_Row, which is accepted exactly like a Success_Row and never counted as refused.
   - A refusal, because the line breaks a rule. The refusal is mapped to a code from a fixed list in this file. Any refusal the list does not name becomes `bad-line`. A thrown error from the parse function also becomes `bad-line`.
2. It runs the row checks of Requirement 7.10 on the returned row:
   - Each count is a whole number of zero or above, or `null` when the row is a Failure_Row.
   - The count keys are exactly `lead`, `grr`, `unknown` and `non_lead`.
   - The source key is one the Row_Module accepts, and matches `^[a-z][a-z0-9]{0,31}$`.
   - The day parses as a UTC date and reads `YYYY-MM-DD`.
   - Each text value is within its length cap.

   A row that fails a check is refused with a code from the fixed list (`bad-count`, `bad-key`, `bad-source`, `bad-day`, `text-too-long`). A `null` count in a Success_Row fails the first check. A Failure_Row is recognised by its `status` being the failure kind the parser set, not by any property of the line text.

### `pick.ts`

```ts
export const MAX_ROWS = 2_000;
export function capRows<R>(rows: R[], keyOf): { kept: R[]; capped: number };
```

Sorts by `day` descending, then `source` ascending, and keeps the first 2,000. `capped` is the number dropped. The one-row-per-key choice is made earlier by `spec.pick`, which is `dayRows`. `pick.ts` does not choose between rows of one key.

### `store.ts`

```ts
export interface DbClient {
  query(text: string, values: unknown[]): Promise<{ rowCount: number | null; rows: unknown[] }>;
  on(event: 'error', listener: () => void): void;
  end(): Promise<void>;
}
export async function insertRows<R>(db: DbClient, spec: TableSpec<R>, rows: R[]): Promise<number>; // inserted count
export async function readBack<R>(db: DbClient, spec: TableSpec<R>, rows: R[]): Promise<Map<string, R>>;
```

Statement texts, with the table and columns filled from `spec.def`:

```sql
INSERT INTO <def.name> (<def.columns>) VALUES ($1, $2, ...), ($k, ...), ...
ON CONFLICT (source, day) DO NOTHING

SELECT <def.columns> FROM <def.name>
WHERE (source, day) IN (SELECT * FROM unnest($1::text[], $2::date[]))
```

The parameters of the `INSERT` are `spec.params(row)` for each row, flattened in row order. The `INSERT` is sent as one `db.query` call with no `BEGIN` before it and no `COMMIT` after it. Postgres runs a single statement as its own transaction.

The inserted count is `rowCount`. The count already there is `rows.length - inserted`. `readBack` returns stored rows keyed by `source|day`, each converted with `spec.fromStored`. A row with null counts, which is a stored Failure_Row, converts like any other.

### Compare step

```ts
export function sameRow<R>(spec: TableSpec<R>, fileRow: R, stored: R): boolean {
  return isDeepStrictEqual(spec.params(stored), spec.params(fileRow));
}
```

The compare uses the `rowValues` arrays of the two rows, so it covers every column in the package's own order. A count of `null` in a Failure_Row equals a stored `null`. It never equals `0`, so a failure row and a success row with zero counts for the same key are reported as `differs`. If open item 2 shows that `rowValues` can write `undefined` for an absent value, the compare maps `undefined` to `null` on both sides before comparing. The caller loops over the file rows, looks up each key in the `readBack` map, and:

- no stored row: database error, exit 1, `census-push: fail db-error <file>`;
- `sameRow` false: print `differs <source> <day>`, change nothing;
- otherwise: nothing.

### `report.ts`

```ts
export function summaryLine(file: string, s: TableStats): string;
export function differsLine(source: string, day: string): string;   // null when either fails its pattern
export function failLine(kind: FailKind, file?: string): string;
```

`TableStats` holds `lines`, `refused: Record<string, number>`, `pending`, `inserted`, `existing`, `differs`, `capped`. Example:

```text
census.jsonl lines 120 refused bad-line=2,line-too-long=1 pending 0 inserted 5 existing 112 differs 1 capped 0
differs boston 2025-07-01
fields.jsonl refused wrong-owner
census-push: fail db-error fields.jsonl
```

`lines` counts every non-empty complete line, so accepted rows, Failure_Rows and refused lines are all in it. `refused` shows `0` when empty and holds only lines that broke a rule. `capped` is the number of rows dropped by the cap. `pending` is 1 when the file ends without a newline, else 0. Reason codes are checked against `^[a-z][a-z0-9-]{0,31}$` before printing, and an unmatched code prints as `bad-line`. This is the only module that writes text, so the output rules of Requirement 11 live in one place.

### `push.ts`

`runPush(deps)` runs the order above. It holds no SQL and no file code. It catches every error in a Table_Run and turns it into a `FailKind`, so no error object ever reaches `out`.

### Build changes

`build-options.mjs` gains a second export:

```js
export const pushBuildOptions = {
  ...buildOptions,
  entryPoints: ['src/push/main.ts'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  plugins: [stubPgNative],
};
```

- The banner gives bundled CommonJS code a working `require` for Node built-ins such as `events` and `net`. Without it esbuild's ESM output throws on the first `require` of a built-in.
- `stubPgNative` resolves `pg-native` to an empty module. `pg` loads it only when the native client is used, which Census_Push never does. The stub keeps a `require('pg-native')` call from remaining in the bundle as a non-built-in import.
- `buildOptions` is not changed, so `tests/build.test.ts` keeps passing.

`scripts/build.mjs` builds both bundles with `write: false`, checks each result has exactly one output file, and writes the two files only after both builds succeed. A failure of either leaves both outputs untouched (Requirement 2.6).

### Ops files

`ops/census-push/aavi-census-push.service`:

```ini
[Unit]
Description=Push the Aavi census rows into the website store
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
User=aavi-census
Group=aavi-census
LoadCredential=db-url:/etc/aavi-census/db.url
ExecStart=/usr/local/bin/node /opt/aavi-census/census-push.mjs --data /home/ubuntu/.kiro/crew/apps/aavi-watch/data --owner-uid 1000
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
LockPersonality=yes
RestrictAddressFamilies=AF_INET AF_INET6
CapabilityBoundingSet=
SystemCallFilter=@system-service
UMask=0077
MemoryMax=256M
TimeoutStartSec=120
```

`ops/census-push/aavi-census-push.timer`:

```ini
[Unit]
Description=Push the Aavi census rows twice a day

[Timer]
OnCalendar=*-*-* 07:30:00 UTC
OnCalendar=*-*-* 12:30:00 UTC
OnBootSec=5min
Persistent=true

[Install]
WantedBy=timers.target
```

The first run at 07:30 follows the 06:00 UTC census job, which has a 900 second timeout, with 75 minutes to spare. The 12:30 run catches a late or retried census.

`install.sh` is POSIX `sh` with `set -eu`. Its first command is `[ "$(id -u)" -eq 0 ] || { echo "install: refused, run as root" >&2; exit 1; }`, with `id` found through `PATH` so a test can substitute it. It then checks `../../dist/census-push.mjs` exists relative to the script, and then runs these steps, each printing `install: <step>` before it runs:

1. user: `id aavi-census >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin --user-group aavi-census`
2. credential folder: `install -d -m 0700 -o root -g root /etc/aavi-census`
3. program folder and file: `install -d -m 0755 -o root -g root /opt/aavi-census`, then `install -m 0644 -o root -g root dist/census-push.mjs /opt/aavi-census/census-push.mjs`
4. path access: `setfacl -m u:aavi-census:x` on the five folders from `/home/ubuntu` to the App folder
5. data access: `setfacl -m u:aavi-census:rx` and `setfacl -d -m u:aavi-census:rx` on the data folder
6. file access: `setfacl -m u:aavi-census:r` on each of the two files that exists. A missing file prints `install: skip <name> (not there yet, the default ACL covers it)`
7. units: `install -m 0644` of both units into `/etc/systemd/system`, then `systemctl daemon-reload`, then `systemctl enable aavi-census-push.timer`

Every command is safe to repeat. `setfacl -m` of an existing entry replaces it. The script reads no file in `/etc/aavi-census` and echoes no variable. Step 2 never creates, overwrites or deletes `db.url`. The timer is enabled, not started with `--now`, so the Head_Chef places `db.url` first and can then run `systemctl start aavi-census-push.service` once to check.

`uninstall.sh` mirrors it, with the same root check. Each step tolerates a missing piece (`|| true` on that step only, with the step name printed), so a half-removed system finishes with exit 0:

1. timer: `systemctl disable --now aavi-census-push.timer`
2. units: remove both unit files, then `systemctl daemon-reload`
3. ACLs: `setfacl -x u:aavi-census` and `setfacl -x d:u:aavi-census` on the same paths as the installer, and on the two files
4. program: remove `/opt/aavi-census`
5. credential: remove `/etc/aavi-census` and everything in it, `db.url` included
6. user: `userdel aavi-census`

Step 5 means no password stays on disk after uninstall. A later install starts with an empty credential folder, and the Head_Chef must rotate the writer password with `db/setup.mjs --rotate` and place the new value before the first run. The README says so. Uninstall prints step names only and never reads or prints the file it removes.

**ACL mask risk.** A file's ACL mask is reset when Crew or anything else runs `chmod` on it. Crew creates the files with Node's default mode through `open('a')`, which a default ACL treats as `rw-` for the mask, so `aavi-census` keeps read access. The README's check section includes `getfacl` on the two files so a reduced mask shows up as `#effective:---`.

## Data Models

Census_Push defines no new row type. A census row and a fields row are whatever the Row_Module returns. The table names and column lists come from the Table_Exports. The row key is `(source, day)`.

| Table | Name | Columns | Failure_Row |
| --- | --- | --- | --- |
| Census | `census_days` | `source, day, taken_at, status, version, basis, total, lead, grr, unknown, non_lead` | `status` is the failure kind, every count is `null` |
| Fields | `field_days` | `source, day, taken_at, status, field_count, fields_hash` | `status` is `field-list-failed`, `field_count` and `fields_hash` follow the package (open item 2) |

A stored `day` is text in the form `YYYY-MM-DD`, because of the DATE parser set in `client.ts`.

Row fates:

| Line | Result | Counted as |
| --- | --- | --- |
| Valid census or fields line | Success_Row | line, then inserted or existing |
| Valid failure line | Failure_Row with null counts | line, then inserted or existing |
| Line that breaks a rule, or a row that fails a check | No row | line and refused under a Reason_Code |
| Over 65,536 bytes, or invalid UTF-8 | No row | line and refused under `line-too-long` or `bad-utf8` |
| Bytes after the last newline | Left for the next run | pending |

Constants:

| Name | Value |
| --- | --- |
| `MAX_FILE_BYTES` | 8,388,608 |
| `MAX_LINE` | 65,536 |
| `MAX_ROWS` | 2,000 |
| `MAX_COLUMNS` | 32 |
| `CONNECT_TIMEOUT_MS` | 10,000 |
| `STATEMENT_TIMEOUT_MS` | 5,000 |
| Fail kinds | `usage`, `no-credential`, `bad-credential`, `db-error`, `unexpected` |
| File Reason_Codes | `missing`, `symlink`, `not-regular`, `wrong-owner`, `too-large`, `unreadable` |
| Line Reason_Codes | `line-too-long`, `bad-utf8`, `bad-line`, `bad-count`, `bad-key`, `bad-source`, `bad-day`, `text-too-long`, plus the parser codes mapped in `rows.ts` |

## Invariant traceability

Each invariant is defined in the requirements traceability table. This table shows which component of the design upholds it.

| Invariant | Component | How |
| --- | --- | --- |
| C16 | `rows.ts` `parse`, `lines.ts`, `push.ts` | The parse function and the row checks run on every line before any row is selected. A failing line gives no row and is counted under a Reason_Code. The loop in `push.ts` goes on to the next line. `dayRows` then keeps one row per source and day. A Failure_Row passes because its null counts are allowed for that status only. |
| C40 | `report.ts`, `push.ts`, `client.ts` | `report.ts` is the only writer of text, and it takes only file names, pattern-checked keys and days, counts and Reason_Codes. `push.ts` converts every error to a fail kind without reading the error. The client error listener prints nothing. |
| C46 | `args.ts`, `credential.ts`, `safeFile.ts`, `lines.ts`, `pick.ts`, ops files | Own system user and root-owned program in the ops files. Credential from `CREDENTIALS_DIRECTORY` only in `credential.ts`. Regular file, given owner, no link, 8 MiB file cap in `safeFile.ts`. 64 KiB line cap and partial last line left over in `lines.ts`. 2,000 row cap in `pick.ts`. Nothing loaded from the home folder of `ubuntu` except the two input files. |
| C47 | `safeFile.ts` caller in `push.ts`, `rows.ts`, `store.ts` | The program reads only `data/census.jsonl` and `data/fields.jsonl`. Their paths come from two literals, `join(data, spec.file)`, so `data/agent-runs/` and the agent's repository clone are never opened. A process running as `ubuntu` can still write those two files. The program does not try to prove a line is true. That is a named non-goal. What a forged line can do is bounded by the row checks in `rows.ts`, the 2,000 row and one row per key limits, the insert-only statement with `DO NOTHING` in `store.ts`, and the Store's own constraints. |
| C48 | The Store, `store.ts`, `push.ts` | The Store enforces its own rules (one row per source and UTC day, known sources, counts that sum, no future or too-early times), and the writer role can only insert and read. `store.ts` sends `INSERT ... ON CONFLICT DO NOTHING` and `SELECT` only. A stored row that differs from the file row is printed as `differs <source> <day>`, and the program has no statement that could change it. A key missing after the insert is a database error, exit 1. |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Usage errors

*For any* argument list that is not exactly `--data <absolute folder> --owner-uid <digits>` in either order, `parseArgs` returns `null`, and `runPush` prints `census-push: usage`, exits with 2, reads no credential and opens no connection.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

### Property 2: Unterminated tail is left alone

*For any* byte string, the lines `splitLines` returns are exactly the newline-terminated segments, and `pending` is 1 when and only when bytes follow the last newline.

**Validates: Requirements 7.1, 7.2**

### Property 3: Only accepted rows are sent, once per key

*For any* generated `census.jsonl` or `fields.jsonl` of random valid lines, failure lines and rule-breaking lines, every row in the parameters of an `INSERT` was returned by `parseCensusLine` or `parseFieldsLine` and passed the row checks, the push never sends the row of a refused line, and no two rows share a source and day. A refused line whose source and day appear in no accepted line contributes no key to the parameters.

**Validates: Requirements 7.5, 7.6, 7.7, 7.8, 7.10, 7.11, 8.3, 18.7**

### Property 4: Failure lines are rows

*For any* census failure line `{ source, takenAt, failure }` with a valid source and time, `parseCensusLine` returns a row with `status` equal to the failure kind and every count null, and for any `{ source, takenAt, failure: "field-list-failed" }` line, `parseFieldsLine` returns a row with `status` equal to `field-list-failed`. For any file in which such a line is the only line for its source and day, the row is inserted with its null counts and the refused count of the Summary_Line does not change.

**Validates: Requirements 7.9, 8.8, 18.10**

### Property 5: Day selection

*For any* set of accepted rows with several rows per source and UTC day, the selection the push uses keeps exactly one row per source and day. That row is the earliest Success_Row of the day, or the earliest Failure_Row when the day has no Success_Row.

**Validates: Requirements 8.1, 8.2, 18.11**

### Property 6: The cap keeps the latest days

*For any* set of rows, `capRows` returns at most 2,000 rows, every dropped row has a day not later than the day of every kept row, a tie on day is broken by source key in ascending order, and the Summary_Line `capped` number equals the number dropped.

**Validates: Requirements 8.4, 8.5, 8.7, 18.14**

### Property 7: Statements are fixed in shape

*For any* generated run, every recorded statement text starts with `INSERT` or `SELECT`, no statement is `BEGIN` or `COMMIT`, contains none of the run's row values, every `INSERT` ends with `ON CONFLICT (source, day) DO NOTHING`, the table name and column list in each statement equal `CENSUS_TABLE` or `FIELDS_TABLE`, the parameters of each `INSERT` equal the `rowValues` of the rows in order, and the parameter count of each statement equals the highest `$n` in its text.

**Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 18.3, 18.12**

### Property 8: Output holds no content

*For any* generated run in which a marker string is planted in accepted, failure, refused, too long and unterminated lines, in a Store error message and in the connection string, no output line contains the marker, any part of the connection string, or any text outside the allowed set of file names, source keys, days, counts and Reason_Codes.

**Validates: Requirements 5.6, 11.1, 11.2, 11.4, 18.4, 18.5**

### Property 9: The URL always asks for full verification

*For any* connection string that parses as a URL, with any existing `sslmode` values, `clientConfig` returns a string whose only `sslmode` value is `verify-full`, with timeouts of 10,000 and 5,000 milliseconds.

**Validates: Requirements 5.1, 5.2, 5.3**

### Property 10: Differing rows are reported, not changed

*For any* file row, Success_Row or Failure_Row with null counts, and any stored row, `differs <source> <day>` is printed when and only when the `rowValues` of `parseStoredRow` of the stored row are not deep-equal to the `rowValues` of the file row, and no statement other than the one `INSERT` and the one `SELECT` per table is sent.

**Validates: Requirements 10.2, 10.3, 10.5, 10.6, 18.13**

## Error Handling

| Condition | Where | Output | Exit code | Other effect |
| --- | --- | --- | --- | --- |
| Bad argument list | `parseArgs` | `census-push: usage` | 2 | Nothing read or opened |
| No credential | `readConnectionString` | `census-push: fail no-credential` | 1 | Nothing opened |
| Credential not a URL | `clientConfig` | `census-push: fail bad-credential` | 1 | Nothing opened |
| File refused | `readInput` | `<file> refused <code>` | 1 | Other file still runs |
| Line breaks a rule, or row fails a check | `lines.ts`, `rows.ts` | Counted in the summary | 0 | Other lines still run |
| Failure line | `rows.ts` | Counted as a line, inserted as a row | 0 | None |
| Connect fails | `push.ts` | `census-push: fail db-error` | 1 | File refusals already logged |
| `INSERT` or `SELECT` fails | `store.ts` | `census-push: fail db-error <file>` | 1 | Other table still runs |
| Row missing after a finished insert | `push.ts` | `census-push: fail db-error <file>` | 1 | None |
| Stored row differs from the file row | `push.ts` | `differs <source> <day>` | 0 | Stored row unchanged |
| Idle client error event | client `error` listener | Nothing | unchanged | Listener has no body that prints |
| Any other throw | `main.ts` | `census-push: fail unexpected` | 1 | None |

No `catch` block reads `error.message`, `error.stack` or any property of the caught value. A `catch` uses the fact that something was thrown and nothing else.

## Testing Strategy

Tests are vitest and fast-check, in `tests/`. Existing tests stay. Dependencies: `pg` 8.23.1 and `@types/pg` as exact dev dependencies, bundled into the Push_Bundle. The correctness properties apply because the line parsing, row selection, cap, statement building and compare steps are pure or nearly pure and take a large input space. The ops scripts, units and bundle checks are not property material and use example tests.

### Test doubles: `tests/helpers/pushDoubles.ts`

- `fakeDb()`: a `DbClient` that appends `{ text, values }` to a list. It keeps a map of stored rows keyed by `source|day`. An `INSERT` adds rows whose key is absent and returns the added count as `rowCount`. A `SELECT` returns the stored rows for the keys in its two array parameters, built so that `parseStoredRow` accepts them, with a null count staying `null`. Options make it throw an error that holds a given string, to prove that errors never reach the output, and drop a stored row after an insert, to prove the missing-row rule.
- `runWith(files, opts)`: writes files into a fresh temporary folder, calls `runPush` with fake `argv`, `env` and `connect`, collects `out`, and spies on `process.stdout.write` and `process.stderr.write` so nothing escapes the collected output.
- Line builders from `src/run.ts` shapes for valid census lines, failure lines and field lines. Break functions that damage JSON, drop a field, make a count negative or fractional, use an unknown source key, or enlarge a line.

### Example tests: `tests/push.files.test.ts`

Real files in a temporary folder. POSIX-only cases (`symlink`, `mkfifo`) use `describe.skipIf(process.platform === 'win32')`.

| Case | Expected |
| --- | --- |
| symbolic link to a good file | `symlink`, other file still runs, exit 1 |
| FIFO | `not-regular`, no hang, exit 1 |
| folder named `census.jsonl` | `not-regular` |
| good file, `--owner-uid` set to a different number | `wrong-owner` |
| 8,388,608 bytes of lines | read |
| 8,388,609 bytes | `too-large` |
| line of 65,536 bytes | parsed |
| line of 65,537 bytes | `line-too-long`, following lines still read |
| last line without newline | not parsed, `pending 1`, nothing sent for it |
| missing file | `missing` |

### Other example tests

- `tests/push.credential.test.ts`: credential read only from `CREDENTIALS_DIRECTORY/db-url`; unset, relative, missing and empty cases give exit 1; a `DATABASE_URL` holding a different string is never passed to `connect`; the config given to `connect` has the timeouts and `verify-full`.
- `tests/push.args.test.ts`: Property 1 and a few fixed cases.
- `tests/push.failure-rows.test.ts`: a census failure line and a `field-list-failed` line each become one inserted row with null counts and the right status, for both tables, and the Summary_Line shows `refused 0`. A line with a negative count, an unknown source key or a bad day is refused and counted under its Reason_Code, and the lines after it are still inserted.
- `tests/push.differs.test.ts`: a stored row with one changed field prints `differs <source> <day>`; a stored success row against a file Failure_Row for the same key prints `differs`; a stored Failure_Row equal to the file row prints nothing; a differing stored row is never updated; a row missing from the `SELECT` result after the insert prints `census-push: fail db-error <file>` and exits 1.
- `tests/push.client.test.ts`: after `createClient` runs, `pg.types.getTypeParser(1082)('2025-07-01')` returns the string `2025-07-01`; the parser is set before the first query, checked by recording the call order with a fake `pg` client class.
- `tests/push.summary.test.ts`: a file with more than 2,000 distinct source and day keys shows `capped` equal to the number dropped, and a file ending with no newline shows `pending 1`. No output line holds an address, a coordinate or a raw city value.
- `tests/push.paths.test.ts`: a spy on `fs/promises` `open` records every path during a run. The only paths are the Census_File and the Fields_File of the Data_Folder, and none lies under `agent-runs`.
- `tests/push.bundle.test.ts`: builds `pushBuildOptions` to a temporary folder; every import and `require` specifier is in `node:module`'s `builtinModules` (with or without the `node:` prefix); bytes equal `dist/census-push.mjs`; the output holds no `pg-native` import.
- `tests/push.ops.test.ts`: `sh -n` on both scripts; `install.sh` run with a temporary `PATH` that holds only a fake `id` printing `1000` exits non-zero, prints a refusal and runs no other command; the same for `uninstall.sh`. The `uninstall.sh` text holds a step that removes `/etc/aavi-census`, and holds no command that reads `db.url`. The two unit files hold every line of Requirements 13 and 14, no `Environment` line, and no `MemoryDenyWriteExecute`. The install and uninstall effects need root and systemd, so the Head_Chef checks them on the server (see the README section). POSIX-only tests are skipped on Windows.
- `tests/push.docs.test.ts`: `ops/README.md` holds the census-push section's required phrases, including that a reinstall needs a freshly rotated password, and the agent file name; `skills/onboard-city/SKILL.md` holds the Census geography instructions.
- `tests/manifest.test.ts`: version expectation changes to `0.4.0`.

### Property tests

Each runs at least 200 generated files (`numRuns: 200`) and carries the tag `Feature: census-push, Property N: <property title>`. Each property is one test.

- Properties 1, 2, 5, 6, 9 are pure and run in memory. Property 5 generates rows with the real parser output shapes, several per source and day, with Success_Rows and Failure_Rows mixed at random times, and checks the result against a plain model: group by key, then take the earliest Success_Row, else the earliest Failure_Row.
- Properties 3, 4, 7, 8, 10 use `runWith` and the fake database. Generated files mix valid lines, valid lines with duplicate source and day, failure lines, damaged JSON, rule-breaking lines, lines over 64 KB, invalid UTF-8 bytes, and a possible unterminated last line.
- The oracle for Property 3 calls the real `parseCensusLine` and `parseFieldsLine` on each line itself and checks the inserted parameters against the rows it accepted. Rule-breaking lines use a source and day that no accepted line uses in half of the generated files, so any row inserted for those keys shows that the push sent a refused line's row.
- The oracle for Property 7 compares each statement with `CENSUS_TABLE`, `FIELDS_TABLE` and `rowValues` imported in the test, so a copied name or column in `rows.ts` would still pass only if it equalled them. A separate example test reads `src/push/rows.ts` as text and expects none of the table names or column names to appear in it.

### Not tested here

Real Postgres behavior, TLS verification and systemd behavior. They belong to the server check after install.
