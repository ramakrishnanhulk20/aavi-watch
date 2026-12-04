"""Safe file access, State_Folder and build-time Sources_List for backend.autofix."""

import asyncio
import os
import random
import shutil
import stat
import threading
import unittest
from unittest import mock

from backend import autofix, safefile, state
from backend.tests import autofix_fakes as fakes
from backend.tests import test_autofix as base

POSIX = hasattr(os, "mkfifo") and hasattr(os, "O_NOFOLLOW") and hasattr(os, "symlink")


def flag(since, new_hash="h1"):
    return base.flag(since, new_hash)


@unittest.skipUnless(POSIX, "needs links and FIFOs")
class PlantedFileTests(base.AutofixCase):
    async def test_a_link_at_the_ledgers_temporary_name_never_makes_the_gateway_write_its_target(self):
        ctx = self.ctx(jobs=[fakes.fix_job()])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
        decoy = os.path.join(self.tmp, "decoy.txt")
        with open(decoy, "w", encoding="utf-8") as handle:
            handle.write("untouched")
        folder = fakes.state_dir(ctx)
        os.makedirs(folder, mode=0o700, exist_ok=True)
        # The old code wrote to autofix.json.tmp. The new code picks a random name, so the test
        # fixes the random name too and plants a link at every name a writer could use.
        with mock.patch.object(safefile, "_temp_name", return_value=".tmp-fixed"):
            for name in (".tmp-fixed", "autofix.json.tmp"):
                os.symlink(decoy, os.path.join(folder, name))
            await self.rounds(ctx, 1)
        with open(decoy, encoding="utf-8") as handle:
            self.assertEqual(handle.read(), "untouched")

    async def test_a_fifo_at_flags_json_never_blocks_a_round(self):
        ctx = self.ctx(jobs=[fakes.fix_job()])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
        os.remove(os.path.join(self.tmp, "flags.json"))
        os.mkfifo(os.path.join(self.tmp, "flags.json"))
        results = []

        def work():
            results.append(asyncio.run(autofix.run_round(ctx, self.clock(), {})))

        thread = threading.Thread(target=work, daemon=True)
        thread.start()
        thread.join(5)
        self.assertFalse(thread.is_alive(), "the round blocked on the FIFO")
        self.assertEqual(results, ["idle"])
        self.assertEqual(ctx.cron.run_calls, [])
        self.assertIn(("refused",), ctx.logger.messages)

    async def test_a_link_at_flags_json_is_not_followed(self):
        ctx = self.ctx(jobs=[fakes.fix_job()])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
        real = os.path.join(self.tmp, "real-flags.json")
        os.rename(os.path.join(self.tmp, "flags.json"), real)
        os.symlink(real, os.path.join(self.tmp, "flags.json"))
        self.assertEqual(await self.rounds(ctx, 1), ["idle"])
        self.assertEqual(ctx.cron.run_calls, [])
        self.assertIn(("refused",), ctx.logger.messages)

    async def test_a_link_at_the_data_folder_is_not_followed(self):
        ctx = self.ctx(jobs=[fakes.fix_job()])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
        real = self.tmp + "-real"
        os.rename(self.tmp, real)
        os.symlink(real, self.tmp)
        self.addCleanup(os.remove, self.tmp)
        self.addCleanup(shutil.rmtree, real, True)
        self.assertEqual(await self.rounds(ctx, 1), ["idle"])
        self.assertEqual(ctx.cron.run_calls, [])

    async def test_a_link_swapped_in_for_flags_json_after_the_folder_opened_is_not_followed(self):
        ctx = self.ctx(jobs=[fakes.fix_job()])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
        real = os.path.join(self.tmp, "real-flags.json")
        flags_path = os.path.join(self.tmp, "flags.json")

        def swap(name):
            if name == "flags.json":
                os.rename(flags_path, real)
                os.symlink(real, flags_path)

        with mock.patch.object(safefile, "_before_open", swap):
            self.assertEqual(await self.rounds(ctx, 1), ["idle"])
        self.assertEqual(ctx.cron.run_calls, [])

    async def test_a_link_at_the_runs_file_is_not_followed(self):
        ctx = self.ctx(jobs=[fakes.fix_job()])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
        decoy = os.path.join(self.tmp, "decoy.txt")
        with open(decoy, "w", encoding="utf-8") as handle:
            handle.write("untouched")
        folder = fakes.state_dir(ctx)
        os.makedirs(folder, mode=0o700, exist_ok=True)
        os.symlink(decoy, os.path.join(folder, "onboard-runs.jsonl"))
        self.assertEqual(await self.rounds(ctx, 1), ["idle"])
        with open(decoy, encoding="utf-8") as handle:
            self.assertEqual(handle.read(), "untouched")


class SourcesListTests(base.AutofixCase):
    async def test_source_key_validity_matches_the_build_time_list_never_the_run_time_one(self):
        # Property 5, drawn with a seeded generator like the other Gateway properties.
        pool = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot"]
        for seed in range(60):
            rng = random.Random(seed)
            built = rng.sample(pool, rng.randint(1, len(pool)))
            run_time = rng.sample(pool, rng.randint(0, len(pool)))
            flagged = rng.sample(pool, rng.randint(1, len(pool)))
            self.tmp_reset()
            ctx = self.ctx(jobs=[fakes.fix_job()])
            fakes.write_flags(ctx, {key: flag("2025-03-0%dT00:00:00Z" % (i + 1)) for i, key in enumerate(flagged)})
            fakes.write_json(ctx, "sources.json", {"sources": [{"key": key} for key in run_time]})
            fakes.write_build_sources(ctx, built)
            self.memory = {}
            started = []
            for _ in range(len(flagged) + 1):
                if await autofix.run_round(ctx, self.clock(), self.memory) == "started":
                    started.append(ctx.cron.run_calls[-1]["message"].rsplit(" ", 1)[-1])
                    ctx.cron.finish("job-1", "ok")
            for key in started:
                self.assertIn(key, built, "seed %d" % seed)
            expected = [key for key in flagged if key in built][:3]
            self.assertEqual(sorted(started), sorted(expected), "seed %d" % seed)

    async def test_a_missing_build_time_list_never_falls_back_to_the_run_time_one(self):
        ctx = self.ctx(jobs=[fakes.fix_job()])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z")})
        os.remove(autofix.SOURCES_LIST_PATH)
        self.assertEqual(await self.rounds(ctx, 1), ["idle"])
        self.assertEqual(ctx.cron.run_calls, [])

    def tmp_reset(self):
        import shutil

        shutil.rmtree(self.tmp, ignore_errors=True)
        os.mkdir(self.tmp)


class StateFolderTests(base.AutofixCase):
    async def test_ledger_and_run_counter_are_read_and_written_in_the_state_folder(self):
        ctx = self.ctx(jobs=[fakes.fix_job()])
        self.seed(ctx, {"alpha": flag("2025-03-01T00:00:00Z", "h2")})
        # A ledger in the data folder is ignored, so an agent cannot reset the cap from there.
        fakes.write_text_at(os.path.join(self.tmp, "autofix.json"), '{"alpha": {"newHash": "h2", "startedAt": "2025-03-04T01:00:00Z"}}')
        self.assertEqual(await self.rounds(ctx, 1), ["started"])
        folder = fakes.state_dir(ctx)
        self.assertTrue(os.path.exists(os.path.join(folder, "autofix.json")))
        self.assertTrue(os.path.exists(os.path.join(folder, "onboard-runs.jsonl")))
        self.assertEqual(
            [name for name in os.listdir(self.tmp) if name in ("onboard-runs.jsonl",)],
            [],
        )
        # A ledger in the State_Folder is honoured.
        self.assertEqual(await self.rounds(ctx, 1), ["idle"])

    async def test_a_missing_state_folder_is_created_at_startup(self):
        ctx = self.ctx()
        folder = fakes.state_dir(ctx)
        self.assertFalse(os.path.exists(folder))
        await autofix.on_startup(ctx)
        self.assertTrue(os.path.isdir(folder))
        if os.name == "posix":
            self.assertEqual(stat.S_IMODE(os.stat(folder).st_mode), 0o700)

    async def test_a_state_folder_with_a_loose_mode_is_tightened_at_startup(self):
        if os.name != "posix":
            self.skipTest("modes need posix")
        ctx = self.ctx()
        folder = fakes.state_dir(ctx)
        os.makedirs(folder)
        os.chmod(folder, 0o755)
        await autofix.on_startup(ctx)
        self.assertEqual(stat.S_IMODE(os.stat(folder).st_mode), 0o700)

    def test_state_path_uses_the_single_state_folder_constant(self):
        self.assertEqual(
            autofix._state_path("autofix.json"),
            os.path.join(state.STATE_FOLDER, "autofix.json"),
        )


if __name__ == "__main__":
    unittest.main()
