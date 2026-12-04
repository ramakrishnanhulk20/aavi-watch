import asyncio
import json
import os
import random
import re
import shutil
import tempfile
import unittest
from types import SimpleNamespace

from backend.tests import fake_aiohttp

fake_aiohttp.install()

from backend import routes  # noqa: E402
from backend.tests.fake_aiohttp import FakeRequest  # noqa: E402

FIXTURE = os.path.join(os.path.dirname(__file__), "fixtures", "sources.json")
KEY_RE = re.compile(r"[a-z][a-z0-9]{0,31}")
SHORT_KEY = "a"
LONG_KEY = "abcdefghijklmnopqrstuvwxyz012345"
DRAWS = 120
STORED_NAME = "aavi-watch/daily-census"
STORED_OWNER = "app:aavi-watch"


def crew_accepts(item):
    method = getattr(item, "method", None)
    path = getattr(item, "path", None)
    handler = getattr(item, "handler", None)
    return (
        isinstance(method, str)
        and method.upper() in ("GET", "POST", "PUT", "DELETE", "PATCH")
        and isinstance(path, str)
        and len(path) <= 512
        and callable(handler)
    )


def run(coro):
    return asyncio.run(coro)


class FakeCron:
    def __init__(self, jobs):
        self.jobs = jobs
        self.calls = []

    def list_jobs(self):
        return self.jobs

    async def set_enabled_async(self, job_id, enabled):
        self.calls.append((job_id, enabled))
        return True


def snapshot(folder):
    state = {}
    for base, _dirs, files in os.walk(folder):
        for name in files:
            path = os.path.join(base, name)
            with open(path, "rb") as handle:
                state[os.path.relpath(path, folder)] = handle.read()
    return state


class RouteCase(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        shutil.copyfile(FIXTURE, os.path.join(self.dir, "sources.json"))
        self.dist = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dist, True)
        self.build_list = os.path.join(self.dist, "sources.json")
        shutil.copyfile(FIXTURE, self.build_list)
        original = routes.BUILD_SOURCES_FILE
        routes.BUILD_SOURCES_FILE = self.build_list
        self.addCleanup(setattr, routes, "BUILD_SOURCES_FILE", original)
        self.cron = FakeCron([{"id": "job-1", "name": STORED_NAME, "created_by": STORED_OWNER}])
        self.ctx = SimpleNamespace(data_dir=self.dir, cron=self.cron)

    def call(self, handler, body=b""):
        return run(handler(FakeRequest(body), self.ctx))

    def post_json(self, handler, value):
        return self.call(handler, json.dumps(value).encode("utf-8"))

    def write(self, name, text):
        with open(os.path.join(self.dir, name), "w", encoding="utf-8") as handle:
            handle.write(text)


class ResponseShapeTests(RouteCase):
    def test_register_routes_lists_six_routes(self):
        listed = routes.register_routes(self.ctx)
        self.assertEqual(len(listed), 6)
        for item in listed:
            self.assertTrue(crew_accepts(item), item)
            self.assertTrue(item.path.startswith("/"), item.path)
        self.assertEqual(
            {(r.method, r.path) for r in listed},
            {
                ("GET", "/summary"),
                ("GET", "/flags"),
                ("GET", "/runs"),
                ("GET", "/job"),
                ("POST", "/resume"),
                ("POST", "/clear-flag"),
            },
        )

    def test_dict_route_fails_crews_rule(self):
        item = {"method": "GET", "path": "/summary", "handler": routes.get_summary}
        self.assertFalse(crew_accepts(item))

    def test_summary_lists_each_fixture_source(self):
        self.write(
            "census.jsonl",
            json.dumps(
                {
                    "source": "testford",
                    "takenAt": "2025-01-02T00:00:00Z",
                    "total": 10,
                    "counts": {"unknown": 4, "lead": 6},
                }
            )
            + "\n",
        )
        reply = self.call(routes.get_summary)
        self.assertEqual(reply.status, 200)
        sources = reply.body["sources"]
        self.assertEqual(len(sources), 5)
        by_key = {s["key"]: s for s in sources}
        self.assertEqual(by_key["testford"]["state"], "ok")
        self.assertEqual(by_key["testford"]["unknownShare"], 0.4)
        self.assertEqual(by_key["exampleville"]["state"], "none")

    def test_flags_returns_flags_object(self):
        self.assertEqual(self.call(routes.get_flags).body, {"flags": {}})
        self.write("flags.json", json.dumps({"testford": "x"}))
        self.assertEqual(self.call(routes.get_flags).body, {"flags": {"testford": "x"}})

    def test_runs_returns_runs_list(self):
        self.assertEqual(self.call(routes.get_runs).body, {"runs": []})
        os.mkdir(os.path.join(self.dir, routes.RUNS_DIR))
        self.write(os.path.join(routes.RUNS_DIR, "r1.json"), json.dumps({"status": "ok", "n": 2}))
        reply = self.call(routes.get_runs)
        self.assertEqual(reply.status, 200)
        self.assertEqual(reply.body, {"runs": [{"status": "ok", "n": 2}]})

    def test_job_reports_state_for_dict_job(self):
        self.cron.jobs = [
            {
                "id": "j",
                "name": STORED_NAME,
                "created_by": STORED_OWNER,
                "last_status": "failed",
                "last_error": "boom",
                "auto_paused": True,
                "consecutive_failures": 3,
            }
        ]
        reply = self.call(routes.get_job)
        self.assertEqual(reply.status, 200)
        self.assertEqual(
            reply.body,
            {
                "last_status": "failed",
                "last_error": "boom",
                "auto_paused": True,
                "consecutive_failures": 3,
            },
        )

    def test_job_reports_state_for_object_job(self):
        self.cron.jobs = [
            SimpleNamespace(
                id="j",
                name=STORED_NAME,
                created_by=STORED_OWNER,
                last_status="ok",
                last_error=None,
                auto_paused=False,
                consecutive_failures=0,
            )
        ]
        reply = self.call(routes.get_job)
        self.assertEqual(reply.status, 200)
        self.assertEqual(reply.body["last_status"], "ok")
        self.assertIsNone(reply.body["last_error"])
        self.assertIs(reply.body["auto_paused"], False)

    def test_missing_job_is_404(self):
        self.cron.jobs = [{"id": "other", "name": "something-else"}]
        self.assertEqual(self.call(routes.get_job).status, 404)
        reply = self.call(routes.post_resume)
        self.assertEqual(reply.status, 404)
        self.assertEqual(self.cron.calls, [])

    def test_job_named_without_app_prefix_is_not_matched(self):
        self.cron.jobs = [{"id": "bare", "name": "daily-census", "created_by": STORED_OWNER}]
        self.assertEqual(self.call(routes.get_job).status, 404)
        self.assertEqual(self.call(routes.post_resume).status, 404)
        self.assertEqual(self.cron.calls, [])

    def test_job_with_stored_name_is_found_among_others(self):
        self.cron.jobs = [
            {"id": "bare", "name": "daily-census", "created_by": STORED_OWNER},
            {"id": "6731df5d", "name": STORED_NAME, "created_by": STORED_OWNER},
        ]
        self.assertEqual(self.call(routes.get_job).status, 200)
        self.assertEqual(self.call(routes.post_resume).status, 200)
        self.assertEqual(self.cron.calls, [("6731df5d", True)])

    def test_resume_calls_set_enabled_once_with_job_id(self):
        reply = self.call(routes.post_resume)
        self.assertEqual(reply.status, 200)
        self.assertEqual(reply.body, {"resumed": True})
        self.assertEqual(self.cron.calls, [("job-1", True)])

    def test_resume_accepts_empty_object_body(self):
        reply = self.post_json(routes.post_resume, {})
        self.assertEqual(reply.body, {"resumed": True})
        self.assertEqual(self.cron.calls, [("job-1", True)])

    def test_resume_works_with_object_job(self):
        self.cron.jobs = [SimpleNamespace(id="obj-7", name=STORED_NAME, created_by=STORED_OWNER)]
        reply = self.call(routes.post_resume)
        self.assertEqual(reply.body, {"resumed": True})
        self.assertEqual(self.cron.calls, [("obj-7", True)])

    def test_clear_flag_reports_cleared_true_then_false(self):
        self.write("flags.json", json.dumps({"testford": "x", "exampleville": "y"}))
        first = self.post_json(routes.post_clear_flag, {"key": "testford"})
        self.assertEqual((first.status, first.body), (200, {"cleared": True}))
        self.assertEqual(self.call(routes.get_flags).body, {"flags": {"exampleville": "y"}})
        second = self.post_json(routes.post_clear_flag, {"key": "testford"})
        self.assertEqual((second.status, second.body), (200, {"cleared": False}))

    def test_clear_flag_unknown_key_is_404(self):
        reply = self.post_json(routes.post_clear_flag, {"key": "nowhere"})
        self.assertEqual(reply.status, 404)

    def test_boundary_length_keys_are_accepted(self):
        self.assertEqual(len(SHORT_KEY), 1)
        self.assertEqual(len(LONG_KEY), 32)
        self.write("flags.json", json.dumps({SHORT_KEY: 1, LONG_KEY: 2}))
        for key in (SHORT_KEY, LONG_KEY):
            reply = self.post_json(routes.post_clear_flag, {"key": key})
            self.assertEqual((reply.status, reply.body), (200, {"cleared": True}))
        self.assertEqual(self.call(routes.get_flags).body, {"flags": {}})


class MissingSourcesTests(RouteCase):
    def test_missing_run_time_sources_gives_empty_summary_but_clear_still_checks_the_build_list(self):
        os.remove(os.path.join(self.dir, "sources.json"))
        self.write("flags.json", json.dumps({"testford": "x"}))
        self.assertEqual(self.call(routes.get_summary).body, {"sources": []})
        reply = self.post_json(routes.post_clear_flag, {"key": "testford"})
        self.assertEqual((reply.status, reply.body), (200, {"cleared": True}))

    def test_missing_build_list_rejects_clear_and_changes_nothing(self):
        os.remove(self.build_list)
        self.check_rejecting()

    def test_unparseable_build_list_rejects_clear_and_changes_nothing(self):
        with open(self.build_list, "w", encoding="utf-8") as handle:
            handle.write("{not json")
        self.check_rejecting()

    def check_rejecting(self):
        self.write("flags.json", json.dumps({"testford": "x"}))
        before = snapshot(self.dir)
        for key in ("testford", SHORT_KEY, LONG_KEY):
            reply = self.post_json(routes.post_clear_flag, {"key": key})
            self.assertGreaterEqual(reply.status, 400)
        self.assertEqual(snapshot(self.dir), before)


def random_key(rng, length):
    first = rng.choice("abcdefghijklmnopqrstuvwxyz")
    rest = "".join(rng.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(length - 1))
    return first + rest


def draw_bad_key_values(rng, count):
    known = {"exampleville", "testford", "sampletown2", SHORT_KEY, LONG_KEY}
    out = []
    while len(out) < count:
        kind = rng.randrange(8)
        base = random_key(rng, rng.randint(1, 12))
        if kind == 0:
            value = base[: rng.randint(0, len(base))] + "-" + base[len(base) // 2 :]
        elif kind == 1:
            value = rng.choice("0123456789") + base
        elif kind == 2:
            position = rng.randrange(len(base))
            value = base[:position] + base[position].upper() + base[position + 1 :]
            if value == base:
                continue
        elif kind == 3:
            value = random_key(rng, 33)
        elif kind == 4:
            value = ""
        elif kind == 5:
            value = rng.choice(sorted(known)) + "\n"
        elif kind == 6:
            value = base + rng.choice([" ", "_", ".", "/", "\u00e9", "\t"])
        else:
            value = " " + base
        if KEY_RE.fullmatch(value) is None:
            out.append(value)
    return out


def draw_absent_keys(rng, count):
    known = {"exampleville", "testford", "sampletown2", SHORT_KEY, LONG_KEY}
    out = []
    while len(out) < count:
        key = random_key(rng, rng.randint(1, 32))
        if key not in known:
            out.append(key)
    return out


def draw_bad_shape_bodies(rng, count):
    wrong_values = [None, True, False, 0, 1, 1.5, [], ["testford"], {}, {"key": "testford"}]
    out = []
    for _ in range(count):
        kind = rng.randrange(8)
        if kind == 0:
            out.append({"key": "testford", "extra": rng.choice(wrong_values + ["x"])})
        elif kind == 1:
            out.append({"key": rng.choice(wrong_values)})
        elif kind == 2:
            out.append({})
        elif kind == 3:
            out.append({"Key": "testford"})
        elif kind == 4:
            out.append(rng.choice([[], ["testford"], "testford", 7, 1.5, True, False, None, [{"key": "testford"}]]))
        elif kind == 5:
            out.append({random_key(rng, 5): "testford"})
        elif kind == 6:
            out.append({"key": "testford", "key2": "exampleville"})
        else:
            out.append({"key": rng.choice(wrong_values), "other": 1})
    return out


class RejectionPropertyTests(RouteCase):
    """Property 4: bad bodies, bad keys and unknown keys are rejected with no file change.

    **Validates: Requirements 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.10, 6.11, 12.4, 12.12**
    """

    def setUp(self):
        super().setUp()
        self.write(
            "flags.json",
            json.dumps({"exampleville": 1, "testford": 2, "sampletown2": 3, SHORT_KEY: 4, LONG_KEY: 5}),
        )
        self.before = snapshot(self.dir)

    def assert_rejected(self, handler, body, expected=None):
        reply = self.call(handler, body)
        self.assertIn(reply.status, (400, 404), body)
        if expected is not None:
            self.assertEqual(reply.status, expected, body)
        self.assertEqual(snapshot(self.dir), self.before, body)
        return reply

    def test_clear_flag_rejects_bad_shapes(self):
        rng = random.Random(4001)
        for value in draw_bad_shape_bodies(rng, DRAWS):
            self.assert_rejected(routes.post_clear_flag, json.dumps(value).encode("utf-8"), 400)

    def test_clear_flag_rejects_non_json_and_oversize(self):
        rng = random.Random(4002)
        samples = [b"{", b"not json", b"\xff\xfe", b"", b"   ", b'{"key": "testford"', b"{'key': 'a'}"]
        for _ in range(DRAWS):
            samples.append(bytes(rng.randrange(256) for _ in range(rng.randint(1, 40))))
        samples.append(json.dumps({"key": "testford", "pad": "x" * 5000}).encode("utf-8"))
        for raw in samples:
            try:
                parsed = json.loads(raw.decode("utf-8"))
                if parsed == {"key": "testford"}:
                    continue
            except ValueError:
                pass
            self.assert_rejected(routes.post_clear_flag, raw, 400)

    def test_clear_flag_rejects_keys_failing_pattern(self):
        rng = random.Random(4003)
        keys = draw_bad_key_values(rng, DRAWS)
        keys += ["a-b", "1abc", "Abc", "a" * 33, "", "testford\n", "a\n"]
        for key in keys:
            self.assert_rejected(routes.post_clear_flag, json.dumps({"key": key}).encode("utf-8"), 400)

    def test_clear_flag_rejects_well_formed_keys_not_in_sources(self):
        rng = random.Random(4004)
        keys = draw_absent_keys(rng, DRAWS) + ["b", "z" * 32]
        for key in keys:
            self.assert_rejected(routes.post_clear_flag, json.dumps({"key": key}).encode("utf-8"), 404)

    def test_resume_rejects_any_body_that_is_not_empty_or_empty_object(self):
        rng = random.Random(4005)
        # JSON null and {} are the two accepted bodies, so they are not drawn here.
        bodies = [b for b in draw_bad_shape_bodies(rng, DRAWS) if b is not None and b != {}]
        raws = [json.dumps(b).encode("utf-8") for b in bodies]
        raws += [b"{", b"nope", b"\xff"]
        raws += [json.dumps({"key": k}).encode("utf-8") for k in draw_absent_keys(rng, 20)]
        self.assertGreaterEqual(len(raws), 100)
        for raw in raws:
            self.assert_rejected(routes.post_resume, raw, 400)
        self.assertEqual(self.cron.calls, [])

    def test_good_keys_are_still_accepted_after_rejections(self):
        for key in (SHORT_KEY, LONG_KEY):
            reply = self.post_json(routes.post_clear_flag, {"key": key})
            self.assertEqual(reply.body, {"cleared": True})


if __name__ == "__main__":
    unittest.main()
