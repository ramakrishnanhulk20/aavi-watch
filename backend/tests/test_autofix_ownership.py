import asyncio
import os
import shutil
import tempfile
import unittest

from backend import autofix
from backend.tests import autofix_fakes as fakes

NOW = "2025-03-04T06:00:00Z"
FLAG = {"since": "2025-03-01T00:00:00Z", "oldHash": "h0", "newHash": "h1", "added": ["f"], "removed": [], "changedTypes": []}

# Each of the six checked fields, set alone to a wrong value.
WRONG = {
    "project_path": "/home/ubuntu/elsewhere",
    "agent_id": "someone-else",
    "approval_mode": "ask",
    "enabled": True,
    "timeout_secs": 7200,
    "persistent_session": True,
}


class OwnershipProperties(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.addCleanup(fakes.restore_paths)

    def round_with(self, job):
        shutil.rmtree(self.dir)
        os.mkdir(self.dir)
        ctx = fakes.make_ctx(self.dir, jobs=[job])
        fakes.write_flags(ctx, {"alpha": FLAG})
        fakes.write_sources(ctx, ["alpha"])
        result = asyncio.run(autofix.run_round(ctx, fakes.FakeClock(NOW)(), {}))
        return ctx, result

    def test_p7_each_field_varied_alone_blocks_the_message_call(self):
        for name, wrong in WRONG.items():
            for value in (wrong, None):
                if name == "project_path" and value is None:
                    continue  # an unset folder is set by the same update, then checked again
                job = fakes.fix_job(project_path=autofix.FIX_FOLDER)
                job[name] = value
                with self.subTest(field=name, value=value):
                    ctx, result = self.round_with(job)
                    self.assertEqual(result, "idle")
                    self.assertEqual(ctx.cron.update_calls, [])
                    self.assertEqual(ctx.cron.run_calls, [])
                    self.assertEqual(ctx.logger.messages, [("job-mismatch",)])

    def test_p7_the_exact_shape_gets_its_message_then_runs(self):
        for folder in (autofix.FIX_FOLDER, None):
            with self.subTest(folder=folder):
                ctx, result = self.round_with(fakes.fix_job(project_path=folder))
                self.assertEqual(result, "started")
                self.assertEqual([c[0] for c in ctx.cron.calls], ["update", "run"])
                self.assertEqual(ctx.cron.started_messages(), [autofix.fix_message("alpha")])

    def test_the_check_runs_again_after_the_update(self):
        ctx = fakes.make_ctx(self.dir, jobs=[fakes.fix_job(project_path=None)])
        ctx.cron.ignore_project_path = True
        fakes.write_flags(ctx, {"alpha": FLAG})
        fakes.write_sources(ctx, ["alpha"])
        result = asyncio.run(autofix.run_round(ctx, fakes.FakeClock(NOW)(), {}))
        self.assertEqual(result, "idle")
        self.assertEqual(ctx.cron.run_calls, [])


if __name__ == "__main__":
    unittest.main()
