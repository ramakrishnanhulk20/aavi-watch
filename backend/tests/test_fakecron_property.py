import asyncio
import random
import unittest

from backend.tests import autofix_fakes as fakes

DRAWS = 120
STATUSES = ("ok", "error", "timeout", "cancelled")


class FakeCronProperties(unittest.TestCase):
    def test_p42_list_jobs_returns_only_jobs_created_through_the_fake(self):
        for seed in range(DRAWS):
            rng = random.Random(9100 + seed)
            given = [fakes.fix_job("given-%d" % i, name="given-%d" % i) for i in range(rng.randint(0, 3))]
            cron = fakes.FakeCron(given)
            planted = []
            created = []

            async def scenario():
                for step in range(rng.randint(1, 6)):
                    if rng.random() < 0.5:
                        planted_job = {"id": "planted-%d" % step, "name": "planted-%d" % step}
                        cron.jobs.append(planted_job)
                        planted.append(planted_job["id"])
                    else:
                        created.append(await cron.add_job_async("made-%d" % step, "m"))

            asyncio.run(scenario())
            listed = {job["id"] for job in cron.list_jobs()}
            with self.subTest(seed=seed):
                self.assertEqual(listed, {job["id"] for job in given} | set(created))
                for job_id in planted:
                    self.assertNotIn(job_id, listed)

    def test_p42_last_status_is_none_until_finish(self):
        for seed in range(DRAWS):
            rng = random.Random(9200 + seed)
            cron = fakes.FakeCron([fakes.fix_job("given")])
            job_id = asyncio.run(cron.add_job_async("made", "m"))
            with self.subTest(seed=seed):
                for listed in cron.list_jobs():
                    self.assertIsNone(listed.get("last_status"))
                    self.assertIsNone(listed.get("last_run_ts"))
                status = rng.choice(STATUSES)
                stamp = "2025-03-04T06:%02d:00Z" % rng.randint(0, 59)
                cron.finish(job_id, status, run_ts=stamp)
                done = {job["id"]: job for job in cron.list_jobs()}
                self.assertEqual(done[job_id]["last_status"], status)
                self.assertEqual(done[job_id]["last_run_ts"], stamp)
                self.assertIsNone(done["given"].get("last_status"))

    def test_finish_without_a_stamp_sets_a_run_time_and_unknown_ids_raise(self):
        cron = fakes.FakeCron([fakes.fix_job()])
        cron.finish("job-1", "ok")
        self.assertIsNotNone(cron.list_jobs()[0]["last_run_ts"])
        with self.assertRaises(KeyError):
            cron.finish("nope", "ok")


ADD_KEYWORDS = (
    "every_secs", "cron_expr", "agent", "command", "script", "agent_sequence", "env",
    "persistent_session", "silent", "enabled", "timezone", "skip_dates", "approval_mode",
    "timeout_secs", "timeout",
)


class FakeCronSignatureProperties(unittest.TestCase):
    def test_p43_add_job_async_rejects_unknown_keywords(self):
        for seed in range(DRAWS):
            rng = random.Random(9300 + seed)
            cron = fakes.FakeCron()
            name = rng.choice(["minimal_context", "project_path", "x%d" % rng.randint(0, 999), "Agent", "every"])
            kwargs = {key: 1 for key in rng.sample(ADD_KEYWORDS, rng.randint(0, 4))}
            kwargs[name] = True
            with self.subTest(seed=seed, keyword=name):
                with self.assertRaises(TypeError):
                    cron.add_job_async("n", "m", **kwargs)

    def test_p43_add_job_async_rejects_bad_positional_counts(self):
        for seed in range(DRAWS):
            rng = random.Random(9400 + seed)
            cron = fakes.FakeCron()
            count = rng.choice([0, 1, 3, 4, 5, 8])
            with self.subTest(seed=seed, count=count):
                with self.assertRaises(TypeError):
                    cron.add_job_async(*["a"] * count)

    def test_p43_add_job_async_takes_every_listed_keyword(self):
        cron = fakes.FakeCron()
        job_id = asyncio.run(cron.add_job_async("n", "m", **{key: None for key in ADD_KEYWORDS}))
        self.assertEqual(job_id, "job-1")

    def test_p43_the_other_methods_reject_arguments_crew_would_reject(self):
        cron = fakes.FakeCron([fakes.fix_job()])
        bad_calls = [
            lambda: cron.update_job_async(),
            lambda: cron.update_job_async("job-1", "extra"),
            lambda: cron.run_job_async(),
            lambda: cron.run_job_async("job-1", "extra"),
            lambda: cron.run_job_async("job-1", enabled=True),
            lambda: cron.set_enabled_async("job-1"),
            lambda: cron.set_enabled_async("job-1", True, True),
            lambda: cron.set_enabled_async("job-1", enabled=True, extra=1),
            lambda: cron.remove_job_async(),
            lambda: cron.remove_job_async("job-1", "extra"),
            lambda: cron.list_jobs("job-1"),
            lambda: cron.list_jobs(name="x"),
        ]
        for index, call in enumerate(bad_calls):
            with self.subTest(index=index):
                with self.assertRaises(TypeError):
                    call()

    def test_p43_minimal_context_goes_to_update_and_not_to_add(self):
        cron = fakes.FakeCron()
        with self.assertRaises(TypeError):
            cron.add_job_async("n", "m", minimal_context=True)

        async def scenario():
            job_id = await cron.add_job_async("n", "m", enabled=False)
            await cron.update_job_async(job_id, minimal_context=True)
            return job_id

        job_id = asyncio.run(scenario())
        self.assertIs(cron.list_jobs()[0]["minimal_context"], True)
        self.assertNotIn("minimal_context", cron.add_calls[0])
        self.assertEqual(cron.list_jobs()[0]["id"], job_id)

    def test_run_enable_and_remove_return_a_bool(self):
        cron = fakes.FakeCron([fakes.fix_job()])

        async def scenario():
            return (
                await cron.run_job_async("job-1"),
                await cron.set_enabled_async("job-1", True),
                await cron.remove_job_async("job-1"),
                await cron.remove_job_async("job-1"),
            )

        ran, enabled, removed, removed_again = asyncio.run(scenario())
        self.assertIs(ran, True)
        self.assertIs(enabled, True)
        self.assertIs(removed, True)
        self.assertIs(removed_again, False)
        self.assertEqual(cron.list_jobs(), [])

    def test_the_fake_has_no_catch_all_attribute(self):
        self.assertFalse(hasattr(fakes.FakeCron(), "__getattr__"))
        with self.assertRaises(AttributeError):
            fakes.FakeCron().get_job_async


if __name__ == "__main__":
    unittest.main()
