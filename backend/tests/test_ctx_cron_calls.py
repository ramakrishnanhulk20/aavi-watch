import ast
import asyncio
import inspect
import os
import random
import shutil
import tempfile
import unittest
from unittest import mock

from backend import autofix
from backend.tests import autofix_fakes as fakes

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DRAWS = 60
SYNC_MUTATORS = {"add_job", "update_job", "run_job", "set_enabled"}


class RecordingCron:
    """Binds every call to the declared signature before it reaches the fake."""

    def __init__(self, inner):
        self._inner = inner
        self.bound = []

    def __getattr__(self, name):
        target = getattr(self._inner, name)
        signature = inspect.signature(target)

        def call(*args, **kwargs):
            signature.bind(*args, **kwargs)
            self.bound.append(name)
            return target(*args, **kwargs)

        return call


def cron_calls_in(path):
    """Every call written as `<something>.cron.<name>(...)` in one source file."""
    with open(path, encoding="utf-8") as handle:
        tree = ast.parse(handle.read())
    found = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute):
            continue
        owner = node.func.value
        if isinstance(owner, ast.Attribute) and owner.attr == "cron":
            found.append(node)
    return found


class CtxCronCalls(unittest.TestCase):
    def test_p44_every_call_on_ctx_cron_in_the_gateway_fits_the_fake(self):
        for name in sorted(os.listdir(BACKEND)):
            if not name.endswith(".py"):
                continue
            for node in cron_calls_in(os.path.join(BACKEND, name)):
                method = node.func.attr
                with self.subTest(file=name, method=method, line=node.lineno):
                    self.assertTrue(hasattr(fakes.FakeCron, method), "FakeCron has no %s" % method)
                    self.assertNotIn(method, SYNC_MUTATORS)
                    signature = inspect.signature(getattr(fakes.FakeCron(), method))
                    if any(isinstance(arg, ast.Starred) for arg in node.args) or any(
                        kw.arg is None for kw in node.keywords
                    ):
                        continue
                    signature.bind(*[None] * len(node.args), **{kw.arg: None for kw in node.keywords})

    def test_autofix_never_calls_set_enabled(self):
        methods = {node.func.attr for node in cron_calls_in(os.path.join(BACKEND, "autofix.py"))}
        self.assertNotIn("set_enabled_async", methods)

    def test_p44_a_scan_finds_the_known_calls(self):
        methods = {node.func.attr for node in cron_calls_in(os.path.join(BACKEND, "autofix.py"))}
        self.assertTrue({"add_job_async", "update_job_async", "run_job_async", "list_jobs"} <= methods)


class CtxCronRuntime(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.addCleanup(fakes.restore_paths)
        self.sleep = fakes.FakeSleep()
        patcher = mock.patch.object(autofix, "SLEEP", self.sleep)
        patcher.start()
        self.addCleanup(patcher.stop)
        autofix._task = None
        self.addAsyncCleanup(autofix.on_shutdown, None)

    def ctx(self, **kwargs):
        ctx = fakes.make_ctx(self.tmp, **kwargs)
        ctx.cron = RecordingCron(ctx.cron)
        return ctx

    async def test_p44_ensure_job_and_rounds_make_only_calls_crew_accepts(self):
        clock = fakes.FakeClock("2025-03-04T06:00:00Z")
        for seed in range(DRAWS):
            rng = random.Random(9500 + seed)
            jobs = [] if rng.random() < 0.4 else [fakes.fix_job(project_path=rng.choice([None, autofix.FIX_FOLDER]))]
            script = [rng.random() < 0.7 for _ in range(4)]
            ctx = self.ctx(jobs=jobs, run_script=script)
            fakes.write_flags(ctx, {"alpha": {"since": "2025-03-01T00:00:00Z", "newHash": "h", "added": ["f"]}})
            fakes.write_sources(ctx, ["alpha"])
            with self.subTest(seed=seed):
                await autofix.ensure_job(ctx)
                for _ in range(rng.randint(1, 3)):
                    await autofix.run_round(ctx, clock(), {})
                self.assertIn("update_job_async", ctx.cron.bound)

    async def test_fresh_install_creates_the_job_and_logs_no_failure(self):
        ctx = self.ctx()
        await autofix.on_startup(ctx)
        await self.sleep.until_waiting()
        self.assertNotIn(("setup-failed",), ctx.logger.messages)
        fake = ctx.cron._inner
        self.assertEqual(len(fake.list_jobs()), 1)
        job = fake.list_jobs()[0]
        self.assertIs(job["minimal_context"], True)
        self.assertEqual(job["project_path"], autofix.FIX_FOLDER)
        self.assertEqual(len(fake.add_calls), 1)
        self.assertNotIn("minimal_context", fake.add_calls[0])
        self.assertTrue(autofix._is_ours(job))


if __name__ == "__main__":
    unittest.main()
