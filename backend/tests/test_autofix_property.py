import asyncio
import json
import os
import random
import re
import shutil
import tempfile
import unittest
from datetime import timedelta

from backend import autofix, lease, state
from backend.tests import autofix_fakes as fakes

DRAWS = 120
VALID_KEYS = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "a", "z" * 32]
BAD_KEYS = ["Alpha", "a-b", "1abc", "", "a" * 33, "alpha\n", "UPPER", "a b", "_x", "x.y"]
UNLISTED_KEYS = ["india", "juliet", "kilo", "lima"]
SINCE_VALUES = ["2025-02-27T00:00:00Z", "2025-02-28T12:00:00Z", "2025-03-01T00:00:00Z", "2025-03-01T08:30:00Z"]
KEY_RE = re.compile(r"[a-z][a-z0-9]{0,31}")


def day_text(day):
    return "2025-03-%02d" % day


def iso(day, second):
    return "%sT%02d:%02d:%02dZ" % (day_text(day), second // 3600, second % 3600 // 60, second % 60)


class Hashes:
    """Hands out fingerprints that never repeat within one draw."""

    def __init__(self):
        self.count = 0

    def fresh(self):
        self.count += 1
        return "h%d" % self.count


def draw_record(rng, hashes):
    roll = rng.random()
    if roll < 0.08:
        return rng.choice(["text", 7, None, ["x"]])
    record = {"since": rng.choice(SINCE_VALUES), "oldHash": "old", "newHash": hashes.fresh(), "added": ["f"]}
    if roll < 0.14:
        record["since"] = rng.choice([None, 5, ["x"]])
    elif roll < 0.2:
        record["newHash"] = rng.choice(["", "x" * 129, 12, None])
    elif roll < 0.24:
        record["oldHash"] = rng.choice([None, 5, ["x"]])
    return record


class Draw:
    """One generated scenario and the trace of its Rounds."""

    def __init__(self, seed, flaky, tmpdir):
        self.seed = seed
        self.rng = random.Random(seed)
        self.hashes = Hashes()
        rng = self.rng

        self.listed = rng.sample(VALID_KEYS, rng.randint(1, len(VALID_KEYS)))
        script = [rng.random() < 0.7 for _ in range(60)] if flaky else None
        self.ctx = fakes.make_ctx(tmpdir, jobs=[fakes.fix_job()], run_script=script)
        fakes.write_sources(self.ctx, self.listed)

        pool = VALID_KEYS + UNLISTED_KEYS + BAD_KEYS
        self.flags = {
            key: draw_record(rng, self.hashes)
            for key in rng.sample(pool, rng.randint(3, len(pool)))
        }
        fakes.write_flags(self.ctx, self.flags)

        self.days = rng.randint(1, 3)
        # Owner lines and ledger entries that already count toward day 1.
        self.owner_by_day = {}
        self.prior_by_day = {}
        first = day_text(1)
        owners = rng.randint(0, 3)
        ledger_today = rng.randint(0, 3 - owners)
        runs = []
        for _ in range(owners):
            row = {"at": iso(1, rng.randint(0, 3600)), "kind": "fix"}
            if rng.random() < 0.7:
                row["key"] = rng.choice(VALID_KEYS)
            runs.append(row)
        if runs:
            fakes.write_runs(self.ctx, runs)
        self.owner_by_day[first] = owners
        ledger = {}
        for key in rng.sample(VALID_KEYS, ledger_today):
            ledger[key] = {"newHash": self.hashes.fresh(), "startedAt": iso(1, rng.randint(0, 3600))}
        self.prior_by_day[first] = ledger_today
        for key in rng.sample(VALID_KEYS, rng.randint(0, 3)):
            if key not in ledger:
                ledger[key] = {"newHash": self.hashes.fresh(), "startedAt": "2025-02-28T10:00:00Z"}
        if ledger:
            fakes.write_ledger(self.ctx, ledger)

        self.rounds = []

    def starts_on(self, day):
        return sum(1 for r in self.rounds if r["day"] == day and r["result"] == "started")

    def total_on(self, day):
        return self.owner_by_day.get(day, 0) + self.prior_by_day.get(day, 0) + self.starts_on(day)

    def mutate_flags(self):
        rng = self.rng
        changed = False
        for key in list(self.flags):
            if rng.random() < 0.2:
                self.flags[key] = draw_record(rng, self.hashes)
                changed = True
        if rng.random() < 0.3:
            key = rng.choice(VALID_KEYS + UNLISTED_KEYS + BAD_KEYS)
            self.flags[key] = draw_record(rng, self.hashes)
            changed = True
        if changed:
            fakes.write_flags(self.ctx, self.flags)

    def maybe_add_owner_line(self, day, second):
        rng = self.rng
        if rng.random() < 0.15 and self.total_on(day) < 3:
            row = {"at": iso(day_number(day), second), "kind": "fix"}
            if rng.random() < 0.7:
                row["key"] = rng.choice(VALID_KEYS)
            path = os.path.join(fakes.state_dir(self.ctx), "onboard-runs.jsonl")
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "a", encoding="utf-8") as handle:
                handle.write(json.dumps(row, separators=(",", ":")) + "\n")
            self.owner_by_day[day] = self.owner_by_day.get(day, 0) + 1

    def eligible_now(self, day):
        """Independent of autofix.choose_key: the keys a Round may start right now."""
        ledger_path = os.path.join(fakes.state_dir(self.ctx), "autofix.json")
        ledger = fakes.read_json(self.ctx, "autofix.json") if os.path.exists(ledger_path) else {}
        keys_today = set()
        for line in fakes.read_runs(self.ctx):
            row = json.loads(line)
            if row.get("kind") == "fix-end":
                continue
            if row["at"].startswith(day) and isinstance(row.get("key"), str):
                keys_today.add(row["key"])
        found = []
        for key, record in self.flags.items():
            if KEY_RE.fullmatch(key) is None or key not in self.listed:
                continue
            if not isinstance(record, dict):
                continue
            if not any(record.get(name) for name in ("added", "removed", "changedTypes", "changedCodes")):
                continue
            if not isinstance(record.get("oldHash"), str):
                continue
            since, new_hash = record.get("since"), record.get("newHash")
            if not isinstance(since, str):
                continue
            if not isinstance(new_hash, str) or not 1 <= len(new_hash) <= 128:
                continue
            entry = ledger.get(key)
            if entry is not None:
                if entry["newHash"] == new_hash or entry["startedAt"].startswith(day):
                    continue
            if key in keys_today:
                continue
            found.append((since, key))
        return found

    async def play(self, check_round=None):
        clock = fakes.FakeClock()
        memory = {}
        for day in range(1, self.days + 1):
            times = sorted(self.rng.sample(range(86400), self.rng.randint(1, 6)))
            for second in times:
                clock.set(iso(day, second))
                if self.rounds or day > 1:
                    self.mutate_flags()
                self.maybe_add_owner_line(day_text(day), second)
                before = fakes.snapshot_files(self.ctx, ["flags.json", "sources.json"])
                eligible = self.eligible_now(day_text(day)) if check_round else None
                calls_before = len(self.ctx.cron.run_calls)
                result = await autofix.run_round(self.ctx, clock(), memory)
                if result == "started":
                    # The run ends before the next Round, which frees the lease and records the end.
                    stamp = (clock() + timedelta(seconds=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
                    self.ctx.cron.finish("job-1", "ok", run_ts=stamp)
                after = fakes.snapshot_files(self.ctx, ["flags.json", "sources.json"])
                new_calls = self.ctx.cron.run_calls[calls_before:]
                key = None
                started_hash = None
                if new_calls:
                    key = new_calls[-1]["message"].rsplit(" ", 1)[1]
                    record = self.flags.get(key)
                    started_hash = record.get("newHash") if isinstance(record, dict) else None
                row = {
                    "day": day_text(day),
                    "result": result,
                    "key": key,
                    "hash": started_hash,
                    "calls": len(new_calls),
                    "eligible": eligible,
                    "files_same": before == after,
                }
                self.rounds.append(row)
                if check_round:
                    check_round(row)


def day_number(day):
    return int(day[-2:])


class PropertyCase(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.addCleanup(fakes.restore_paths)

    def each_draw(self, base, flaky, check):
        for index in range(DRAWS):
            seed = base + index
            path = os.path.join(self.dir, "d%d" % index)
            os.mkdir(path)
            draw = Draw(seed, flaky, path)
            try:
                check(draw)
            except BaseException:
                print("failing seed: %d" % seed)
                raise

    def play(self, draw, check_round=None):
        asyncio.run(draw.play(check_round))


class AutofixProperties(PropertyCase):
    def test_p1_at_most_three_starts_per_utc_day(self):
        def check(draw):
            self.play(draw)
            for day in range(1, draw.days + 1):
                self.assertLessEqual(draw.total_on(day_text(day)), 3)

        self.each_draw(5100, True, check)

    def test_p2_fingerprint_never_started_twice_for_a_key(self):
        def check(draw):
            self.play(draw)
            seen = set()
            for row in draw.rounds:
                if row["result"] != "started":
                    continue
                pair = (row["key"], row["hash"])
                self.assertNotIn(pair, seen)
                seen.add(pair)

        self.each_draw(5200, True, check)

    def test_p3_only_valid_listed_keys_are_started(self):
        def check(draw):
            self.play(draw)
            for call in draw.ctx.cron.run_calls:
                message = call["message"]
                self.assertTrue(message.startswith(autofix.SKILL_PATH + " "))
                self.assertIn(" FIX ", message)
                key = message.rsplit(" ", 1)[1]
                self.assertIsNotNone(KEY_RE.fullmatch(key))
                self.assertIn(key, draw.listed)

        self.each_draw(5300, True, check)

    def test_p4_one_start_per_round_oldest_first(self):
        def check(draw):
            def check_round(row):
                self.assertLessEqual(row["calls"], 1)
                if row["result"] == "started":
                    self.assertEqual(row["calls"], 1)
                    self.assertEqual(row["key"], min(row["eligible"])[1])
                else:
                    self.assertEqual(row["calls"], 0)
                    self.assertTrue(not row["eligible"] or draw.total_on(row["day"]) >= 3)

            self.play(draw, check_round)

        self.each_draw(5400, False, check)

    def test_p5_flags_and_sources_bytes_unchanged(self):
        def check(draw):
            self.play(draw)
            for row in draw.rounds:
                self.assertTrue(row["files_same"])

        self.each_draw(5500, True, check)


LIST_NAMES = ("added", "removed", "changedTypes", "changedCodes")
BAD_MINIMAL = [False, None, 0, 1, "true", "True", [], {}, [True]]


class CaseWithCtx(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.addCleanup(fakes.restore_paths)

    def fresh_ctx(self, index, jobs=None, run_script=None):
        path = os.path.join(self.dir, "c%d" % index)
        os.mkdir(path)
        return fakes.make_ctx(path, jobs=jobs, run_script=run_script)


class ChooseKeyProperties(unittest.TestCase):
    def test_p8_choose_key_never_returns_an_empty_diff_or_count_drop_flag(self):
        for seed in range(DRAWS):
            rng = random.Random(8100 + seed)
            keys = rng.sample(VALID_KEYS, rng.randint(2, len(VALID_KEYS)))
            flags = {}
            for index, key in enumerate(keys):
                record = {
                    "since": "2025-02-%02dT00:00:00Z" % (index + 1),
                    "oldHash": rng.choice(["h%d" % index, "old"]),
                    "newHash": "h%d" % index,
                }
                roll = rng.random()
                if roll < 0.3:
                    record["kind"] = "count-drop"
                    record["drops"] = [{"count": "lead", "before": 10, "after": 5, "beforeDay": "a", "afterDay": "b"}]
                    record["added"] = ["x"]
                else:
                    for name in LIST_NAMES:
                        # A record from 0.5.0 has no changedCodes at all.
                        if name == "changedCodes" and rng.random() < 0.4:
                            continue
                        record[name] = ["m"] if rng.random() < 0.3 else []
                flags[key] = record

            chosen = autofix.choose_key(flags, set(keys), {}, set(), "2025-03-04")

            def is_change(record):
                if record.get("kind") == "count-drop":
                    return False
                if "changedCodes" not in record:
                    return record["oldHash"] != record["newHash"]
                return any(record[name] for name in LIST_NAMES)

            expected = [(record["since"], key) for key, record in flags.items() if is_change(record)]
            with self.subTest(seed=seed):
                if chosen is not None:
                    self.assertTrue(is_change(flags[chosen]))
                self.assertEqual(chosen, min(expected)[1] if expected else None)

    def test_p8_a_0_5_0_flag_with_different_hashes_and_empty_lists_starts_a_run(self):
        flags = {
            "alpha": {
                "since": "2025-03-01T00:00:00Z",
                "oldHash": "a",
                "newHash": "b",
                "added": [],
                "removed": [],
                "changedTypes": [],
            }
        }
        self.assertEqual(autofix.choose_key(flags, {"alpha"}, {}, set(), "2025-03-04"), "alpha")

    def test_p8_a_0_5_0_flag_with_equal_hashes_and_empty_lists_is_skipped(self):
        flags = {"alpha": {"since": "s", "oldHash": "a", "newHash": "a", "added": [], "removed": [], "changedTypes": []}}
        self.assertIsNone(autofix.choose_key(flags, {"alpha"}, {}, set(), "2025-03-04"))


class MinimalContextProperties(CaseWithCtx):
    def test_p35_minimal_context_is_true_after_ensure_job(self):
        for seed in range(DRAWS):
            rng = random.Random(8200 + seed)
            if rng.random() < 0.3:
                ctx = self.fresh_ctx(seed)
            else:
                job = fakes.fix_job(project_path=rng.choice([None, autofix.FIX_FOLDER]))
                if rng.random() < 0.3:
                    del job["minimal_context"]
                else:
                    job["minimal_context"] = rng.choice(BAD_MINIMAL)
                ctx = self.fresh_ctx(seed, jobs=[job])
            asyncio.run(autofix.ensure_job(ctx))
            for call in ctx.cron.add_calls:
                self.assertNotIn("minimal_context", call)
            job = autofix.find_job(ctx)
            with self.subTest(seed=seed):
                self.assertIs(job["minimal_context"], True)
                self.assertTrue(autofix._is_ours(job))

    def test_p35_is_ours_rejects_anything_but_exactly_true(self):
        for seed in range(DRAWS):
            rng = random.Random(8300 + seed)
            job = fakes.fix_job(project_path=autofix.FIX_FOLDER)
            if rng.random() < 0.25:
                del job["minimal_context"]
            else:
                job["minimal_context"] = rng.choice(BAD_MINIMAL)
            with self.subTest(seed=seed, value=job.get("minimal_context")):
                self.assertFalse(autofix._is_ours(job))
                self.assertFalse(autofix._is_ours_before_update(job))
        job = fakes.fix_job(project_path=autofix.FIX_FOLDER)
        self.assertTrue(autofix._is_ours(job))

    def test_p35_a_job_without_minimal_context_is_never_run(self):
        for index, value in enumerate(BAD_MINIMAL + [None]):
            job = fakes.fix_job()
            job["minimal_context"] = value
            ctx = self.fresh_ctx(index, jobs=[job])
            fakes.write_flags(ctx, {"alpha": {"since": "s", "oldHash": "g", "newHash": "h", "added": ["f"]}})
            fakes.write_sources(ctx, ["alpha"])
            with self.subTest(value=value):
                result = asyncio.run(autofix.run_round(ctx, fakes.FakeClock()(), {}))
                self.assertEqual(result, "idle")
                self.assertEqual(ctx.cron.run_calls, [])


class MessageProperties(CaseWithCtx):
    LEAD = autofix.SKILL_PATH + " " + autofix.READ_FIRST + " "

    def onboard_template(self):
        script = os.path.join(os.path.dirname(__file__), "..", "..", "scripts", "onboard.sh")
        with open(script, encoding="utf-8") as handle:
            return re.findall(r'request="([^"]*)"', handle.read())

    def test_p36_both_messages_lead_with_the_skill_path_and_read_first(self):
        for seed in range(DRAWS):
            rng = random.Random(8400 + seed)
            key = rng.choice(VALID_KEYS)
            self.assertTrue(autofix.fix_message(key).startswith(self.LEAD))
        templates = self.onboard_template()
        self.assertEqual(len(templates), 2)
        for text in templates:
            self.assertTrue(text.startswith("$SKILL_PATH " + autofix.READ_FIRST + " "))
        with open(os.path.join(os.path.dirname(__file__), "..", "..", "scripts", "onboard.sh"), encoding="utf-8") as handle:
            self.assertIn("SKILL_PATH=" + autofix.SKILL_PATH, handle.read())

    def test_p36_the_message_of_a_started_run_leads_the_same_way(self):
        ctx = self.fresh_ctx(0, jobs=[fakes.fix_job()])
        fakes.write_flags(ctx, {"alpha": {"since": "s", "oldHash": "g", "newHash": "h", "added": ["f"]}})
        fakes.write_sources(ctx, ["alpha"])
        self.assertEqual(asyncio.run(autofix.run_round(ctx, fakes.FakeClock()(), {})), "started")
        self.assertEqual(ctx.cron.started_messages(), [self.LEAD + "FIX alpha"])

    def test_p37_the_fix_message_carries_the_key_and_no_flag_text(self):
        for seed in range(40):
            rng = random.Random(8500 + seed)
            markers = ["MARK%d_%s" % (seed, name) for name in LIST_NAMES]
            record = {"since": "SINCE%d" % seed, "oldHash": "OLD%d" % seed, "newHash": "NEW%d" % seed}
            for name, marker in zip(LIST_NAMES, markers):
                record[name] = [marker, marker + "b"]
            key = rng.choice(VALID_KEYS)
            ctx = self.fresh_ctx(seed, jobs=[fakes.fix_job()])
            fakes.write_flags(ctx, {key: record})
            fakes.write_sources(ctx, [key])
            with self.subTest(seed=seed):
                self.assertEqual(asyncio.run(autofix.run_round(ctx, fakes.FakeClock()(), {})), "started")
                (message,) = ctx.cron.started_messages()
                self.assertEqual(message, self.LEAD + "FIX " + key)
                for text in markers + ["SINCE%d" % seed, "OLD%d" % seed, "NEW%d" % seed]:
                    self.assertNotIn(text, message)
                for call in ctx.cron.update_calls:
                    for text in markers:
                        self.assertNotIn(text, json.dumps(call["fields"]))


class RunAnswerProperties(CaseWithCtx):
    """Property 52: what run_round does with the lease for each answer of run_job_async."""

    def start(self, index, answer):
        ctx = self.fresh_ctx(index, jobs=[fakes.fix_job()], run_script=[answer])
        fakes.write_flags(ctx, {"alpha": {"since": "s", "oldHash": "g", "newHash": "h", "added": ["f"]}})
        fakes.write_sources(ctx, ["alpha"])
        return ctx

    def held(self):
        return lease.read_lease(state.STATE_FOLDER)

    def test_p52_true_keeps_the_lease_until_the_end_is_recorded(self):
        """**Validates: Requirements 24.6, 24.7, 24.11**"""
        ctx = self.start(0, True)
        now = fakes.FakeClock()()
        self.assertEqual(asyncio.run(autofix.run_round(ctx, now, {})), "started")
        held = self.held()
        self.assertEqual((held["by"], held["key"]), ("app", "alpha"))

    def test_p52_false_keeps_the_lease_and_logs_one_word(self):
        """**Validates: Requirements 24.6, 24.11**"""
        ctx = self.start(1, False)
        now = fakes.FakeClock()()
        self.assertEqual(asyncio.run(autofix.run_round(ctx, now, {})), "retry")
        held = self.held()
        self.assertEqual((held["by"], held["key"]), ("app", "alpha"))
        self.assertEqual(ctx.logger.messages, [("busy",)])
        later = now + timedelta(seconds=lease.LEASE_TERM)
        self.assertTrue(lease.is_expired(held, later))

    def test_p52_an_exception_frees_the_lease_and_propagates(self):
        """**Validates: Requirements 24.7, 24.11**"""
        for index, answer in enumerate([RuntimeError("boom"), OSError, ValueError("x")]):
            ctx = self.start(10 + index, answer)
            with self.subTest(answer=answer):
                with self.assertRaises((RuntimeError, OSError, ValueError)):
                    asyncio.run(autofix.run_round(ctx, fakes.FakeClock()(), {}))
                self.assertIsNone(self.held())

    def test_p52_a_cancel_frees_the_lease_and_propagates(self):
        """**Validates: Requirements 24.7, 24.11**"""
        ctx = self.start(20, fakes.HANG)

        async def scenario():
            task = asyncio.ensure_future(autofix.run_round(ctx, fakes.FakeClock()(), {}))
            # run_round reads its inputs in worker threads, so the loop must wait in real time.
            for _ in range(2000):
                if ctx.cron.run_calls:
                    break
                await asyncio.sleep(0.005)
            self.assertTrue(ctx.cron.run_calls)
            self.assertIsNotNone(self.held())
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task

        asyncio.run(scenario())
        self.assertIsNone(self.held())

if __name__ == "__main__":
    unittest.main()
