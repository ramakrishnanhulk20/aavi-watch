import json
import os
import shutil
import tempfile
import threading
import unittest
from types import SimpleNamespace

from backend.tests import fake_aiohttp

fake_aiohttp.install()

from backend import routes, safefile  # noqa: E402
from backend.tests.fake_aiohttp import FakeRequest  # noqa: E402
from backend.tests.test_routes import FIXTURE, FakeCron, STORED_NAME, STORED_OWNER, run  # noqa: E402

POSIX = hasattr(os, "mkfifo") and hasattr(os, "O_NOFOLLOW")
WAIT_SECONDS = 5

COUNT_DROP = {
    "kind": "count-drop",
    "since": "2025-01-02T00:00:00Z",
    "lead": {"previous": 100, "current": 80},
    "unknown": {"previous": 50, "current": 50},
}


class Logger:
    def __init__(self):
        self.lines = []

    def warning(self, text, *args):
        self.lines.append(text % args if args else text)


class SafeRouteCase(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.outside = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.addCleanup(shutil.rmtree, self.outside, True)
        self.build_list = os.path.join(self.outside, "dist-sources.json")
        shutil.copyfile(FIXTURE, self.build_list)
        original = routes.BUILD_SOURCES_FILE
        routes.BUILD_SOURCES_FILE = self.build_list
        self.addCleanup(setattr, routes, "BUILD_SOURCES_FILE", original)
        self.logger = Logger()
        cron = FakeCron([{"id": "job-1", "name": STORED_NAME, "created_by": STORED_OWNER}])
        self.ctx = SimpleNamespace(data_dir=self.dir, cron=cron, logger=self.logger)

    def path(self, name):
        return os.path.join(self.dir, name)

    def write(self, name, text):
        with open(self.path(name), "w", encoding="utf-8") as handle:
            handle.write(text)

    def call(self, handler, body=b""):
        # A thread, so a route that blocks on a FIFO fails the test instead of hanging it.
        box = []
        worker = threading.Thread(target=lambda: box.append(run(handler(FakeRequest(body), self.ctx))), daemon=True)
        worker.start()
        worker.join(WAIT_SECONDS)
        self.assertFalse(worker.is_alive(), "route blocked")
        return box[0]


@unittest.skipUnless(POSIX, "needs links and FIFOs")
class UnsafeFileTests(SafeRouteCase):
    def plant(self, kind, name, readable_text):
        target = os.path.join(self.outside, "target-" + name)
        with open(target, "w", encoding="utf-8") as handle:
            handle.write(readable_text)
        path = self.path(name)
        if kind == "link":
            os.symlink(target, path)
        elif kind == "fifo":
            os.mkfifo(path)
        else:
            os.mkdir(path)

    def test_flags_file_that_is_a_link_fifo_or_folder_reads_as_empty(self):
        for kind in ("link", "fifo", "folder"):
            with self.subTest(kind=kind):
                self.plant(kind, "flags.json", json.dumps({"testford": "secret"}))
                reply = self.call(routes.get_flags)
                self.assertEqual((reply.status, reply.body), (200, {"flags": {}}))
                self.assertIn("refused", self.logger.lines)
                if kind == "folder":
                    os.rmdir(self.path("flags.json"))
                else:
                    os.remove(self.path("flags.json"))

    def test_census_file_that_is_a_link_fifo_or_folder_gives_no_lines(self):
        line = json.dumps(
            {"source": "testford", "takenAt": "2025-01-02T00:00:00Z", "total": 10, "counts": {"lead": 6}}
        )
        shutil.copyfile(FIXTURE, self.path("sources.json"))
        for kind in ("link", "fifo", "folder"):
            with self.subTest(kind=kind):
                self.plant(kind, "census.jsonl", line + "\n")
                reply = self.call(routes.get_summary)
                self.assertEqual(reply.status, 200)
                self.assertEqual({s["state"] for s in reply.body["sources"]}, {"none"})
                if kind == "folder":
                    os.rmdir(self.path("census.jsonl"))
                else:
                    os.remove(self.path("census.jsonl"))

    def test_sources_file_that_is_a_link_fifo_or_folder_gives_an_empty_summary(self):
        for kind in ("link", "fifo", "folder"):
            with self.subTest(kind=kind):
                with open(FIXTURE, encoding="utf-8") as handle:
                    self.plant(kind, "sources.json", handle.read())
                reply = self.call(routes.get_summary)
                self.assertEqual((reply.status, reply.body), (200, {"sources": []}))
                if kind == "folder":
                    os.rmdir(self.path("sources.json"))
                else:
                    os.remove(self.path("sources.json"))

    def test_run_folder_that_is_a_link_lists_nothing(self):
        real = os.path.join(self.outside, "runs")
        os.mkdir(real)
        with open(os.path.join(real, "r1.json"), "w", encoding="utf-8") as handle:
            handle.write(json.dumps({"status": "ok"}))
        os.symlink(real, self.path(routes.RUNS_DIR))
        self.assertEqual(self.call(routes.get_runs).body, {"runs": []})

    def test_a_run_file_that_is_a_link_is_skipped(self):
        os.mkdir(self.path(routes.RUNS_DIR))
        target = os.path.join(self.outside, "t.json")
        with open(target, "w", encoding="utf-8") as handle:
            handle.write(json.dumps({"status": "secret"}))
        os.symlink(target, os.path.join(self.path(routes.RUNS_DIR), "r1.json"))
        with open(os.path.join(self.path(routes.RUNS_DIR), "r2.json"), "w", encoding="utf-8") as handle:
            handle.write(json.dumps({"status": "ok"}))
        self.assertEqual(self.call(routes.get_runs).body, {"runs": [{"status": "ok"}]})

    def test_a_link_at_the_flags_temporary_name_never_writes_its_target(self):
        self.write("flags.json", json.dumps({"testford": "x"}))
        decoy = os.path.join(self.outside, "decoy")
        with open(decoy, "wb") as handle:
            handle.write(b"keep")
        planted = ".tmp-planted"
        os.symlink(decoy, self.path(planted))
        original = safefile._temp_name
        safefile._temp_name = lambda: planted
        self.addCleanup(setattr, safefile, "_temp_name", original)
        reply = self.call(routes.post_clear_flag, json.dumps({"key": "testford"}).encode("utf-8"))
        self.assertEqual(reply.status, 500)
        with open(decoy, "rb") as handle:
            self.assertEqual(handle.read(), b"keep")
        with open(self.path("flags.json"), encoding="utf-8") as handle:
            self.assertEqual(json.load(handle), {"testford": "x"})


class FlagFeedTests(SafeRouteCase):
    def test_count_drop_record_comes_back_unchanged(self):
        flags = {"testford": COUNT_DROP}
        self.write("flags.json", json.dumps(flags))
        reply = self.call(routes.get_flags)
        self.assertEqual((reply.status, reply.body), (200, {"flags": flags}))

    def test_count_drop_and_field_change_records_share_the_feed(self):
        field = {"since": "2025-01-01T00:00:00Z", "oldHash": "a" * 8, "newHash": "b" * 8}
        flags = {"testford": COUNT_DROP, "exampleville": field}
        self.write("flags.json", json.dumps(flags))
        self.assertEqual(self.call(routes.get_flags).body, {"flags": flags})

    def test_a_count_drop_flag_can_be_cleared(self):
        self.write("flags.json", json.dumps({"testford": COUNT_DROP}))
        reply = self.call(routes.post_clear_flag, json.dumps({"key": "testford"}).encode("utf-8"))
        self.assertEqual(reply.body, {"cleared": True})
        self.assertEqual(self.call(routes.get_flags).body, {"flags": {}})


class BuildListTests(SafeRouteCase):
    def test_a_key_only_in_the_run_time_list_is_not_valid_for_clear_flag(self):
        self.write("sources.json", json.dumps({"sources": [{"key": "planted", "name": "x", "publisherPage": "y"}]}))
        self.write("flags.json", json.dumps({"planted": "x"}))
        reply = self.call(routes.post_clear_flag, json.dumps({"key": "planted"}).encode("utf-8"))
        self.assertEqual(reply.status, 404)
        self.assertEqual(self.call(routes.get_flags).body, {"flags": {"planted": "x"}})

    def test_a_key_in_the_build_list_is_valid_whatever_the_run_time_list_holds(self):
        self.write("sources.json", json.dumps({"sources": []}))
        self.write("flags.json", json.dumps({"testford": "x"}))
        reply = self.call(routes.post_clear_flag, json.dumps({"key": "testford"}).encode("utf-8"))
        self.assertEqual(reply.body, {"cleared": True})


if __name__ == "__main__":
    unittest.main()
