import asyncio
import os
import random
import shutil
import tempfile
import unittest

from backend import autofix
from backend.tests import autofix_fakes as fakes
from backend.tests import fake_aiohttp

DRAWS = 150
NOW = "2025-03-04T06:00:00Z"
FLAG = {"since": "2025-03-01T00:00:00Z", "oldHash": "h0", "newHash": "h1", "added": [], "removed": [], "changedTypes": []}

CLEAN = (200, "[]")
OPEN = (200, '[{"number": 7}]')
ANSWERS = {
    "clean": CLEAN,
    "open": OPEN,
    "server error": (500, "[]"),
    "not found": (404, "[]"),
    "not json": (200, "<html>"),
    "not a list": (200, '{"message": "x"}'),
    "network": ConnectionError("down"),
}
BRANCHES = ("crew/fix-alpha", "crew/onboard-alpha")


def onboard_job(status):
    return {"id": "ob-1", "name": "aavi-watch-onboard-beta-20250304", "last_status": status}


class GateCase(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.addCleanup(fakes.restore_paths)
        fake_aiohttp.install()
        self.addCleanup(fake_aiohttp.use_pulls_server, fake_aiohttp.FakePullsServer())

    def play(self, jobs, lock, answers):
        shutil.rmtree(self.dir)
        os.mkdir(self.dir)
        ctx = fakes.make_ctx(self.dir, jobs=jobs, real_pr_check=True)
        fakes.write_flags(ctx, {"alpha": FLAG})
        fakes.write_sources(ctx, ["alpha"])
        if lock:
            os.makedirs(fakes.state_dir(ctx), exist_ok=True)
            fakes.write_text_at(os.path.join(fakes.state_dir(ctx), "fix.lock"), "")
        server = fake_aiohttp.FakePullsServer(answers)
        fake_aiohttp.use_pulls_server(server)
        result = asyncio.run(autofix.run_round(ctx, fakes.FakeClock(NOW)(), {}))
        return ctx, server, result


class GateProperties(GateCase):
    def test_p6_start_only_when_no_session_lock_free_and_no_open_pr(self):
        for seed in range(DRAWS):
            rng = random.Random(7000 + seed)
            own = rng.choice([None, "running", "ok", "error"])
            onboard = rng.choice([None, "running", "ok"])
            lock = rng.random() < 0.3
            picks = {branch: rng.choice(sorted(ANSWERS)) for branch in BRANCHES}
            answers = {branch: ANSWERS[name] for branch, name in picks.items()}
            own_job = fakes.fix_job()
            if own is not None:
                own_job["last_status"] = own
            jobs = [own_job]
            if onboard is not None:
                jobs.append(onboard_job(onboard))

            ctx, server, result = self.play(jobs, lock, answers)

            clean = all(name == "clean" for name in picks.values())
            expected = own != "running" and onboard != "running" and not lock and clean
            with self.subTest(seed=seed):
                self.assertEqual(result, "started" if expected else "idle")
                self.assertEqual(len(ctx.cron.run_calls), 1 if expected else 0)
                if not expected:
                    self.assertEqual(ctx.cron.update_calls, [])

    def test_a_failing_pr_check_counts_the_same_as_an_open_pr(self):
        for name in ("server error", "not found", "not json", "not a list", "network"):
            with self.subTest(name):
                answers = {"crew/onboard-alpha": ANSWERS[name]}
                ctx, _server, result = self.play([fakes.fix_job()], False, answers)
                self.assertEqual(result, "idle")
                self.assertEqual(ctx.cron.run_calls, [])

    def test_both_branch_forms_are_asked_for_on_the_same_repo(self):
        ctx, server, result = self.play([fakes.fix_job()], False, {})
        self.assertEqual(result, "started")
        heads = sorted(r["params"]["head"] for r in server.requests)
        self.assertEqual(heads, ["ramakrishnanhulk20:crew/fix-alpha", "ramakrishnanhulk20:crew/onboard-alpha"])
        for request in server.requests:
            self.assertEqual(request["params"]["state"], "open")
            self.assertEqual(request["url"], "https://api.github.com/repos/ramakrishnanhulk20/aavi/pulls")

    def test_no_request_is_made_while_a_session_runs_or_the_lock_is_held(self):
        running = fakes.fix_job()
        running["last_status"] = "running"
        _ctx, server, _result = self.play([running], False, {})
        self.assertEqual(server.requests, [])
        _ctx, server, _result = self.play([fakes.fix_job()], True, {})
        self.assertEqual(server.requests, [])


if __name__ == "__main__":
    unittest.main()
