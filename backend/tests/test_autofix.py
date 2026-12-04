"""Example tests for backend.autofix. Standard library only, no network, no real sleep."""

import asyncio
import json
import os
import shutil
import tempfile
import unittest
from unittest import mock

from backend import autofix, lease
from backend.tests.autofix_fakes import (
    FakeClock,
    FakeSleep,
    fix_job,
    make_ctx,
    read_json,
    read_runs,
    restore_paths,
    state_dir,
    write_flags,
    write_ledger,
    write_runs,
    write_sources,
)

DAY = "2025-03-04"
NOW = DAY + "T06:00:00Z"
YESTERDAY = "2025-03-03T06:00:00Z"
FIXED_WORDS = {("setup-failed",), ("round-failed",), ("record-failed",)}


def flag(since, new_hash="h1"):
    return {"since": since, "oldHash": "h0", "newHash": new_hash, "added": ["f"], "removed": [], "changedTypes": []}


class AutofixCase(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.addCleanup(restore_paths)
        self.clock = FakeClock(NOW)
        self.sleep = FakeSleep()
        for name, value in (("CLOCK", self.clock), ("SLEEP", self.sleep)):
            patcher = mock.patch.object(autofix, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        autofix._task = None
        self.addAsyncCleanup(self._reset_task)
        self.memory = {}

    async def _reset_task(self):
        task = autofix._task
        if task is not None and not task.done():
            task.cancel()
            try:
                await task
            except BaseException:
                pass
        autofix._task = None

    def ctx(self, **kwargs):
        ctx = make_ctx(self.tmp, **kwargs)
        self.last_ctx = ctx
        return ctx

    def seed(self, ctx, flags, keys=None, ledger=None, runs=None):
        write_flags(ctx, flags)
        write_sources(ctx, list(flags) if keys is None else keys)
        if ledger is not None:
            write_ledger(ctx, ledger)
        if runs is not None:
            write_runs(ctx, runs)

    async def rounds(self, ctx, count):
        results = []
        for _ in range(count):
            results.append(await autofix.run_round(ctx, self.clock(), self.memory))
            if results[-1] == "started":
                # Crew sets a status when the run ends, which lets the next Round free the lease.
                ctx.cron.finish("job-1", "ok")
        return results


class JobSetupTests(AutofixCase):
    async def test_two_startups_create_one_job_with_exact_arguments(self):
        ctx = self.ctx()
        await autofix.on_startup(ctx)
        await autofix.on_startup(ctx)
        self.assertEqual(len(ctx.cron.add_calls), 1)
        self.assertEqual(
            ctx.cron.add_calls[0],
            {
                "name": "aavi-fix",
                "message": "FIX none",
                "every_secs": 86400,
                "agent": "aavi-onboarder",
                "approval_mode": "auto",
                "timeout_secs": 3600,
                "enabled": False,
                "persistent_session": False,
                "silent": False,
            },
        )
        self.assertEqual(len(ctx.cron.list_jobs()), 1)

    async def test_update_sets_project_path_and_nothing_enables_the_job(self):
        ctx = self.ctx()
        self.seed(ctx, {"detroit": flag("2025-03-01T00:00:00Z")})
        await autofix.on_startup(ctx)
        await autofix.on_startup(ctx)
        await self.sleep.until_waiting()
        job = ctx.cron.list_jobs()[0]
        self.assertEqual(job["project_path"], "/home/ubuntu/aavi-onboard")
        self.assertIs(job["enabled"], False)
        self.assertTrue(ctx.cron.update_calls)
        self.assertEqual(
            ctx.cron.update_calls[0]["fields"], {"project_path": autofix.FIX_FOLDER, "minimal_context": True}
        )
        for call in ctx.cron.update_calls:
            self.assertNotIn("enabled", call["fields"])
            self.assertNotIn("user_paused", call["fields"])

    async def test_accepted_names_are_found_and_not_recreated(self):
        for name in ("aavi-fix", "aavi-watch/aavi-fix"):
            with self.subTest(name=name):
                ctx = self.ctx(jobs=[fix_job("existing", name)])
                await autofix.ensure_job(ctx)
                self.assertEqual(ctx.cron.add_calls, [])
                self.assertEqual(ctx.cron.update_calls[0]["id"], "existing")
                self.assertEqual(ctx.cron.jobs[0]["project_path"], autofix.FIX_FOLDER)

    async def test_rejected_names_are_not_the_fix_job(self):
        for name in ("aavi-fix2", "AAVI-FIX", "aavi-fix ", "other-app/aavi-fix"):
            with self.subTest(name=name):
                ctx = self.ctx(jobs=[fix_job("other", name)])
                self.assertIsNone(autofix.find_job(ctx))
                await autofix.ensure_job(ctx)
                self.assertEqual(len(ctx.cron.add_calls), 1)
                self.assertNotIn("other", [c["id"] for c in ctx.cron.update_calls])
                self.assertEqual(ctx.cron.jobs[0]["project_path"], None)

    async def test_setup_failure_logs_fixed_word_and_still_starts_the_loop(self):
        ctx = self.ctx()

        async def broken(*args, **kwargs):
            raise RuntimeError("secret detail")

        ctx.cron.add_job_async = broken
        await autofix.on_startup(ctx)
        self.assertIsNotNone(autofix._task)
        self.assertEqual(ctx.logger.messages, [("setup-failed",)])


class SelectionTests(AutofixCase):
    async def test_message_is_set_before_each_run(self):
        ctx = self.ctx(jobs=[fix_job()])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z"), "beta": flag("2025-03-02T00:00:00Z")})
        results = await self.rounds(ctx, 2)
        self.assertEqual(results, ["started", "started"])
        self.assertEqual(ctx.cron.started_messages(), [autofix.fix_message("alpha"), autofix.fix_message("beta")])
        self.assertEqual(
            [name for name, _ in ctx.cron.calls],
            ["update", "run", "update", "run"],
        )
        self.assertEqual(
            [call["fields"] for call in ctx.cron.update_calls],
            [
                {"message": autofix.fix_message("alpha"), "project_path": autofix.FIX_FOLDER},
                {"message": autofix.fix_message("beta"), "project_path": autofix.FIX_FOLDER},
            ],
        )

    async def test_job_that_is_not_exactly_ours_is_never_run(self):
        def no_path(ctx):
            ctx.cron.ignore_project_path = True

        def set_field(name, value):
            def apply(ctx):
                ctx.cron.jobs[0][name] = value

            return apply

        cases = {
            "project_path stays empty": no_path,
            "other agent": set_field("agent_id", "someone-else"),
            "approval mode empty": set_field("approval_mode", ""),
            "enabled": set_field("enabled", True),
        }
        for label, change in cases.items():
            with self.subTest(label):
                shutil.rmtree(self.tmp)
                os.mkdir(self.tmp)
                ctx = self.ctx(jobs=[fix_job()])
                self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
                change(ctx)
                self.assertEqual(await self.rounds(ctx, 1), ["idle"])
                self.assertEqual(ctx.cron.run_calls, [])
                self.assertFalse(os.path.exists(os.path.join(state_dir(ctx), "autofix.json")))
                self.assertEqual(read_runs(ctx), [])
                self.assertEqual(self.memory, {})
                self.assertEqual(ctx.logger.messages, [("job-mismatch",)])

    async def test_per_key_per_fingerprint_cap(self):
        ctx = self.ctx(jobs=[fix_job()])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z", "h1")})
        self.assertEqual(await self.rounds(ctx, 3), ["started", "idle", "idle"])
        self.assertEqual(read_json(ctx, "autofix.json")["alpha"]["newHash"], "h1")
        # A new fingerprint on a later day is started again.
        write_flags(ctx, {"alpha": flag("2025-03-05T00:00:00Z", "h2")})
        self.clock.set("2025-03-05T06:00:00Z")
        self.assertEqual(await self.rounds(ctx, 1), ["started"])

    async def test_per_key_per_day_cap_from_ledger_and_runs_log(self):
        ctx = self.ctx(jobs=[fix_job()])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z", "h2")}, ledger={"alpha": {"newHash": "h1", "startedAt": DAY + "T01:00:00Z"}})
        self.assertEqual(await self.rounds(ctx, 1), ["idle"])
        # Same day, fingerprint changed, ledger from yesterday, but an owner run for the key today.
        write_ledger(ctx, {"alpha": {"newHash": "h1", "startedAt": YESTERDAY}})
        write_runs(ctx, [{"at": DAY + "T02:00:00Z", "key": "alpha", "kind": "fix"}])
        self.assertEqual(await self.rounds(ctx, 1), ["idle"])
        self.assertEqual(ctx.cron.run_calls, [])

    async def test_day_cap_of_three_starts(self):
        ctx = self.ctx(jobs=[fix_job()])
        keys = ["aa", "bb", "cc", "dd"]
        self.seed(ctx, {key: flag("2025-03-0%dT00:00:00Z" % (i + 1)) for i, key in enumerate(keys)})
        self.assertEqual(await self.rounds(ctx, 5), ["started"] * 3 + ["idle"] * 2)
        self.assertEqual(ctx.cron.started_messages(), [autofix.fix_message(k) for k in ("aa", "bb", "cc")])
        # The next UTC day counts afresh.
        self.clock.set("2025-03-05T00:00:01Z")
        self.assertEqual(await self.rounds(ctx, 1), ["started"])
        self.assertEqual(ctx.cron.started_messages()[-1], autofix.fix_message("dd"))

    async def test_owner_lines_fill_part_of_the_day_cap(self):
        ctx = self.ctx(jobs=[fix_job()])
        runs = [
            {"at": DAY + "T01:00:00Z", "key": "zz", "kind": "add"},
            {"at": DAY + "T02:00:00Z", "key": "yy", "kind": "fix"},
            {"at": YESTERDAY, "key": "xx", "kind": "fix"},
        ]
        self.seed(ctx, {"aa": flag("2025-03-01T00:00:00Z"), "bb": flag("2025-03-02T00:00:00Z")}, runs=runs)
        self.assertEqual(await self.rounds(ctx, 3), ["started", "idle", "idle"])
        self.assertEqual(ctx.cron.started_messages(), [autofix.fix_message("aa")])

    async def test_owner_lines_that_fill_the_cap_block_all_starts(self):
        ctx = self.ctx(jobs=[fix_job()])
        runs = [{"at": DAY + "T0%d:00:00Z" % i, "key": "k%d" % i, "kind": "fix"} for i in range(3)]
        self.seed(ctx, {"aa": flag("2025-03-01T00:00:00Z")}, runs=runs)
        self.assertEqual(await self.rounds(ctx, 1), ["idle"])
        self.assertEqual(ctx.cron.run_calls, [])

    async def test_bad_keys_and_unlisted_keys_are_ignored(self):
        bad = ["Abc", "a-b", "1ab", "", "a" * 33, "abc\n", "ab c"]
        flags = {key: flag("2020-01-01T00:00:00Z") for key in bad}
        flags["ghost"] = flag("2020-01-02T00:00:00Z")
        flags["good"] = flag("2025-03-03T00:00:00Z")
        ctx = self.ctx(jobs=[fix_job()])
        # Every bad key is listed in the sources, so only the pattern can reject it.
        self.seed(ctx, flags, keys=bad + ["good"])
        results = await self.rounds(ctx, 4)
        self.assertEqual(results, ["started", "idle", "idle", "idle"])
        self.assertEqual(ctx.cron.started_messages(), [autofix.fix_message("good")])

    async def test_false_keeps_the_lease_and_is_retried_after_it_expires(self):
        ctx = self.ctx(jobs=[fix_job()], run_script=[False])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
        self.assertEqual(await self.rounds(ctx, 1), ["retry"])
        self.assertFalse(os.path.exists(os.path.join(state_dir(ctx), "autofix.json")))
        self.assertEqual(read_runs(ctx), [])
        self.assertEqual(self.memory, {})
        self.assertEqual(await self.rounds(ctx, 1), ["idle"])
        self.clock.advance(lease.LEASE_TERM)
        self.assertEqual(await self.rounds(ctx, 1), ["started"])
        self.assertEqual(ctx.cron.started_messages(), [autofix.fix_message("alpha")] * 2)
        self.assertEqual(len(read_runs(ctx)), 1)

    async def test_damaged_inputs_give_no_start(self):
        def break_flags_missing(ctx):
            os.remove(os.path.join(self.tmp, "flags.json"))

        def break_sources_missing(ctx):
            os.remove(autofix.SOURCES_LIST_PATH)

        def raw(name, text):
            def apply(ctx):
                if name == "sources.json":
                    target = autofix.SOURCES_LIST_PATH
                elif name == "autofix.json":
                    target = os.path.join(state_dir(ctx), name)
                else:
                    target = os.path.join(self.tmp, name)
                os.makedirs(os.path.dirname(target), exist_ok=True)
                with open(target, "w", encoding="utf-8") as handle:
                    handle.write(text)

            return apply

        def runs_unreadable(ctx):
            os.makedirs(os.path.join(state_dir(ctx), "onboard-runs.jsonl"))

        def no_job(ctx):
            ctx.cron.jobs.clear()

        cases = {
            "flags missing": break_flags_missing,
            "sources missing": break_sources_missing,
            "flags not json": raw("flags.json", "{not json"),
            "flags wrong shape": raw("flags.json", "[]"),
            "sources wrong shape": raw("sources.json", '{"sources": 5}'),
            "ledger not object": raw("autofix.json", "[]"),
            "ledger not json": raw("autofix.json", "nope"),
            "flags too big": raw("flags.json", '{"a":"' + "x" * (1024 * 1024) + '"}'),
            "runs unreadable": runs_unreadable,
            "job missing": no_job,
        }
        for label, damage in cases.items():
            with self.subTest(label):
                shutil.rmtree(self.tmp)
                os.mkdir(self.tmp)
                ctx = self.ctx(jobs=[fix_job()])
                self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
                damage(ctx)
                self.assertEqual(await self.rounds(ctx, 1), ["idle"])
                self.assertEqual(ctx.cron.run_calls, [])
                self.assertEqual(ctx.cron.update_calls, [])

    async def test_absent_ledger_and_runs_log_are_fine(self):
        ctx = self.ctx(jobs=[fix_job()])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
        self.assertEqual(await self.rounds(ctx, 1), ["started"])

    async def test_appended_runs_line_matches_onboard_count_and_parses(self):
        ctx = self.ctx(jobs=[fix_job()])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
        await self.rounds(ctx, 1)
        lines = read_runs(ctx)
        self.assertEqual(len(lines), 1)
        self.assertIn('"at":"' + DAY, lines[0])
        record = json.loads(lines[0])
        self.assertEqual(list(record), ["at", "key", "kind", "by"])
        self.assertEqual(record, {"at": NOW, "key": "alpha", "kind": "fix", "by": "app"})
        self.assertEqual(read_json(ctx, "autofix.json"), {"alpha": {"newHash": "h1", "startedAt": NOW}})


class LoopTests(AutofixCase):
    async def test_raising_fake_does_not_stop_the_loop_and_logs_a_fixed_word(self):
        ctx = self.ctx(jobs=[fix_job()], run_script=[RuntimeError("secret-alpha /private/path")])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
        await autofix.on_startup(ctx)
        await self.sleep.until_waiting()
        self.assertEqual(ctx.logger.messages, [("round-failed",)])
        await self.sleep.step()
        self.assertEqual(ctx.cron.started_messages(), [autofix.fix_message("alpha")] * 2)
        self.assertEqual(len(read_runs(ctx)), 1)
        for message in ctx.logger.messages:
            self.assertIn(message, FIXED_WORDS)
        self.assertEqual(self.sleep.intervals, [autofix.ROUND_SECS, autofix.ROUND_SECS])

    async def test_false_is_retried_by_the_loop_after_the_lease_expires(self):
        ctx = self.ctx(jobs=[fix_job()], run_script=[False])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
        await autofix.on_startup(ctx)
        await self.sleep.until_waiting()
        self.assertEqual(read_runs(ctx), [])
        self.clock.advance(lease.LEASE_TERM)
        await self.sleep.step()
        self.assertEqual(len(read_runs(ctx)), 1)

    async def test_shutdown_cancels_the_task(self):
        ctx = self.ctx()
        await autofix.on_startup(ctx)
        task = autofix._task
        await self.sleep.until_waiting()
        await autofix.on_shutdown(ctx)
        self.assertTrue(task.cancelled())
        self.assertIsNone(autofix._task)
        await autofix.on_shutdown(ctx)

    async def test_two_startups_leave_one_task(self):
        ctx = self.ctx()
        self.seed(ctx, {"aa": flag("2025-03-01T00:00:00Z"), "bb": flag("2025-03-02T00:00:00Z")})
        await autofix.on_startup(ctx)
        first = autofix._task
        await autofix.on_startup(ctx)
        self.assertIs(autofix._task, first)
        await self.sleep.until_waiting()
        self.assertEqual(ctx.cron.started_messages(), [autofix.fix_message("aa")])
        self.assertEqual(len(self.sleep.intervals), 1)

    async def test_concurrent_startups_make_one_job_and_one_task(self):
        ctx = self.ctx()
        await asyncio.gather(autofix.on_startup(ctx), autofix.on_startup(ctx))
        self.assertEqual(len(ctx.cron.add_calls), 1)
        self.assertEqual(len(ctx.cron.list_jobs()), 1)
        tasks = [t for t in asyncio.all_tasks() if t is autofix._task]
        self.assertEqual(len(tasks), 1)
        await self.sleep.until_waiting()
        self.assertEqual(len(self.sleep.intervals), 1)

    async def test_new_task_after_shutdown(self):
        ctx = self.ctx()
        await autofix.on_startup(ctx)
        first = autofix._task
        await autofix.on_shutdown(ctx)
        await autofix.on_startup(ctx)
        second = autofix._task
        self.assertIsNot(second, first)
        self.assertFalse(second.done())


if __name__ == "__main__":
    unittest.main()
