import os
import shutil
import stat
import tempfile
import unittest

from backend import state
from backend.safefile import Refused

POSIX = hasattr(os, "mkfifo") and hasattr(os, "O_NOFOLLOW")


class StateFolder(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="state-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_constant_and_files_live_in_the_state_folder(self):
        self.assertEqual(state.STATE_FOLDER, "/home/ubuntu/.aavi-watch-state")
        for path in (state.LOCK_FILE, state.LEDGER_FILE, state.RUNS_FILE):
            self.assertEqual(os.path.dirname(path), state.STATE_FOLDER)
        self.assertEqual(os.path.basename(state.LOCK_FILE), "fix.lock")
        self.assertEqual(os.path.basename(state.LEDGER_FILE), "autofix.json")
        self.assertEqual(os.path.basename(state.RUNS_FILE), "onboard-runs.jsonl")

    @unittest.skipUnless(POSIX, "needs POSIX modes")
    def test_missing_folder_is_created_with_mode_0700(self):
        folder = os.path.join(self.root, "a", "state")
        state.ensure_state_folder(folder)
        self.assertEqual(stat.S_IMODE(os.stat(folder).st_mode), 0o700)

    @unittest.skipUnless(POSIX, "needs POSIX modes")
    def test_looser_mode_is_fixed_to_0700(self):
        folder = os.path.join(self.root, "state")
        os.mkdir(folder, 0o777)
        os.chmod(folder, 0o755)
        state.ensure_state_folder(folder)
        self.assertEqual(stat.S_IMODE(os.stat(folder).st_mode), 0o700)

    @unittest.skipUnless(POSIX, "needs links")
    def test_a_link_in_place_of_the_folder_is_refused(self):
        target = os.path.join(self.root, "elsewhere")
        os.mkdir(target)
        folder = os.path.join(self.root, "state")
        os.symlink(target, folder)
        with self.assertRaises(Refused):
            state.ensure_state_folder(folder)

    def test_lock_check_returns_free_then_held(self):
        lock = os.path.join(self.root, "fix.lock")
        self.assertFalse(state.lock_held(lock))
        with open(lock, "w"):
            pass
        self.assertTrue(state.lock_held(lock))

    @unittest.skipUnless(POSIX, "needs links")
    def test_a_link_at_the_lock_path_counts_as_held(self):
        lock = os.path.join(self.root, "fix.lock")
        os.symlink(os.path.join(self.root, "nowhere"), lock)
        self.assertTrue(state.lock_held(lock))


if __name__ == "__main__":
    unittest.main()
