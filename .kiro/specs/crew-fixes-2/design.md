# Design Document

## Overview

This design covers version 0.6.0 of Aavi Watch. It turns the seventeen requirements in `requirements.md` into changes in four places:

- The TypeScript census code in `src/` and the bundle `dist/census.mjs`. This part counts, writes lines, compares field lists and raises flags. It has no process or network access beyond what it has today.
- The Python Gateway in `backend/`. It runs outside the Sandbox, serves the dashboard routes and runs the fix loop.
- The server files in `ops/` and `scripts/onboard.sh`. They run as root or as `ubuntu` on the server.
- The dashboard in `ui/src/` and its bundle `ui/dist/index.mjs`.

The work has one theme. Anything under `data/` can be written by the Sandbox and by `ubuntu`, so code that runs outside the Sandbox must treat it as hostile. Root must never act by name on that tree. Seven invariants (C14, C15, C34 and C47, C35, C46, C48) apply, with C16 and C40 as before.

Requirements 19 to 31 (fixes A to M) came out of a second review of the first waves. They tighten the same invariants: fakes that match Crew exactly, one rule for "does this flag name a change", one daily-cap rule shared by the shell and the Gateway, a link-free reader for every Sandbox-writable path, a checked lease removal, and root acting only on paths no other user can write. Requirements 33 to 40 came out of a third review (the owner's items 1 to 8): install gates that run before any copy, the same gates for every root copy from the checkout, a run end written only for a run the App started, one function for the daily cap, behavioural proofs of three earlier fixes, the lease text of this design, an Onboard_Script that takes nothing from a place the Sandbox can write, and the leftovers. Requirement 41 sets their order and the test rule. Requirements 42 to 46 came out of a fourth review (the owner's items 1 to 5): one install path and one table per root script, a daily cap that counts a run when either of its records exists, owner commands that run as written on the sealed server, a server README that matches the sealed server, and proof and test leftovers. Requirement 47 sets their order, the test rule and the Linux checkpoint. Requirements 48 to 53 hold a fourth wave (shared doc rules, the End_Line in the cap, PATH in the root scripts, the settings proof and the README texts). Requirements 54 to 57 hold a fifth wave: doc rules that are general in place of fixed windows and fixed lists (54), a gate in `uninstall.sh` (55), the wording of the three doc files (56), and the order of the wave with its checkpoint (57). Requirements 58 and 59 hold a sixth wave: four text fixes in `ops/README.md` with their tests (58), and the order of the wave with its checkpoint (59). Where a fix changes text written earlier in this design, the earlier text is edited in place and says which fix governs.

### Order of the work (Requirements 18 and 32)

The work runs in waves, and each wave depends only on earlier ones.

1. Everything that needs no new package export: the lease, the run end record, bounded reads, the dashboard flag view, the differs label, staging and ACL cleanup, minimal context, the token owner check, the skill step and the test helpers.
2. The documentation (Requirement 14).
   - **Checkpoint 1.** Full test run of waves 1 and 2. This is the current checkpoint.
3. The fix wave (Requirements 19 to 31, fixes A to M). It runs right after Checkpoint 1 and before the vendor STOP. It needs no package export and no tarball, so it can finish before the owner supplies anything. Each fix is its own task, and the test of that fix is written before the code of that fix. Each test fails on the code as it stands today. The order inside the wave follows what each fix needs from the others:
   1. Fix A (FakeCron signatures and `ensure_job` split), because later Gateway tests run against the fake.
   2. Fix L (process-test timeouts), so the new subprocess tests do not hit the 5-second default.
   3. Fix B (flag change rule) and fix C (daily cap module).
   4. Fix F (checked lease removal and `run_round` outcomes), then fix K (lease test runs a copy).
   5. Fix G (Link_Free_Reader), then fix D (RunList), which reads what the reader returns.
   6. Fix E (line-start staging and dropped bytes), fix I (root-writable check), fix J (ACL strip keeps the mode).
   7. Fix H (no git in `onboard.sh`) and fix M (leftovers), last, because fix M scans for names that earlier fixes stop using.
   - **Checkpoint 2.** Full test run of waves 1 to 3, and a clean scan by the leftover and timeout tests. No vendor work starts before it passes.
4. The second fix wave (Requirements 33 to 41, the eight items of the owner's third review, task 14 with sub-tasks 14.1 to 14.10). It runs right after Checkpoint 2 and before the vendor STOP, and it needs no package export and no tarball. Owner item 6 (the lease text of this design) is not a task: it was applied to this file directly (see Requirement 38). The ten tasks run in three groups, and no two tasks of one group write the same file:
   1. Group A (wave 13, in parallel): the install gates (14.1, item 1), the run end only for a started run (14.2, item 3), the F1 lease test (14.3, item 5), the RunList test (14.4, item 5), the link-swap test (14.5, item 5) and the Onboard_Script tool paths (14.6, item 7).
   2. Group B (wave 14, in parallel): the one daily-cap function (14.7, item 4), which needs 14.2 and 14.6 because they write `autofix.py` and the Property 47 test file, and the root copies through the gates (14.8, item 2), which reuses the gate text of 14.1.
   3. Group C (wave 15, in parallel): the hash rule (14.9, item 8), which needs 14.7 for `autofix.py`, and the docs (14.10, items 7 and 8), which needs 14.8 and 14.6 for the README files and the start command.
   - **Checkpoint 3** (task 15, wave 16). Full test run, and a list of every test of this wave that is skipped on Windows, so the owner can run it on Linux. No vendor work starts before it passes.
   - Every fix task of this wave writes its tests first, runs them on the code as it stands, and records the failing line in its own task before any code edit (Requirement 41). A test that fails only because a name, a signature, a test seam or a reply code is new does not count. Where a fix is already in place (owner item 5), the failing proof is made with a temporary mutated copy of the code in a temporary folder outside the repository, and no repository code is edited.
   - This wave replaces nothing earlier except where a requirement says so: Requirement 27 criteria 2 and 5 for `install.sh` (Requirement 33), the condition on Requirement 5 criteria 1 and 3 (Requirement 35), Requirement 21 criteria 7 and 8 (Requirement 36), the command words in Requirements 4.14, 11.4 and 21.1 (Requirement 39), and Requirement 20 criteria 1 to 3 for a record with a non-string hash (Requirement 40).
5. The third fix wave (Requirements 42 to 47, the five items of the owner's fourth review, task 16 with sub-tasks 16.1 to 16.10). It runs right after Checkpoint 3 and before the vendor STOP, and it needs no package export and no tarball. The tasks run in three groups and then a checkpoint, and no two tasks of one wave write the same file:
   1. Group A (wave 17, in parallel): the Root_Table and root variables of `install.sh` with the shared test helper (16.1, item 1), the cap counted over the union of two records (16.2, item 2), the owner commands and install path in `README.md` (16.3, items 1 and 3), the same in `ops/README.md` (16.4, items 1 to 3) and the confirmation of the task 14.4 failing line (16.5, item 5).
   2. Group B (wave 18, in parallel): the Root_Table of `root-copy.sh`, which needs the helper and the gate text of 16.1 (16.6, item 1), `ops/server/README.md` with section c as sealed, which needs 16.4 so that the existing `tests/ops.readme.test.ts` keeps passing (16.7, items 1, 3 and 4), and the independent oracle of the p20 test, which needs 16.2 for `autofix.py` (16.8, item 5).
   3. Group C (wave 19): the property-test timeouts and the scan that enforces them (16.9, item 5). It runs alone and after every task that writes a test file, because the search can find a property test in any file.
   - **Checkpoint 4** (task 16.10, wave 20). `npm test`, `npm run test:py`, `npm run build`, the list of tests of this wave that are skipped on Windows, and the run of those files on WSL Ubuntu (component 38). The fourth and fifth fix waves follow it, and the checkpoint of the sixth (task 16.25) is the gate for vendor work.
   - Every fix task of this wave writes its tests first, runs them on the code as it stands, and records the failing line before any code edit (Requirement 47). A test that fails only because a name, a signature or a test seam is new does not count, and the oracle of a test is never the function under test. Where a fix is already in place (the task 14.4 line, the p20 test), the failing proof is made with a temporary mutated copy outside the repository.
   - This wave replaces nothing earlier except where a requirement says so: the gate list structure of Requirements 33 and 34 (Requirement 42), Requirement 36 criterion 2 (Requirement 43), every statement that the Sandbox can write `/home/ubuntu` (Requirement 45), Requirement 39 criterion 7, completed by Requirement 44, and Requirement 30, extended by Requirement 46.
6. The fourth fix wave (Requirements 48 to 53, tasks 16.11 to 16.17). It runs right after Checkpoint 4 and before the vendor STOP, and it needs no package export and no tarball. The tasks run in three waves, and no two tasks of one wave write the same file:
   1. Wave 21 (in parallel): the shared doc rules and their fixtures (16.11, component 39), the End_Line counted toward the daily cap (16.12, component 40) and PATH set and exported in the three root scripts with the exact refusal messages (16.13, component 41).
   2. Wave 22 (in parallel, each after 16.11): `ops/server/README.md` with the settings and the proof (16.14, component 42), `ops/README.md` with the PR tool install (16.15, component 43) and `README.md` with the onboard comment (16.16, component 43).
   3. Wave 23: **Checkpoint 5** (task 16.17). `npm test`, `npm run test:py`, `npm run build`, the list of tests of this wave that are skipped on Windows, and the run of those files on WSL Ubuntu in `~/k17f` (component 44). The fifth fix wave follows it.
   - Every fix task of this wave follows the test rule of Requirement 47: tests first, a recorded failing line, and an oracle that is never the function under test.
7. The fifth fix wave (Requirements 54 to 57, tasks 16.18 to 16.23). It runs right after Checkpoint 5 and before the vendor STOP, and it needs no package export and no tarball. The tasks run in three waves, and no two tasks of one wave write the same file:
   1. Wave 24 (in parallel): the general doc rules (16.18, component 45) and the gate of `uninstall.sh` (16.19, component 46).
   2. Wave 25 (in parallel, each after 16.18): `ops/server/README.md` (16.20), `ops/README.md` (16.21) and `README.md` with the onboard comments (16.22), all component 47.
   3. Wave 26: **Checkpoint 6** (task 16.23, component 48). `npm test`, `npm run test:py`, `npm run build`, the list of tests of this wave that are skipped on Windows, and the run of those files on WSL Ubuntu in `~/k17g`. It no longer gates vendor work (Requirement 59).
   - Every fix task of this wave follows the test rule of Requirement 47: tests first, a recorded failing line, and an oracle that is never the function under test.
8. The sixth fix wave (Requirements 58 and 59, tasks 16.24 and 16.25). It runs right after Checkpoint 6 and before the vendor STOP, and it needs no package export and no tarball. The tasks run in two waves:
   1. Wave 27: the four text fixes of `ops/README.md` and their tests (16.24, component 49).
   2. Wave 28: **Checkpoint 7** (task 16.25, component 50). `npm test`, `npm run test:py` and `npm run build` on Windows, and `tests/ops.readme.test.ts` and `tests/docRules.test.ts` on WSL Ubuntu in `~/k17h`. No vendor work starts before it passes.
   - Task 16.24 follows the test rule of Requirement 47: tests first, a recorded failing line, and an oracle that is never the function under test.
9. The vendor hand-off (Requirement 1), then everything that uses `FINGERPRINT_SCHEME`, `fieldFingerprint` or `countDrops` (Requirements 2 and 3). This wave runs after Checkpoint 7 and before the version bump. The old tasks 14 to 17 became tasks 16 to 19 with the second fix wave, and are now tasks 17 to 20 with the third. Their waves move up by three with the fourth, by three again with the fifth and by two with the sixth.
10. The version bump (Requirement 15), then the final verification, as the last waves.

The vendor task is marked: **STOP: ask the owner for the tarball and its SHA-256 before starting.** The agent does not begin it, and changes no file, until the owner has supplied both. No placeholder, dummy or guessed hash is ever written to `scripts/vendor.json`, `package.json` or `package-lock.json`, and no step in this design allows one.

### Decisions on the two open points

**(a) ACL cleanup without acting by name (Requirement 10.5, C46).** `install.sh` will not call `setfacl` on a path. It will call a new root-owned Python helper, `ops/census-push/strip-acl.py`, installed to `/opt/aavi-census/strip-acl.py` and run with `python3 -I`. The helper uses the same no-follow walk as the Staging_Script. For each folder and file that `grant-read.sh` ever touched, it opens a handle with `O_NOFOLLOW` (plus `O_DIRECTORY` for folders, `O_NONBLOCK` for files), checks `fstat`, then reads the ACL extended attribute through the handle with `os.getxattr(fd, ...)`. It deletes only the entries for the `aavi-census` user and group, and writes the rest back with `os.setxattr(fd, ...)` or `os.removexattr(fd, ...)`. Python's standard library has no ACL call, but it does accept a file descriptor for the xattr functions on Linux, which is what makes this work. `setfacl` and `chacl` take paths, so they cannot meet C46.

Alternative considered: `setfacl` on `/proc/self/fd/N`. It works on Linux but re-resolves a path string and reads less clearly. A shell loop with `stat` checks, as `grant-read.sh` does today, still has a time-of-check gap. The helper wins on correctness and testability.

**(b) Owner proof for item 10 (Requirement 11.7).** Code cannot start a real FIX run in a test, so the proof is a documented manual step. `ops/README.md` gets a section "Prove a fix run reads the skill" with the exact steps and the expected result. A test checks that the section exists and names the steps. No code path tries to fake the proof.

### Research notes

- Crew job settings: `minimal_context` is a Crew job field and `--minimal-context` is the matching flag of the Onboard_Script call. Both come from the requirements. Crew 0.13.1 is the first version that has them.
- `list_jobs` in Crew returns only the jobs the calling App created, and `last_status` is `None` while a run is in progress. This is why a lease file, and not a job-list check, is the one source of truth for "an agent may be running" (Requirement 4), and why the end of a run is detected by `last_status` becoming set (Requirement 5).
- Python `os.getxattr`, `os.setxattr` and `os.removexattr` accept a file descriptor on Linux. The POSIX ACL xattrs are `system.posix_acl_access` and `system.posix_acl_default`. Their binary format is a 4-byte version (value 2, little-endian) followed by 8-byte entries: a 2-byte tag, a 2-byte permission and a 4-byte id. See the Linux `posix_acl_xattr` format.
- `O_NOFOLLOW` only guards the last component of a path. Walking from `/` one component at a time with `dir_fd` guards every component.

## Architecture

```mermaid
flowchart LR
  subgraph Sandbox["Crew Sandbox (home is read-only, data/ is an exception)"]
    CJ[Census_Job<br/>dist/census.mjs]
    AG[Agents]
  end
  subgraph Gateway["Gateway (outside Sandbox)"]
    RT[routes.py]
    AF[autofix.py]
    SF[safefile.py]
  end
  subgraph Root["Root on the server"]
    ST[stage-census.py<br/>ExecStartPre=+]
    IN[install.sh + strip-acl.py]
    OB[onboard.sh]
  end
  PU[Census_Push<br/>user aavi-census]
  DB[(Store)]
  UI[Dashboard FlagList]
  CJ -->|census.jsonl, fields.jsonl, flags.json| DATA[(data/)]
  AG --> DATA
  DATA -->|Safe_Read, bounded| RT
  DATA -->|Safe_Read, bounded| AF
  DATA -->|no-follow walk, copy| ST
  ST --> STG[(Staging_Folder<br/>root:aavi-census 0750)]
  STG -->|read, owner uid 0| PU --> DB
  AF -->|write, end line, remove| LS[(State_Folder<br/>agent.lease, onboard-runs.jsonl)]
  OB -->|write lease| LS
  RT --> UI
```

The lease and run flow:

```mermaid
sequenceDiagram
  participant G as Gateway round
  participant L as agent.lease
  participant C as Crew cron
  participant R as onboard-runs.jsonl
  G->>L: read (Safe_Read). Held?
  alt held and unexpired
    G-->>G: log one word, no run
  else expired
    G->>L: checked removal: rename, read, delete only if same by, key, startedAt and expired
    G->>L: write temp O_EXCL|O_NOFOLLOW, os.link(temp, lease), unlink temp (by=app)
    alt link fails with EEXIST
      G-->>G: LeaseHeld, no run
    else linked
      G->>C: run Fix_Job
    end
  else absent
    G->>L: write temp O_EXCL|O_NOFOLLOW, os.link(temp, lease), unlink temp (by=app)
    G->>C: run Fix_Job
  end
  loop each later round
    G->>C: list_jobs
    alt last_run_ts later than startedAt and last_status set
      G->>R: append End_Line (no-follow)
      G->>L: remove (only if by=app and startedAt is the one written)
    else status None
      G-->>G: leave everything
    end
  end
```

The fingerprint decision in the Census_Job:

```mermaid
flowchart TD
  A[new field list + hash] --> B{Baseline exists?}
  B -- no --> W[append line]
  B -- yes --> C{baseline scheme == current?}
  C -- yes --> D{hash equal?}
  D -- yes --> W
  D -- no --> F[diffFields, flag if any list not empty]
  C -- no --> E{Common_Part equal?}
  E -- yes --> W
  E -- no --> F
  F --> S[save Field_Flag, then append line]
```

### Design decisions and reasons

- **One safe-read module on the Python side.** `backend/safefile.py` already has `safe_read`, `safe_read_tail`, `safe_write` and `safe_append`. Requirements 6 and 12 reuse it. `routes.py` and `autofix.py` stop having their own readers and call it through `asyncio.to_thread`.
- **Lease in the State_Folder, not `data/`.** The Sandbox cannot write the State_Folder, so an agent cannot forge or delete a lease. The Gateway and the Onboard_Script both write it, which is the only way the App can see sessions it did not start.
- **Gateway records the end of a run.** Today the skill records it, and an agent may skip it. The Gateway watches `last_status` and records the end whether or not the skill did.
- **Stage, do not grant.** Copying two files into a root-owned folder removes the need for any access to `ubuntu`'s tree by the push user. The push unit gets `ProtectHome=yes`.
- **Package decides drops and fingerprints.** The local `countDrop` in `src/flags.ts` is deleted. The package supplies `countDrops`, `fieldFingerprint` and `FINGERPRINT_SCHEME`.

## Components and Interfaces

### 1. Vendor hand-off (Requirement 1)

Files: `scripts/vendor.json`, `scripts/verify-vendor.mjs`, `scripts/build.mjs`, `package.json`, `package-lock.json`.

`verify-vendor.mjs` already checks a hash. It changes to:

```ts
type VendorFailure = 'hash' | 'export';
// Returns normally on success. Throws an Error whose message is exactly a VendorFailure.
function verifyVendor(tarballPath: string, expectedSha256: string): Promise<void>;
```

**STOP: ask the owner for the tarball and its SHA-256 before starting.** The task changes no file until both are supplied. The owner is the only source of the tarball and the hash. No placeholder, dummy or guessed value is ever written to `scripts/vendor.json`, `package.json` or `package-lock.json`, and no script, test, document or task text allows one. A test checks that no placeholder hash appears in those three files.

Order: read the tarball, compute SHA-256, compare to the value the owner supplied, which is then recorded in `vendor.json`. On mismatch, fail with `hash` and write nothing. Then load the package from the tarball in a temp folder and check `typeof fieldFingerprint === 'function'`, `typeof FINGERPRINT_SCHEME === 'string'` and `typeof countDrops === 'function'`. On a miss, fail with `export`. Only after both checks does the build change `package.json`, `package-lock.json` and the `dist/` files. The tarball name becomes `vendor/aavi-sources-0.12.0.tgz`. The build never clones or packs anything. This task sits in the third wave (see "Order of the work"). The bundle step keeps `build-options.mjs` rules so that `dist/census.mjs` imports only Node built-ins.

### 2. Field scheme and diff (Requirement 2)

File: `src/fields.ts`, `src/run.ts`, `src/flags.ts`.

```ts
// The package's own coded value, { code: string; label: string }. Its index.d.ts does not export the name,
// so it is taken from the exported FieldInfo type.
type CodedValue = NonNullable<FieldInfo['codes']>[number];
export interface Field { name: string; type: string; codes?: ReadonlyArray<CodedValue> }
// A field read back from the Fields_File. A line written by 0.11 holds its coded values as plain strings.
export interface StoredField { name: string; type: string; codes?: ReadonlyArray<string | CodedValue> }
export interface CommonField { name: string; type: string; codes?: ReadonlyArray<string> }
export interface FieldDiff { added: string[]; removed: string[]; changedTypes: string[]; changedCodes: string[] }
export interface FieldLine { source: string; takenAt: string; fields: ReadonlyArray<Field>; hash: string }
export interface Baseline { fields: ReadonlyArray<StoredField>; hash: string }

export function diffFields(oldFields: ReadonlyArray<StoredField>, newFields: ReadonlyArray<StoredField>): FieldDiff;
export function isEmptyDiff(d: FieldDiff): boolean;
export function schemeOf(line: { fields: ReadonlyArray<StoredField> }): string; // any plain string code -> 'fields-v1', else FINGERPRINT_SCHEME
export function commonPart(a: ReadonlyArray<StoredField>, b: ReadonlyArray<StoredField>): [CommonField[], CommonField[]];
export function decideField(baseline: Baseline | null, next: FieldLine, currentScheme: string):
  { kind: 'append' } | { kind: 'flag'; diff: FieldDiff };
```

A fields line keeps exactly the four keys that the package's `parseFieldsLine` accepts: `source`, `takenAt`, `fields` and `hash`. Nothing records the scheme. `schemeOf` reads it from the line: a line with any coded value written as a plain string was written by 0.11 under `fields-v1`, and any other line is read as the current `FINGERPRINT_SCHEME`. A line with no coded values hashes the same under both schemes, so reading it as the current one compares the right hash.

`commonPart` keeps the name and the type of every field, and each field's coded values reduced to the code alone, sorted and without repeats. Labels are left out, because a `fields-v1` line has none. This is the Common_Part of the glossary. Two Common_Parts are equal when they hold the same names with the same types and the same code sets. `decideField` is pure, so it is easy to test.

`changedCodes` names the fields, present in both lists with the same type, whose coded-value sets differ, compared as sets so order and repeats do not matter. A field with coded values on one side and none on the other also counts. When both sides hold code and label pairs, code and label are compared together, so a relabel counts. When either side holds plain strings, the codes are compared alone. A name is in at most one of the four lists.

`decideField` follows the flowchart. No Baseline gives `append`. When `schemeOf(baseline)` equals the current scheme, equal hashes give `append` and different hashes give the `diffFields` result of the two lines. Otherwise equal Common_Parts give `append`, and different ones give the `diffFields` result of the two Common_Parts. It returns `flag` only when that result names at least one field, and `append` when all four lists are empty, so a flag with four empty lists is never written.

`FlagRecord` gains `changedCodes: string[]` and loses nothing. `readFlags` accepts a record with no `changedCodes` (written by 0.5.0) and treats it as `[]`. `choose_key` in `autofix.py` skips a Field_Flag only under the rule of component 16 (fix B): a record is empty only when it has a `changedCodes` list and all four lists are empty. Requirement 20 replaces the plain "four lists empty" rule that was written here first.

Writing order stays: save the Field_Flag first, then append the baseline line. If the flag save fails, the Fields_File is not touched and the run exits with code 1.

The Census_Push and old lines: the 0.12.0 `parseFieldsLine` refuses a `fields-v1` line whose coded values are plain strings, as `bad-shape`, and that is left as it is. Those days are already in the Store, the push only counts the refusal, and the lines leave the read window.

### 3. Count-drop through the package (Requirement 3)

File: `src/flags.ts`, `src/census.ts`, `src/run.ts`.

The function `countDrop` and `fellSharply` are deleted. The census imports `countDrops` from `@aavi/sources`.

```ts
// The stored record. It is built only from the entries that countDrops returns.
export interface CountDropRecord {
  kind: 'count-drop';
  since: string;
  drops: Array<{ count: 'lead' | 'unknown'; before: number; after: number; beforeDay: string; afterDay: string }>;
}
// `entries` is the countDrops output for the days of one source. Its real type is the package's
// (see "countDrops contract"); this wrapper is written against that type once it is read.
export function toCountDropRecord(source: string, entries: ReadonlyArray<CountDropsEntry>): CountDropRecord | null;
```

The wrapper copies, for each count that an entry says fell, the count name, the base value, the new value, the base day and the day of the entry. It returns `null` when there are no entries. The App adds no package version comparison and no threshold of its own, because `countDrops` takes its base from the nearest earlier ok day of the same package version. A count-drop flag starts no agent: `choose_key` already skips records with `kind`.

#### countDrops contract

This section is a contract written from the aavi spec that builds the package. It is not a signature. The vendor task (Requirement 1) reads the real signature from the `.d.ts` file inside the tarball, and records it in the box below before any census code is written against it.

Contract: `countDrops(days)` lists each day on which the lead count or the unknown count, each judged on its own, fell by more than 10 percent from the nearest earlier ok day of the same package version. For each listed day it says which counts fell, with the base value, the new value and the base day.

The Crew flag record is built only from that output. Two rules follow.

- If the export does not say which count fell, the work stops and the fault is reported to the owner. The Census_Job raises no Count_Drop_Flag by any other means.
- The rule is never recomputed locally, not even as a fallback. No threshold, no base-day search and no version comparison exist in `src/`.

Recorded signature, copied from `package/dist/src/countDrops.d.ts` inside `vendor/aavi-sources-0.12.0.tgz` (SHA-256 `4ec448581818623d95ddee2d95434de7574f40b65026f7cc89c56180e116a151`), with no edit:

```ts
export interface CountDayInput {
    day: string;
    status: string;
    version: string;
    counts: {
        lead: number;
        unknown: number;
    } | null;
}
export interface CountFall {
    count: 'lead' | 'unknown';
    before: number;
    after: number;
}
export interface CountDrop {
    day: string;
    baseDay: string;
    fell: CountFall[];
}
export declare function countDrops(days: readonly CountDayInput[]): CountDrop[];
```

The package's `index.d.ts` exports `countDrops` and the types `CountDrop`, `CountFall` and `CountDayInput`. The declaration says which count fell: each `CountDrop` lists its fallen counts in `fell`, each with the count name, the base value (`before`) and the new value (`after`), and the entry carries the base day (`baseDay`) and the day of the new value (`day`). `CountDropsEntry` in this design is the package's `CountDrop`, and the day argument is `CountDayInput`. The same `index.d.ts` also declares `fieldFingerprint(fields: readonly FieldInfo[]): string` and `FINGERPRINT_SCHEME = "fields-v2"`.

### 4. Lease (Requirements 4, 5)

New Python module `backend/lease.py` (used by `autofix.py`) and a matching shell function in `scripts/onboard.sh`.

```python
LEASE_TERM = 3900   # seconds
LEASE_NAME = "agent.lease"

class LeaseHeld(Exception): ...           # message is the fixed word "held"

def read_lease(state_dir) -> dict | None:           # None when absent
    # Safe_Read with owner = current user. Raises LeaseHeld for link, non-regular,
    # unparsable, wrong-shape content.
def is_expired(lease, now) -> bool
def write_lease(state_dir, kind, key, now, by) -> None:
    # raises LeaseHeld if an unexpired or unreadable lease exists
    # 1. temp file in state_dir: O_CREAT|O_EXCL|O_NOFOLLOW, write JSON, fsync
    # 2. if an expired lease exists: clear it with the checked removal below, with the by, key and
    #    startedAt of the expired record and expired_at set to now. Any other record is linked back
    #    unchanged, and step 3 then fails with EEXIST, which means LeaseHeld
    # 3. os.link(temp, lease). EEXIST means LeaseHeld and nothing is overwritten
    # 4. unlink temp (also on failure)
def remove_lease(state_dir, expect) -> bool:
    # checked removal, see component 20 (fix F). expect is a dict with the by, key and startedAt
    # the caller believes are there, plus expired_at (a datetime) for an expiry clear, in which
    # case the record must also be past its expiresAt at that time.
    # True when it removed the lease, False when it removed nothing.
def main(argv) -> int:                              # script forms: lease.py write <kind> <key> <by>
                                                    #               lease.py remove <by> <key> <startedAt>
    # write prints only the fixed word "held" on refusal; exit 1.
    # remove prints nothing; exit 0 when it removed the lease, 1 when it removed nothing.
```

Lease JSON: `{"kind":"fix"|"onboard","key":"<source key>","startedAt":"<ISO UTC>","expiresAt":"<ISO UTC>","by":"app"|"script"}`. `expiresAt` is `startedAt` plus 3,900 seconds.

A lease that is a link, is not a regular file, or does not parse counts as held. Only the owner removes it, so a held lease with a bad shape stays until the owner acts. This is a fail-closed rule.

**Why `os.link` and never `rename`.** `rename(temp, lease)` replaces a live lease, so two starters would both succeed. `os.link(temp, lease)` fails with `EEXIST` when the lease exists, which is an atomic "create only if absent". The temp file is unlinked afterwards in every case, so the State_Folder keeps no leftovers.

**Expired lease.** An expired lease is cleared with the checked removal of component 20 (Requirement 24). The helper renames the lease to a unique name in the State_Folder, reads that file with Safe_Read, and deletes it only when `by`, `key` and `startedAt` equal the expired record it first read and the record is past its `expiresAt`. Any other record is linked back with `os.link`, and on `EEXIST` the live lease that is there stays. The helper then links its own lease as above, so a starter that removed nothing still loses at the `link` step with LeaseHeld. No step names the lease path again after it has looked at it, so a lease that another starter links in between is never the file that gets deleted.

**Accepted residual risk.** Two starters that find the same expired lease within the same instant. With the checked removal only one of them removes the expired record, and the other links back what it renamed. The window that remains is the one named in component 20: a starter that links a new lease in the instant between a remover's rename and its link back wins the path, and the remover's record is dropped. All three removers share it: the App, the Onboard_Script and the expiry clear. A start from Crew's Run button writes no lease and is a second named risk. Every other race between starters is closed. `ops/README.md` states these risks (Requirements 4.16 and 24.9).

**Who removes a lease.** The Gateway removes a lease only when `by` is `app` and `startedAt` equals the value it wrote. The Onboard_Script never removes a lease it did not write. Every removal, including the clearing of an expired lease above, goes through the checked `remove_lease` of component 20.

`autofix.py` changes:

- `_any_running` and `fix.lock` handling go away. `state.lock_held` and `_startup_lock` are removed or reduced to the lease check. `run_round` calls `write_lease(..., by="app")` before it starts the run and aborts the run if that raises.
- `run_round` first calls `_finish_if_ended(ctx)`: if the lease has `by == "app"`, the Fix_Job has `last_run_ts` later than `startedAt` (both parsed to instants) and `last_status` is not `None`, it appends an End_Line with `safe_append` and then calls `remove_lease(state_dir, {"by": "app", "key": key, "startedAt": startedAt})`, which removes the lease only when the renamed record has that `by`, `key` and `startedAt`. Fix wave 2 adds one more condition before the append (component 30, Requirement 35): a Run_Start_Record must show that the App started the run for that `startedAt`. If the append fails, it keeps the lease and logs one word.
- `on_startup` calls `_finish_if_ended` once.

End_Line: `{"at": now, "key": key, "kind": "fix-end", "status": last_status, "startedAt": lease.startedAt}`. The Cap_Decision (component 31) counts no line with `kind == "fix-end"` toward the runs of the day.

`routes.py` `get_runs` reads End_Lines through `safe_read_tail` on the Run_Counter and returns them together with the `data/agent-runs/` records.

`scripts/onboard.sh` gets a `write_lease` shell function. The shell cannot do `O_EXCL|O_NOFOLLOW` or `os.link` itself, so the function calls the same helper the Gateway uses, by its full path:

```sh
python3 -I /home/ubuntu/.kiro/crew/apps/aavi-watch/backend/lease.py write <kind> <key> script
```

The form `python3 -I -m backend.lease` cannot work. On Python 3.12, `-I` drops the current folder from `sys.path`, so `backend` is not found. `backend/lease.py` therefore imports the standard library only and runs as a script, with no import from the rest of `backend`. A non-zero exit with the word `held` makes the script stop before it creates the job. The script never removes a lease it did not write.

### 5. Bounded reads in the Gateway (Requirement 6)

Files: `backend/routes.py`, `backend/autofix.py`, `backend/safefile.py`.

```python
MAX_JSON_BYTES = 1_048_576

async def _read_json_file_async(ctx, path):
    return await asyncio.to_thread(_read_json_file, ctx, path)
```

`_read_json_file` uses `safe_read(path, owner_uid, MAX_JSON_BYTES)`. `safe_read` already reads at most `max_bytes + 1` and raises `Refused` above the cap. Census and fields reads use `safe_read_tail`. All callers in `routes.py` and the `flags.json` reads in `autofix.py` go through the async wrapper.

Refusals map to one fixed body (`{"error": "unreadable"}`, status 503) with no path or content, and one Refusal_Word in the log. `/flags` and `/clear-flag` use the same body. `/clear-flag` returns before any write when the read is refused.

### 6. Dashboard flags (Requirement 7)

File: `ui/src/FlagList.tsx`, plus a pure helper `ui/src/flagView.ts` that holds the logic.

```ts
export type FlagView =
  | { kind: 'field'; key: string; since: string; lists: Array<{ label: string; names: string[] }> }
  | { kind: 'drop'; key: string; drops: Array<{ count: 'lead' | 'unknown'; before: number; after: number; beforeDay: string; afterDay: string }> }
  | { kind: 'unrecognized'; key: string };

export function toFlagView(key: string, record: unknown): FlagView;   // never throws
```

`FlagList` renders each view. The text for the third kind is `unrecognized flag`. Clear calls `onClear(key)` for all three. Rendering stays free of any logic that can throw, because `toFlagView` does all the type checks. The bundle `ui/dist/index.mjs` is rebuilt.

### 7. Differs label (Requirement 8)

File: `src/push/lines.ts`, `src/push/report.ts`, `src/push/push.ts`.

```ts
// Pure. Looks only at the parsed lines of the file.
export function laterOkDays(lines: ReadonlyArray<CensusLine>): Set<string>;   // set of "<source> <day>"
export function differsLine(source: string, day: string, laterOk: Set<string>): string;
```

`laterOkDays` returns the `source day` pairs where a failure line precedes a success line on the same source and day, in file order. `differsLine` appends ` later-ok` only when the pair is in the set. No SQL call and no value from the stored row is used. `ops/README.md` describes the label as a statement about the file's own lines.

### 8. Staging_Script (Requirements 9, 10)

New file `ops/census-push/stage-census.py`, installed to `/opt/aavi-census/stage-census.py`, run as `ExecStartPre=+/usr/bin/python3 -I /opt/aavi-census/stage-census.py --tree /home/ubuntu/.kiro/crew/apps/aavi-watch/data --owner-uid 1000 --staging /var/lib/aavi-census/staging --staging-uid 0 --group aavi-census`.

The staging owner uid comes from `argv` like every other setting. The unit passes `0`. Tests run the real script as a normal user and pass that user's own uid and gid as the source owner, `--staging-uid` and the group, because `fchown` to root fails for a normal user.

```python
REFUSAL_WORD = "refused"
MAX_COPY = 8_388_608

class Refused(Exception): ...
class Absent(Exception): ...

def walk(tree_path: str) -> int:
    # fd = open("/", O_RDONLY|O_DIRECTORY|O_NOFOLLOW)
    # for each component: open with dir_fd=fd, O_NOFOLLOW|O_DIRECTORY; close parent.
    # ENOENT -> Absent. ELOOP/ENOTDIR -> Refused.
def open_file(dirfd: int, name: str, owner_uid: int) -> int:
    # os.open(name, O_RDONLY|O_NOFOLLOW|O_NONBLOCK, dir_fd=dirfd)
    # fstat: S_ISREG, st_uid == owner_uid, st_nlink == 1, else Refused
def copy_tail(fd: int, staging_fd: int, name: str, uid: int, gid: int) -> None:
    # read last MAX_COPY bytes, write to a temp name in staging (O_EXCL|O_NOFOLLOW),
    # fchown(uid, gid) where uid is --staging-uid, fchmod(0o640),
    # rename(temp, name, src_dir_fd=..., dst_dir_fd=...)
def main(argv: list[str]) -> int
```

All opens use `dir_fd`. Nothing is read from the environment: `argv` only (`--tree`, `--owner-uid`, `--staging`, `--staging-uid`, `--group`). The script checks both files first and copies only if neither is refused, so a refusal copies nothing for that run. An absent walk component or file is skipped. A refusal prints `refused` and exits 1. Any other error prints `failed` and exits 1. No path, link target or content is ever printed.

`install.sh` creates `/var/lib/aavi-census` and `/var/lib/aavi-census/staging` (root, group `aavi-census`, 0750). The push unit becomes `--data /var/lib/aavi-census/staging --owner-uid 0` with `ProtectHome=yes`. The `grant-read.sh` file and its tests are deleted.

### 9. ACL cleanup and install checks (Requirement 10)

New file `ops/census-push/strip-acl.py`, run once by `install.sh` as `python3 -I /opt/aavi-census/strip-acl.py --uid-of aavi-census`. Name lookup uses `pwd.getpwnam` and `grp.getgrnam` for `aavi-census` (standard library, reads `/etc/passwd`, not the Source_Tree).

```python
ACL_ACCESS = "system.posix_acl_access"
ACL_DEFAULT = "system.posix_acl_default"
TAG_USER, TAG_GROUP, TAG_MASK = 0x02, 0x08, 0x10

def parse_acl(blob: bytes) -> list[tuple[int, int, int]]      # (tag, perm, id); ValueError on bad header
def build_acl(entries) -> bytes
def strip_entries(entries, uid, gid) -> list                  # drops USER uid and GROUP gid entries;
                                                              # drops MASK when no named entries remain
def strip_fd(fd) -> None                                      # getxattr / setxattr / removexattr on fd
def main(argv) -> int
```

It walks the same folder list as `grant-read.sh` did (`/home`, `/home/ubuntu`, `.kiro`, `crew`, `apps`, `aavi-watch`, `data`) and the two files, each by the no-follow walk, checks `fstat` owner in `{0, 1000}`, and strips on the handle. A missing object is skipped. A link or foreign owner prints `refused` and exits 1.

`install.sh` also:

- Checks that each file it installs, and every parent folder of its checkout up to `/`, is owned by root and not a link, with one short line and no path on failure.
- Removes `/opt/aavi-census/grant-read.sh`.
- Creates the Staging_Folder.

`uninstall.sh` calls `setfacl` on no path (the helper already removed the entries) and removes the Staging_Folder through the Root_Variable `state`, which it sets once at the top with the same value as `install.sh` (component 46 governs, Requirement 55).

### 10. Minimal context (Requirement 11)

File: `backend/autofix.py`, `scripts/onboard.sh`, `skills/onboard-city/SKILL.md`, `ops/README.md`.

- `ensure_job` creates the Fix_Job without `minimal_context`, because Crew 0.13.1's `add_job_async` does not take it, and then calls `update_job_async(job_id, minimal_context=True)`. An existing job gets the same update. Requirement 19 replaces the earlier "create with `minimal_context=True`" wording. See component 15.
- `_has_our_shape` and `_is_ours` require `_job_field(job, "minimal_context") is True`. A job without it is not ours and the round is skipped.
- `onboard.sh` passes `--minimal-context` on its `kirocrew cron add` call (about line 155). The real command is `kirocrew cron add`, not `crew cron create`.
- `onboard.sh` is an operator script that the owner runs by hand. It is not a scheduled job command, so the rule against `$(...)`, backticks, braces, loops and variables other than `$HOME` applies only to the command string that a Crew job runs. The script keeps its plain shell.
- Both messages begin with the Skill_Path and the instruction to read that file first, because a minimal turn gets no skill index. The FIX message carries the Skill_Path, the read-first instruction and the key, and no other text from a flag.
- A text test on `scripts/onboard.sh` checks that the `kirocrew cron add` call carries `--minimal-context` and that the ONBOARD message starts with the Skill_Path and the read-first instruction.
- `ops/README.md` gets the manual proof section (decision (b)).

### 11. Open-PR token owner (Requirement 12)

File: `backend/autofix.py`. `open_pr_check` reads `/run/aavi-bot/token` with `safe_read(path, owner_uid=0, MAX_TOKEN_BYTES)`. A `Refused` from a link, a non-regular file or a non-root owner is treated as a missing token. The token is never logged.

### 12. Skill fingerprint step (Requirement 13)

File: `skills/onboard-city/SKILL.md`. A new step sits after "finalize fields" and before "gate". It tells the agent to run `npm run fingerprint -- <key>` in the clone and put the printed 64-character value in `fieldsHash`.

### 13. Docs and version (Requirements 14, 15)

`README.md`, `ops/README.md`, `package.json`, `package-lock.json`, `app.json` change as the requirements list. `app.json` keeps `minKiroCrewVersion` at 0.13.1.

### 14. Test helpers (Requirement 16)

`backend/tests/autofix_fakes.py`: `FakeCron.list_jobs` returns only jobs created through the fake. `last_status` is `None` until the test calls `finish(job_id, status)`. New fixtures for a temp tree with links, hard links, FIFOs and big files live in `backend/tests/` and `test/helpers/`.

### 15. FakeCron matches Crew 0.13.1 (Requirement 19, fix A)

Files: `backend/autofix.py` (`ensure_job`), `backend/tests/autofix_fakes.py`.

`ensure_job` splits the setting in two calls. `add_job_async` in Crew 0.13.1 has a fixed parameter list and no `**kwargs`, so `minimal_context` cannot go in it. `update_job_async` takes `**kwargs` and accepts it.

```python
# Crew 0.13.1, copied into the fake exactly
async def add_job_async(self, name, message, *, every_secs=None, cron_expr=None, agent=None,
                        command=None, script=None, agent_sequence=None, env=None,
                        persistent_session=None, silent=None, enabled=True, timezone=None,
                        skip_dates=None, approval_mode=None, timeout_secs=None, timeout=None): ...
async def update_job_async(self, job_id, **kwargs): ...
async def run_job_async(self, job_id) -> bool: ...
async def set_enabled_async(self, job_id, enabled) -> bool: ...
async def remove_job_async(self, job_id) -> bool: ...
def list_jobs(self): ...                       # no parameters, only jobs this App created
```

The fake is a plain class with these real signatures and no `__getattr__`. A call with an unknown keyword raises `TypeError` from Python itself. A call to a method the fake does not define raises `AttributeError`. Default values of the optional parameters are not asserted. The fake's `last_status` stays `None` until `finish(job_id, status)` (Requirement 16).

`ensure_job` order on a fresh install: `add_job_async(name, message, ..., enabled=False)`, read the new job id, `update_job_async(job_id, minimal_context=True)`. On an existing job it calls only the update. If the update raises, `ensure_job` logs the one word `setup-failed`, as before.

Two guards keep the fake honest:

- A recording proxy around the fake binds every call to the declared signature with `inspect.signature(...).bind`. A mismatch fails the test, even for calls the fake would accept by accident.
- A scan test parses `backend/autofix.py` with `ast`, collects every attribute name called on `ctx.cron`, and checks that each is a method of `FakeCron`.

### 16. One rule for "this flag names a change" (Requirement 20, fix B)

Files: `backend/autofix.py`, `src/flags.ts`, `ui/src/flagView.ts`.

```python
def names_change(rec) -> bool:
    # rec is one stored flag value. Never raises.
    # count-drop record      -> False (it is not a field change, and starts no agent)
    # not a dict             -> False
    # oldHash or newHash is not a string -> False (malformed, never eligible; Requirement 40)
    # has a changedCodes list -> True when any of added, removed, changedTypes, changedCodes is non-empty
    # no changedCodes list    -> rec.get("oldHash") != rec.get("newHash")
```

The rule in words: a record whose `oldHash` or `newHash` is not a string is malformed and never eligible (Requirement 40). For a record whose two hashes are strings, a Field_Flag is empty only when it has a `changedCodes` list and all four lists are empty. A flag written by 0.5.0 has no `changedCodes`. For it the two hashes decide: different means a change, equal means no change. A record with no `changedCodes` and different hashes is eligible even when its other lists are empty, which is the case in the example below. Before this fix, `choose_key` treated "no `changedCodes`" as an empty list, so a real 0.5.0 change was skipped.

The same rule has one TypeScript twin, `flagNamesChange(record)`, used by the Census_Job where it reads an existing flag and by `toFlagView` (component 6) where it decides how to show a field flag. When a field flag names a change but all four lists are empty, the view shows the source, the day and the text `fields changed, no detail recorded`. The two twins are held together by one fixture file, `test/fixtures/flag-change-cases.json`, that both the vitest and the Python test read.

Example that must start a run (and fails on today's code):

```json
{"alpha":{"since":"2025-03-01T00:00:00Z","oldHash":"a","newHash":"b","added":[],"removed":[],"changedTypes":[]}}
```

with the sources `[alpha]`.

### 17. One daily-cap rule for the shell and the Gateway (Requirement 21, fix C)

Files: new `backend/dailycap.py`, `backend/autofix.py`, `scripts/onboard.sh`.

`dailycap.py` imports the standard library only and runs as a script, so one module holds the one rule for the cap. The rule itself, the Cap_Decision, is specified in component 31, which governs. This component keeps only the shell side: the file layout, the command form and the mapping of its answer.

The Gateway imports the Cap_Decision through the package (`from .dailycap import ...`). The module itself imports nothing from `backend`, so the script form works under `-I`.

`onboard.sh` replaces its own `grep` count with:

```sh
answer=$(python3 -I /home/ubuntu/.kiro/crew/apps/aavi-watch/backend/dailycap.py check)
```

This is an operator script, not a Crew job command (see Requirement 11 notes), so command substitution is allowed here. The script maps the answer: `limit` prints `daily-limit` and exits 1. `ok` goes on. Any other output, an empty output or a non-zero exit prints `cap-unknown`, exits 1 and starts no run. The script has no `grep` or `wc` over the Run_Counter.

The ledger `{app start, app end, owner start}` counts as 2 of 3, so the owner may run. Before this fix the script counted every line and got 3 of 3.

### 18. RunList shows an End_Line as the end of a run (Requirement 22, fix D)

Files: `ui/src/RunList.tsx`, new pure helper `ui/src/runView.ts`, `ui/dist/index.mjs`.

```ts
export type RunView =
  | { kind: 'end'; key: string; runKind: string; endedAt: string }     // an End_Line
  | { kind: 'pr'; /* the fields RunList already shows for a pull-request record */ }
  | { kind: 'other'; key: string | null };                              // any other shape

export function toRunView(record: unknown): RunView;                    // never throws
```

`toRunView` classifies by the record's own fields. A record is `end` when it is an object with `kind` equal to `fix-end`, a string `key` and a string `at`. It is `pr` when it has the pull-request shape the list shows today. Anything else is `other`, shown as `run record` with the key if it has a string key. Each branch is named by its shape, so an End_Line can no longer fall into the pull-request branch and print `unknown request` or `failed`.

The `end` view shows `Run ended`, the key, the `kind` word and the end time. It never renders `status`. The reason is Crew 0.13.1: it keeps no status per run. When a run is cancelled or interrupted, Crew moves `last_run_ts` to the start of that run and restores the `last_status` of the previous run. The `status` in an End_Line can therefore be the previous run's value. The outcome of a fix run is its pull request.

`README.md` and `ops/README.md` each carry one sentence that says this: "The status in an End_Line can be the previous run's value, and the outcome of a fix run is its pull request."

### 19. Staging starts on a line and reports what it dropped (Requirement 23, fix E)

Files: `ops/census-push/stage-census.py`, `src/push/` (reader and report), `ops/README.md`.

`copy_tail` changes from "last N bytes" to "last N bytes, starting at a line". With `MAX_COPY` as the cap and `size` from `fstat`:

1. If `size <= MAX_COPY`, copy the whole file. Dropped is 0.
2. Otherwise `cut = size - MAX_COPY`. Read the window `[cut - 1, size)`, one byte more than the cap.
3. If the first byte of the window is `\n`, the cut falls exactly at the start of a line. Start at `cut`.
4. Otherwise find the first `\n` in the window after its first byte, at file offset `p`. Start at `p + 1`. If there is no newline, stage an empty file.
5. `dropped = start` (or `size` when the staged file is empty). The staged bytes are `source[start:]`.

The same function handles `census.jsonl` and `fields.jsonl`. The cap becomes the argument `--max-copy`, default 8,388,608, so tests can use a small value. It comes from `argv` like every other setting.

**Mechanism for passing the dropped count (chosen in Requirement 23.5).** After both files are staged, the script writes a third file in the Staging_Folder, `dropped.json`, through the same temp file and rename as the data files, owner `--staging-uid`, the staging group, mode 0640. It holds a count only, no path:

```json
{"census": 611576, "fields": 0}
```

The script rewrites it on every successful run, so a stale count cannot outlive the files it describes. A refused run copies nothing and leaves the previous three files as they were.

The push reads `dropped.json` with the same checks as the staged files (regular file, no link, size cap, owner root, no-follow, non-blocking). An absent file means 0. A file that fails a check or does not parse is treated as 0 and the push logs the one word `dropped-unreadable`. It never stops the push. When a count is above 0, the Summary_Line gains ` skipped <n>b` for each affected file in the form `skipped census 611576b`, written so the whole line stays within 200 characters (the existing limit logic drops the lowest-value text first, never the skipped figure).

On today's code the copy cuts mid-line, so the first staged line is a fragment, counted as a bad row, and nothing says bytes were dropped.

### 20. Checked removal of a lease (Requirement 24, fix F)

Files: `backend/lease.py`, `backend/autofix.py`, `scripts/onboard.sh`, `ops/README.md`.

A removal by `unlink` on the lease path can delete a lease that another starter linked a moment after the remover read it. The checked removal does not name the lease again after it has looked at it. It moves the lease to a name only this call knows, looks at that file, and decides.

```mermaid
flowchart TD
  A[rename lease to .lease.rm.pid.random, dir_fd = State_Folder] --> B{rename ok?}
  B -- ENOENT --> Z[removed nothing, return False]
  B -- yes --> C[Safe_Read the unique name]
  C --> D{expected record?}
  D -- yes --> E[unlink unique name, return True]
  D -- no, or unreadable --> F[os.link unique name back to lease path, no follow]
  F --> G{link ok?}
  G -- EEXIST --> H[a live lease is there: leave it]
  G -- ok --> I[lease restored unchanged]
  H --> J[unlink unique name, return False]
  I --> J
```

"Expected" means the same `by`, `key` and `startedAt` the caller named. For the expiry clear, the caller passes `expired_at` (the current time) as well, and the record must also be past its `expiresAt` at that time. The caller hands the expectation to `remove_lease(state_dir, expect)` as one dictionary with `by`, `key` and `startedAt`. Where the host has no `dir_fd` support, the same steps run on full paths. A link or non-regular file at the lease path is renamed like any other file, fails Safe_Read, and is linked back. Every name is relative to an open handle of the State_Folder.

Three removers use it: the Gateway when it frees its own lease (`by` equal to `app`, its own `startedAt`), the Onboard_Script through `lease.py remove <by> <key> <startedAt>`, and the expiry clear inside `write_lease`. None calls `unlink` on the lease path.

**Residual risks, named.**

1. The window between the rename and the link back. During it the lease path is absent. A starter that links a new lease in that instant wins the path. The remover's link back then fails with `EEXIST`, and the record it had renamed is dropped, although that record was not the one it meant to remove. The window opens only when the record at the path was not the expected one, so it needs two starters and a stale expectation. All three removers share it: the App's finish and free paths, the Onboard_Script's remove, and the expiry clear.
2. A start from Crew's Run button writes no lease. If the owner starts the Fix_Job or the onboarding job from the Run button, the Gateway and the script cannot see that session. `ops/README.md` tells the owner never to do that and to start runs through the script or the Gateway.

**`run_round` and the answer of `run_job_async`.** The lease is written first, then the run is started:

```python
try:
    started = await ctx.cron.run_job_async(job_id)
except BaseException:            # raised, or cancelled
    remove_lease(state_dir, expect_own)    # free the lease this call wrote
    raise
if started is False:
    log("busy")                  # Crew returns False when a run is already in flight
    return                       # the lease stays until it expires
```

On `False`, something is running that the App did not start, so freeing the lease would allow a second session. The lease expires after 3,900 seconds. On `True` the lease stays until `_finish_if_ended` sees the end (component 4).

### 21. Link_Free_Reader for every Sandbox-writable read (Requirement 25, fix G)

Files: `backend/safefile.py` (the reader), `backend/routes.py`, `backend/autofix.py`, `backend/state.py`.

The earlier bounded read opens a file by name. A link swapped into a folder above the file, for example `data/agent-runs` replaced by a link, is still followed. The Link_Free_Reader checks every part.

```python
class LinkFreeReader:
    def __init__(self, app_dir: str): ...
    def open_dir(self, *parts: str) -> int:
        # fd = open(app_dir, O_RDONLY|O_DIRECTORY)           # the install folder is trusted
        # for part in parts: fd2 = os.open(part, O_RDONLY|O_DIRECTORY|O_NOFOLLOW, dir_fd=fd); close fd
        # ELOOP or ENOTDIR -> Refused. ENOENT -> Absent.
    def list_names(self, dir_fd: int) -> list[str]:
        # os.listdir(dir_fd): lists through the open handle, never by path name
    def read_in(self, dir_fd: int, name: str, owner_uid: int, max_bytes: int) -> bytes:
        # os.open(name, O_RDONLY|O_NOFOLLOW|O_NONBLOCK, dir_fd=dir_fd); fstat: regular, owner, then bounded read
    def read_tail_in(self, dir_fd, name, owner_uid, max_bytes) -> bytes
    def write_in(self, dir_fd, name, data) -> None:
        # temp name with O_EXCL|O_NOFOLLOW, fsync, os.rename with src_dir_fd and dst_dir_fd
```

Calls run through `asyncio.to_thread`, as Requirement 6 requires. A `Refused` maps to the fixed refusal body and one Refusal_Word, as before. The Gateway has no `lstat` followed by an open of the same name for any of these paths.

**Inventory of Sandbox-writable reads in the Gateway.** Every row uses the Link_Free_Reader. The list comes from the paths the requirements name. The task that builds it confirms it with a search of `backend/` for `open(`, `os.open`, `os.listdir`, `os.scandir`, `Path(...).read`, `glob` and `json.load`, and adds any read that the search finds.

| Read | Where | Helper call |
| --- | --- | --- |
| `data/flags.json` read for `/flags` | `routes.py` | `open_dir("data")` then `read_in` |
| `data/flags.json` read and rewrite for `/clear-flag` | `routes.py` | `read_in`, then `write_in` |
| `data/flags.json` read for `choose_key` | `autofix.py` | `read_in` |
| `data/census.jsonl` for the census routes | `routes.py` | `read_tail_in` |
| `data/fields.jsonl` for the fields routes | `routes.py` | `read_tail_in` |
| `data/agent-runs` listing for `/runs` | `routes.py` | `open_dir("data", "agent-runs")`, `list_names` |
| each record under `data/agent-runs` | `routes.py` | `read_in` |
| any other `data/` read in `state.py` | `state.py` | `read_in` or `read_tail_in` |

The State_Folder is not Sandbox-writable. Its reads keep the existing `safe_read` and `safe_append`, as Requirements 4 and 5 describe, and are not in the table.

A scan test fails when a file in `backend/` (outside `safefile.py` and the tests) calls `open(`, `os.open`, `os.listdir`, `os.scandir` or `Path.read_*` on a path under the Data_Folder.

On today's code, `/runs` lists `data/agent-runs` by name. If that folder is a link, it returns records from wherever the link points.

### 22. No git outside the Sandbox (Requirement 26, fix H)

Files: `scripts/onboard.sh`, `ops/` scripts, the ONBOARD message.

A `git` command run by the owner, or by root, in a folder the agent can write runs that folder's hooks and config as the unsandboxed user. The fix removes every such call.

- `onboard.sh` loses its `git fetch` and every other `git` call. It no longer touches the onboarding clone.
- The ONBOARD message keeps the order from Requirement 11: the Skill_Path, then the read-first instruction, then a new sentence that tells the agent to run `git fetch origin main` and start its work from `origin/main` before anything else. The fetch now happens inside the sandboxed session.
- `onboard.sh` loses its handling of `fix.lock` and every comment about it, because nothing reads the file since Requirement 4.
- `onboard.sh` loses numbered step comments such as `# 4.` and `# 5.`. The few comments that remain explain a constraint, as the writing rules require.
- A scan test reads `scripts/onboard.sh` and every script in `ops/`, strips comments, and fails for any `git` token at the start of a command or after `;`, `&&`, `||`, `|`, or `$(`. It guards later additions.
- A behavior test runs `onboard.sh` with a fake `git` first on `PATH`. The fake appends to a log file when called. The test checks that the log stays empty. The test stops the script before it creates a job (a fake `kirocrew` and a fake `python3` answer `ok`).

### 23. Root acts only on paths that only root can write (Requirement 27, fix I)

Files: new `ops/census-push/root-only.py` (installed to `/opt/aavi-census/root-only.py`), `ops/census-push/install.sh`.

The earlier ownership check (Requirement 10.8) asks "owned by root and not a link". A root-owned folder with the group write bit still lets a group member swap files. The new check asks "can anyone other than root write this".

```python
def parse_acl(blob: bytes) -> list[tuple[int, int, int]]       # same format as strip-acl.py
def writable_by_other(st_mode: int, acl_entries) -> bool:
    # True when any of these holds:
    #  - mode has group write (0o020) or world write (0o002); a sticky bit does not help (0o1000 is ignored)
    #  - the ACL has a USER entry (tag 0x02) whose id is not 0 and whose perm has write (2)
    #  - the ACL has a GROUP entry (tag 0x08) whose id is not 0 and whose perm has write (2)
def check_handle(fd) -> bool:
    # fstat: uid must be 0, writable_by_other must be False. ACL read with os.getxattr(fd, ...)
    # for system.posix_acl_access, and for folders system.posix_acl_default as well.
def check_path(path) -> bool:
    # walks from "/" one component at a time with O_NOFOLLOW and dir_fd (the Staging_Script's walk);
    # runs check_handle on every folder on the way and on the final object. A link refuses.
def main(argv) -> int:        # python3 -I /opt/aavi-census/root-only.py <path>...  prints "unsafe" on refusal
```

The ACL mask needs no special case. With an ACL, the group bits in `st_mode` show the mask. A named entry that grants write is caught by the entry test. A group write bit in the mode is caught by the mode test.

`install.sh` runs it on:

- every file it installs, and every parent folder of its own checkout up to `/`;
- the Staging_Script, `strip-acl.py` and `root-only.py` themselves, after they are copied to `/opt/aavi-census`;
- the unit files, `mint-token.mjs` and every file under `ops/server/`;
- the Staging_Folder after it is created.

On any refusal `install.sh` prints one short line with no path and exits non-zero. All checks use handles opened with no-follow, with no check by name followed by a use by name.

`root-only.py` and `strip-acl.py` each carry a copy of `parse_acl`, because under `python3 -I` a script cannot import a sibling file. A test feeds both copies the same random blobs and checks that they parse alike.

### 24. strip-acl.py leaves the mode the owner set (Requirement 28, fix J)

File: `ops/census-push/strip-acl.py`.

Deleting an ACL leaves the group bits at the value of the mask, which includes the entry that was just removed. A folder at 0700 with a named entry for another user shows `drwxrwx---` while the ACL exists, and stays that way after the ACL is deleted. The group of the folder is then wrongly allowed in.

The fix rebuilds the ACL instead of deleting it. For each folder and file, on its handle:

1. Read `system.posix_acl_access` and parse it.
2. Remove the named entries for the target user and group.
3. If no named entry is left, build the minimal three-entry ACL: `user::` from the USER_OBJ entry, `group::` from the GROUP_OBJ entry (the owning group's own bits, not the mask), `other::` from the OTHER entry. Write it with `os.setxattr(fd, ...)`. The kernel turns a three-entry ACL into plain mode bits, so a 0700 folder ends as `drwx------`.
4. If named entries for other users remain, keep them and the original mask, and write the list back.
5. For a folder with `system.posix_acl_default`, apply steps 2 to 4 to it as well. A default ACL that has only base entries is written as the three-entry form. No default ACL is added where there was none.

A parse failure leaves the object untouched and reports failure for it, as in the Error Handling section. The helper still acts only through handles opened with no-follow (Requirement 10.5).

### 25. The lease test runs a copy (Requirement 29, fix K)

File: `backend/tests/test_lease_property.py`.

The test builds a temporary app folder with `backend/` inside, copies `backend/lease.py` into `<app>/backend/lease.py` and nothing else from the repository, and runs `python3 -I <app>/backend/lease.py write <kind> <key> script` with a different working folder. It never runs the repository's own file. If the copy needs an import from `backend`, the run fails with an import error and the test fails. Today's test runs the repository file, where a hidden `from backend import ...` would be found on `sys.path` and go unnoticed.

The same layout is used for `dailycap.py` (component 17), so both script forms are proved the same way.

### 26. Every process test has its own timeout (Requirement 30, fix L)

Files: `tests/helpers/timeout.ts`, a scan test `tests/process-timeout.test.ts`, and every test file that starts a process.

`tests/helpers/timeout.ts` exports `PROCESS_TEST_TIMEOUT = 30_000`. Each test that starts a process passes it as the third argument of `test` or `it`, or sits in a `describe` block called with `{ timeout: PROCESS_TEST_TIMEOUT }`. The global vitest setting is not changed.

The scan test uses the `typescript` package, which is already a dev dependency. For each file under `tests/` it parses the source, checks whether the file calls `spawn`, `spawnSync`, `exec`, `execSync`, `execFile`, `execFileSync` or `fork` (directly or as a member call), and if so, requires that every `test(...)` and `it(...)` call in the file either has a numeric or `PROCESS_TEST_TIMEOUT` timeout of 30,000 or sits inside such a `describe`. `tests/onboard.lock.test.ts` is covered by the rule. The scan fails on today's tests because they rely on the 5-second default.

### 27. Leftovers (Requirement 31, fix M)

- `laterSuccessExists` is deleted from `src/push/store.ts`, with any import of it and any test of it. Nothing calls it since Requirement 8.
- The test in `tests/push.docs.test.ts` whose title says `getfacl` is renamed to say what it checks. The new title is written from the assertions in the test body when the task is done.
- A scan test `tests/leftovers.test.ts` fails while `laterSuccessExists` appears in `src/push/store.ts`. It also holds a list of names that waves 1 to 10 removed from use (`grant-read`, `fix.lock`, `_any_running`, `_startup_lock`; the local count-drop names go in the vendor wave, so they are not on this list) and fails when one still appears in `src/`, `backend/`, `ops/`, `scripts/` or `tests/`, outside a short allow-list of files that name them on purpose (the changelog text and this scan test). The task builds the full list by searching for every name the earlier waves removed from use.

### 28. Install_Gates (Requirement 33, owner item 1)

Files: `ops/census-push/install.sh`.

Gate_1 is the first thing `install.sh` runs, before it prints anything, creates a folder or copies a file. It uses plain shell and `stat` only and reads, runs and sources nothing from the checkout. For each path on its list it refuses when the path is a link (`[ -L ]`), has an owner other than 0 (`stat -c %u`, which does not follow links), or has a mode that ANDed with 022 is not 0. With an ACL, the group bits of the mode show the mask, so a named entry that can write also sets the group write bit and the mode test catches it.

The list holds every checkout path the script reads, runs or copies (including `root-only.py` of the checkout, because Gate_2 runs it from there), every target that already exists (`$opt` and its files, `$state`, `$state/staging`, both unit files in `/etc/systemd/system`), and every parent folder of each of those up to `/`. A target that does not exist is skipped and its parents are still checked.

Gate_2 is `python3 -I "$here/root-only.py"` on the same list. It runs after Gate_1 and before any copy, and it also catches a default ACL (component 23). After the copies, the installed copies are checked as Requirement 27 criteria 1 to 3 describe. A refusal prints one short line with no path as the first output, exits non-zero and makes no `install`, `setfacl` or `systemctl` call and no copy.

**The limit of the gates.** `install.sh` is itself a file of the checkout. A tampered `install.sh` skips every gate, because the gates are part of it. The gates protect a checkout in which only part of the files can be written by other users, and they do not replace the owner's duty to read `install.sh` before root runs it. The README says so.

This component replaces, for `install.sh`, the order of Requirement 27 criterion 2 (copy first, check the installed copies after) and the method of criterion 5 for the first check (Gate_1 works by name with `stat`, and Gate_2 and the check of the installed copies keep the handle method).

Requirement 42 changes how the list is built, not what the gates check: the list comes from the one Root_Table of the script, and the root paths come from Root_Variables set once at the top (component 35).

### 29. Root_Copy_Script (Requirement 34, owner item 2)

Files: new `ops/census-push/root-copy.sh`, `ops/README.md`, `ops/server/README.md`.

The READMEs used to tell the owner to copy `mint-token.mjs` (with the App key), `git-credential-aavi-bot`, `aavi-bot-token.service`, `aavi-bot-token.timer`, `aavi-egress.sh` and `aavi-egress.service` from the checkout by hand. A copy by hand has no gate. `root-copy.sh` makes those copies and carries Gate_1 and Gate_2 inline, with the same text as `install.sh` (only the list of paths differs, and a test compares the two texts). It sources no file from the checkout. It runs both gates on every source, every parent folder of each source up to `/` and every target that already exists, before it makes any copy. A refusal prints one short line with no path, exits non-zero and copies nothing. Component 35 governs the structure of its list: one Root_Table, which both the gate list and the copies loop read.

### 30. Run_Start_Record (Requirement 35, owner item 3)

Files: `backend/autofix.py`.

`run_round` writes the Run_Start_Record only after `run_job_async` answered `True`. The record is an entry for the key in the Ledger, with a `startedAt` equal to the `startedAt` of the Lease, and a matching entry in the Gateway's memory. For any other answer it writes none. `_finish_if_ended` keeps the conditions of component 4 (Lease `by` is `app`, `last_run_ts` later than `startedAt`, `last_status` set) and adds one: a Run_Start_Record must show that the key started at that `startedAt`. Without one it writes no End_Line and keeps the Lease until it expires. `on_startup` applies the same rule and reads the record from the Ledger, because the memory is empty after a restart.

The case this closes: `run_job_async` answers `False` because a run was already in flight, the Lease stays (Requirement 24 criterion 6), and the end of that other run would otherwise free the Lease early.

### 31. Cap_Decision (Requirements 36 and 43, owner items 4 and 2)

Files: `backend/dailycap.py`, `backend/autofix.py`.

`dailycap.py` holds the one Cap_Decision function, `cap_decision(day, run_lines, ledger)` (line 38 of the file), and the union rule goes in that function. `cap_for_state` (line 100) stays as its wrapper: `run_round` calls it, and it returns the answer of `cap_decision` for the same two files, so the count of the Gateway agrees with `cap_decision`. For the day it builds a set of Run_Identity values, one per run, from three sources: every start line of the Run_Counter whoever wrote it, the App included (identity: the `key` and the `at` string), every Ledger entry (identity: the `key` and the `startedAt` string) and every End_Line (identity: the `key` and the `startedAt` string, component 40). The App writes the same string to the `at` of its start line, to the `startedAt` of its Ledger entry and to the `startedAt` of its End_Line, so a run with all three records adds one identity, and a run with one record adds one. A record counts only when its start time falls on the day. The cap is reached when the set holds 3 or more identities. This reverses the rule that Requirement 36 first stated, which ignored the start lines the App wrote and so counted a run with only a start line for neither path. `run_round` and `python3 -I .../backend/dailycap.py check` both call it with the contents of the same two files in the State_Folder, `onboard-runs.jsonl` and `autofix.json`, read with Safe_Read and a size bound at the moment of the decision. The Gateway keeps no count in memory, so the answer is the same after a restart and after a failed write. An absent file reads as empty. When either file is unreadable, too big or malformed, `check` prints nothing and exits 1, and the shell turns that into `cap-unknown`.

**The remaining gap.** A run with no record at all, meaning no start line, no Ledger entry and no End_Line, is counted by neither path. This is the only gap: a run with one record is counted.

The ledger `{app start, app end, owner start}` with the Ledger entry of the App's run holds two identities, because the App's start line and its Ledger entry are one run. It counts 2 of 3, so the owner may run.

### 32. Behavioural proofs of fixes F1, D and G (Requirement 37, owner item 5)

Files: tests only.

The three fixes are in place, so their tests must be shown to fail on the old behaviour without editing repository code. Each proof runs the test against a temporary mutated copy of the old code in a temporary folder outside the repository. The F1 test wraps `lease.os.unlink` so that its first call plants a script Lease before it unlinks. The RunList test has its own `beforeAll`, so the old output (`unknown request` and `failed` for an End_Line) fails it without help from another test file. At least one link-swap test asserts that no byte of the link target is returned, so it fails on the old code because the old code follows the link, and not because of a new seam or the 503 reply.

### 33. Tool paths of the Onboard_Script (Requirement 39, owner item 7)

Files: `scripts/onboard.sh`, the onboard tests, `README.md`, `ops/README.md`.

The sealed Sandbox sees `/home/ubuntu` read-only except for the exceptions of component 37. A `.curlrc` or a tool in `/home/ubuntu/.local/bin` is a Sandbox_Writable_Config only in the sense of the glossary: a process that runs as `ubuntu` outside the Sandbox can write it, and a tool that root or `ubuntu` runs outside the Sandbox would read it. `onboard.sh` sets `PATH=/usr/bin:/bin` as its first command, calls `/usr/bin/curl -q` (the `-q` first, so curl reads no `.curlrc`), calls `/usr/bin/python3 -I` for every Python call, and calls `kirocrew` as `/home/ubuntu/.kiro/crew-venv-current/bin/kirocrew`, the path the Gateway service uses. The script reads no Sandbox_Writable_Config. The READMEs tell the owner to start it as `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh ...` and never through a login shell.

Tests that need fake tools run a copy of the script in a temporary folder in which the absolute tool paths are rewritten to the fakes. One test checks the absolute paths in the unmodified text. The env test puts fakes first on `PATH` and a `.curlrc` in a fake `HOME`, and checks that none of the fakes runs and that the first argument of the curl call is `-q`.

This component replaces the command words `python3` and `kirocrew` by their absolute forms in Requirements 4.14, 11.4 and 21.1.

### 34. Hash rule and README wording (Requirement 40, owner item 8)

Files: `backend/autofix.py`, `src/flags.ts`, `ui/src/flagView.ts` (only if it decides the rule itself), `tests/fixtures/flag-change-cases.json`, `README.md`.

A flag record whose `oldHash` or `newHash` is not a string is malformed and never eligible. Component 16 holds the rule and both twins. The shared fixture holds arbitrary JSON values for the two hashes, and both languages read it. `README.md` calls the status of an End_Line the previous run's value, as `ops/README.md` does, and not the final status.

### 35. Root_Table, Root_Variables and the one install path (Requirement 42, owner item 1)

Files: `ops/census-push/install.sh`, `ops/census-push/root-copy.sh`, new `tests/helpers/rootScriptCopy.ts`, `README.md`, `ops/README.md`, `ops/server/README.md`.

Each root script has the same shape at the top, before any other command:

```sh
PATH=/usr/sbin:/usr/bin:/sbin:/bin
opt=/opt/aavi-census            # one variable per target root, set here and nowhere else
state=/var/lib/aavi-census
units=/etc/systemd/system
etc=/etc/aavi-census            # install.sh
sbin=/usr/local/sbin            # root-copy.sh
bot=/opt/aavi-bot               # root-copy.sh
table="
file $here/stage-census.py $opt/stage-census.py 0755
dir  -                     $state/staging       0750
"
```

The rows above show the shape only. The real rows are the ones the script has today. A row is `<kind> <source> <target> <mode>`, where `kind` is `file` or `dir`, a `dir` row has `-` as its source, and every path is built from `$here`, `$repo` and the Root_Variables. No path in a row has a space.

Gate_1 builds its list by reading the table: every source that is not `-`, every target (skipped when it does not exist, with its parents still checked), and every parent folder of each, up to `/`. The copies loop reads the same table. Both loops read it through a here-document (`while read -r kind src dst mode; do ... done <<EOF`), so they run in the current shell and `set --` still builds one list. A path that is copied is therefore a path that was gated, and a path cannot be added to one loop only. The gate functions keep the same text in both scripts, and only the table differs (Requirement 34 criterion 7).

**Why the PATH line.** The scripts call `install`, `stat`, `id`, `python3` and `systemctl` by name. A root shell started from a user's environment could find a planted tool first. The scripts set `PATH=/usr/sbin:/usr/bin:/sbin:/bin` before the first command, so only the system folders are searched.

**Test harness.** `tests/helpers/rootScriptCopy.ts` is test support and not code under test. It writes a copy of the script in a temporary folder in which each Root_Variable line is rewritten to a temporary root and the PATH line is rewritten to the fakes folder followed by the system folders, in the way `tests/helpers/onboardCopy.ts` rewrites `onboard.sh`. It fails when a Root_Variable line is not found exactly once, which also proves that each root is set once. The fakes are `stat` (it answers `%u` and the mode from a map the test writes), `id`, `install`, `setfacl`, `systemctl` and `python3`, and each fake appends its call to a calls log. The test holds its own list of the expected targets of each script. One text test checks that the table of the script names exactly those targets, so a row cannot be lost without notice. One test checks the production values of the Root_Variables and the PATH line in the unmodified text.

**Cases.** For each expected target of each script, the case "refuses an unsafe target that already exists, before any copy" creates the target in the temporary root and repeats for four faults: a link, an owner other than root (by the fake `stat`), a group write bit and an other write bit. It checks that the first output is one short line with no path, that the exit code is non-zero, that the temporary roots hold no new file, and that the calls log has no `install`, `setfacl` or `systemctl` line. The four Linux-only cases that fail on a Linux host today fail because the old tests run against the real root paths. They pass after the rewrite for the reason their titles name.

**One install path.** `ops/README.md` and `ops/server/README.md` give one path, and `README.md` gives it wherever it runs either script. The owner makes `/opt/aavi-watch-src` as a fresh clone made by root, and never as a copy of anyone's checkout. A clone takes exactly what is published. A copy brings whatever the copier's checkout holds, including its `.git` config. As root (`sudo -s` from the admin account), the owner runs:

```sh
git clone --depth 1 https://github.com/ramakrishnanhulk20/aavi-watch.git /opt/aavi-watch-src
chown -R root:root /opt/aavi-watch-src
chmod -R go-w /opt/aavi-watch-src
cd /opt/aavi-watch-src
```

and then the existing `install.sh` or `root-copy.sh` line. To update later, the owner runs `git -C /opt/aavi-watch-src pull --ff-only`, then the same `chown` and `chmod` commands, then the script. One sentence next to the commands says why: the scripts refuse any checkout that a user other than root can change. The README also says that `dist/` is committed, so no build runs as root. The readme tests of `ops/README.md` and `ops/server/README.md` check for the `git clone`, `chown`, `chmod` and `cd` commands and for the update line. Each of the three readme tests checks that the file tells the owner to run neither script from any folder other than `/opt/aavi-watch-src`.

### 36. Owner command form in the docs (Requirement 44, owner item 3)

Files: `README.md`, `ops/README.md`, `ops/server/README.md`, and one readme test file for each.

On the server, `ubuntu` has no sudo and never logs in, and `/home/ubuntu` has mode 0750. A command in a README therefore runs as root, which the owner reaches from the admin account with `sudo -s`, and any command that must run as `ubuntu` goes through the Ubuntu_Form. Two forms cover every owner command:

```sh
sudo -s
cd /home/ubuntu/.kiro/crew/apps/aavi-watch
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh FIX <key>
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew <subcommand> ...
```

The no-bare-`kirocrew` rule applies to `ops/README.md`, `ops/server/README.md` and the owner command of `README.md` at about line 53, which already has the long form. It does not apply to the general install steps of `README.md` at about lines 10 to 12 (`kirocrew app install`, `kirocrew app enable`, `kirocrew cron list`). Those steps are for anyone's own Crew server and keep the bare `kirocrew`. `README.md` holds one added line before step 2: "Run these as the user Kiro Crew runs as. If that user cannot log in, use the long form in ops/README.md."

The readme tests check these rules on the text of each file, with their own regular expressions and not with a helper that the docs use:

- a file that holds a server owner command tells the owner to work as root with `sudo -s`;
- in `ops/README.md` and `ops/server/README.md`, every `kirocrew` followed by one space and a lowercase word (a command, in a fenced block or in inline code) sits directly after the Ubuntu_Form and the Kirocrew_Path, so a bare `kirocrew` command and a versioned path such as `crew-venv-0.13.1` both fail. The test of `README.md` checks the added line above and the long form of its Onboard_Script command, and does not forbid the bare `kirocrew` in the general steps;
- the Onboard_Script is started from `/home/ubuntu/.kiro/crew/apps/aavi-watch` in the Ubuntu_Form with `/bin/sh scripts/onboard.sh`;
- no line holds "Run as `ubuntu`".

A prose mention of a command is written in the full form or reworded so that it names no `kirocrew` command. The service name `kirocrew.service` is not a command and is allowed.

### 37. Server README section c as sealed on 3 December (Requirement 45, owner item 4)

Files: `ops/server/README.md`, new `tests/ops.server.readme.test.ts`.

Section c describes hardening only. It says what the sandbox sees read-only and what stays writable, and it gives no account of what an agent could do without the setting. The summary table at the top of the file names the section the same way. The settings are in `/home/ubuntu/.kiro/crew/config.json`, under `agent`:

```json
{
  "agent": {
    "sandbox_readonly_paths": [
      "/home/ubuntu",
      "/home/ubuntu/.kiro/crew/apps/aavi-watch",
      "/home/ubuntu/.aavi-watch-state"
    ],
    "sandbox_readonly_exceptions": [
      "/home/ubuntu/.kiro/crew/apps/aavi-watch/data",
      "/home/ubuntu/.kiro/sessions",
      "/home/ubuntu/.kiro/session-index",
      "/home/ubuntu/.kiro/session-leases",
      "/home/ubuntu/.kiro/session-relationships",
      "/home/ubuntu/.kiro/logs",
      "/home/ubuntu/.kiro/memories",
      "/home/ubuntu/.kiro/identities",
      "/home/ubuntu/.kiro/settings",
      "/home/ubuntu/.kiro/mates",
      "/home/ubuntu/aavi-onboard",
      "/home/ubuntu/.npm",
      "/home/ubuntu/.cache",
      "/home/ubuntu/.local/share/vitest"
    ]
  }
}
```

The section lists both lists exactly as above. It does not list `~/.kiro/crew` as an exception, and it says that Crew refuses an exception that holds its own guards.

The steps are:

1. Edit `config.json` as `ubuntu`, in the Ubuntu_Form (component 36).
2. Crew 0.13.1 holds any edit of `config.json` made outside Crew for review and keeps using its own copy. List the held edits with `kirocrew config pending list`, then accept the one for `config.json` with `kirocrew config pending apply config.json <hash>`. Both commands use the Ubuntu_Form and the Kirocrew_Path.
3. Restart `kirocrew.service`.
4. Prove it. Create a short command job that tries to write one file inside a sealed folder and one inside an exception. The write inside the sealed folder is refused and the write inside the exception succeeds. Read the result, delete the test file in the exception, and remove the job.

The commands of the file that run `kirocrew` (the lines at 71 and 104 to 105 of the old text) take the form of component 36. The test file `tests/ops.server.readme.test.ts` checks that section c holds both lists exactly, in order, with no other path in either, and holds the `config pending apply` step. The existing assertions on this file in `tests/ops.readme.test.ts` stay as they are, so the text of the root-copy command in this file keeps the form that those assertions match.

This component and the glossary replace every earlier line that said the Sandbox can write `/home/ubuntu`. The one such line in this design was in component 33, which now says that the Sandbox sees the folder read-only except for the exceptions above.

### 38. Proof and test leftovers, and the Linux checkpoint (Requirements 46 and 47, owner item 5)

Files: tests only, plus `tasks.md` for the `Failing line:` bullets.

- **The task 14.4 line.** The bullet in task 14.4 holds `tests/runview.property.test.ts:133`, `expect(line).toContain("Run ended")`. Task 16.5 re-runs the test against a temporary mutated copy of the old RunList behaviour in a temporary folder outside the repository and confirms that this assertion is the one that fails. The repository is not edited.
- **Timeouts of property tests.** `tests/push.args.test.ts` passes `PROCESS_TEST_TIMEOUT` to its property test. The scan in `tests/process-timeout.test.ts` is extended. It parses each file under `tests/` with the `typescript` package and finds every property test: a `test.prop` or `it.prop` call, and every `fc.assert` call inside a `test` or `it`. It reads `numRuns` from the options as a literal or as a `const` number in the same file. A property test with `numRuns` over 100 must have an explicit timeout (a numeric argument or `PROCESS_TEST_TIMEOUT`) on its `test` or `it`, or sit in a `describe` that has one. A `numRuns` value that the scan cannot read as a number fails the scan, so the writer uses a literal.
- **The p20 oracle.** The p20 test in `backend/tests/test_finish_run_property.py` builds the expected keys from the generated lines in its own code and compares them with the Gateway's keys-started-today helper (`keys_started_today` after task 14.7, checked against the current name). Its fail-first proof is a temporary copy of `backend/autofix.py` with the `fix-end` skip removed, in a temporary folder outside the repository.
- **Checkpoint on Linux.** The checkpoint task lists the tests of this wave that skip on Windows. It writes a shell script with LF line endings under the user's Windows temp folder. The script copies the repository from its `/mnt/...` path into `~/k17d` inside WSL with `rsync -a` excluding `node_modules`, `.vitest`, `.pytest_cache` and `__pycache__` (never into `/tmp`, and `.git` is kept because a test may read it), runs `npm ci` there, then runs `npx vitest run <file>` for each listed TypeScript file and the repository's Python test command for each listed Python file, and appends `<file> <exit code>` to a log on the Windows side. The task starts it with `wsl.exe -d Ubuntu -- bash -l <the script's /mnt path>`, never with an inline command string, then reads the log and reports each file. Node 22.23.2 is installed in WSL Ubuntu through nvm, and `bash -l` puts it on `PATH`. The script still begins with `. "$HOME/.nvm/nvm.sh"` and writes `node -v` to its log. It writes `no-node` to the log only if `node` is still missing after that, and it installs nothing.

### 39. Doc_Rules and their fixtures (Requirement 48)

Files: `tests/helpers/docRules.ts` (new), `tests/docRules.test.ts` (new).

`docRules.ts` is test support with no import except Node built-ins. It exports `UBUNTU_FORM` (`sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin `, with the trailing space) and four functions. Each function returns the offending lines or sentences, and an empty list means the text passes.

- `rootCommandsOnHome(markdown)`, `runAsUbuntu(text)` and `rootScriptRunsOutsideOpt(markdown)` follow the general rules of component 45 (Requirement 54), which replace the rule text that stood here. The fixtures of the table below stay, and component 45 adds more.
- `homeWritableWording(text)`. Returns the lines that match `/(home folder that the Sandbox can write|files that the Sandbox can write|Sandbox can write (ubuntu's )?home)/i`.

`tests/docRules.test.ts` holds one flagged list and one allowed list for each function.

| Function | Flagged | Allowed |
| --- | --- | --- |
| `rootCommandsOnHome` | `install -d -m 0755 -o ubuntu -g ubuntu /home/ubuntu/aavi-watch-tools` in a sh block; `rm /home/ubuntu/.kiro/crew/apps/aavi-watch/data/proof-open`; `ls /home/ubuntu/.aavi-watch-state/proof-sealed`; a `for i in $(seq 3); do test -e /home/ubuntu/x && break; done` line; a sh block with `cd /home/ubuntu/x` then `rm y`; the sentence "Edit the file as root and then give it back to its owner with `chown ubuntu:ubuntu /home/ubuntu/.kiro/crew/config.json`."; the sentence "If `proof-sealed` exists, remove it as root and check the settings again." | `cd /home/ubuntu/.kiro/crew/apps/aavi-watch` alone; any Ubuntu_Form line; the same `for` loop with the test in the Ubuntu_Form; a json block of `/home/ubuntu` paths; "Root can enter `/home/ubuntu` even though its mode is 0750."; the sentence of `ops/README.md` that tells the owner to work as root with `sudo -s`, run `cd /home/ubuntu/.kiro/crew/apps/aavi-watch`, then start the script as `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh ...` |
| `runAsUbuntu` | "Run as `ubuntu`."; "Run as the `ubuntu` user."; "run this as ubuntu"; "Check, as `ubuntu`, that the folder is sealed."; "As the `ubuntu` user, run:" | "The census job runs as `ubuntu`."; "Run these as the user Kiro Crew runs as."; "Crew's config belongs to `ubuntu`."; the onboard sentence above |
| `rootScriptRunsOutsideOpt` | a block with `cd /home/ram/aavi-watch` then `sh ops/census-push/install.sh`; a run line with no `cd` before it; "2. Run `ops/census-push/install.sh`." | `cd /opt/aavi-watch-src` in one block and `sh ops/census-push/root-copy.sh` in a later block; `sh /opt/aavi-watch-src/ops/census-push/install.sh` |
| `homeWritableWording` | the three lines that hold the old wording: `README.md` line 64, `ops/README.md` line 187 and `scripts/onboard.sh` line 9 | the replacement texts of component 43 |

The old checks fail on these fixtures. The old pattern `/Run as `ubuntu`/i` misses "Run as the `ubuntu` user.", and the old logic of `tests/readme.test.ts` lines 80 to 89 filters `README.md` for root script lines, finds none, checks nothing, and tests the whole file for `cd` and not the line, so it passes the block with `cd /home/ram/aavi-watch`. The failing line records both.

### 40. The End_Line in the Cap_Decision (Requirement 49)

Files: `backend/dailycap.py`, `backend/tests/test_dailycap_property.py`, `backend/tests/test_finish_run_property.py`.

`cap_decision` (line 38 of `backend/dailycap.py`) counts a run once when any of its three records exists. A start line names the run by `key` and `at`. A Ledger entry names it by `key` and `startedAt`. An End_Line names it by `key` and `startedAt`, and counts on the UTC day of its `startedAt`, never of its `at`. An End_Line with no `startedAt` string counts nothing. An End_Line with no usable `key` and a `startedAt` string counts under its start time alone, as a start line with no usable key does. Each record adds an identity to one set, so more records can only keep or raise the count, and the cap stays at 3 or more. The docstring states this rule. `keys_started_today` in `backend/autofix.py` stays as it is, because it chooses keys and is not a cap.

The three records of one run are written with the same start time text: the `at` of the start line, the `startedAt` of the Ledger entry and the `startedAt` of the End_Line, which comes from the Lease. The task checks each writer. If a writer formats the time differently, the Cap_Decision compares parsed instants and not text, and the summary says so.

The tests build the expected count from the generated records with their own JSON parse and day check, and never call `cap_decision`. The named cases are: only an End_Line holds a run; a start line, a Ledger entry and an End_Line of one run count once; an End_Line with `startedAt` yesterday and `at` today does not count today; an End_Line with no `startedAt` counts zero. The End_Lines built at `test_dailycap_property.py` lines 30 and 61 carry a `startedAt` where the case is about counting, and one case keeps an End_Line without it.

### 41. PATH in the root scripts and the exact refusal message (Requirement 50)

Files: `ops/census-push/install.sh`, `ops/census-push/root-copy.sh`, `ops/census-push/uninstall.sh`, `tests/ops.install.test.ts`, `tests/ops.rootcopy.test.ts`, `tests/helpers/rootScriptCopy.ts` (only where it has to change).

Line 1 of each root script is the shebang, line 2 is `PATH=/usr/sbin:/usr/bin:/sbin:/bin` and line 3 is `export PATH`. The root check is the first command after them. The comment of `uninstall.sh` says that the script sets and exports its own `PATH`. A text test in `tests/ops.install.test.ts` reads all three scripts and checks these lines.

`rewriteRootScript` puts the fake bin folder on `PATH` in each test copy with the `export PATH` line present.

Property 57 checks the whole of stderr. For the link fault it is exactly `install: refused, a link is in the way` and a newline. For the owner, group and world faults it is exactly `install: refused, unsafe` and a newline. The proof that the check can fail is a temporary copy of `install.sh` outside the repository in which `refuse_link` prints the unsafe line, and the copy is deleted afterwards. If a real link case prints the unsafe line, `refuse_links` runs before the owner and mode checks for every path in both scripts. The shell cases skip on Windows and run on WSL Ubuntu at the checkpoint.

### 42. Section c of `ops/server/README.md`: settings through Crew, and a proof that waits (Requirement 51)

Files: `ops/server/README.md`, `tests/ops.server.readme.test.ts`.

Section c sets the two lists with `config set agent.sandbox_readonly_paths --value-base64=<token>` and `config set agent.sandbox_readonly_exceptions --value-base64=<token>`, each in the Ubuntu_Form with the Kirocrew_Path. A token is the standard Base64 of the compact JSON of the exact list of component 37, with no spaces. Two `config get` commands in the same form follow, and the JSON block stays as "the result looks like this". One sentence says: "Do not edit config.json by hand: Crew 0.13.1 holds an edit made outside Crew for review until it is applied with `config pending apply`." The `config pending list` and `config pending apply` steps are not part of the procedure.

The proof block holds seven lines in this order, every one in the Ubuntu_Form (K stands for the Ubuntu_Form and the Kirocrew_Path): `K cron add aavi-sandbox-proof "sandbox proof" --every 3600 --command "touch <proof-sealed> <proof-home> <proof-open>" --no-persistent-session --minimal-context`, `K cron pause <job_id>`, `K cron trigger <job_id>`, a loop of up to 30 checks, two seconds apart, with `/usr/bin/test -e` on the `proof-open` path, an `/usr/bin/ls -l` of the three paths, an `/usr/bin/rm -f` of the `proof-open` path, and `K cron remove <job_id>`. The paths are `/home/ubuntu/.aavi-watch-state/proof-sealed`, `/home/ubuntu/proof-home` and `/home/ubuntu/.kiro/crew/apps/aavi-watch/data/proof-open`. The job touches `proof-open` last, so its presence shows that the run reached the end. The prose says how to read the result: `ls` reports that `proof-sealed` and `proof-home` do not exist and lists `proof-open`; the run ends as failed because `touch` exits non-zero, which is the expected result; a missing `proof-open` after the loop means the job did not run, so the proof does not count; an existing `proof-sealed` or `proof-home` means the setting is not in force.

The readme test decodes each token and compares it with its own `READONLY_PATHS` and `EXCEPTIONS` lists, checks that the JSON block equals them, checks the seven lines in order and the three paths, and checks that no `ls`, `rm` or `test` of a `/home/ubuntu` path stands outside the Ubuntu_Form. It applies the four Doc_Rules functions to the whole file with an empty result for each, uses `runAsUbuntu` for the run-as wording, and asserts that the file holds at least one root script run line, so that the folder check has a line to check.

### 43. The PR tool install and the home folder wording (Requirement 52)

Files: `ops/README.md`, `tests/ops.readme.test.ts`, `README.md`, `tests/readme.test.ts`, `scripts/onboard.sh` (comment only).

`ops/README.md` installs the pull request tool as `ubuntu` through the long form, from the clone in `/opt/aavi-watch-src`: the sentence "Install the pull request tool as `ubuntu`, through the long form, from the clone in `/opt/aavi-watch-src`. `ubuntu` owns the folder and the file it makes." and two commands, `/usr/bin/install -d -m 0755 /home/ubuntu/aavi-watch-tools` and `/usr/bin/install -m 0755 /opt/aavi-watch-src/ops/open-pr.mjs /home/ubuntu/aavi-watch-tools/open-pr.mjs`, each after the Ubuntu_Form. Its line 187 says "which runs start-up files from the home folder". The step at about line 309 reads "2. From `/opt/aavi-watch-src`, run `sh ops/census-push/install.sh` as root."

`README.md` line 64 reads: "Do not start it through a login shell. A login shell runs start-up files from the home folder, and the script must start with only the settings on its command line."

The comment of `scripts/onboard.sh` at lines 9 to 11 reads: "# Runs as ubuntu outside the Sandbox. The Sandbox can write a few folders under ubuntu's home, the exceptions in ops/server/README.md section c. So the tools are named by absolute path, PATH is fixed first, curl is told to read no .curlrc, and no file under the home is read as a setting." No code changes.

`tests/ops.readme.test.ts` checks the two install commands in place of its checks of the old two lines. Both readme tests apply the four Doc_Rules functions to their files with an empty result for each, use `runAsUbuntu` for the run-as wording, and `tests/ops.readme.test.ts` asserts that its file holds at least one root script run line. `README.md` holds no root script run line, so `tests/readme.test.ts` is exempt from that assertion and every other check applies to it (Requirement 52.6 as amended). `tests/readme.test.ts` replaces its lines 80 to 89 with `rootScriptRunsOutsideOpt(readme)` equal to `[]`, and checks `homeWritableWording` on `README.md` and on `scripts/onboard.sh`, each equal to `[]`.

### 44. Order of the fourth fix wave and its checkpoint (Requirement 53)

Files: none in the repository for the checkpoint; `tasks.md` for the `Failing line:` bullets.

Tasks 16.11 to 16.13 run in wave 21, tasks 16.14 to 16.16 in wave 22 (each after 16.11, which writes the Doc_Rules) and task 16.17 in wave 23. Task 16.17 runs `npm test`, `npm run test:py` and `npm run build`, lists every test of the wave that skips on Windows (the shell cases of `tests/ops.install.test.ts` and `tests/ops.rootcopy.test.ts` are expected), and runs those files on WSL Ubuntu with the script of component 38, copying into `~/k17f` with `rsync -a` and never into `/tmp`. The script begins with `. "$HOME/.nvm/nvm.sh"`, logs `node -v`, runs `npm ci`, runs `npx vitest run <file>` for each TypeScript file and the Python command for each Python file, and appends `<file> <exit code>` to a log on the Windows side. The task starts it with `wsl.exe -d Ubuntu -- bash -l <the script's /mnt path>`. Tasks 17 to 20 move up three waves and keep their numbers. Component 48 (Requirement 57) moves them up three more and makes task 16.23 the gate. Task 16.10 and task 16.17 stay completed and are no longer the gate.

### 45. General doc rules (Requirement 54)

Files: `tests/helpers/docRules.ts`, `tests/docRules.test.ts`.

The four functions of component 39 keep their names and signatures. Three of them follow general rules, and none of them holds a fixed window or a fixed list of verbs.

**Fences and lines.** The module reads fences opened with three backticks and with three tildes. A fenced block is a Shell_Block unless its info string is `json`, `yaml` or `toml`, so a block with the info string `console` is read as shell. A fence that opens and never closes is returned as the hit `unclosed fence` by `rootCommandsOnHome` and `rootScriptRunsOutsideOpt`, and its lines to the end of the file are read as one block, so it cannot hide the rest of a file. A line that ends in a backslash is joined with the next line before any check, and a hit on it is returned as the joined text.

**Home_Path.** A Home_Path is `/home/ubuntu`, `~ubuntu`, `~/` or `$HOME` (with or without braces). Every rule that looks for `/home/ubuntu` looks for all four.

**`rootCommandsOnHome`, shell lines.** Each line of a Shell_Block is split on `&&`, `||`, `;` and `|`, and the parts are checked in order. A part that starts with the Ubuntu_Form is removed. A part that still names a Home_Path is a hit. A part that is only `cd <path>` is allowed, and after a `cd` into a Home_Path every later part of the block, on the same line or on a later line, must be an Ubuntu_Form command. A Home_Path after a redirection (`>`, `>>`, `<`, `2>`) or inside `$(...)` or backticks is a hit even on an Ubuntu_Form line, because the shell of root opens that path. `HOME=/home/ubuntu` inside the Ubuntu_Form is not a hit.

**`rootCommandsOnHome`, prose.** Outside fences, every inline code span whose first word is a command (not a path and not a `NAME=value` assignment) and that names a Home_Path is a hit, unless it starts with the Ubuntu_Form or is a bare `cd <path>`. A span that starts with a path, such as `/home/ubuntu/.kiro/crew/config.json`, is a reference and not a command. The rule has no "as root" condition. The rule for `chown` with a Home_Path anywhere, and the rule for a sentence that holds "as root" with a Home_Path or one of `config.json`, `proof-sealed`, `proof-home`, `proof-open` and `aavi-watch-tools`, stay as Requirement 48 criteria 5 and 6 state them.

**`runAsUbuntu`.** One rule with no window: every match of `/\bas\s+(?:the\s+)?`?ubuntu\b`?(?:\s+user\b)?/i` is a hit, unless the word right before "as" is "runs" or "running". It flags "run these Crew commands as `ubuntu`", "Log in as `ubuntu`" and "As `ubuntu` run:". It allows "The census job runs as `ubuntu`" and "# Runs as ubuntu outside the Sandbox".

**`rootScriptRunsOutsideOpt`.** A root script is any file name that ends in `.sh`. A line that is an Ubuntu_Form command is not a root run. A `.sh` file run by a relative path is allowed only when the last `cd` before it, on the same line or on an earlier line, is `cd /opt/aavi-watch-src`. A `.sh` file run by an absolute path is allowed only under `/opt/aavi-watch-src` or under a Root_Install_Folder (`/usr/local/sbin`, `/opt/aavi-census`, `/opt/aavi-bot`). A run under any Home_Path is always a hit. In prose, every sentence that holds the word "run" (any position, any case) and names a `.sh` file outside an Ubuntu_Form span is a hit, unless `/opt/aavi-watch-src` is in the same sentence.

**`homeWritableWording`.** The pattern of component 39 stays.

`tests/docRules.test.ts` holds the fixtures of component 39 and these:

| Function | Flagged | Allowed |
| --- | --- | --- |
| `runAsUbuntu` | "run these Crew commands as `ubuntu` from your root shell"; "Log in as `ubuntu`."; "As `ubuntu` run:" | "`open-pr.mjs` runs as `ubuntu`." |
| `rootCommandsOnHome` | "Check that no Lease is held: `ls /home/ubuntu/.aavi-watch-state/agent.lease` should report..."; `node ~/aavi-watch-tools/open-pr.mjs <branch>` in a sh block; `cat $HOME/x` and `ls ~ubuntu/x` in a sh block; `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/id > /home/ubuntu/f`; a `~~~` block with `rm /home/ubuntu/x`; a block with the info string `console` that holds `rm /home/ubuntu/x`; an unclosed fence; a two-line command joined by a backslash that names `/home/ubuntu` on the second line | "The settings are in `/home/ubuntu/.kiro/crew/config.json`."; a step that says to run `cd /home/ubuntu/.kiro/crew/apps/aavi-watch` and then the onboard script in the Ubuntu_Form |
| `rootScriptRunsOutsideOpt` | "Run `ops/census-push/uninstall.sh` as root."; "Then run `sh ops/census-push/install.sh`."; `cd /home/ubuntu/x && sh ops/census-push/install.sh` after an earlier `cd /opt/aavi-watch-src` | "From `/opt/aavi-watch-src`, run `sh ops/census-push/uninstall.sh` as root."; `sh /usr/local/sbin/aavi-egress.sh` |

The four functions run over `README.md`, `ops/README.md` and `ops/server/README.md`, and `runAsUbuntu` and `homeWritableWording` also over `scripts/onboard.sh`. Every hit is listed by file and line in the `Failing line:` bullet of task 16.18, and tasks 16.20 to 16.22 fix them. A hit that is a true false positive narrows the rule through a fixture that shows why, and is listed in the task's final message. The test file holds no test of the old checks.

### 46. `uninstall.sh` checks where it runs from (Requirement 55)

Files: `ops/census-push/uninstall.sh`, `tests/ops.uninstall.test.ts` (new), `tests/helpers/rootScriptCopy.ts` (only where a copy of `uninstall.sh` needs it).

`uninstall.sh` sets each folder it uses once at the top, with the names that `install.sh` uses for the same folders: `opt` for `/opt/aavi-census`, `state` for `/var/lib/aavi-census`, `units` for `/etc/systemd/system` and `etc` for `/etc/aavi-census`. No folder is named anywhere else in the script, so `rewriteRootScript` can point each variable into a temporary root. This replaces the literal paths of the earlier script.

After the two `PATH` lines and the root check, the script runs the gate of `install.sh`: Gate_1 on the script's own file, `root-only.py` beside it and every folder above them up to `/` (a link, an owner other than root, or a group or other write bit), then Gate_2 as `python3 -I "$here/root-only.py"` on the same list (an access entry). The gate functions have the text of the `install.sh` gate, with `uninstall` in place of `install` in the message. A link prints exactly `uninstall: refused, a link is in the way` and a newline. Any other fault prints exactly `uninstall: refused, unsafe` and a newline. Each case exits 1 and prints no path. The gate runs before the first `rm`, `systemctl` or `rmdir`, so a refusal removes nothing.

`tests/ops.uninstall.test.ts` is built like Property 57. It copies `uninstall.sh` and `root-only.py` into a temporary tree through the rewrite helper, with a fake bin folder whose `stat`, `rm`, `systemctl` and `rmdir` write to a calls log. For each fault (a link, an owner other than root by the fake `stat`, a group write bit and an other write bit) on the script's own folder chain, the test checks the exact stderr, exit status 1, and no `rm`, `systemctl` or `rmdir` line in the calls log. For a clean chain the script passes the gate and removes only paths inside the temporary root. The shell cases skip on Windows with a stated reason and run on WSL Ubuntu at the checkpoint.

### 47. The wording of the three doc files (Requirement 56)

Files: `ops/server/README.md`, `tests/ops.server.readme.test.ts`, `ops/README.md`, `tests/ops.readme.test.ts`, `README.md`, `tests/readme.test.ts`, `scripts/onboard.sh` (comments only).

`ops/server/README.md` and `ops/README.md` each define the long form once, at its first use in the file, in the same words: the prefix `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin` followed by the full path of the program.

`ops/server/README.md` says at line 168: "Crew's config belongs to `ubuntu`, so run each Crew command below through the long form from your root shell." Line 72 says: "It must fail: sudo prints `sudo: a password is required` and exits 1." The sentence "Keep any other keys already in the config." at line 143 is not in the file, and the rest of that paragraph stays. `tests/ops.server.readme.test.ts` checks the sentence of line 72.

`ops/README.md` says at line 219, step 1: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/ls -l /home/ubuntu/.aavi-watch-state/agent.lease` should report that the file does not exist. Line 221, step 3, names the command that reads the Lease: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/cat /home/ubuntu/.aavi-watch-state/agent.lease`. Line 104 says, word for word as the file ships it: "`open-pr.mjs` opens one pull request on `ramakrishnanhulk20/aavi` with base `main`. The fix agent runs as `ubuntu` and starts `open-pr.mjs` inside its own session, as the skill says. To run it by hand from your root shell, use the long form:" Requirement 54.11 flags the earlier wording ("runs `open-pr.mjs` as `ubuntu`"), because the word before "as" was a file name. The sh block that follows holds `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/local/bin/node /home/ubuntu/aavi-watch-tools/open-pr.mjs <branch> <title> <body-file>`. On the server, `/usr/local/bin/node` links to the root-owned Node in `/opt/nodejs`. Line 332 says: "From `/opt/aavi-watch-src`, run `sh ops/census-push/uninstall.sh` as root." The rest of that paragraph stays.

`README.md` keeps its pointer at line 11 to "the long form in ops/README.md", which defines it. `tests/readme.test.ts` asserts `rootCommandsOnHome(readme)` equal to `[]` and imports the function. `scripts/onboard.sh` changes in comments only, never in code.

Each file passes the four Doc_Rules functions with an empty result on the whole file, and `ops/README.md` holds at least one line that runs a root script. `README.md` holds none and is exempt from that assertion. Every text added or changed here describes the hardening as it stands, in the present tense.

### 48. Order of the fifth fix wave and its checkpoint (Requirement 57)

Files: none in the repository for the checkpoint; `tasks.md` for the `Failing line:` bullets.

Tasks 16.18 and 16.19 run in wave 24, tasks 16.20 to 16.22 in wave 25 (each after 16.18, which writes the Doc_Rules) and task 16.23 in wave 26. Task 16.23 runs `npm test`, `npm run test:py` and `npm run build`, lists every test of the wave that skips on Windows (the shell cases of `tests/ops.uninstall.test.ts` are on the list), and runs those files on WSL Ubuntu with the script of component 38, copying into `~/k17g` with `rsync -a` and never into `/tmp`. The script begins with `. "$HOME/.nvm/nvm.sh"`, logs `node -v`, runs `npm ci`, runs `npx vitest run <file>` for each TypeScript file and the Python command for each Python file, and appends `<file> <exit code>` to a log on the Windows side. The task starts it with `wsl.exe -d Ubuntu -- bash -l <the script's /mnt path>`, and from Git Bash the command begins with `MSYS_NO_PATHCONV=1` in front of `wsl.exe`, because Git Bash otherwise rewrites the `/mnt` path. Tasks 17 to 20 move up three more waves and keep their numbers. Component 50 (Requirement 59) moves them up two more and makes task 16.25 the gate, so the waves of tasks 17 to 20 are those of component 50. Tasks 16.10, 16.17 and 16.23 stay completed and are no longer the gate.

### 49. Four text fixes in `ops/README.md` (Requirement 58)

Files: `ops/README.md`, `tests/ops.readme.test.ts`.

Line numbers are those of the file before the change. The insertion after line 114 moves the later lines down by one.

Line 160, step 2, says: "Crew registers the file as `/home/ubuntu/.kiro/agents/aavi-watch--aavi-onboarder.json` and starts the agent by its declared name `aavi-onboarder`. Confirm that the file exists and declares that name: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/cat /home/ubuntu/.kiro/agents/aavi-watch--aavi-onboarder.json`." Line 91 names git by its full path: `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/git config --global credential.https://github.com.helper /opt/aavi-bot/git-credential-aavi-bot`. After line 114 the file says: "The body file must be readable by `ubuntu`, or `open-pr.mjs` prints `body-unreadable`." At line 334, after the first sentence, it says: "Like the install script, it refuses to run unless its own file, the helper beside it and every folder above them are owned by root, with no write bit for others and no link, so it runs only from the root-owned clone."

`tests/ops.readme.test.ts` checks that step 2 holds the `cat` command exactly, that every Ubuntu_Form command in the fenced blocks and inline code spans of the file names its program by a full path (the check that `tests/ops.server.readme.test.ts` already makes for the server doc), and that the sentences of lines 114 and 334 are present. The four Doc_Rules functions still return `[]` on the whole file. The text is in the present tense and says nothing about what an agent could do before or without the hardening.

### 50. Order of the sixth fix wave and its checkpoint (Requirement 59)

Files: none in the repository for the checkpoint; `tasks.md` for the `Failing line:` bullet.

Task 16.24 runs in wave 27 and depends on tasks 16.21 and 16.23. Task 16.25 runs in wave 28 on its own and depends on task 16.24. It runs `npm test`, `npm run test:py` and `npm run build` on Windows and reports each result. It then runs `tests/ops.readme.test.ts` and `tests/docRules.test.ts` on WSL Ubuntu with the script of component 48, copying into `~/k17h`, and reports the exit code of each file. Tasks 17 to 20 move up two waves and keep their numbers: 17.1 is in wave 29, 17.2 in 30, 17.3 in 31, 18.1 and 18.2 in 32, 18.3 in 33, 18.4 in 34, 19.1 in 35 and 20.1 in 36. Task 17.1 depends on task 16.25.
## Data Models

```ts
// data/fields.jsonl, one JSON object per line
type FieldLine = { source: string; takenAt: string; fields: Field[]; hash: string; scheme?: string }
type FieldFailureLine = { source: string; takenAt: string; failure: 'field-list-failed' }

// data/flags.json: Record<sourceKey, FieldFlag | CountDropFlag>
type FieldFlag = { since: string; oldHash: string; newHash: string;
                   added: string[]; removed: string[]; changedTypes: string[]; changedCodes?: string[] }
type CountDropFlag = { kind: 'count-drop'; since: string;
                       drops: Array<{ count: 'lead' | 'unknown'; before: number; after: number;
                                      beforeDay: string; afterDay: string }> }
```

```json
// State_Folder/agent.lease
{"kind":"fix","key":"detroit","startedAt":"2026-01-05T12:00:00Z","expiresAt":"2026-01-05T13:05:00Z","by":"app"}

// State_Folder/onboard-runs.jsonl: start line (existing) and end line (new)
{"at":"2026-01-05T12:40:10Z","key":"detroit","kind":"fix-end","status":"ok","startedAt":"2026-01-05T12:00:00Z"}
```

The old `CountDropRecord` with `lead` and `unknown` pairs is replaced by the `drops` list. `readFlags` and the dashboard accept both shapes for one release so a flag written by 0.5.0 does not make the file unreadable: a record with `kind: 'count-drop'` and `lead` and `unknown` pairs is converted to `drops` on read.

```json
// Staging_Folder/dropped.json: bytes cut from the front of each staged file (Requirement 23)
{"census": 611576, "fields": 0}
```

Nothing here holds an address, a coordinate, a raw city value or a connection string.


## Correctness Properties

A property is a characteristic or behavior that should hold true across all valid executions of a system. It is a formal statement about what the system should do, stated for all valid inputs rather than for one example. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.

Reflection notes on redundancy: the hash-mismatch and export-miss edge cases of Requirement 1 are the failing branch of the same functions covered below, so they are not separate properties. The two branches of Requirement 2 (common part equal vs differs) are written as one property each with an "if and only if" shape, rather than four. Requirement 3's flag-content property and Requirement 17's no-address property both apply to the same record types, so the field-level shape is stated once and the no-leakage rule is stated once across all output, further down this list. The lease expiry property merges the "held" and "replaced" branches of 4.6 to 4.8 into one property keyed on whether the lease has expired. Requirement 9's walk and open-file checks are two properties because they guard different handles (directory components vs the two data files), but the "any one bad case anywhere refuses" property subsumes the individual bad-shape cases named in 9.6 and 10.10, so those are not written again. Requirement 7's "never throws" property subsumes the narrower claim that an unrecognized shape still renders, so only one property is written for that behavior.

### Property 1: Hash check gates the build

For any tarball bytes and any expected SHA-256 string, `verifyVendor` proceeds past the hash check only when the SHA-256 of the bytes equals the expected string, and raises `hash` otherwise.

**Validates: Requirements 1.1, 1.2**

### Property 2: Export check gates the build

For any module namespace object, `verifyVendor`'s export check passes only when `fieldFingerprint`, `FINGERPRINT_SCHEME` and `countDrops` are all present with the expected types, and raises `export` otherwise.

**Validates: Requirements 1.3, 1.4**

### Property 3: The scheme is read from the line

For any stored field list, `schemeOf` returns `fields-v1` when any coded value on any field is a plain string, and `FINGERPRINT_SCHEME` otherwise.

Example: the default fields line of `tests/helpers/pushDoubles.ts` (`fieldsRecord`, a fixture from the 0.11.2 era) holds the fields `a` (`esriFieldTypeString`) and `b` (`esriFieldTypeInteger`) and no coded values, so `schemeOf` reads it as `fields-v2`. That fixture stores a plain SHA-256 of its objects, not a fingerprint, and no fixture in the repository stores a 0.11.2 fingerprint. The 0.11.2 value was therefore computed with `fieldFingerprint` from `vendor/aavi-sources-0.11.2.tgz` (SHA-256 `752fed77f016631b11303f1d0d46e5786140c8345dcac953a377ca17a8f0611c`): `f2bc130430a4a755fd094c12ef6a8dec19e0bdbb9ae405cf371bd01979b77d14`. The 0.12.0 `fieldFingerprint` gives the same value, so reading that line as `fields-v2` compares the right hash.

**Validates: Requirements 2.1, 2.2**

### Property 4: Same-scheme decision matches hash equality

For any baseline and new field line whose schemes are equal, `decideField` returns `append` when the two hashes are equal. When they differ it returns `flag` with the `diffFields` result, or `append` when that result has all four lists empty (Property 7).

**Validates: Requirements 2.3**

### Property 5: Scheme change with equal Common_Part appends with no flag

For any baseline and new field line whose schemes differ, `decideField` returns `append` if and only if `commonPart` of the two field lists is equal.

**Validates: Requirements 2.4, 2.5, 2.6**

### Property 6: diffFields partitions correctly

For any two field lists, every name in `diffFields`'s `added` list is present in the new list and absent from the old list, every name in `removed` is present in the old list and absent from the new list, and every name in `changedTypes` is present in both lists with a different `type`. No name appears in more than one of the three lists.

**Validates: Requirements 2.7**

### Property 7: Empty diff writes no flag

For any field diff where `added`, `removed`, `changedTypes` and `changedCodes` are all empty, the Census_Job appends the new Baseline line and calls no flag-write function.

**Validates: Requirements 2.8**

### Property 8: choose_key selects a flag exactly when it names a change

This property is tested in `backend/tests/test_autofix_property.py`, not in a TypeScript test, because `choose_key` is Python. Requirement 20 replaces the first form of this property, which treated a missing `changedCodes` as an empty list.

For any flags map and any list of sources, `choose_key` never returns a key whose stored record is a `CountDropFlag`, never returns a key whose record is a `FieldFlag` that names no change, and never returns a key whose record has an `oldHash` or a `newHash` that is not a string (Requirement 40, for example `{"oldHash":[],"newHash":[]}`). For a record whose two hashes are strings, a `FieldFlag` is empty only when it has a `changedCodes` list and `added`, `removed`, `changedTypes` and `changedCodes` are all empty. A `FieldFlag` with no `changedCodes` list and an `oldHash` that differs from its `newHash` is eligible, even when its other lists are empty. A `FieldFlag` with no `changedCodes` list and equal hashes is not eligible. Among the eligible records of the listed sources, `choose_key` returns a key (subject to the existing caps and ordering) and returns none when no record is eligible.

Example case that must pass: flags `{"alpha":{"since":"2025-03-01T00:00:00Z","oldHash":"a","newHash":"b","added":[],"removed":[],"changedTypes":[]}}` with sources `[alpha]` starts a run.

*Fails on today's code:* it reads the missing `changedCodes` as empty and skips the `alpha` record.

**Validates: Requirements 2.9, 3.5, 20.1, 20.2, 20.3, 20.5, 20.6, 40.3, 40.6**

### Property 9: Count-drop record names exactly the fallen counts

For any `countDrops` output, built by a generator that follows the recorded contract (see "countDrops contract"), `toCountDropRecord`'s `drops` list contains one entry for each count that an entry says fell, with `before`, `after`, `beforeDay` and `afterDay` taken from that entry, and no entry for a count that no entry says fell. When the output is empty, `toCountDropRecord` returns `null`. The record is built from the output alone: no other input to the wrapper can change it.

**Validates: Requirements 3.1, 3.3, 3.6**

### Property 10: Stored records hold only their declared fields

For any `FieldFlag`, `CountDropFlag`, `Lease` or `End_Line` value built by this App's own code from arbitrary generated inputs, serializing it to JSON and parsing the keys back yields exactly the field set declared for that record type, with no extra key.

**Validates: Requirements 3.4**

### Property 11: Lease write races leave exactly one winner

For any pair of attempts to write a lease at the same time, where no unexpired lease exists beforehand, exactly one attempt succeeds and the other raises `LeaseHeld`. The test starts two real threads against a real temporary folder. It uses no fake filesystem, because the guarantee comes from `os.link` failing with `EEXIST` on a real filesystem. A barrier releases both threads together, and the test repeats the race at least 100 times with fresh folders.

**Validates: Requirements 4.4**

### Property 12: Lease expiry is startedAt plus the Lease_Term

For any `startedAt` instant and any `kind` in `{fix, onboard}`, `write_lease` produces a lease whose `expiresAt` equals `startedAt` plus 3,900 seconds and whose `kind` equals the given value.

**Validates: Requirements 4.5**

### Property 13: Held lease blocks, expired lease is replaced

For any existing lease and any current time, a new write attempt raises `LeaseHeld` if and only if the lease's `expiresAt` is after the current time. When the lease has expired, it is replaced only if the re-read record has the same `by`, `key` and `startedAt` as the expired record that was first read. If the record changed between the first read and the re-read, the attempt raises `LeaseHeld` and the changed record is left as it is. A live lease is never replaced.

**Validates: Requirements 4.6, 4.7, 4.8**

### Property 14: A malformed lease always counts as held

For any lease fixture that is a symlink, is not a regular file, or whose content does not parse as the expected JSON shape, `read_lease` and `write_lease` both treat it as held.

**Validates: Requirements 4.9**

### Property 15: Refusal output is the fixed word alone

For any condition that causes the Gateway or the Onboard_Script to refuse (held lease, bad shape, unreadable file), the only text printed or logged by that refusal path is the one fixed word for that path, regardless of the path, content or exception message that triggered it.

**Validates: Requirements 4.10, 9.8, 17.2**

### Property 16: A lease is removed only by its writer

For any lease whose `by` field is `app`, the Onboard_Script's cleanup path never removes it. It removes a lease only when `by` equals `script`. For any lease, the Gateway's `remove_lease` removes it only when `by` is `app` and `startedAt` equals the value the Gateway wrote, and leaves every other lease in place.

**Validates: Requirements 4.12**

### Property 17: End-of-run detection appends once and frees the lease

For any lease with `by` equal to `app`, and any job state where `last_run_ts` is later than the lease's `startedAt` and `last_status` is not `None`, `_finish_if_ended` appends exactly one End_Line with `at`, `key`, `kind` of `fix-end`, `status` and `startedAt` set from the lease and job, and then removes the lease. For any job state where `last_status` is `None`, it appends nothing and leaves the lease in place.

**Validates: Requirements 5.1, 5.2, 5.4**

### Property 18: A failed append keeps the lease

For any simulated failure of the Run_Counter append, `_finish_if_ended` leaves the lease in place and logs exactly one fixed word.

**Validates: Requirements 5.6**

### Property 19: The runs view merges End_Lines with agent-run records

For any set of End_Lines and any set of `data/agent-runs/` records, `get_runs`'s output contains every record from both sets with its original fields intact, and contains no other record.

**Validates: Requirements 5.8**

### Property 20: End_Lines never count toward a day's run total

For any list of Run_Counter lines containing a mix of ordinary lines and `fix-end` lines, the Gateway's keys-started-today helper returns, for a given day, exactly the keys that an oracle names. The oracle is built in the test from the generated lines with its own JSON parse and its own day comparison, after removing all `fix-end` lines, and it never calls the helper (Requirement 46). The test shows that it can fail: it fails against a temporary copy of `autofix.py` with the `fix-end` skip removed.

**Validates: Requirements 5.9**

### Property 21: Safe_Read never reads past the cap

For any file whose size is at or above `MAX_JSON_BYTES`, `safe_read` and `safe_read_tail` read at most `MAX_JSON_BYTES` plus 1 byte, regardless of the actual file size or which call site (`routes.py` or `autofix.py`) invokes it.

**Validates: Requirements 6.1, 6.2, 6.4, 6.6**

### Property 22: Oversized or malformed reads return the fixed refusal only

For any file above the size cap, and for any file fixture that is a symlink, a FIFO, a folder, or owned by a user other than the expected owner, the route's response body is the one fixed refusal shape, with no occurrence of the file's path or content, and exactly one Refusal_Word is logged.

**Validates: Requirements 6.5, 6.7, 6.8**

### Property 23: FlagList never throws and shows unrecognized shapes safely

For any JSON value used as a flag record, including `null`, a string, an array, or an object with wrongly typed fields, `toFlagView` returns a view rather than throwing, and the `unrecognized flag` text is shown exactly when the record matches neither the FieldFlag nor the CountDropFlag shape. Rendering the full flags map renders every other valid entry normally regardless of the malformed one.

**Validates: Requirements 7.3, 7.4**

### Property 24: Flag rendering shows exactly the record's own data

For any FieldFlag, the rendered view shows a labeled section for a list only when that list is non-empty, and the names shown for each label equal that list exactly. For any CountDropFlag, the rendered view shows the source key, each fallen count's name, its before and after values, and both days, matching the record's `drops` list exactly.

**Validates: Requirements 7.1, 7.2**

### Property 25: Clear always calls onClear with the shown key

For any of the three flag view kinds, clicking Clear calls `onClear` with exactly that flag's source key.

**Validates: Requirements 7.5**

### Property 26: later-ok reflects a prior failure line only

For any sequence of census lines, `differsLine` for a given source and day ends with the Later_Ok_Label if and only if `laterOkDays` (computed from that same line sequence alone) contains that source-day pair. No stored-row value is a parameter to either function.

**Validates: Requirements 8.1, 8.2, 8.3**

### Property 27: The directory walk refuses on any link, succeeds otherwise

For any arrangement of path components from the tree root to the data folder, with a symlink placed at zero or one of those components, the walk function refuses exactly when a symlink is present at some component, and otherwise returns a handle to the final folder.

**Validates: Requirements 9.2**

### Property 28: A data file is accepted only when regular, owned by uid 1000, and not hard-linked

For any combination of file kind (regular file, FIFO, directory, device), owner uid, and link count, `open_file` succeeds if and only if the kind is a regular file, the owner uid equals the expected uid, and the link count equals 1.

**Validates: Requirements 9.3, 9.4**

### Property 29: Copied content is bounded to the tail and carries the right ownership

For any source file content length, including lengths above 8,388,608 bytes, the file written into the Staging_Folder has a length of at most 8,388,608 bytes, its bytes equal the tail of the source content of that length, and the resulting file is owned by the `--staging-uid` value, has the group given as the staging group argument, and has mode 0640. The test runs the real script as a normal user and passes that user's own uid and gid. In production the unit passes uid 0 and group `aavi-census`.

**Validates: Requirements 9.5**

### Property 30: Exactly one fault anywhere stops the whole copy

For any fixture with exactly one bad-shape fault injected at one walk component or at one of the two data files (a symlink, a hard link, a FIFO, a folder, or a foreign owner), the Staging_Script copies neither file for that run and exits with a non-zero code.

**Validates: Requirements 9.6, 9.7, 10.10**

### Property 31: Environment variables never change the script's behavior

For any set of environment variables, including ones that share a name with a command-line flag, the Staging_Script's outcome for a fixed set of command-line arguments and a fixed filesystem fixture is unchanged.

**Validates: Requirements 9.9**

### Property 32: Staged files are accepted only when owned by root

For any staged file fixture, including one owned by a user other than root, the Census_Push accepts the pair only when both files are regular, unlinked, within the size cap, and owned by root, matching its existing non-owner checks exactly.

**Validates: Requirements 10.1**

### Property 33: ACL stripping removes only the named entries it targets

For any list of ACL entries, including a mix of user entries, group entries, and a mask entry, `strip_entries` for a given target uid and gid removes only the user entry for that uid and the group entry for that gid and leaves every other entry unchanged. When no named user or group entry remains, the result is exactly the three base entries (`user::`, `group::`, `other::`), with the group entry equal to the original GROUP_OBJ permission and not the mask. Requirement 28 adds the three-entry rule to the earlier "remove the mask" rule.

**Validates: Requirements 10.5, 28.1, 28.2, 28.3**

### Property 34: Ownership-chain check refuses on any non-root or linked ancestor

For any chain of parent folders from the checkout up to the root, with a non-root owner or a symlink placed at zero or one position in the chain, the install check refuses if and only if such a folder is present in the chain.

**Validates: Requirements 10.8**

### Property 35: minimal_context is always set and always required

For any prior job state (no job, or a job with the field absent, `False`, or `True`), after `ensure_job` runs the job's `minimal_context` field is `True`, set by `update_job_async` and never passed to `add_job_async`. For any job object, `_is_ours` returns `False` whenever `minimal_context` is anything other than exactly `True`, and the Gateway skips the round in that case.

**Validates: Requirements 11.1, 11.2, 11.3**

### Property 36: Every FIX and ONBOARD message leads with the Skill_Path

For any source key, the generated FIX message and ONBOARD message both contain the Skill_Path, and the instruction to read it comes before any other instruction in the message. In the ONBOARD message the `git fetch origin main` instruction comes after the Skill_Path and the read-first instruction and before any other work instruction (Requirement 26.3, 26.7).

**Validates: Requirements 11.5, 26.3, 26.7**

### Property 37: The FIX message carries the key and nothing else from the flag

For any FieldFlag or CountDropFlag containing distinctive marker strings in its lists, the FIX message built from it contains the source key but none of those marker strings.

**Validates: Requirements 11.6**

### Property 38: The token is accepted only from a root-owned regular file

For any Bot_Token_File fixture, including a symlink, a non-regular file, or a file owned by a user other than root, the Open_PR_Check sends the file's content as the bearer token if and only if the file is a regular file owned by root, and otherwise behaves exactly as it does for a missing token.

**Validates: Requirements 12.1, 12.2, 12.3**

### Property 39: The token never appears in any printed or logged text

For any token content, no text printed or logged during the Open_PR_Check contains that content or any substring of it longer than four characters.

**Validates: Requirements 12.4**

### Property 40: The Summary_Line never exceeds 200 characters

For any run outcome, including one covering every source with the longest possible per-source text, the generated Summary_Line is at most 200 characters.

**Validates: Requirements 17.1**

### Property 41: No output ever contains address-shaped or connection-string-shaped data

For any input seeded with marker strings shaped like a street address, a latitude-longitude pair, a raw city value, or a database connection string, none of those marker strings appear in the Summary_Line, a Lease, an End_Line, a Count_Drop_Flag, or any logged or printed text produced by the App.

**Validates: Requirements 17.3, 17.4**

### Property 42: FakeCron reports only its own jobs and a pending status

For any sequence of `create`, `update` and `finish` calls on `FakeCron`, `list_jobs` returns exactly the jobs created through that fake and not since removed, and `last_status` for a job is `None` until `finish` has been called for it.

**Validates: Requirements 16.4, 16.5**

### Properties of the fix wave (Requirements 19 to 31)

Each property below is tested by a test that fails on the code as it stands today, as Requirement 32.5 requires. The line "Fails today" names the reason. Reflection: the two `choose_key` cases of Requirement 20 are folded into Property 8. The `ensure_job` fresh-install example of Requirement 19.7 is part of Property 44. The scan tests for Requirements 26.8, 30 and 31 are example tests, not properties, and are listed in the Testing Strategy.

### Property 43: FakeCron rejects what Crew 0.13.1 rejects

For any keyword name outside the `add_job_async` parameter list of Crew 0.13.1, and for any positional count that the signature does not allow, `FakeCron.add_job_async` raises `TypeError`. For any call to `update_job_async`, `run_job_async`, `set_enabled_async`, `remove_job_async` or `list_jobs` with arguments that do not bind to its Crew signature, the fake raises `TypeError`.

Fails today: the fake accepts `minimal_context` in `add_job_async`.

**Validates: Requirements 19.3, 19.4, 19.6**

### Property 44: Every Gateway call on ctx.cron fits Crew's signature

For any prior job state and any run of `ensure_job`, `run_round` and `_finish_if_ended` against the recording FakeCron, every call binds to the Crew 0.13.1 signature of its method, `add_job_async` never carries `minimal_context`, no `setup-failed` is logged on a fresh install, and the created job ends with `minimal_context` equal to `True`.

Fails today: `ensure_job` passes `minimal_context=True` to `add_job_async`, so a fresh install logs `setup-failed`.

**Validates: Requirements 19.1, 19.2, 19.5, 19.7**

### Property 45: Python and TypeScript agree on "names a change"

For any flag record in the shared fixture set and any record that the generators build (field flags with and without `changedCodes`, with equal and different hashes, count-drop records, and values of the wrong type, including arbitrary JSON values for `oldHash` and `newHash`), `names_change` in Python and `flagNamesChange` in TypeScript give the same answer, and `toFlagView` marks a field view as naming a change exactly when `flagNamesChange` is true. A record whose `oldHash` or `newHash` is not a string is malformed and gets `false` from both, so `{"oldHash":[],"newHash":[]}` is never eligible (Requirement 40).

Fails today: the twins disagree on `{"oldHash":[],"newHash":[]}` (Python says no change, TypeScript says a change).

**Validates: Requirements 20.4, 40.3, 40.4, 40.5, 40.6**

### Property 46: The shell path and the Gateway agree on the daily cap

For any generated Run_Counter ledger and any generated Ledger (any mix of start lines written by the owner and by the App, End_Lines, Ledger entries, several days, malformed lines), the Cap_Decision answers that the cap is reached exactly when the number of distinct runs of the day is 3 or more. A run is its key and its start time, named by the `at` of a start line or by the `startedAt` of a Ledger entry. The oracle is a count that the test builds from the runs it generated, in its own code, and it never calls `cap_decision` or any function that `cap_decision` calls. The answer of `python3 -I <app>/backend/dailycap.py check`, run against a temporary copy on the same two files, is `limit` exactly when the Gateway's own decision (`run_round` with a FakeCron) refuses to start a run, and both equal the oracle. Adding any number of End_Lines never changes the count. The cases that the test names are:

- three App start lines and no Ledger entry: the cap is reached;
- a Ledger entry only: the run counts;
- a start line and a Ledger entry for the same run: the run counts once;
- `{app start, app end, owner start}` with the Ledger entry of the App's run: 2 of 3, and the owner may run.

The test fails when the Gateway's call is replaced by any other count (component 31).

Fails today: the Cap_Decision ignores the start lines that the App wrote, so three App start lines and no Ledger entry do not reach the cap.

**Validates: Requirements 21.1, 21.3, 21.4, 21.6, 21.7, 36.6, 36.8, 43.1, 43.2, 43.3, 43.4, 43.5, 43.8, 43.9, 43.10**
### Property 47: The shell refuses with a fixed word

For any exit code and any output of the daily-cap script other than exactly `ok` or `limit` with exit 0, `onboard.sh` prints `cap-unknown`, exits non-zero and starts no job. For `limit` it prints `daily-limit` only. Tested against a fake `python3` that prints the generated answer, and a fake `kirocrew` that records calls.

Fails today: the script has no such call, and counts lines itself.

**Validates: Requirements 21.2, 21.5**

### Property 48: RunList shows an End_Line as an ended run and never as a failure

For any JSON value used as a run record, `toRunView` returns a view and does not throw. For any End_Line (any key, any `kind` word, any `status` string including `ok` and `failed`, any times), the rendered text contains the key, the `kind` word and the end time, and contains neither `failed`, `unknown request`, nor the `status` value as an outcome. Every record of another shape is shown by the rule for its own shape.

Fails today: an End_Line falls into the pull-request branch and prints `unknown request`.

**Validates: Requirements 22.1, 22.2, 22.3, 22.4, 22.5, 22.8**

### Property 49: A staged file starts on a line and says what it dropped

For any source content, any cap `--max-copy`, and any newline layout (including a cut exactly at a line start, a cut inside a line, and no newline after the cut), the staged file is empty or equals a suffix of the source that starts at the beginning of a line (the byte before the suffix is `\n`, or the suffix is the whole file), is at most the cap in length, and `dropped.json` holds `len(source) - len(staged)` for that file. When the cut falls exactly at a line start, the staged file starts at the cut. This holds for both `census.jsonl` and `fields.jsonl`. The fixed example is a census of 9,000,184 bytes, whose staged copy starts with `{"source"`.

Fails today: the copy starts at the raw cut and `dropped.json` does not exist.

**Validates: Requirements 23.1, 23.2, 23.3, 23.4, 23.5, 23.9**

### Property 50: The push reports dropped bytes within the line limit

For any dropped counts for the two files and any other run outcome, the Summary_Line is at most 200 characters, contains the skipped figure of each file whose count is above 0, and contains no skipped text when both counts are 0. A `dropped.json` that is a link, not a regular file, oversized, not owned by root or not parseable is read as 0 and logs the one word `dropped-unreadable`.

Fails today: the push has no dropped-bytes input.

**Validates: Requirements 23.6, 23.7**

### Property 51: Checked removal removes only the expected record

For any lease on disk and any expected record, `remove_lease` removes the lease and returns `True` if and only if the lease has the expected `by`, `key` and `startedAt` (and, for an expiry clear, is expired). In every other case it returns `False` and the path holds the same bytes as before the call, and no unique-name file remains. For any lease that a test seam links between the rename and the check, the lease stays in place after the call. If a different live lease has been linked at the path when the link back runs, that lease is left in place and the unique name is removed.

Fails today: removal reads the lease and then unlinks the path, so a lease linked in between is deleted.

**Validates: Requirements 24.1, 24.2, 24.3, 24.4, 24.10**

### Property 52: run_round frees the lease by the outcome of run_job_async

For any outcome of `run_job_async` among `True`, `False`, an exception and cancellation, the lease the round wrote is freed if and only if the call raised or was cancelled. After `False` it stays until it expires, and after `True` it stays until the end is recorded. An exception or cancellation still propagates after the lease is freed.

Fails today: the lease is freed (or left) without looking at the answer.

**Validates: Requirements 24.6, 24.7, 24.11**

### Property 53: The Link_Free_Reader never follows a link and never reads past its cap

For any tree under the app folder with a link at `data`, at `data/agent-runs`, at a file inside `data/agent-runs`, or at a leaf file, and for any link swapped in at any component between the open of its parent and the open of the child (using the test seam that runs code between the two), every read returns nothing from the link target and the route answers the fixed refusal body with one Refusal_Word. For any file at or above the cap, at most `max_bytes + 1` bytes are read. For a tree with no link, the reader returns the same names and bytes as a plain read.

Fails today: `/runs` follows a link at `data/agent-runs` and returns records from the target folder.

**Validates: Requirements 25.1, 25.2, 25.3, 25.5, 25.6, 25.8, 25.9**

### Property 54: Root-only check refuses anything another user can write

For any mode bits, owner uid and list of ACL entries, `check_handle` accepts if and only if the owner is uid 0, the mode has neither the group write bit nor the world write bit (a sticky bit changes nothing), and no ACL entry for a user or group other than root carries write. A link at any component of a path makes `check_path` refuse.

Fails today: the install check asks only "owned by root and not a link", so a root-owned folder at 0775 passes.

**Validates: Requirements 27.1, 27.2, 27.3, 27.5, 27.6, 27.7**

### Property 55: Stripping an ACL keeps the owner's mode

For any folder or file mode and any ACL made of the base entries plus named entries for other users and groups, stripping all named entries leaves the object with the user, group and other permission bits it had before any named entry or mask was added, so a 0700 folder with a named entry ends as `drwx------`, a 0750 folder ends as `drwxr-x---` and a 0600 file ends as `-rw-------`. A default ACL on a folder is rebuilt the same way, and a folder with no default ACL gets none.

Fails today: the ACL is deleted, and the group bits stay at the mask value.

**Validates: Requirements 28.1, 28.2, 28.3, 28.5, 28.6**

### Property 56: Both ACL parsers read the same blobs

For any ACL blob, the `parse_acl` in `strip-acl.py` and the `parse_acl` in `root-only.py` return the same entries or both raise `ValueError`.

Fails today: `root-only.py` does not exist.

**Validates: Requirements 27.5, 28.4**

### Property 57: A root script refuses an unsafe existing target before any copy

For each of the two root scripts (`install.sh` and `root-copy.sh`), for any target in the test's own list of that script's expected targets, and for any fault among a link, an owner other than root, a group write bit and an other write bit, a run of the rewritten copy with that target created in the temporary root with that fault prints one short line with no path as its first output, exits non-zero, makes no copy, and leaves no `install`, `setfacl` or `systemctl` line in the calls log. A text test checks that the script's Root_Table names exactly the targets of the test's list.

Fails today: the old tests run the scripts against the real root paths, so the four Linux-only cases fail on a Linux host, and a target that is gated but not copied (or the reverse) is not caught.

**Validates: Requirements 42.1, 42.2, 42.3, 42.5, 42.6, 42.7**

### Property 58: The doc rules flag every bad fixture and allow every good one

For any fixture in the flagged list of a Doc_Rules function, the function returns a list that holds that fixture's line or sentence, and for any fixture in the allowed list, the function returns an empty list. For any markdown text built from allowed fixtures only, in any order, each of the four functions returns an empty list.

Fails today: the old run-as pattern misses "Run as the `ubuntu` user.", and the old logic of `tests/readme.test.ts` lines 80 to 89 passes a block that runs `install.sh` after `cd /home/ram/aavi-watch`.

**Validates: Requirements 48.1, 48.2, 48.3, 48.4, 48.5, 48.6, 48.7, 48.8, 48.9, 48.10, 48.11, 48.12**

### Property 59: The cap counts a run once if any of its three records exists

For any mix of start lines, Ledger entries and End_Lines over several UTC days, the count of the day that `cap_decision` uses equals the number of distinct runs that the test's own oracle finds among the records that fall on that day, where a start line falls on the day of its `at`, a Ledger entry on the day of its `startedAt` and an End_Line on the day of its `startedAt`, and an End_Line with no `startedAt` string falls on no day. For any set of records and any one more record, the count does not go down.

**Validates: Requirements 49.1, 49.2, 49.3, 49.4, 49.5, 49.9, 49.10**

### Property 60: Every root script sets and exports PATH before its root check

For each of `install.sh`, `root-copy.sh` and `uninstall.sh`, line 1 is the shebang, the first two non-comment lines are exactly `PATH=/usr/sbin:/usr/bin:/sbin:/bin` and `export PATH`, and the next command is the root check. For each test copy that `rewriteRootScript` writes, the fake bin folder is on `PATH` and the `export PATH` line is present.

Fails today: all three scripts fail the text test, and `uninstall.sh` has no `PATH` line.

**Validates: Requirements 50.1, 50.2, 50.3, 50.4, 50.5**

### Property 61: A root script refusal prints the exact message for its fault

For each of `install.sh` and `root-copy.sh`, for any target in the test's own list and for any fault among a link, an owner other than root, a group write bit and an other write bit, the whole of stderr is exactly `install: refused, a link is in the way` and a newline for the link fault, and exactly `install: refused, unsafe` and a newline for each of the other three.

Fails today: the old check accepts either message, so a copy of `install.sh` in which `refuse_link` prints the unsafe line passes it.

**Validates: Requirements 50.6, 50.7, 50.8, 50.9, 50.10**

### Property 62: The server README sets the settings through Crew and proves them with a job that waits

For any token that the README holds for `agent.sandbox_readonly_paths` or `agent.sandbox_readonly_exceptions`, decoding it as standard Base64 gives the compact JSON of the test's own list, and that list equals the matching list of the JSON block. The seven proof lines appear in order, all in the Ubuntu_Form, with the three `touch` paths, and no `ls`, `rm` or `test` of a `/home/ubuntu` path stands outside the Ubuntu_Form. For each of the four Doc_Rules functions, the result on the whole file is an empty list.

Fails today: `rootCommandsOnHome` returns the `ls` line, the `rm` line, the `chown` sentence and the sentence that says to remove the file as root.

**Validates: Requirements 51.1, 51.2, 51.3, 51.5, 51.6, 51.8, 51.9, 51.10**

### Property 63: The PR tool install and the home folder wording pass the doc rules

For each of `README.md`, `ops/README.md` and `scripts/onboard.sh`, `homeWritableWording` returns an empty list. For each of `README.md` and `ops/README.md`, `rootCommandsOnHome`, `runAsUbuntu` and `rootScriptRunsOutsideOpt` return an empty list, and `ops/README.md` holds at least one line that runs a root script (`README.md` holds none and is exempt from that assertion). The two install commands of `ops/README.md` are in the Ubuntu_Form and name `/opt/aavi-watch-src/ops/open-pr.mjs` as the source.

Fails today: `rootCommandsOnHome` returns lines 82 and 83 of `ops/README.md`, `rootScriptRunsOutsideOpt` returns the sentence of line 309, and `homeWritableWording` returns line 187 of `ops/README.md`, line 64 of `README.md` and line 9 of `scripts/onboard.sh`.

**Validates: Requirements 52.1, 52.2, 52.3, 52.4, 52.5, 52.6, 52.7, 52.8, 52.9**

### Property 64: The general doc rules flag every bad fixture and allow every good one

For any fixture in the flagged list of a Doc_Rules function (component 45), the function returns a list that holds that fixture's line or sentence, and for any fixture in the allowed list, the function returns an empty list. For any fenced block in the flagged list, the result is the same when the fence opens with three backticks and when it opens with three tildes, and for any block whose info string is not `json`, `yaml` or `toml` the lines are read as shell. For any text with an unclosed fence, `rootCommandsOnHome` and `rootScriptRunsOutsideOpt` return `unclosed fence`, and a bad line after the fence is returned as well. For any command written on two lines joined by a backslash, the result equals the result for the same command on one line. For any text built from allowed fixtures only, in any order, each of the four functions returns an empty list.

Fails today: the old window of `runAsUbuntu` misses "As `ubuntu` run:", and the old rules read only `sh`, `bash`, `shell` and unmarked backtick fences, look for `/home/ubuntu` alone, and read one line at a time.

**Validates: Requirements 54.1, 54.2, 54.3, 54.4, 54.5, 54.6, 54.7, 54.8, 54.9, 54.10, 54.11, 54.12, 54.13, 54.14, 54.15, 54.16, 54.17, 54.20**

### Property 65: `uninstall.sh` refuses to run from a path that another user can write, and removes nothing

For any fault among a link, an owner other than root, a group write bit and an other write bit, placed on the script's own file or on any folder above it, a run of the rewritten copy prints exactly `uninstall: refused, a link is in the way` and a newline for the link fault, and exactly `uninstall: refused, unsafe` and a newline for each of the other three. The run exits 1, prints no path, and leaves no `rm`, `systemctl` or `rmdir` line in the calls log. For a clean chain, the run passes the gate and removes only paths inside the temporary root.

Fails today: the owner fault case on the script as it is. The script has no gate and removes the paths of the temporary root.

**Validates: Requirements 55.1, 55.3, 55.4, 55.5, 55.6, 55.7, 55.8, 55.9, 55.12**

### Property 66: The three doc files pass the general rules

For each of `README.md`, `ops/README.md` and `ops/server/README.md`, the four Doc_Rules functions return an empty list on the whole file, and for `scripts/onboard.sh`, `runAsUbuntu` and `homeWritableWording` return an empty list. `ops/README.md` and `ops/server/README.md` each hold at least one line that runs a root script, and `README.md` is exempt from that assertion. Each of `ops/server/README.md` and `ops/README.md` defines the long form once, at its first use. The sentences of lines 72 and 168 of `ops/server/README.md`, and of lines 104 to 108, 219, 221 and 332 of `ops/README.md`, are present as Requirement 56 gives them.

Fails today: the hits that task 16.18 lists by file and line.

**Validates: Requirements 56.1, 56.2, 56.3, 56.4, 56.5, 56.6, 56.7, 56.8, 56.9, 56.10, 56.11, 56.12, 56.13**

### Property 67: `ops/README.md` names every program by a full path and holds the four sentences

For any Ubuntu_Form command in a fenced block or an inline code span of `ops/README.md`, the text after the Ubuntu_Form starts with an absolute path. Step 2 of the onboard agent section holds the `cat` command of Requirement 58 criterion 1 exactly. The sentences of Requirement 58 criteria 3 and 4 are present. The four Doc_Rules functions return an empty list on the whole file.

Fails today: line 91 names `git` with no path, step 2 holds no `cat` command, and the two sentences are absent. The Doc_Rules check passes and is a guard.

**Validates: Requirements 58.1, 58.2, 58.3, 58.4, 58.6, 58.7, 58.8**
## Error Handling

- **Fix wave failures** (Requirements 19 to 31): `FakeCron` raises `TypeError` or `AttributeError` for a call Crew would reject, and the Gateway treats the same call against real Crew as a failed setup (`setup-failed`). `dailycap.py` prints nothing and exits 1 on any error, and the shell turns that into `cap-unknown`. `remove_lease` never raises for an unexpected record: it links the record back and returns `False`. If the link back fails for any reason other than `EEXIST`, it logs the one word `lease-restore-failed` and leaves the unique name in place, so no record is lost. A Link_Free_Reader refusal returns the fixed body and one Refusal_Word. `stage-census.py` treats a failed `dropped.json` write as a refusal (`failed`, exit 1). `root-only.py` prints `unsafe` and exits 1 on any refusal or parse failure, and `install.sh` stops. `strip-acl.py` leaves an object untouched when its ACL does not parse.
- **Third fix wave failures** (Requirements 42 to 47): a root script refuses with one short line with no path and a non-zero exit, before any copy. `rootScriptCopy.ts` fails the test when a Root_Variable line is not found exactly once. The process-timeout scan fails with the file and test name when a property test has `numRuns` over 100 and no explicit timeout, and when it cannot read `numRuns` as a number. `dailycap.py check` keeps its rule: it prints nothing and exits 1 on any unreadable, too big or malformed file. In the WSL run, a missing `node` writes `no-node` to the log and nothing is installed.
- **Fourth fix wave failures** (Requirements 48 to 53): a Doc_Rules function returns the offending lines and never throws for a text it cannot classify. `cap_decision` counts nothing for an End_Line with no `startedAt` string and never raises for a malformed record. A root script refuses with the exact one-line message of its fault and a non-zero exit, before any copy.
- **Fifth fix wave failures** (Requirements 54 to 57): a Doc_Rules function never throws for a text it cannot classify, and an unclosed fence is a hit and not an error. `uninstall.sh` refuses with one short line with no path and exit 1 before it removes anything, and prints `uninstall: refused, a link is in the way` for a link and `uninstall: refused, unsafe` for every other fault. In the WSL run, a missing `node` writes `no-node` to the log and nothing is installed.
- **Sixth fix wave failures** (Requirements 58 and 59): the readme test fails with the line it checked. In the WSL run, a missing `node` writes `no-node` to the log and nothing is installed.
- **Build-time failures** (Requirement 1): `verifyVendor` throws an `Error` whose message is exactly `hash` or `export`. `scripts/build.mjs` catches it, prints the message, and exits 1 without touching `package.json`, `package-lock.json` or `dist/`.
- **Fields_File write failure** (Requirement 2.10): if the flag write throws, the Census_Job does not append the Baseline line, logs nothing beyond the existing failure path, and exits 1, matching the behavior of a failed write today.
- **Lease conflicts** (Requirement 4): `LeaseHeld` is caught at the one call site in each of the Gateway and the Onboard_Script. The catch logs the single fixed word and returns without starting a run. A lease write I/O error (disk full, permission) is treated the same as `LeaseHeld`: no run starts.
- **Run-counter append failure** (Requirement 5.6): caught in `_finish_if_ended`, which leaves the lease in place, logs one fixed word, and lets the next round retry. It never raises out of `run_round`.
- **Unreadable files outside the Sandbox** (Requirement 6): `safe_read` and `safe_read_tail` raise `Refused` for oversized, non-regular, linked, or foreign-owned files. Every route catches `Refused` and returns the fixed refusal body with status 503. `autofix.py` catches it the same way and skips that round's read, logging one Refusal_Word.
- **Malformed flag records** (Requirement 7): `toFlagView` never throws. Any value it cannot classify becomes the `unrecognized` view. A thrown error elsewhere in rendering a flag is a bug, not an expected path, and is not caught silently.
- **Staging_Script faults** (Requirement 9): every refusal path raises `Refused`, which `main` catches to print `refused` and exit 1. An absent path raises `Absent`, which is caught separately and causes that one file to be skipped, not a script-wide failure. Any other exception is caught at the top of `main`, which prints `failed` and exits 1, never the exception's own message.
- **ACL parse failure** (Requirement 10): `parse_acl` raises `ValueError` on a header it does not recognize. `strip_fd` treats this the same as a refusal: it leaves the xattr untouched and reports failure for that path, rather than guessing at a format it cannot verify.
- **Token file problems** (Requirement 12): any `Refused` from reading the Bot_Token_File is caught and the Open_PR_Check proceeds exactly as it does when the file is absent.
- **Install-time ownership problems** (Requirement 10.8): the ownership-chain check returns a boolean rather than raising, so `install.sh` can print its own one short line with no path and exit 1 without a stack trace.

## Testing Strategy

**Unit and property mix.** Property-based tests give the input-space coverage for the pure logic in `src/` (fields, flags, push) and the pure or fake-backed logic in `backend/` (lease, safefile, autofix helpers, strip-acl parsing). Unit tests cover specific examples, wiring, and documentation content checks, which are not meaningful as properties: file existence, exact systemd unit contents, README sections, the one real end-to-end run against a temporary tree, and the manual owner proof described in `ops/README.md`.

**TypeScript.** Tests run under `vitest` with `fast-check` for property tests, matching the existing suite in `test/`. Each property test is configured for a minimum of 100 runs and is tagged with a comment in the form:

```ts
// Feature: crew-fixes-2, Property 6: diffFields partitions correctly
test.prop([arbOldFields, arbNewFields], { numRuns: 100 })('diffFields partitions correctly', (oldFields, newFields) => {
  // ...
});
```

New or changed property test files: `test/fields.scheme.property.test.ts` (Properties 3, 4, 5), `test/fields.diff.property.test.ts` (Properties 6, 7; Property 8 lives in `backend/tests/test_autofix_property.py` because `choose_key` is Python), `test/flags.countdrop.property.test.ts` (Properties 9, 10, 41), `test/flags.view.property.test.ts` (Properties 23, 24, 25), `test/push.laterok.property.test.ts` (Property 26), `test/summary.limit.property.test.ts` (Property 40, replacing the local count-drop assumptions in the existing `output.limits.property.test.ts`). The existing `countdrop.property.test.ts` and `no-local-fingerprint.test.ts` are updated to test the package-backed wrapper instead of the deleted local comparison, and `ops.grant-read.test.ts` / `ops.grant-read.preserve.test.ts` are deleted along with `grant-read.sh`.

**Python.** Tests run under the existing `scripts/test-py.mjs` setup. Where the backend tests already use `hypothesis` (as in `test_autofix_property.py` and `test_safefile_property.py`), new property tests follow the same pattern: a `given(...)` decorator with strategies for the varying inputs, at least 100 examples (Hypothesis's default is already 100), and a docstring or comment naming the design property. New or changed files: `backend/tests/test_lease_property.py` (Properties 11 through 16; Property 11 starts two real threads in a real temporary folder with no fake filesystem, and the expiry tests in Property 13 check the re-read of `by`, `key` and `startedAt`). A further test in the same file runs the command form `python3 -I <app folder>/backend/lease.py write <kind> <key> script` as a subprocess from a different working folder against a temporary app folder, which proves that the script form needs no import path and that `-m backend.lease` is not used, `backend/tests/test_finish_run_property.py` (Properties 17 through 20), `backend/tests/test_safefile_property.py` extended for Properties 21, 22, `backend/tests/test_open_pr_token_property.py` (Properties 38, 39), `backend/tests/test_autofix_property.py` extended for Properties 8 and 35, `backend/tests/test_strip_acl_property.py` (Property 33), new `backend/tests/autofix_fakes.py` additions for Property 42.

**Staging and ACL scripts.** `ops/census-push/stage-census.py` and `ops/census-push/strip-acl.py` have no package dependency, so their tests run as plain Python (`unittest` plus `hypothesis` where a property applies, matching the existing style of `test_safefile_property.py`) against a real temporary directory tree, because the behavior under test is filesystem-handle discipline that a mock would hide. These tests require Linux (`O_NOFOLLOW`, `dir_fd`, extended attributes) and are skipped with a stated reason on another platform, as the requirements note for the staging tests. They run on the server and in the check that precedes each release. New files: `backend/tests/test_stage_census.py` or an `ops/census-push/tests/` folder (Properties 27 through 31), `backend/tests/test_strip_acl_property.py` for the pure ACL-blob logic (Property 33, platform-independent since it works on bytes, not real xattrs) plus one real-filesystem example test for the end-to-end strip on a Linux fixture.

**Unit tests** cover: the exact `install.sh` and `uninstall.sh` behavior (existing `ops.install.test.ts` style, extended for the staging folder and the removed `grant-read.sh`); the systemd unit file contents for both services; the `SKILL.md` fingerprint step's command name, field name, stated length, and its position before the gate step; every README content requirement in Requirement 14; the version strings in Requirement 15; the build-output import check for Requirement 1.7; and the documented manual proof step for Requirement 11.7, which a human follows after install and which no test can execute.

**Text tests added by this review.** A text test on `scripts/onboard.sh` checks that the `kirocrew cron add` call carries `--minimal-context` and that the ONBOARD message starts with the Skill_Path and the read-first instruction. A text test on `scripts/vendor.json`, `package.json` and `package-lock.json` checks that no placeholder hash appears. The staging tests run the real `stage-census.py` as a normal user and pass that user's own uid and gid as the source owner, `--staging-uid` and the group.

**Red-green requirement.** Each of Requirements 1 to 13 has at least one test, written or adjusted so that it fails against the pre-fix code and passes against the post-fix code, per Requirement 16.


### Testing the fix wave (Requirements 19 to 32)

In this wave the test of each fix is written before the code of that fix, and each test fails on the code as it stands today. Property tests run at least 100 iterations and carry the tag `Feature: crew-fixes-2, Property N: ...`.

| Fix | Requirement | Property tests | Example and scan tests | Fails today because |
| --- | --- | --- | --- | --- |
| A | 19 | 43, 44 in `backend/tests/test_fakecron_property.py` | `ensure_job` fresh install; scan of `ctx.cron` calls in `autofix.py` against `FakeCron` | `add_job_async` gets `minimal_context` |
| B | 20 | 8 (updated) in `test_autofix_property.py`, 45 with `test/fixtures/flag-change-cases.json` | the `alpha` flags example | missing `changedCodes` read as empty |
| C | 21 | 46 in `backend/tests/test_dailycap_property.py` (runs a copy of `dailycap.py`), 47 with fake `python3` and `kirocrew` | ledger `{app start, app end, owner start}` is 2 of 3 | the shell counts every line |
| D | 22 | 48 in `test/runview.property.test.ts` | RunList with one `fix-end` record at `ok` has no `failed`, no `unknown request`; README sentence check | End_Line shown as `unknown request` |
| E | 23 | 49 in `backend/tests/test_stage_census.py`, 50 in `test/push.dropped.property.test.ts` | census of 9,000,184 bytes starts with `{"source"` | copy starts mid-line, no dropped record |
| F | 24 | 51 in `test_lease_property.py` with the rename-to-link-back test seam, 52 in `test_autofix_property.py` | script lease linked between read and removal stays; `False` keeps the lease; exception frees it; README text for the Run button | removal unlinks by name |
| G | 25 | 53 in `test_safefile_property.py` | `data/agent-runs` as a link; link at `data`; link at a file; link swapped after the check; scan of `backend/` for direct opens of Data_Folder paths | `/runs` follows the link |
| H | 26 | none | `onboard.sh` run with a fake `git` first on `PATH` records no call; scan of `scripts/` and `ops/` for `git`; message order check (Property 36); no `fix.lock` and no `# N.` comment in `onboard.sh` | the script runs `git fetch` |
| I | 27 | 54 and 56 in `test_root_only_property.py` | root-owned folder with group write refused; world-writable; ACL entry grants write to another user; group-writable file; 0755 with no ACL passes | check is owner and link only |
| J | 28 | 55 and 33 in `test_strip_acl_property.py`; real-filesystem examples on Linux | 0700 folder with a named entry ends `drwx------`; 0750 folder; 0600 file; folder with a default ACL | ACL is deleted, mask bits stay |
| K | 29 | none | `test_lease_property.py` copies `lease.py` to `<app>/backend/lease.py` and runs it from another folder; a planted `from backend import x` in the copy makes the run fail | the test runs the repository file |
| L | 30 | none | `tests/process-timeout.test.ts` scans `tests/` with the TypeScript parser | tests rely on the 5-second default |
| M | 31 | none | `tests/leftovers.test.ts` scans `src/push/store.ts` and the removed-name list; `tests/push.docs.test.ts` title no longer says `getfacl` | `laterSuccessExists` is present |

Linux-only tests (Properties 49, 51, 54, 55 on real handles) are skipped with a stated reason on other platforms and run on the server and in the check before each release, as the earlier staging tests do. Properties 54 and 55 also have a platform-independent half that works on ACL bytes and mode integers only.

Property-based testing applies to the pure and fake-backed logic above. It does not apply to fix H, K, L and M, which are checks of file content, layout and test structure. Those are example and scan tests.

Checkpoint 2 (see Order of the work) runs the whole suite, including the two scan tests of fixes L and M, before any vendor work starts.

### Testing the third fix wave (Requirements 42 to 47)

Each test is written before the code of its fix, run on the code as it stands, and its failing line is recorded before any code edit. A test that fails only because a name, a signature or a test seam is new does not count, and the oracle of a test is never the function under test.

| Item | Requirement | Property tests | Example and scan tests | Fails today because |
| --- | --- | --- | --- | --- |
| 1 | 42 | 57 in `tests/ops.install.test.ts` and `tests/ops.rootcopy.test.ts`, through `tests/helpers/rootScriptCopy.ts` | the table of each script names the test's own target list; production values of the Root_Variables and the PATH line in the unmodified text; one readme test per README for the install path | the old tests run against the real root paths, so four Linux-only cases fail, and each script names a root path in more than one place |
| 2 | 43 | 46 in `backend/tests/test_dailycap_property.py`, with an oracle built from the generated runs | three App start lines and no Ledger entry; a Ledger entry only; a start line and a Ledger entry for one run count once; `{app start, app end, owner start}` is 2 of 3 | the Cap_Decision ignores the start lines the App wrote |
| 3 | 44 | none | one readme test per file for each of the five rules | `ops/README.md` and `ops/server/README.md` hold a bare `kirocrew` command, a versioned venv path and "Run as `ubuntu`" (the bare `kirocrew` in the general steps of `README.md` stays) |
| 4 | 45 | none | `tests/ops.server.readme.test.ts` checks both lists exactly and the `config pending apply` step | section c holds a shorter list and no pending step |
| 5 | 46 | 20 in `backend/tests/test_finish_run_property.py` against an independent oracle | the scan of `tests/` for a property test with `numRuns` over 100 and no explicit timeout; the confirmation of the task 14.4 line against a mutated copy | the scan does not exist, and `tests/push.args.test.ts` uses the default timeout |

Property-based testing applies to items 1, 2 and 5 (p20), whose logic is a function of generated input. It does not apply to items 3 and 4, which are checks of document text, or to the timeout scan, which is a check of test structure. Those are example and scan tests.

Linux-only tests of this wave (the shell cases of `tests/ops.install.test.ts` and `tests/ops.rootcopy.test.ts`, and any Python test that needs `O_NOFOLLOW`) skip on Windows with a stated reason. Checkpoint 4 lists them and runs them on WSL Ubuntu (component 38).

### Testing the fourth fix wave (Requirements 48 to 53)

Each test is written before the code of its fix, run on the code as it stands, and its failing line is recorded before any code edit. The oracle of a test is never the function under test.

| Item | Requirement | Property tests | Example and scan tests | Fails today because |
| --- | --- | --- | --- | --- |
| Doc_Rules | 48 | 58 in `tests/docRules.test.ts`, over its own fixture lists | one flagged list and one allowed list for each of the four functions | the old run-as pattern misses "Run as the `ubuntu` user.", and the old `tests/readme.test.ts` check passes the `cd /home/ram/aavi-watch` block |
| End_Line cap | 49 | 59 in `backend/tests/test_dailycap_property.py`, with an oracle built from the generated records | only an End_Line holds a run; one run with three records counts once; an End_Line with `startedAt` yesterday and `at` today; an End_Line with no `startedAt` | `cap_decision` ignores the End_Line |
| Root script PATH | 50 | 60 and 61 in `tests/ops.install.test.ts` and `tests/ops.rootcopy.test.ts` | text test of line 1 to 3 of each of the three scripts; a temporary copy of `install.sh` where `refuse_link` prints the unsafe line | the three scripts have no `export PATH` line (`uninstall.sh` has no `PATH` line), and the old stderr check accepts either message |
| Server README | 51 | 62 in `tests/ops.server.readme.test.ts` | the tokens decode to the lists; the seven proof lines in order; the four Doc_Rules functions return `[]` | the file holds the `ls` line, the `rm` line, the `chown` sentence and the sentence that says to remove the file as root |
| PR tool and wording | 52 | 63 in `tests/ops.readme.test.ts` and `tests/readme.test.ts` | the two install commands; the four Doc_Rules functions return `[]` on each file; the onboard comment | `ops/README.md` lines 82 and 83 and 187, the sentence of line 309, `README.md` line 64 and `scripts/onboard.sh` line 9 |

Property-based testing applies to items 48 and 49, whose logic is a function of generated input. The checks of root script text, README text and the exact stderr are example tests: the text and the messages do not vary with input, except that Property 61 runs over the target and fault lists of the test, as Property 57 does. Property 62 and Property 63 are example tests over one file each and are listed as properties to tie each to its requirements.

The Linux-only tests of this wave (the shell cases of `tests/ops.install.test.ts` and `tests/ops.rootcopy.test.ts`) skip on Windows with a stated reason. Checkpoint 5 lists them and runs them on WSL Ubuntu (component 44).

### Testing the fifth fix wave (Requirements 54 to 57)

Each test is written before the code of its fix, run on the code as it stands, and its failing line is recorded before any code edit. The oracle of a test is never the function under test.

| Item | Requirement | Property tests | Example and scan tests | Fails today because |
| --- | --- | --- | --- | --- |
| General doc rules | 54 | 64 in `tests/docRules.test.ts`, over its own fixture lists | the flagged and allowed fixtures of component 45; the four functions over `README.md`, `ops/README.md`, `ops/server/README.md` and, for two of them, `scripts/onboard.sh` | the hits that the `Failing line:` bullet of task 16.18 lists by file and line |
| `uninstall.sh` gate | 55 | 65 in `tests/ops.uninstall.test.ts`, over the four faults | a clean chain passes and removes only paths inside the temporary root | the owner fault case: the script has no gate |
| Doc file wording | 56 | 66 in `tests/ops.server.readme.test.ts`, `tests/ops.readme.test.ts` and `tests/readme.test.ts` | the sentences of lines 72, 168, 104 to 108, 219, 221 and 332; the long form defined once in each of two files; `rootCommandsOnHome` on `README.md` | the hits of task 16.18 |

Property-based testing applies to the Doc_Rules fixtures and to the four faults of `uninstall.sh`, which run over lists of the test. Properties 65 and 66 are example tests over fixed lists and one file each, listed as properties to tie each to its requirements, as Properties 62 and 63 are. The Doc_Rules module is test support, and its fixtures are written out as text in the test file.

The Linux-only tests of this wave (the shell cases of `tests/ops.uninstall.test.ts`) skip on Windows with a stated reason. Checkpoint 6 lists them and runs them on WSL Ubuntu (component 48).

### Testing the sixth fix wave (Requirements 58 and 59)

The tests are written before the text change, run on the file as it stands, and their failing line is recorded before the edit. The oracle is the text of the requirement, never the file under test.

| Item | Requirement | Property tests | Example tests | Fails today because |
| --- | --- | --- | --- | --- |
| `ops/README.md` text fixes | 58 | 67 in `tests/ops.readme.test.ts`, over every Ubuntu_Form command of the file | step 2 holds the `cat` command; the sentences of lines 114 and 334 are present | line 91 names `git` with no path, step 2 holds no `cat` command, and the two sentences are absent |

Property 67 is an example test over one file, listed as a property to tie it to its requirements, as Properties 65 and 66 are. The tests of this wave run on Windows. Checkpoint 7 still runs `tests/ops.readme.test.ts` and `tests/docRules.test.ts` on WSL Ubuntu (component 50).