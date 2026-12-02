import os
import stat as statmod

from backend.safefile import Refused

STATE_FOLDER = "/home/ubuntu/.aavi-watch-state"
LOCK_FILE = os.path.join(STATE_FOLDER, "fix.lock")
LEDGER_FILE = os.path.join(STATE_FOLDER, "autofix.json")
RUNS_FILE = os.path.join(STATE_FOLDER, "onboard-runs.jsonl")


def ensure_state_folder(folder=STATE_FOLDER):
    """Create the folder with mode 0700, or tighten an existing one. Refuse a link or a non-folder."""
    try:
        os.makedirs(folder, mode=0o700, exist_ok=True)
        info = os.lstat(folder)
        if not statmod.S_ISDIR(info.st_mode):
            raise Refused()
        os.chmod(folder, 0o700)
    except OSError:
        raise Refused() from None


def lock_held(lock_path=LOCK_FILE):
    """True when anything sits at the lock path. A link or FIFO there counts as held, so the check fails closed."""
    try:
        os.lstat(lock_path)
    except FileNotFoundError:
        return False
    except OSError:
        return True
    return True
