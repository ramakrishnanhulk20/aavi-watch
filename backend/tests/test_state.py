import os
import shutil
import stat
import tempfile
import unittest
from datetime import datetime, timezone

from backend import lease, state
from backend.safefile import Refused

POSIX = hasattr(os, "mkfifo") and hasattr(os, "O_NOFOLLOW")


class StateFolder(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="state-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_constant_and_files_live_in_the_state_folder(self):
        self.assertEqual(state.STATE_FOLDER, "/home/ubuntu/.aavi-watch-state")
        for path in (state.LEDGER_FILE, state.RUNS_FILE):
            self.assertEqual(os.path.dirname(path), state.STATE_FOLDER)
        self.assertFalse(hasattr(state, "LOCK_FILE"))
        self.assertFalse(hasattr(state, "lock_held"))
        self.assertEqual(lease.LEASE_NAME, "agent.lease")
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

    def test_lease_check_returns_free_then_held(self):
        self.assertIsNone(lease.read_lease(self.root))
        lease.write_lease(self.root, "fix", "alpha", datetime.now(timezone.utc), "app")
        held = lease.read_lease(self.root)
        self.assertEqual((held["kind"], held["key"], held["by"]), ("fix", "alpha", "app"))

    def test_a_malformed_lease_counts_as_held(self):
        with open(os.path.join(self.root, lease.LEASE_NAME), "w", encoding="utf-8") as handle:
            handle.write("not json")
        with self.assertRaises(lease.LeaseHeld):
            lease.read_lease(self.root)

    @unittest.skipUnless(POSIX, "needs links")
    def test_a_link_at_the_lease_path_counts_as_held(self):
        os.symlink(os.path.join(self.root, "nowhere"), os.path.join(self.root, lease.LEASE_NAME))
        with self.assertRaises(lease.LeaseHeld):
            lease.read_lease(self.root)

if __name__ == "__main__":
    unittest.main()
