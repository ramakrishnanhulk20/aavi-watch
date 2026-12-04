import asyncio
import json
import os
import random
import shutil
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

from backend.tests import fake_aiohttp

fake_aiohttp.install()

from backend import autofix, dailycap, lease, routes, state  # noqa: E402
from backend.safefile import Refused  # noqa: E402
from backend.tests import autofix_fakes as fakes  # noqa: E402
from backend.tests.fake_aiohttp import FakeRequest  # noqa: E402
from backend.tests.test_routes import run  # noqa: E402

DRAWS = 80
TIME_FORMAT = "%Y-%m-%dT%H:%M:%SZ"
BASE = datetime(2025, 3, 4, 6, 0, 0, tzinfo=timezone.utc)
KEYS = ["alpha", "bravo", "charlie", "delta", "echo", "z" * 32]
STATUSES = ["ok", "error", "timeout", "cancelled"]


def text(moment):
    return moment.strftime(TIME_FORMAT)


class FinishCase(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.addCleanup(fakes.restore_paths)
        self.count = 0

    def start(self, rng, by="app"):
        """A context with a Fix_Job and a lease written at a random start time."""
        self.count += 1
        path = os.path.join(self.dir, "c%d" % self.count)
        os.mkdir(path)
        ctx = fakes.make_ctx(path, jobs=[fakes.fix_job()])
        state.ensure_state_folder(state.STATE_FOLDER)
        key = rng.choice(KEYS)
        started = BASE + timedelta(seconds=rng.randint(0, 3600))
        lease.write_lease(state.STATE_FOLDER, "fix" if by == "app" else "onboard", key, started, by)
        if by == "app":
            # The Run_Start_Record that run_round writes once Crew answers True.
            fakes.write_ledger(ctx, {key: {"newHash": "h1", "startedAt": text(started)}})
        return ctx, key, started

    def ends(self, ctx):
        found = []
        for line in fakes.read_runs(ctx):
            record = json.loads(line)
            if record.get("kind") == "fix-end":
                found.append(record)
        return found

    def stamp_forms(self, rng, moment):
        form = rng.choice(["z", "offset", "epoch"])
        if form == "z":
            return text(moment)
        if form == "offset":
            return moment.isoformat()
        return moment.timestamp()


class AppendOnceProperties(FinishCase):
    def test_p17_the_end_is_appended_once_and_the_lease_is_freed(self):
        for seed in range(DRAWS):
            rng = random.Random(10100 + seed)
            ctx, key, started = self.start(rng)
            status = rng.choice(STATUSES)
            ran = started + timedelta(seconds=rng.randint(1, 3000))
            ctx.cron.finish("job-1", status, run_ts=self.stamp_forms(rng, ran))
            now = ran + timedelta(seconds=rng.randint(0, 600))

            autofix._finish_if_ended(ctx, now)
            autofix._finish_if_ended(ctx, now + timedelta(seconds=600))

            with self.subTest(seed=seed):
                self.assertEqual(
                    self.ends(ctx),
                    [{"at": text(now), "key": key, "kind": "fix-end", "status": status, "startedAt": text(started)}],
                )
                self.assertIsNone(lease.read_lease(state.STATE_FOLDER))

    def test_p17_nothing_is_written_while_the_run_is_not_over(self):
        for seed in range(DRAWS):
            rng = random.Random(10200 + seed)
            ctx, _key, started = self.start(rng)
            case = rng.choice(["no-status", "old-run", "same-instant"])
            if case == "no-status":
                ctx.cron.jobs[0]["last_run_ts"] = text(started + timedelta(seconds=5))
            else:
                before = started - timedelta(seconds=rng.randint(1, 5000)) if case == "old-run" else started
                ctx.cron.finish("job-1", "ok", run_ts=text(before))
            autofix._finish_if_ended(ctx, started + timedelta(seconds=60))
            with self.subTest(seed=seed, case=case):
                self.assertEqual(fakes.read_runs(ctx), [])
                self.assertEqual(lease.read_lease(state.STATE_FOLDER)["startedAt"], text(started))

    def test_p17_a_lease_written_by_the_script_is_never_freed(self):
        for seed in range(DRAWS // 4):
            rng = random.Random(10300 + seed)
            ctx, _key, started = self.start(rng, by="script")
            ctx.cron.finish("job-1", "ok", run_ts=text(started + timedelta(seconds=30)))
            autofix._finish_if_ended(ctx, started + timedelta(seconds=60))
            self.assertEqual(fakes.read_runs(ctx), [])
            self.assertEqual(lease.read_lease(state.STATE_FOLDER)["by"], "script")


class FailedAppendProperties(FinishCase):
    def test_p18_a_failed_append_keeps_the_lease_and_logs_one_word(self):
        original = autofix.safe_append
        self.addCleanup(setattr, autofix, "safe_append", original)
        for seed in range(DRAWS):
            rng = random.Random(10400 + seed)
            ctx, _key, started = self.start(rng)
            ctx.cron.finish("job-1", rng.choice(STATUSES), run_ts=text(started + timedelta(seconds=40)))
            failure = rng.choice([Refused(), OSError("disk"), PermissionError("no")])

            def broken(*args, **kwargs):
                raise failure

            autofix.safe_append = broken
            now = started + timedelta(seconds=120)
            autofix._finish_if_ended(ctx, now)
            with self.subTest(seed=seed):
                self.assertEqual(ctx.logger.messages, [("end-record-failed",)])
                self.assertEqual(self.ends(ctx), [])
                self.assertEqual(lease.read_lease(state.STATE_FOLDER)["startedAt"], text(started))

            # Once the write works again, the same lease is closed out exactly once.
            autofix.safe_append = original
            autofix._finish_if_ended(ctx, now)
            self.assertEqual(len(self.ends(ctx)), 1)
            self.assertIsNone(lease.read_lease(state.STATE_FOLDER))


class RunsViewProperties(FinishCase):
    def test_p19_the_runs_view_merges_end_lines_with_agent_run_records(self):
        for seed in range(DRAWS // 2):
            rng = random.Random(10500 + seed)
            ctx, _key, _started = self.start(rng)
            agent_dir = os.path.join(ctx.data_dir, routes.RUNS_DIR)
            os.mkdir(agent_dir)
            records = []
            for index in range(rng.randint(0, 4)):
                record = {"status": rng.choice(STATUSES), "n": index}
                records.append(record)
                with open(os.path.join(agent_dir, "r%02d.json" % index), "w", encoding="utf-8") as handle:
                    json.dump(record, handle)
            lines = []
            expected_ends = []
            for index in range(rng.randint(0, 4)):
                lines.append({"at": text(BASE), "key": "alpha", "kind": "fix", "by": "app"})
                end = {
                    "at": text(BASE + timedelta(seconds=index)),
                    "key": rng.choice(KEYS),
                    "kind": "fix-end",
                    "status": rng.choice(STATUSES),
                    "startedAt": text(BASE),
                }
                lines.append(end)
                expected_ends.append(end)
            lines.append("not json")
            fakes.write_runs(ctx, lines)

            reply = run(routes.get_runs(FakeRequest(b""), ctx))
            with self.subTest(seed=seed):
                self.assertEqual(reply.status, 200)
                self.assertEqual(reply.body, {"runs": records + expected_ends})


class EndLinesAndTheCapProperties(FinishCase):
    DAY = "2025-03-04"

    def test_p59_end_lines_with_no_start_time_on_the_day_do_not_count(self):
        """**Validates: Requirements 49.2, 49.3, 49.12**"""
        for seed in range(DRAWS):
            rng = random.Random(10600 + seed)
            starts = [
                {"at": "%sT%02d:00:00Z" % (self.DAY, rng.randint(0, 5)), "key": rng.choice(KEYS), "kind": "fix", "by": "app"}
                for _ in range(rng.randint(0, 2))
            ]
            owners = [{"at": "%sT07:00:00Z" % self.DAY, "key": "owner"} for _ in range(rng.randint(0, 1))]
            # Each End_Line is on the day by its own time, and has a start time that is no time on the day.
            ends = [
                {"at": "%sT%02d:30:00Z" % (self.DAY, rng.randint(0, 23)), "key": rng.choice(KEYS), "kind": "fix-end", "status": "ok",
                 "startedAt": rng.choice(["x", 5, "2025-03-03T23:00:00Z"])}
                for _ in range(rng.randint(0, 6))
            ]
            base = [json.dumps(row) for row in starts + owners]
            mixed = base + [json.dumps(row) for row in ends]
            rng.shuffle(mixed)
            with self.subTest(seed=seed):
                self.assertEqual(
                    dailycap.cap_decision(self.DAY, mixed, {}),
                    dailycap.cap_decision(self.DAY, base, {}),
                )

    def test_p20_keys_started_today_skips_end_lines_against_an_independent_oracle(self):
        """**Validates: Requirements 46.5**"""
        other_days = ["2025-03-03", "2025-03-05", "2024-03-04"]
        end_only_keys = ["end-one", "end-two", "end-three"]
        for seed in range(DRAWS):
            rng = random.Random(10800 + seed)
            lines = []
            for _ in range(rng.randint(0, 10)):
                day = rng.choice([self.DAY, self.DAY] + other_days)
                at = "%sT%02d:%02d:00Z" % (day, rng.randint(0, 23), rng.randint(0, 59))
                pick = rng.random()
                if pick < 0.3:
                    row = {"at": at, "key": rng.choice(KEYS), "kind": "fix", "by": "app"}
                elif pick < 0.45:
                    row = {"at": at, "key": rng.choice(KEYS)}
                elif pick < 0.8:
                    # Keys that appear on no other line, so a skip that is missing shows in the answer.
                    row = {"at": at, "key": rng.choice(end_only_keys), "kind": "fix-end", "status": "ok", "startedAt": at}
                elif pick < 0.9:
                    row = rng.choice([[], "text", 7, {"at": at}, {"at": 5, "key": "alpha"}, {"at": at, "key": 3}])
                else:
                    lines.append(rng.choice(["junk", "{", ""]))
                    continue
                lines.append(json.dumps(row))

            expected = set()
            for line in lines:
                try:
                    row = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(row, dict) or row.get("kind") == "fix-end":
                    continue
                at, key = row.get("at"), row.get("key")
                if isinstance(at, str) and at[:10] == self.DAY and isinstance(key, str):
                    expected.add(key)

            with self.subTest(seed=seed):
                self.assertEqual(autofix.keys_started_today(lines, self.DAY), expected)

    def test_p59_the_end_lines_of_the_day_are_counted_by_their_start_times(self):
        """**Validates: Requirements 49.1, 49.2, 49.9, 49.12**"""
        for seed in range(DRAWS):
            rng = random.Random(10900 + seed)
            lines = []
            for _ in range(rng.randint(0, 6)):
                started = "%sT%02d:00:00Z" % (rng.choice([self.DAY, self.DAY, "2025-03-03"]), rng.randint(0, 3))
                row = {"at": "%sT20:00:00Z" % self.DAY, "key": rng.choice(KEYS), "kind": "fix-end", "status": "ok", "startedAt": started}
                lines.append(json.dumps(row))
            runs = set()
            for line in lines:
                row = json.loads(line)
                if row["startedAt"][:10] == self.DAY:
                    runs.add((row["key"], row["startedAt"]))
            with self.subTest(seed=seed):
                self.assertEqual(dailycap.cap_decision(self.DAY, lines, {}), len(runs) >= 3)

    def test_p59_three_end_lines_of_the_day_block_a_start(self):
        """**Validates: Requirements 49.1**"""
        self.count += 1
        path = os.path.join(self.dir, "b%d" % self.count)
        os.mkdir(path)
        ctx = fakes.make_ctx(path, jobs=[fakes.fix_job()])
        fakes.write_flags(ctx, {"alpha": {"since": "s", "oldHash": "g", "newHash": "h", "added": ["f"]}})
        fakes.write_sources(ctx, ["alpha"])
        fakes.write_runs(
            ctx,
            [
                {"at": "%sT04:00:00Z" % self.DAY, "key": "bravo", "kind": "fix-end", "status": "ok", "startedAt": "%sT0%d:00:00Z" % (self.DAY, i)}
                for i in range(3)
            ],
        )
        result = asyncio.run(autofix.run_round(ctx, fakes.FakeClock("2025-03-04T06:00:00Z")(), {}))
        self.assertEqual(result, "idle")

    def test_p20_a_full_day_of_end_lines_with_no_start_time_does_not_block_a_start(self):
        for seed in range(20):
            rng = random.Random(10700 + seed)
            self.count += 1
            path = os.path.join(self.dir, "e%d" % self.count)
            os.mkdir(path)
            ctx = fakes.make_ctx(path, jobs=[fakes.fix_job()])
            fakes.write_flags(ctx, {"alpha": {"since": "s", "oldHash": "g", "newHash": "h", "added": ["f"]}})
            fakes.write_sources(ctx, ["alpha"])
            fakes.write_runs(
                ctx,
                [
                    {"at": "%sT01:00:00Z" % self.DAY, "key": "alpha", "kind": "fix-end", "status": "ok", "startedAt": "x"}
                    for _ in range(rng.randint(3, 8))
                ],
            )
            result = asyncio.run(autofix.run_round(ctx, fakes.FakeClock("2025-03-04T06:00:00Z")(), {}))
            with self.subTest(seed=seed):
                self.assertEqual(result, "started")


if __name__ == "__main__":
    unittest.main()
