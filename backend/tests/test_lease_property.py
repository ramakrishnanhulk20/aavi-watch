import contextlib
import io
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

from backend import lease

DRAWS = 120
RACE_REPEATS = 120
KEYS = ["detroit", "a", "chicago", "z" * 32, "x1", "city-name", ""]
POSIX = os.name == "posix"
BASE = datetime(2025, 3, 1, 12, 0, 0, tzinfo=timezone.utc)


def fmt(moment):
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def raw_record(kind, key, started, by, term=lease.LEASE_TERM):
    return {
        "kind": kind,
        "key": key,
        "startedAt": fmt(started),
        "expiresAt": fmt(started + timedelta(seconds=term)),
        "by": by,
    }


def put(folder, record):
    with open(os.path.join(folder, lease.LEASE_NAME), "w", encoding="utf-8") as handle:
        json.dump(record, handle)


def read_raw(folder):
    with open(os.path.join(folder, lease.LEASE_NAME), "rb") as handle:
        return handle.read()


def run_lease_copy(tmp, mutate=None, args=("write", "fix", "detroit", "script")):
    """Run a copy of lease.py laid out as production runs it.

    Only lease.py is copied to <tmp>/app/backend/lease.py, so an import of the
    rest of backend fails here as it would on the server. The state folder is
    <tmp>/state and the working folder is <tmp>/elsewhere.
    """
    app = os.path.join(tmp, "app", "backend")
    state = os.path.join(tmp, "state")
    elsewhere = os.path.join(tmp, "elsewhere")
    for folder in (app, state, elsewhere):
        os.makedirs(folder, exist_ok=True)
    copy = os.path.join(app, "lease.py")
    shutil.copy(os.path.abspath(lease.__file__), copy)
    if mutate is not None:
        with open(copy, encoding="utf-8") as handle:
            text = handle.read()
        with open(copy, "w", encoding="utf-8") as handle:
            handle.write(mutate(text))
    # sys.executable stands in for python3, which is not on PATH on every host.
    return subprocess.run(
        [sys.executable, "-I", copy, *args, "--state-dir", state],
        cwd=elsewhere,
        capture_output=True,
        text=True,
        timeout=60,
    )


class LeaseCase(unittest.TestCase):
    def folder(self):
        path = tempfile.mkdtemp(prefix="lease-")
        self.addCleanup(shutil.rmtree, path, True)
        return path


class RaceTest(LeaseCase):
    def test_property_11_exactly_one_winner(self):
        """**Validates: Requirements 4.4, 16.11**"""
        for _ in range(RACE_REPEATS):
            folder = self.folder()
            barrier = threading.Barrier(2)
            results = []

            def run(by):
                barrier.wait()
                try:
                    lease.write_lease(folder, "fix", "detroit", datetime.now(timezone.utc), by)
                    results.append("won")
                except lease.LeaseHeld:
                    results.append("held")
                except BaseException as exc:
                    results.append(repr(exc))

            threads = [threading.Thread(target=run, args=(by,)) for by in ("app", "script")]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()
            self.assertEqual(sorted(results), ["held", "won"])
            leftovers = [n for n in os.listdir(folder) if n != lease.LEASE_NAME]
            self.assertEqual(leftovers, [])
            self.assertIsNotNone(lease.read_lease(folder))


class WriteShapeTest(LeaseCase):
    def test_property_12_expiry_and_kind(self):
        """**Validates: Requirements 4.5, 16.12**"""
        rng = random.Random(12)
        for _ in range(DRAWS):
            folder = self.folder()
            kind = rng.choice(lease.KINDS)
            by = rng.choice(lease.WRITERS)
            key = rng.choice(KEYS)
            now = BASE + timedelta(seconds=rng.randrange(0, 10**8), microseconds=rng.randrange(0, 10**6))
            lease.write_lease(folder, kind, key, now, by)
            record = json.loads(read_raw(folder))
            started = datetime.strptime(record["startedAt"], "%Y-%m-%dT%H:%M:%SZ")
            expires = datetime.strptime(record["expiresAt"], "%Y-%m-%dT%H:%M:%SZ")
            self.assertEqual((expires - started).total_seconds(), 3900)
            self.assertEqual(record["kind"], kind)
            self.assertEqual(record["by"], by)
            self.assertEqual(record["key"], key)


class ReplaceTest(LeaseCase):
    def test_property_13_live_lease_is_never_replaced(self):
        """**Validates: Requirements 4.6, 4.8, 16.13**"""
        rng = random.Random(13)
        for _ in range(DRAWS):
            folder = self.folder()
            started = BASE + timedelta(seconds=rng.randrange(0, 10**6))
            put(folder, raw_record(rng.choice(lease.KINDS), rng.choice(KEYS), started, rng.choice(lease.WRITERS)))
            before = read_raw(folder)
            now = started + timedelta(seconds=rng.randrange(0, lease.LEASE_TERM))
            with self.assertRaises(lease.LeaseHeld):
                lease.write_lease(folder, "onboard", "other", now, "app")
            self.assertEqual(read_raw(folder), before)

    def test_property_13_expired_lease_is_replaced_when_unchanged(self):
        """**Validates: Requirements 4.8, 4.9**"""
        rng = random.Random(131)
        for _ in range(DRAWS):
            folder = self.folder()
            started = BASE + timedelta(seconds=rng.randrange(0, 10**6))
            put(folder, raw_record(rng.choice(lease.KINDS), rng.choice(KEYS), started, rng.choice(lease.WRITERS)))
            now = started + timedelta(seconds=lease.LEASE_TERM + rng.randrange(0, 10**5))
            lease.write_lease(folder, "onboard", "fresh", now, "script")
            record = json.loads(read_raw(folder))
            self.assertEqual(record["key"], "fresh")
            self.assertEqual(record["startedAt"], fmt(now))
            self.assertEqual(os.listdir(folder), [lease.LEASE_NAME])


class HeldStatesTest(LeaseCase):
    def check_held(self, folder):
        with self.assertRaises(lease.LeaseHeld):
            lease.read_lease(folder)
        with self.assertRaises(lease.LeaseHeld):
            lease.write_lease(folder, "fix", "detroit", BASE, "app")

    def test_property_14_unparsable_content_is_held(self):
        """**Validates: Requirements 4.13**"""
        rng = random.Random(14)
        good = raw_record("fix", "detroit", BASE, "app")
        samples = [
            b"",
            b"not json",
            b"[]",
            b"null",
            b"\xff\xfe\x00",
            json.dumps({**good, "kind": "other"}).encode(),
            json.dumps({**good, "by": "root"}).encode(),
            json.dumps({**good, "startedAt": "yesterday"}).encode(),
            json.dumps({k: v for k, v in good.items() if k != "expiresAt"}).encode(),
            json.dumps({**good, "key": 5}).encode(),
            b" " * (lease.MAX_LEASE_BYTES + 1),
        ]
        for _ in range(DRAWS):
            folder = self.folder()
            if rng.random() < 0.3:
                data = bytes(rng.randrange(256) for _ in range(rng.randrange(0, 60)))
                if data.startswith(b"{") or data.startswith(b"["):
                    data = b"x" + data
            else:
                data = rng.choice(samples)
            with open(os.path.join(folder, lease.LEASE_NAME), "wb") as handle:
                handle.write(data)
            self.check_held(folder)
            self.assertEqual(read_raw(folder), data)

    def test_property_14_non_regular_file_is_held(self):
        """**Validates: Requirements 4.13**"""
        folder = self.folder()
        os.mkdir(os.path.join(folder, lease.LEASE_NAME))
        self.check_held(folder)
        self.assertTrue(os.path.isdir(os.path.join(folder, lease.LEASE_NAME)))

    @unittest.skipUnless(POSIX, "O_NOFOLLOW and reliable symlinks exist on POSIX only")
    def test_property_14_link_is_held(self):
        """**Validates: Requirements 4.13**"""
        folder = self.folder()
        target = os.path.join(folder, "target.json")
        put(folder, raw_record("fix", "detroit", BASE, "app"))
        os.rename(os.path.join(folder, lease.LEASE_NAME), target)
        os.symlink(target, os.path.join(folder, lease.LEASE_NAME))
        self.check_held(folder)
        self.assertTrue(os.path.islink(os.path.join(folder, lease.LEASE_NAME)))

    @unittest.skipUnless(POSIX, "FIFOs exist on POSIX only")
    def test_property_14_fifo_is_held(self):
        """**Validates: Requirements 4.13**"""
        folder = self.folder()
        os.mkfifo(os.path.join(folder, lease.LEASE_NAME))
        self.check_held(folder)


class RefusalOutputTest(LeaseCase):
    def run_main(self, folder, key):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = lease.main(["write", "fix", key, "script", "--state-dir", folder])
        return code, out.getvalue()

    def test_property_15_refusal_prints_only_held(self):
        """**Validates: Requirements 4.15**"""
        rng = random.Random(15)
        for _ in range(DRAWS):
            folder = self.folder()
            key = rng.choice(["detroit", "secret-key", "a" * 20])
            mode = rng.choice(["live", "junk", "dir", "missing-folder"])
            if mode == "live":
                put(folder, raw_record("fix", "keeper", datetime.now(timezone.utc), "app"))
            elif mode == "junk":
                with open(os.path.join(folder, lease.LEASE_NAME), "w") as handle:
                    handle.write("junk /home/ubuntu/secret")
            elif mode == "dir":
                os.mkdir(os.path.join(folder, lease.LEASE_NAME))
            else:
                folder = os.path.join(folder, "gone")
            code, printed = self.run_main(folder, key)
            self.assertEqual(code, 1)
            self.assertEqual(printed, "held\n")

    def test_property_15_success_prints_nothing(self):
        folder = self.folder()
        code, printed = self.run_main(folder, "detroit")
        self.assertEqual((code, printed), (0, ""))


def expect_of(record, **extra):
    return {"by": record["by"], "key": record["key"], "startedAt": record["startedAt"], **extra}


def leftovers(folder):
    return [name for name in os.listdir(folder) if name != lease.LEASE_NAME]


class RemoveTest(LeaseCase):
    def test_property_16_remove_needs_the_same_by_key_and_start(self):
        """**Validates: Requirements 4.14, 24.1**"""
        rng = random.Random(16)
        for _ in range(DRAWS):
            folder = self.folder()
            started = BASE + timedelta(seconds=rng.randrange(0, 10**6))
            record = raw_record(rng.choice(lease.KINDS), rng.choice(KEYS), started, rng.choice(lease.WRITERS))
            put(folder, record)
            before = read_raw(folder)
            asked = expect_of(record)
            field = rng.choice([None, "by", "key", "startedAt"])
            if field == "by":
                asked["by"] = "script" if record["by"] == "app" else "app"
            elif field == "key":
                asked["key"] = record["key"] + "x"
            elif field == "startedAt":
                asked["startedAt"] = fmt(started + timedelta(seconds=rng.randrange(1, 99)))
            removed = lease.remove_lease(folder, asked)
            self.assertEqual(removed, field is None)
            self.assertEqual(os.listdir(folder), [] if removed else [lease.LEASE_NAME])
            if not removed:
                self.assertEqual(read_raw(folder), before)

    def test_property_16_absent_or_bad_lease_is_left_alone(self):
        folder = self.folder()
        asked = {"by": "app", "key": "detroit", "startedAt": fmt(BASE)}
        self.assertFalse(lease.remove_lease(folder, asked))
        with open(os.path.join(folder, lease.LEASE_NAME), "w") as handle:
            handle.write("junk")
        self.assertFalse(lease.remove_lease(folder, asked))
        self.assertEqual(read_raw(folder), b"junk")
        self.assertEqual(leftovers(folder), [])


class CheckedRemovalTest(LeaseCase):
    def tearDown(self):
        lease._after_rename = None

    def test_property_51_expired_clear_needs_an_expired_record(self):
        """**Validates: Requirements 24.1, 24.4**"""
        rng = random.Random(51)
        for _ in range(DRAWS):
            folder = self.folder()
            started = BASE + timedelta(seconds=rng.randrange(0, 10**6))
            record = raw_record("fix", rng.choice(KEYS), started, rng.choice(lease.WRITERS))
            put(folder, record)
            now = started + timedelta(seconds=rng.randrange(0, 2 * lease.LEASE_TERM))
            removed = lease.remove_lease(folder, expect_of(record, expired_at=now))
            self.assertEqual(removed, now >= started + timedelta(seconds=lease.LEASE_TERM))
            self.assertEqual(os.path.exists(os.path.join(folder, lease.LEASE_NAME)), not removed)
            self.assertEqual(leftovers(folder), [])

    def test_property_51_script_lease_linked_in_after_the_rename_stays(self):
        """**Validates: Requirements 24.1, 24.10**"""
        folder = self.folder()
        mine = raw_record("fix", "detroit", BASE, "app")
        theirs = raw_record("onboard", "chicago", BASE + timedelta(seconds=5), "script")
        put(folder, mine)
        lease._after_rename = lambda state_dir: put(state_dir, theirs)
        self.assertTrue(lease.remove_lease(folder, expect_of(mine)))
        self.assertEqual(json.loads(read_raw(folder)), theirs)
        self.assertEqual(leftovers(folder), [])

    def test_property_51_script_lease_planted_at_the_first_unlink_stays(self):
        """**Validates: Requirements 24.1, 37.1**"""
        folder = self.folder()
        mine = raw_record("fix", "detroit", BASE, "app")
        theirs = raw_record("onboard", "chicago", BASE + timedelta(seconds=5), "script")
        put(folder, mine)
        real_unlink = os.unlink
        calls = []

        def planting(*args, **kwargs):
            calls.append(args)
            if len(calls) == 1:
                put(folder, theirs)
            return real_unlink(*args, **kwargs)

        with mock.patch.object(lease.os, "unlink", planting):
            self.assertTrue(lease.remove_lease(folder, expect_of(mine)))
        self.assertGreaterEqual(len(calls), 1)
        self.assertEqual(json.loads(read_raw(folder)), theirs)
        self.assertEqual(leftovers(folder), [])

    def test_property_51_other_live_lease_at_the_link_back_is_left_in_place(self):
        """**Validates: Requirements 24.2, 24.3**"""
        folder = self.folder()
        stale = raw_record("fix", "detroit", BASE, "app")
        theirs = raw_record("onboard", "chicago", BASE + timedelta(seconds=5), "script")
        put(folder, stale)
        lease._after_rename = lambda state_dir: put(state_dir, theirs)
        wrong = expect_of(stale, key="other")
        self.assertFalse(lease.remove_lease(folder, wrong))
        self.assertEqual(json.loads(read_raw(folder)), theirs)
        self.assertEqual(leftovers(folder), [])

    def test_property_51_unexpected_record_is_put_back_unchanged(self):
        """**Validates: Requirements 24.2**"""
        folder = self.folder()
        record = raw_record("fix", "detroit", BASE, "script")
        put(folder, record)
        before = read_raw(folder)
        self.assertFalse(lease.remove_lease(folder, expect_of(record, by="app")))
        self.assertEqual(read_raw(folder), before)
        self.assertEqual(leftovers(folder), [])

    @unittest.skipUnless(POSIX, "links exist on POSIX only")
    def test_property_51_a_link_at_the_lease_path_is_put_back(self):
        """**Validates: Requirements 24.2**"""
        folder = self.folder()
        target = os.path.join(folder, "target.json")
        record = raw_record("fix", "detroit", BASE, "app")
        put(folder, record)
        os.rename(os.path.join(folder, lease.LEASE_NAME), target)
        os.symlink(target, os.path.join(folder, lease.LEASE_NAME))
        self.assertFalse(lease.remove_lease(folder, expect_of(record)))
        self.assertTrue(os.path.islink(os.path.join(folder, lease.LEASE_NAME)))
        self.assertEqual(sorted(os.listdir(folder)), ["agent.lease", "target.json"])

    def test_property_51_failed_link_back_logs_one_word_and_keeps_the_unique_name(self):
        """**Validates: Requirements 24.2**"""
        folder = self.folder()
        record = raw_record("fix", "detroit", BASE, "script")
        put(folder, record)
        with mock.patch.object(lease.os, "link", side_effect=PermissionError(1, "no")):
            with self.assertLogs("backend.lease", level="WARNING") as logged:
                self.assertFalse(lease.remove_lease(folder, expect_of(record, by="app")))
        self.assertEqual([r.getMessage() for r in logged.records], ["lease-restore-failed"])
        names = os.listdir(folder)
        self.assertEqual(len(names), 1)
        self.assertTrue(names[0].startswith(".lease.rm."))

    def test_property_51_expiry_clear_keeps_a_record_that_changed_since_the_read(self):
        """**Validates: Requirements 24.4**"""
        folder = self.folder()
        old = raw_record("fix", "detroit", BASE, "app")
        put(folder, old)
        now = BASE + timedelta(seconds=lease.LEASE_TERM + 10)
        newer = raw_record("onboard", "chicago", now, "script")
        real_read = lease.read_lease

        def swapping(state_dir):
            found = real_read(state_dir)
            put(state_dir, newer)
            return found

        with mock.patch.object(lease, "read_lease", swapping):
            with self.assertRaises(lease.LeaseHeld):
                lease.write_lease(folder, "fix", "mine", now, "app")
        self.assertEqual(json.loads(read_raw(folder)), newer)
        self.assertEqual(os.listdir(folder), [lease.LEASE_NAME])

    def test_remove_command_of_the_script_form(self):
        """**Validates: Requirements 24.4**"""
        tmp = self.folder()
        folder = os.path.join(tmp, "state")
        os.makedirs(folder)
        lease.write_lease(folder, "fix", "detroit", BASE, "script")

        wrong = run_lease_copy(tmp, args=("remove", "script", "chicago", fmt(BASE)))
        self.assertEqual((wrong.returncode, wrong.stdout), (1, ""))
        self.assertIsNotNone(lease.read_lease(folder))
        right = run_lease_copy(tmp, args=("remove", "script", "detroit", fmt(BASE)))
        self.assertEqual((right.returncode, right.stdout), (0, ""))
        self.assertIsNone(lease.read_lease(folder))


class ScriptTest(LeaseCase):
    def test_script_writes_then_second_call_prints_held(self):
        """**Validates: Requirements 4.4, 4.15, 29.1**"""
        tmp = self.folder()
        folder = os.path.join(tmp, "state")
        first = run_lease_copy(tmp)
        self.assertEqual((first.returncode, first.stdout), (0, ""))
        record = json.loads(read_raw(folder))
        self.assertEqual((record["kind"], record["key"], record["by"]), ("fix", "detroit", "script"))
        second = run_lease_copy(tmp)
        self.assertEqual(second.returncode, 1)
        self.assertEqual(second.stdout.strip(), "held")


if __name__ == "__main__":
    unittest.main()
