import asyncio
import json
import os
import random
import re
import shutil
import tempfile
import unittest

from backend import autofix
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
    record = {"since": rng.choice(SINCE_VALUES), "newHash": hashes.fresh()}
    if roll < 0.14:
        record["since"] = rng.choice([None, 5, ["x"]])
    elif roll < 0.2:
        record["newHash"] = rng.choice(["", "x" * 129, 12, None])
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
            if row["at"].startswith(day) and isinstance(row.get("key"), str):
                keys_today.add(row["key"])
        found = []
        for key, record in self.flags.items():
            if KEY_RE.fullmatch(key) is None or key not in self.listed:
                continue
            if not isinstance(record, dict):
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
                after = fakes.snapshot_files(self.ctx, ["flags.json", "sources.json"])
                new_calls = self.ctx.cron.run_calls[calls_before:]
                key = None
                started_hash = None
                if new_calls:
                    key = new_calls[-1]["message"][len("FIX "):]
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
                self.assertTrue(message.startswith("FIX "))
                key = message[len("FIX "):]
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


if __name__ == "__main__":
    unittest.main()
