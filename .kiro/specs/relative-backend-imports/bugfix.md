# Bugfix Requirements Document

## Introduction

In app 0.5.0 (aavi-watch 77626e9), Crew could not load the app's routes or its on_startup hook. `backend/autofix.py` runs `from backend import state`. Inside Crew's gateway the name `backend` resolves to another app's package (`kiro_crew/apps/builtins/code_review_sage/backend`), so Python raised `ImportError: cannot import name 'state' from 'backend'`. Crew loads each app's modules under its own namespace, so an app module must never import its own siblings by the absolute name `backend`.

A search of every `backend/*.py` outside `backend/tests/` found four such imports, in three files. `backend/safefile.py` and `backend/__init__.py` have none. `backend/__init__.py` exists, so relative imports work.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN Crew loads `backend/autofix.py` under its own namespace THEN the system raises ImportError at line 7 (`from backend import state`) because `backend` resolves to another app's package

1.2 WHEN Crew loads `backend/autofix.py` under its own namespace THEN the system fails at line 8 (`from backend.safefile import Refused, log_refusal, safe_append, safe_read, safe_read_tail, safe_write`) for the same reason

1.3 WHEN Crew loads `backend/routes.py` under its own namespace THEN the system fails at line 10 (`from backend.safefile import Refused, log_refusal, safe_read, safe_write`), so the app's routes are not registered

1.4 WHEN Crew loads `backend/state.py` under its own namespace THEN the system fails at line 4 (`from backend.safefile import Refused`)

### Expected Behavior (Correct)

2.1 WHEN Crew loads `backend/autofix.py` under its own namespace THEN the system SHALL import `state` with `from . import state`, and `autofix.state` SHALL be the app's own state module

2.2 WHEN Crew loads `backend/autofix.py` under its own namespace THEN the system SHALL import the same six names with `from .safefile import Refused, log_refusal, safe_append, safe_read, safe_read_tail, safe_write`

2.3 WHEN Crew loads `backend/routes.py` under its own namespace THEN the system SHALL import with `from .safefile import Refused, log_refusal, safe_read, safe_write`, and the routes SHALL load

2.4 WHEN Crew loads `backend/state.py` under its own namespace THEN the system SHALL import with `from .safefile import Refused`

### Unchanged Behavior (Regression Prevention)

3.1 WHEN the modules are imported as `backend.*` from the repo root, as the tests in `backend/tests/` do, THEN the system SHALL CONTINUE TO import them and behave as before

3.2 WHEN any function in `autofix.py`, `routes.py`, `state.py` or `safefile.py` runs THEN the system SHALL CONTINUE TO return the same results as before, because only the four import lines change

3.3 WHEN `node scripts/test-py.mjs`, `npx vitest run` and `npx tsc --noEmit` run THEN the system SHALL CONTINUE TO pass, with no change to the existing tests or their counts apart from the one new test
