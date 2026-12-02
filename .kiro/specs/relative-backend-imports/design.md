# Relative Backend Imports Bugfix Design

## Overview

Three backend modules import their siblings by the absolute name `backend`. Crew loads each app under its own package name, and in its gateway `backend` is already taken by another app. The fix changes the four import lines to relative imports. Nothing else changes.

## Glossary

- **Bug_Condition (C)**: A module under `backend/` (not `backend/tests/`) imports a sibling by the absolute name `backend`.
- **Property (P)**: The module imports from its own package, whatever name Crew gave that package.
- **Preservation**: Behavior when imported as `backend.*` from the repo root, which the tests rely on.
- **Namespaced load**: Loading the package as `_kirocrew_app_aavi_watch.backend` with `importlib.util.spec_from_file_location`.

## Bug Details

### Bug Condition

The bug shows when the module is loaded under a name other than `backend` and another package named `backend` is already in `sys.modules`. The absolute import then reads the wrong package.

**Formal Specification:**
```
FUNCTION isBugCondition(line)
  INPUT: line, an import statement in a file backend/*.py (not backend/tests/)
  OUTPUT: boolean

  RETURN line matches "from backend import ..." OR "from backend.<name> import ..."
END FUNCTION
```

Confirmed by search of every `backend/*.py` outside `backend/tests/`. Exactly four lines match:

- `backend/autofix.py` line 7: `from backend import state`
- `backend/autofix.py` line 8: `from backend.safefile import Refused, log_refusal, safe_append, safe_read, safe_read_tail, safe_write`
- `backend/routes.py` line 10: `from backend.safefile import Refused, log_refusal, safe_read, safe_write`
- `backend/state.py` line 4: `from backend.safefile import Refused`

`backend/safefile.py` and `backend/__init__.py` have no match.

### Examples

- Crew loads `autofix.py` with a foreign `backend` in `sys.modules`: ImportError "cannot import name 'state' from 'backend'". Expected: loads, and `autofix.state` is the namespaced module.
- Crew loads `routes.py`: fails on `backend.safefile`. Expected: loads.
- A test imports `backend.autofix` from the repo root: works today and must keep working.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Imports as `backend.*` from the repo root keep working.
- Every function in the four modules returns what it did before.
- Existing tests in `backend/tests/` stay as they are.

**Scope:** Everything except the four import lines is untouched.

## Hypothesized Root Cause

The imports were written for the repo root, where `backend` is the right name. Crew gives each app its own namespace, so the absolute name is wrong there. The error text in the fault names the foreign package path, which confirms the cause. No other cause is likely.

## Correctness Properties

Property 1: Bug Condition - Modules load under a Crew namespace

_For any_ module in {autofix, routes} loaded as `_kirocrew_app_aavi_watch.backend.<name>` while a decoy `backend` package without `state` or `safefile` is in `sys.modules`, the fixed code SHALL import without error, and `autofix.state` SHALL be `_kirocrew_app_aavi_watch.backend.state`.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4**

Property 2: Preservation - Root-level imports and behavior

_For any_ import of the modules as `backend.*` from the repo root, and any call into them, the fixed code SHALL behave as the original did.

**Validates: Requirements 3.1, 3.2, 3.3**

## Fix Implementation

### Changes Required

**File**: `backend/autofix.py`, line 7 and 8
1. `from backend import state` becomes `from . import state`
2. `from backend.safefile import ...` becomes `from .safefile import ...`, same names

**File**: `backend/routes.py`, line 10: `from .safefile import Refused, log_refusal, safe_read, safe_write`

**File**: `backend/state.py`, line 4: `from .safefile import Refused`

`state.py` is loaded by `autofix.py` through `from . import state`, so it is covered by the same test.

## Testing Strategy

### Validation Approach

Write the new test first and watch it fail, then fix and watch it pass.

### Exploratory Bug Condition Checking

**Test Plan**: `backend/tests/test_crew_namespace_import.py`, a `unittest` file like the others. Python files have no header rule: `tests/headers.test.ts` only checks `*.test.ts`. No header is needed.

Steps in the test:
1. In setUp, snapshot `sys.modules` (a copy of the dict).
2. Call `fake_aiohttp.install()` first, as `test_routes.py` does, so `routes.py` can import aiohttp.
3. Put a decoy module named `backend` in `sys.modules`, with no `state` and no `safefile`, and remove other `backend.*` entries so the decoy is what a name lookup finds.
4. Build `_kirocrew_app_aavi_watch` and `_kirocrew_app_aavi_watch.backend` as packages. The second comes from `spec_from_file_location` with `submodule_search_locations` set to the backend folder. Register both in `sys.modules`.
5. Load `autofix` and `routes` through the namespaced package.
6. Assert both import, and `autofix.state is sys.modules["_kirocrew_app_aavi_watch.backend.state"]`, and it is not from the decoy.
7. In tearDown, restore `sys.modules` exactly: clear it and update from the snapshot, so the real `backend` entry and its submodules return and every `_kirocrew_app_aavi_watch*` entry is gone. Also restore the original `aiohttp` entries, which the snapshot covers.

**Expected Counterexamples**: ImportError "cannot import name 'state' from 'backend'" on unfixed code.

### Fix Checking

```
FOR ALL module IN {autofix, routes} DO
  load module under _kirocrew_app_aavi_watch.backend with decoy present
  ASSERT no ImportError AND autofix.state is the namespaced state
END FOR
```

### Preservation Checking

The existing Python suite (97 tests, 21 skipped before the fault) imports by `backend.*` and must pass unchanged. It is the preservation test for this fix.

### Unit Tests

- The new namespace test, with one case per module.

### Property-Based Tests

- None added. The input space is two files, so a fixed example is enough.

### Integration Tests

- `node scripts/test-py.mjs`, `npx vitest run`, `npx tsc --noEmit`.
