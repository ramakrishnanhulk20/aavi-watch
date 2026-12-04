import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

from backend import autofix, dailycap
from backend.tests import autofix_fakes as fakes
from backend.tests import test_autofix as base

DRAWS = 40
DAY = "2025-03-01"
OTHER_DAYS = ["2025-02-28", "2025-03-02", "2024-03-01"]
REPO_FILE = os.path.join(os.path.dirname(os.path.abspath(dailycap.__file__)), "dailycap.py")


def start(day, by=None, minute=0):
    record = {"at": "%sT10:%02d:00Z" % (day, minute), "key": "k", "kind": "fix"}
    if by is not None:
        record["by"] = by
    return json.dumps(record)


def end(day, minute=0, started=None, key="k"):
    """An End_Line. It names its run by `key` and `startedAt`, and carries `startedAt` only when given."""
    record = {"at": "%sT11:%02d:00Z" % (day, minute), "kind": "fix-end", "by": "app"}
    if key is not None:
        record["key"] = key
    if started is not None:
        record["startedAt"] = started
    return json.dumps(record)


KEYS = ["k0", "k1", "k2", "k3"]


def run_time(day, minute):
    return "%sT10:%02d:00Z" % (day, minute)


def oracle_runs(day, lines, ledger):
    """The set of (key, start time) runs on `day`, from the generated text and its own JSON parse.

    A start line falls on the day of its `at`, a Ledger entry and an End_Line on the day of their
    `startedAt`. An unusable key stands as None. This calls no code under test.
    """
    runs = set()
    for line in lines:
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if not isinstance(row, dict):
            continue
        when = row.get("startedAt") if row.get("kind") == "fix-end" else row.get("at")
        if isinstance(when, str) and when[:10] == day:
            key = row.get("key")
            runs.add((key if isinstance(key, str) else None, when))
    for key, item in ledger.items():
        when = item.get("startedAt")
        if isinstance(when, str) and when[:10] == day:
            runs.add((key, when))
    return runs


def draw_files(rng, day, days, with_ledger):
    """Random Run_Counter lines and Ledger, plus the set of (key, start time) runs on `day`."""
    lines = []
    made = []
    for _ in range(rng.randint(0, 6)):
        pick = rng.random()
        chosen = rng.choice(days)
        key = rng.choice(KEYS)
        at = run_time(chosen, rng.randint(0, 3))
        if pick < 0.4:
            record = {"at": at, "key": key, "kind": "fix"}
            writer = rng.choice([None, "app", "script"])
            if writer is not None:
                record["by"] = writer
            lines.append(json.dumps(record))
            made.append((key, at))
        elif pick < 0.8:
            # Half of the End_Lines close a run that the file already holds, half stand alone.
            if made and rng.random() < 0.5:
                key, at = rng.choice(made)
            record = {"at": run_time(rng.choice(days), 5), "key": key, "kind": "fix-end", "status": "ok"}
            shape = rng.random()
            if shape < 0.8:
                record["startedAt"] = at
            elif shape < 0.9:
                record["startedAt"] = rng.choice([5, None, ["x"]])
            if rng.random() < 0.15:
                del record["key"]
            lines.append(json.dumps(record))
        else:
            lines.append(rng.choice(["junk", "[]", '{"at":5}', '{"at":"%s"' % at]))
    ledger = {}
    if with_ledger:
        for key in rng.sample(KEYS, rng.randint(0, len(KEYS))):
            chosen = rng.choice(days)
            at = run_time(chosen, rng.randint(0, 3))
            ledger[key] = {"newHash": "h", "startedAt": at}
    return lines, ledger, oracle_runs(day, lines, ledger)


def app_start(day, key, minute):
    return json.dumps({"at": run_time(day, minute), "key": key, "kind": "fix", "by": "app"})


def owner_start(day, key, minute):
    return json.dumps({"at": run_time(day, minute), "key": key, "kind": "fix"})


def entry(day, minute):
    return {"newHash": "h", "startedAt": run_time(day, minute)}


class DailyCapCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        # Only dailycap.py is copied, so a hidden import from backend fails here.
        self.app = os.path.join(self.tmp, "app")
        os.makedirs(os.path.join(self.app, "backend"))
        shutil.copy(REPO_FILE, os.path.join(self.app, "backend", "dailycap.py"))
        self.state = os.path.join(self.tmp, "state")
        os.makedirs(self.state)
        self.elsewhere = os.path.join(self.tmp, "elsewhere")
        os.makedirs(self.elsewhere)

    def check(self, lines, day=None):
        if lines is not None:
            with open(os.path.join(self.state, "onboard-runs.jsonl"), "w", encoding="utf-8") as handle:
                handle.write("".join(line + "\n" for line in lines))
        # sys.executable stands in for python3, which is not on PATH on every host.
        return subprocess.run(
            [sys.executable, "-I", os.path.join(self.app, "backend", "dailycap.py"), "check", "--state-dir", self.state],
            cwd=self.elsewhere,
            capture_output=True,
            text=True,
            timeout=60,
        )


def today():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


class CountTest(unittest.TestCase):
    def test_ledger_example_counts_two_of_three(self):
        """**Validates: Requirements 21.4, 21.7**"""
        ledger = [start(DAY, "app", 1), end(DAY, 2, run_time(DAY, 1)), start(DAY, None, 3)]
        self.assertFalse(dailycap.cap_decision(DAY, ledger, {"k": ledger_entry(DAY, 1)}))
        self.assertTrue(dailycap.cap_decision(DAY, ledger + [start(DAY, None, 4)], {"k": ledger_entry(DAY, 1)}))

    def test_gateway_counts_the_same_example_as_two_of_three(self):
        """**Validates: Requirements 21.7**"""
        ledger = [start(DAY, "app", 1), end(DAY, 2), start(DAY, None, 3)]
        self.assertEqual(autofix.keys_started_today(ledger, DAY), {"k"})

    def test_three_starts_reach_the_cap(self):
        ledger = [start(DAY, None, i) for i in range(3)]
        self.assertTrue(dailycap.cap_decision(DAY, ledger, {}))

    def test_three_app_start_lines_and_no_ledger_entry_reach_the_cap(self):
        """**Validates: Requirements 43.1, 43.4, 43.9**"""
        lines = [app_start(DAY, "k%d" % i, i) for i in range(3)]
        self.assertTrue(dailycap.cap_decision(DAY, lines, {}))
        self.assertFalse(dailycap.cap_decision(DAY, lines[:2], {}))

    def test_ledger_entries_alone_count(self):
        """**Validates: Requirements 43.1, 43.4, 43.9**"""
        ledger = {"k%d" % i: entry(DAY, i) for i in range(3)}
        self.assertTrue(dailycap.cap_decision(DAY, [], ledger))
        self.assertFalse(dailycap.cap_decision(DAY, [], {"k0": entry(DAY, 0), "k1": entry(DAY, 1)}))

    def test_a_start_line_and_a_ledger_entry_for_one_run_count_once(self):
        """**Validates: Requirements 43.2, 43.3, 43.9**"""
        lines = [app_start(DAY, "k0", 0), owner_start(DAY, "k1", 1)]
        self.assertFalse(dailycap.cap_decision(DAY, lines, {"k0": entry(DAY, 0)}))
        self.assertTrue(dailycap.cap_decision(DAY, lines + [owner_start(DAY, "k2", 2)], {"k0": entry(DAY, 0)}))

    def test_the_same_key_at_another_start_time_is_another_run(self):
        """**Validates: Requirements 43.2**"""
        lines = [owner_start(DAY, "k0", 1), owner_start(DAY, "k0", 2)]
        self.assertFalse(dailycap.cap_decision(DAY, lines, {}))
        self.assertTrue(dailycap.cap_decision(DAY, lines, {"k0": entry(DAY, 3)}))

    def test_an_end_line_alone_holds_a_run(self):
        """**Validates: Requirements 49.1, 49.10**"""
        lines = [app_start(DAY, "k0", 0), owner_start(DAY, "k1", 1)]
        self.assertFalse(dailycap.cap_decision(DAY, lines, {}))
        self.assertTrue(dailycap.cap_decision(DAY, lines + [end(DAY, 2, run_time(DAY, 2), "k2")], {}))

    def test_a_start_line_a_ledger_entry_and_an_end_line_of_one_run_count_once(self):
        """**Validates: Requirements 49.1, 49.10**"""
        lines = [owner_start(DAY, "k0", 0), owner_start(DAY, "k1", 1), end(DAY, 5, run_time(DAY, 0), "k0")]
        ledger = {"k0": entry(DAY, 0)}
        self.assertFalse(dailycap.cap_decision(DAY, lines, ledger))
        self.assertTrue(dailycap.cap_decision(DAY, lines + [owner_start(DAY, "k2", 2)], ledger))

    def test_an_end_line_counts_on_the_day_of_its_start_and_not_of_its_own_time(self):
        """**Validates: Requirements 49.2, 49.10**"""
        starts = [owner_start(DAY, "k0", 0), owner_start(DAY, "k1", 1)]
        yesterday = end(DAY, 2, run_time(OTHER_DAYS[0], 2), "k2")
        self.assertFalse(dailycap.cap_decision(DAY, starts + [yesterday], {}))
        tomorrow_end = end(OTHER_DAYS[1], 2, run_time(DAY, 2), "k2")
        self.assertTrue(dailycap.cap_decision(DAY, starts + [tomorrow_end], {}))

    def test_an_end_line_with_no_start_time_string_counts_zero(self):
        """**Validates: Requirements 49.3, 49.10, 49.11**"""
        starts = [owner_start(DAY, "k0", 0), owner_start(DAY, "k1", 1)]
        self.assertFalse(dailycap.cap_decision(DAY, starts + [end(DAY, 2, None, "k2")], {}))
        number = json.dumps({"at": run_time(DAY, 2), "key": "k2", "kind": "fix-end", "startedAt": 5})
        self.assertFalse(dailycap.cap_decision(DAY, starts + [number], {}))

    def test_an_end_line_with_no_key_counts_under_its_start_time_alone(self):
        """**Validates: Requirements 49.4**"""
        starts = [owner_start(DAY, "k0", 0), owner_start(DAY, "k1", 1)]
        keyless = end(DAY, 2, run_time(DAY, 2), None)
        self.assertTrue(dailycap.cap_decision(DAY, starts + [keyless], {}))
        self.assertFalse(dailycap.cap_decision(DAY, starts[:1] + [keyless, keyless], {}))
        later = end(DAY, 3, run_time(DAY, 3), None)
        self.assertTrue(dailycap.cap_decision(DAY, starts[:1] + [keyless, later], {}))

    def test_one_more_record_never_lowers_the_answer(self):
        """**Validates: Requirements 49.5**"""
        rng = random.Random(4905)
        days = [DAY] + OTHER_DAYS
        for draw in range(DRAWS):
            lines, ledger, _runs = draw_files(rng, DAY, days, True)
            extra_lines, extra_ledger, _more = draw_files(rng, DAY, days, True)
            with self.subTest(draw=draw):
                before = dailycap.cap_decision(DAY, lines, ledger)
                after = dailycap.cap_decision(DAY, lines + extra_lines, {**extra_ledger, **ledger})
                self.assertTrue(after or not before)

    def test_property_59_the_count_equals_the_oracle_over_random_mixes(self):
        """**Validates: Requirements 49.1, 49.2, 49.3, 49.4, 49.9, 49.10**"""
        rng = random.Random(59)
        days = [DAY] + OTHER_DAYS
        for draw in range(DRAWS * 5):
            lines, ledger, runs = draw_files(rng, DAY, days, True)
            with self.subTest(draw=draw, lines=lines, ledger=ledger):
                self.assertEqual(dailycap.cap_decision(DAY, lines, ledger), len(runs) >= 3)

    def test_ledger_example_with_one_run_for_the_app_counts_two_of_three(self):
        """**Validates: Requirements 43.8**"""
        lines = [app_start(DAY, "k0", 1), end(DAY, 2), owner_start(DAY, "k1", 3)]
        self.assertFalse(dailycap.cap_decision(DAY, lines, {"k0": entry(DAY, 1)}))

    def test_malformed_and_other_day_lines_are_skipped(self):
        junk = ["not json", '{"at":"%sT00:00:00Z"' % DAY, "[1]", start(OTHER_DAYS[0]), start(OTHER_DAYS[1], None, 5)]
        self.assertFalse(dailycap.cap_decision(DAY, junk + [start(DAY, None, 1), start(DAY, None, 2)], {}))
        self.assertTrue(dailycap.cap_decision(DAY, junk + [start(DAY, None, i) for i in range(3)], {}))


class ScriptTest(DailyCapCase):
    def test_ledger_example_answers_ok(self):
        """**Validates: Requirements 21.1, 21.7**"""
        day = today()
        result = self.check([start(day, "app", 1), end(day, 2), start(day, None, 3)])
        self.assertEqual((result.returncode, result.stdout), (0, "ok\n"))

    def test_three_starts_answer_limit(self):
        day = today()
        result = self.check([start(day, None, i) for i in range(3)])
        self.assertEqual((result.returncode, result.stdout), (0, "limit\n"))

    def test_three_end_lines_of_three_runs_answer_limit(self):
        """**Validates: Requirements 49.1**"""
        day = today()
        result = self.check([end(day, i, run_time(day, i), "k%d" % i) for i in range(3)])
        self.assertEqual((result.returncode, result.stdout), (0, "limit\n"))

    def test_absent_file_answers_ok(self):
        result = self.check(None)
        self.assertEqual((result.returncode, result.stdout), (0, "ok\n"))

    @unittest.skipUnless(os.name == "posix", "needs links")
    def test_a_link_prints_nothing_and_exits_one(self):
        target = os.path.join(self.tmp, "target")
        with open(target, "w") as handle:
            handle.write("")
        os.symlink(target, os.path.join(self.state, "onboard-runs.jsonl"))
        result = self.check(None)
        self.assertEqual((result.returncode, result.stdout), (1, ""))

    def test_a_folder_prints_nothing_and_exits_one(self):
        os.makedirs(os.path.join(self.state, "onboard-runs.jsonl"))
        result = self.check(None)
        self.assertEqual((result.returncode, result.stdout), (1, ""))

    def test_bad_usage_prints_nothing_and_exits_one(self):
        result = subprocess.run(
            [sys.executable, "-I", os.path.join(self.app, "backend", "dailycap.py"), "nope"],
            cwd=self.elsewhere,
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual((result.returncode, result.stdout), (1, ""))

    def test_three_app_start_lines_answer_limit(self):
        day = today()
        result = self.check([app_start(day, "k%d" % i, i) for i in range(3)])
        self.assertEqual((result.returncode, result.stdout), (0, "limit\n"))

    def test_property_46_script_answer_equals_the_oracle(self):
        """**Validates: Requirements 43.5, 43.6, 43.9, 43.10**"""
        rng = random.Random(46)
        day = today()
        days = [day] + [(datetime.now(timezone.utc) - timedelta(days=n)).strftime("%Y-%m-%d") for n in (1, 2)]
        for draw in range(DRAWS):
            lines, _ledger, runs = draw_files(rng, day, days, False)
            with self.subTest(draw=draw, lines=lines):
                result = self.check(lines)
                self.assertEqual(result.returncode, 0)
                expected = "limit" if len(runs) >= 3 else "ok"
                self.assertEqual(result.stdout, expected + "\n")


class GatewayRuleTest(unittest.TestCase):
    def test_gateway_does_not_hold_its_own_cap(self):
        with open(os.path.join(os.path.dirname(REPO_FILE), "autofix.py"), encoding="utf-8") as handle:
            source = handle.read()
        self.assertNotIn("MAX_PER_DAY", source)
        self.assertNotIn("\"at\":\"' + day", source)

    def test_gateway_reads_the_keys_started_today(self):
        day = DAY
        lines = [start(day, "app"), start(day), start(day, "script"), start(OTHER_DAYS[0])]
        self.assertEqual(autofix.keys_started_today(lines, day), {"k"})


def now_text():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def ledger_entry(day, minute=0):
    return entry(day, minute)


class GatewayAgreementTest(base.AutofixCase):
    """Property 46: run_round and `dailycap.py check` decide the cap from the same two files."""

    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.app = os.path.join(self.tmp, "app")
        os.makedirs(os.path.join(self.app, "backend"))
        shutil.copy(REPO_FILE, os.path.join(self.app, "backend", "dailycap.py"))
        self.draw = 0

    def script_word(self, state_folder):
        result = subprocess.run(
            [sys.executable, "-I", os.path.join(self.app, "backend", "dailycap.py"), "check", "--state-dir", state_folder],
            cwd=self.tmp,
            capture_output=True,
            text=True,
            timeout=60,
        )
        if result.returncode != 0:
            self.assertEqual(result.stdout, "")
            return None
        return result.stdout.strip()

    def build(self, runs, ledger):
        """Fresh folder with one eligible flag, the given Run_Counter lines and Ledger text."""
        self.draw += 1
        folder = os.path.join(self.tmp, "draw%d" % self.draw)
        os.makedirs(folder)
        ctx = fakes.make_ctx(folder, jobs=[fakes.fix_job()])
        fakes.write_flags(ctx, {"alpha": base.flag("2025-03-01T00:00:00Z")})
        fakes.write_sources(ctx, ["alpha"])
        if runs is not None:
            fakes._write_text(ctx, "onboard-runs.jsonl", "".join(line + "\n" for line in runs))
        if ledger is not None:
            fakes._write_text(ctx, "autofix.json", ledger if isinstance(ledger, str) else json.dumps(ledger))
        return ctx

    async def both(self, runs, ledger):
        """Return (script word or None, round result) on the same files."""
        self.clock.set(now_text())
        ctx = self.build(runs, ledger)
        word = self.script_word(fakes.state_dir(ctx))
        result = await autofix.run_round(ctx, self.clock(), {})
        return word, result

    def assert_agree(self, word, result):
        # Every other gate is open, so the Round starts exactly when the script says ok.
        self.assertEqual(result, "started" if word == "ok" else "idle")

    async def test_property_46_gateway_and_script_agree_on_random_files(self):
        """**Validates: Requirements 43.6, 43.9, 43.10**"""
        rng = random.Random(4646)
        day = today()
        days = [day, (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%d")]
        for draw in range(DRAWS):
            runs, ledger, expected_runs = draw_files(rng, day, days, True)
            with self.subTest(draw=draw, runs=runs, ledger=ledger):
                word, result = await self.both(runs, ledger)
                self.assertEqual(word, "limit" if len(expected_runs) >= 3 else "ok")
                self.assert_agree(word, result)

    async def test_app_start_without_a_ledger_entry_counts_for_both_paths(self):
        """The App's own start line counts even when its Ledger write failed. **Validates: Requirements 43.1, 43.4, 43.9**"""
        day = today()
        runs = [app_start(day, "k%d" % i, i) for i in range(3)]
        word, result = await self.both(runs, None)
        self.assertEqual((word, result), ("limit", "idle"))

    async def test_a_ledger_entry_without_a_start_line_counts_for_both_paths(self):
        """**Validates: Requirements 43.4, 43.9**"""
        day = today()
        word, result = await self.both(None, {"k%d" % i: entry(day, i) for i in range(3)})
        self.assertEqual((word, result), ("limit", "idle"))

    async def test_a_start_line_and_a_ledger_entry_for_one_run_count_once(self):
        """**Validates: Requirements 43.3, 43.9**"""
        day = today()
        runs = [app_start(day, "k0", 0), owner_start(day, "k1", 1)]
        word, result = await self.both(runs, {"k0": entry(day, 0)})
        self.assertEqual((word, result), ("ok", "started"))

    async def test_ledger_entries_count_for_the_script_too(self):
        """**Validates: Requirements 36.2, 36.3**"""
        day = today()
        word, result = await self.both([start(day, None, 1)], {"a": ledger_entry(day, 1), "b": ledger_entry(day, 2)})
        self.assertEqual((word, result), ("limit", "idle"))

    async def test_ledger_example_counts_two_of_three_and_the_owner_may_run(self):
        """{app start, app end, owner start} with the App's Ledger entry. **Validates: Requirements 36.8**"""
        day = today()
        runs = [start(day, "app", 1), end(day, 2), start(day, None, 3)]
        word, result = await self.both(runs, {"k": ledger_entry(day, 1)})
        self.assertEqual((word, result), ("ok", "started"))
        word, result = await self.both(runs + [start(day, None, 4)], {"k": ledger_entry(day, 1)})
        self.assertEqual((word, result), ("limit", "idle"))

    async def test_a_restart_and_a_failed_write_change_nothing(self):
        """The decision reads the files at the time, not a count in memory. **Validates: Requirements 36.4**"""
        day = today()
        self.clock.set(now_text())
        ctx = self.build([start(day, None, 1), start(day, None, 2)], {})
        memory = {"zulu": ledger_entry(day, 5)}
        # An entry held only in memory is not on disk, so it adds nothing to the cap.
        self.assertEqual(await autofix.run_round(ctx, self.clock(), memory), "started")

    async def test_an_unreadable_file_prints_nothing_and_exits_one(self):
        """**Validates: Requirements 36.5**"""
        day = today()
        too_big_ledger = '{"a":"' + "x" * (1024 * 1024) + '"}'
        cases = {
            "ledger not json": (None, "nope"),
            "ledger not an object": (None, "[]"),
            "ledger too big": (None, too_big_ledger),
            "runs too big": (["x" * (8 * 1024 * 1024 + 16)], None),
        }
        for name, (runs, ledger) in cases.items():
            with self.subTest(name):
                ctx = self.build(runs, ledger)
                self.assertIsNone(self.script_word(fakes.state_dir(ctx)))
        ctx = self.build(None, None)
        os.makedirs(os.path.join(fakes.state_dir(ctx), "autofix.json"))
        self.assertIsNone(self.script_word(fakes.state_dir(ctx)))

    async def test_replacing_the_gateways_call_by_another_count_fails_the_comparison(self):
        """**Validates: Requirements 36.6**"""
        day = today()
        runs = [start(day, None, i) for i in range(3)]
        with mock.patch.object(autofix.dailycap, "cap_for_state", lambda *args, **kwargs: False):
            word, result = await self.both(runs, None)
        self.assertEqual(word, "limit")
        with self.assertRaises(AssertionError):
            self.assert_agree(word, result)


if __name__ == "__main__":
    unittest.main()
