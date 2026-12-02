# Census Push Read Access Bugfix Design

## Overview

The push runs as `aavi-census` and reads two files through ACL entries set once by `install.sh`. Crew's chmod of `~/.kiro/crew` zeroes that folder's mask, and an app update drops the entries on the replaced folder. The fix adds a root-owned script, `ops/census-push/grant-read.sh`, installed to `/opt/aavi-census/grant-read.sh`. The push unit runs it before every run with `ExecStartPre=+`. The script re-applies today's entries, recalculates each mask, and refuses on a link or a foreign owner. `install.sh` calls the installed script instead of keeping its own `setfacl` lines.

## Glossary

- **Bug_Condition (C)**: The push unit starts while a folder's mask is `---` or an entry is missing on the app, data or file path
- **Property (P)**: After the pre-step, `aavi-census` has effective `x` on every folder and `r` on both files, and nothing more
- **Preservation**: The unit's `User=` and sandbox lines, the granted entries, the install refusals, and uninstall behavior stay as they are
- **grant-read.sh**: The new root-owned script that re-applies the entries
- **mask**: The ACL entry that caps every named-user and group entry. `chmod` on a folder sets it to the group bits
- **`+` prefix**: A systemd `ExecStartPre=` prefix that runs only that step with full privileges and no sandbox

## Bug Details

### Bug Condition

The push fails when the effective access of `aavi-census` is lost before the run. Nothing in the unit restores it.

**Formal Specification:**
```
FUNCTION isBugCondition(state)
  INPUT: state of type PathAccessState (per-path ACL entries and masks)
  OUTPUT: boolean

  RETURN EXISTS p IN [/home/ubuntu, /home/ubuntu/.kiro, /home/ubuntu/.kiro/crew,
                      /home/ubuntu/.kiro/crew/apps, APP, APP/data]
           WHERE NOT effective(state, p, 'aavi-census', 'x')
         OR EXISTS f IN [APP/data/census.jsonl, APP/data/fields.jsonl]
           WHERE f exists AND NOT effective(state, f, 'aavi-census', 'r')
END FUNCTION
```

### Examples

- Crew restart: `~/.kiro/crew` shows `user:aavi-census:--x` with `mask::---`, so effective access is `---`. Push prints "refused unreadable". Expected: push reads the files.
- App update: the new app folder has no `aavi-census` entry. Expected: the pre-step adds `x` to it, `x` to `data`, and `r` to both files.
- Link at `/home/ubuntu/.kiro`: expected is `grant-read: refused`, exit non-zero, no `setfacl` call.
- Edge: `fields.jsonl` does not exist yet. Expected: it is skipped, the rest is applied, exit 0.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- The unit keeps `User=aavi-census`, `Group=aavi-census`, `CapabilityBoundingSet=`, `NoNewPrivileges=yes`, `ProtectSystem=strict`, `ProtectHome=read-only` and every other current line. Only one line is added.
- Entries stay `x` on folders, `x` on data, `r` on the two files. No default ACL.
- `install.sh` refusals (not root, folder not root-owned, link in the way) keep their messages.
- `uninstall.sh` is unchanged. Its `rm -rf /opt/aavi-census` already removes the script.

**Scope:**
Everything except the start of the push unit and the grant step of `install.sh` is unaffected.

## Hypothesized Root Cause

1. **One-time grant**: Access is set only at install time. Crew's chmod (mask reset) and the app update (entry dropped) both happen later, and nothing re-applies the grant.
2. **Mask dependence**: A named-user entry is only effective through the mask. `chmod` on a folder with an ACL rewrites the mask, so the entry survives but does nothing.
3. **App folder replacement**: An update swaps the folder, and ACLs belong to the inode, so they are lost.

## Correctness Properties

Property 1: Bug Condition - Access is restored before each push

_For any_ start of the push unit where the bug condition holds, the fixed unit SHALL run `/opt/aavi-census/grant-read.sh` as root first, and the script SHALL re-apply `x` on each folder from `/home/ubuntu` to the app folder, `x` on the data folder and `r` on each existing census file, each with the mask recalculated, using `setfacl -P`.

**Validates: Requirements 2.1, 2.2, 2.3, 2.5**

Property 2: Bug Condition - Refusal on a link or foreign owner

_For any_ path component in the script's fixed list that is a symbolic link or has an owner other than `ubuntu` or `root`, the script SHALL print one fixed message with no path, call no `setfacl`, and exit non-zero.

**Validates: Requirements 2.4**

Property 3: Preservation - Unit, entries and install behavior unchanged

_For any_ input where the bug condition does NOT hold, and for every line of the unit other than the new `ExecStartPre`, the fixed code SHALL match the original: same `User=` and sandbox lines, same entry set with nothing added, same `install.sh` refusals, same `uninstall.sh` removal.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5**

## Fix Implementation

### Changes Required

**File**: `ops/census-push/grant-read.sh` (new)

1. **Fixed paths**: Literals for `/home/ubuntu`, `.kiro`, `crew`, `apps`, the app folder, the data folder and the two files. No arguments, no environment input.
2. **Checks first, grants after**: For `/home`, each folder, the data folder and each existing file, read `stat -c '%U %F'`. `stat` does not follow the last component. Any `symbolic link` or an owner outside `ubuntu` and `root` prints `grant-read: refused` to stderr and exits 1 before any change. A missing census file is skipped.
3. **Grant**: `setfacl -P -m u:aavi-census:x` on folders, `-m u:aavi-census:r` on the two files. The script never passes `-n`, so `setfacl` recalculates the mask and the entry becomes effective. It sets no default entry.
4. **Failure**: A failed `setfacl` prints `grant-read: fail acl` and exits 1. No path or tool message is printed.

**File**: `ops/census-push/aavi-census-push.service`

5. Add `ExecStartPre=+/opt/aavi-census/grant-read.sh` in `[Service]`. Change no other line.

**File**: `ops/census-push/install.sh`

6. **Decision: install.sh calls the installed script.** Reason: one list of entries cannot drift from a second copy. Cost: the grant step now needs the script installed first, and one more path joins the link check. The script is installed with `install -m 0755 -o root -g root "$here/grant-read.sh" /opt/aavi-census/grant-read.sh`, and `/opt/aavi-census/grant-read.sh` joins the link-check list. The three grant blocks are replaced by one call to it. The "skip not there yet" message goes, because the pre-step grants on every run.

**File**: `ops/census-push/uninstall.sh`

7. No change. It runs `rm -rf /opt/aavi-census`, which removes the script. A test pins this.

**File**: `ops/README.md`

8. In the census push section, explain that the step exists because Crew's chmod resets the mask and an app update drops the entry. Update the install and "what it can reach" text to say the grant is re-applied before every run. `tests/ops.readme.test.ts` gains a check for it.

**Known limits**: The check and the grant are not atomic. `ubuntu` owns the folders on the path and could swap a folder for a link between them. `-P` stops a link at the last component only. The effect is bounded to `x` or `r` for `aavi-census` on the target, and the script runs on a fixed timer, so this is accepted and stated here. The script uses `PATH` lookup for `stat` and `setfacl` so tests can fake them. systemd supplies a fixed `PATH` to the unit.

## Testing Strategy

### Validation Approach

First show that the unit lacks the pre-step and the script is missing. Then show the fix and that nothing else moved. Shell-run cases use fake commands in a temporary `PATH` and skip on Windows, as in `push.ops.test.ts`. Text cases run everywhere.

### Exploratory Bug Condition Checking

**Goal**: Show the missing pre-step on unfixed code.

**Test Plan**: Add `tests/ops.grant-read.test.ts` with a text check that the unit holds `ExecStartPre=+/opt/aavi-census/grant-read.sh` and that `ops/census-push/grant-read.sh` exists.

**Test Cases**:
1. **Unit line**: unit holds the `ExecStartPre=+` line (fails on unfixed code)
2. **Script exists**: `grant-read.sh` is present (fails on unfixed code)

**Expected Counterexamples**:
- The unit has no `ExecStartPre` and the file is absent.
- Cause: access is only ever granted by `install.sh`.

### Fix Checking

**Goal**: Every start re-applies the entries, and every link or foreign owner is refused.

**Pseudocode:**
```
FOR ALL state WHERE isBugCondition(state) DO
  run grant-read.sh_fixed
  ASSERT setfacl calls = exactly the expected entry list AND all use -P AND none use -n or -d
END FOR
FOR ALL component IN fixedPathList DO
  make component a link (or foreign owner)
  ASSERT exit != 0 AND stderr = "grant-read: refused" AND no setfacl call AND stderr holds no path
END FOR
```

### Preservation Checking

**Goal**: Everything outside the new line and the grant step is unchanged.

**Pseudocode:**
```
FOR ALL line IN originalUnit DO
  ASSERT line IN fixedUnit
END FOR
ASSERT fixedUnit minus ExecStartPre = originalUnit
```

**Testing Approach**: Property-based testing over the unit lines and over the path list, because both are small closed sets that a table can cover fully.

**Test Plan**: Observe the current unit and `install.sh` refusals on unfixed code, pin them, and re-run after the fix.

**Test Cases**:
1. **Unit lines**: the current unit lines are all still present, and `User=` appears once
2. **Install refusals**: not root, root-owned folder rule and link refusal still work
3. **Uninstall**: still removes `/opt/aavi-census` and holds no `db.url` read

### Unit Tests

- Text: script holds `setfacl -P`, no `-n`, no `-d`, no `m::`
- Text: `install.sh` installs the script root-owned, mode 0755, and calls it
- Text: README mentions the mask reset and the dropped entry
- `sh -n` on `grant-read.sh`

### Property-Based Tests

- For each path component and each failure kind (link, foreign owner), the script refuses with no `setfacl` call
- For random subsets of existing census files, the `setfacl` calls match the expected list exactly

### Integration Tests

- Shell-run `grant-read.sh` with fake `stat` and `setfacl` and compare the recorded calls to the entry list
- Shell-run `install.sh` with fakes and check the `install` call for the script (skips on Windows)
