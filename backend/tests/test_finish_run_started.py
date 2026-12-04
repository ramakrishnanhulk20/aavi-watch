"""A run end is written only for a run the App started (Requirement 35)."""

import json
import shutil
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

from backend.tests import fake_aiohttp

fake_aiohttp.install()

from backend import autofix, lease, state  # noqa: E402
from backend.tests import autofix_fakes as fakes  # noqa: E402

FORMAT = "%Y-%m-%dT%H:%M:%SZ"
T = datetime(2025, 3, 4, 6, 0, 0, tzinfo=timezone.utc)
KEY = "alpha"


def text(moment):
    return moment.strftime(FORMAT)


class StartedRunCase(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.addCleanup(fakes.restore_paths)
        self.memory = {}

    async def start_round(self, run_script):
        ctx = fakes.make_ctx(self.tmp, jobs=[fakes.fix_job()], run_script=run_script)
        fakes.write_flags(
            ctx,
            {KEY: {"since": "2025-03-01T00:00:00Z", "oldHash": "h0", "newHash": "h1", "added": ["f"], "removed": [], "changedTypes": []}},
        )
        fakes.write_sources(ctx, [KEY])
        result = await autofix.run_round(ctx, T, self.memory)
        return ctx, result

    def ends(self, ctx):
        found = []
        for line in fakes.read_runs(ctx):
            record = json.loads(line)
            if record.get("kind") == autofix.END_KIND:
                found.append(record)
        return found

    def finish_run(self, ctx):
        ctx.cron.finish("job-1", "ok", run_ts=text(T + timedelta(seconds=60)))

    async def test_a_run_already_in_flight_leaves_the_lease_and_writes_no_end(self):
        ctx, result = await self.start_round([False])
        self.assertEqual(result, "retry")
        self.finish_run(ctx)

        autofix._finish_if_ended(ctx, T + timedelta(seconds=600))

        self.assertEqual(self.ends(ctx), [])
        self.assertIsNotNone(lease.read_lease(state.STATE_FOLDER))

    async def test_a_started_run_gets_its_end_and_frees_the_lease(self):
        ctx, result = await self.start_round([True])
        self.assertEqual(result, "started")
        self.finish_run(ctx)

        autofix._finish_if_ended(ctx, T + timedelta(seconds=600))

        ends = self.ends(ctx)
        self.assertEqual(len(ends), 1)
        self.assertEqual(ends[0]["key"], KEY)
        self.assertEqual(ends[0]["startedAt"], text(T))
        self.assertIsNone(lease.read_lease(state.STATE_FOLDER))

    async def test_after_a_restart_the_ledger_record_lets_the_end_be_written(self):
        ctx, result = await self.start_round([True])
        self.assertEqual(result, "started")
        self.memory.clear()
        self.finish_run(ctx)

        autofix._finish_if_ended(ctx, T + timedelta(seconds=600))

        self.assertEqual(len(self.ends(ctx)), 1)
        self.assertIsNone(lease.read_lease(state.STATE_FOLDER))

    async def test_after_a_restart_with_no_record_the_lease_stays(self):
        ctx, result = await self.start_round([False])
        self.assertEqual(result, "retry")
        self.memory.clear()
        self.finish_run(ctx)

        autofix._finish_if_ended(ctx, T + timedelta(seconds=600))

        self.assertEqual(self.ends(ctx), [])
        self.assertIsNotNone(lease.read_lease(state.STATE_FOLDER))

    async def test_a_record_from_an_earlier_start_of_the_same_key_does_not_count(self):
        ctx, result = await self.start_round([False])
        self.assertEqual(result, "retry")
        fakes.write_ledger(ctx, {KEY: {"newHash": "h0", "startedAt": text(T - timedelta(days=1))}})
        self.finish_run(ctx)

        autofix._finish_if_ended(ctx, T + timedelta(seconds=600))

        self.assertEqual(self.ends(ctx), [])
        self.assertIsNotNone(lease.read_lease(state.STATE_FOLDER))

    async def test_the_in_memory_record_counts_when_the_ledger_write_failed(self):
        with mock.patch.object(autofix, "_write_ledger", side_effect=OSError("disk")):
            ctx, result = await self.start_round([True])
        self.assertEqual(result, "started")
        self.finish_run(ctx)

        autofix._finish_if_ended(ctx, T + timedelta(seconds=600), self.memory)

        self.assertEqual(len(self.ends(ctx)), 1)
        self.assertIsNone(lease.read_lease(state.STATE_FOLDER))


if __name__ == "__main__":
    unittest.main()
