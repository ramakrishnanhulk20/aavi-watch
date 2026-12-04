import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPT = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    "..",
    "..",
    "ops",
    "census-push",
    "stage-census.py",
)
MAX_COPY = 8_388_608
NAMES = ("census.jsonl", "fields.jsonl")
DROPPED = "dropped.json"
WITH_DROPPED = sorted(NAMES + (DROPPED,))
LINUX = sys.platform.startswith("linux") and hasattr(os, "O_NOFOLLOW")
SKIP_REASON = "the Staging_Script needs Linux (O_NOFOLLOW, dir_fd, FIFOs, real uids)"
DRAWS = 25


def rand_bytes(rng, size):
    return rng.randbytes(size)


def expected_tail(content, cap):
    """The staged bytes the design asks for: a suffix within the cap that starts at a line."""
    size = len(content)
    if size <= cap:
        return content
    cut = size - cap
    if content[cut - 1] == 10:
        return content[cut:]
    newline = content.find(b"\n", cut)
    return b"" if newline < 0 else content[newline + 1:]


@unittest.skipUnless(LINUX, SKIP_REASON)
class StageCensusProperties(unittest.TestCase):
    def setUp(self):
        self.base = os.path.realpath(tempfile.mkdtemp(prefix="stage-census-"))
        self.uid = os.getuid()
        self.gid = os.getgid()
        self.tree = os.path.join(self.base, "a", "b", "data")
        self.components = [
            os.path.join(self.base, "a"),
            os.path.join(self.base, "a", "b"),
            self.tree,
        ]
        self.staging = os.path.join(self.base, "stage")
        os.makedirs(self.tree)
        os.mkdir(self.staging, 0o750)

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)

    def reset(self):
        shutil.rmtree(self.base, ignore_errors=True)
        self.setUp()

    def write_good(self, name, content=b"line\n"):
        with open(os.path.join(self.tree, name), "wb") as handle:
            handle.write(content)

    def good_pair(self, rng=None):
        for name in NAMES:
            content = b"%s\n" % name.encode() if rng is None else rand_bytes(rng, rng.randrange(1, 300))
            self.write_good(name, content)

    def run_script(self, owner_uid=None, env=None, tree=None, max_copy=None):
        owner = self.uid if owner_uid is None else owner_uid
        argv = [
            sys.executable,
            "-I",
            SCRIPT,
            "--tree",
            self.tree if tree is None else tree,
            "--owner-uid",
            str(owner),
            "--staging",
            self.staging,
            "--staging-uid",
            str(self.uid),
            "--group",
            str(self.gid),
        ]
        if max_copy is not None:
            argv += ["--max-copy", str(max_copy)]
        done = subprocess.run(
            argv,
            env={} if env is None else env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=60,
        )
        return done.returncode, done.stdout.decode(), done.stderr.decode()

    def staged(self):
        return sorted(os.listdir(self.staging))

    def assert_refused_and_empty(self, result):
        code, out, err = result
        self.assertEqual(code, 1)
        self.assertEqual(out, "refused\n")
        self.assertEqual(err, "")
        self.assertEqual(self.staged(), [])

    def swap_for_link(self, path):
        real = path + ".real"
        os.rename(path, real)
        os.symlink(real, path)

    def test_property_27_walk_refuses_on_a_link_at_any_one_component(self):
        self.good_pair()
        self.assertEqual(self.run_script()[0], 0)
        self.assertEqual(self.staged(), WITH_DROPPED)
        for index, component in enumerate(self.components):
            with self.subTest(link_at=index):
                self.reset()
                self.good_pair()
                self.swap_for_link(self.components[index])
                self.assert_refused_and_empty(self.run_script())

    def test_property_27_walk_refuses_on_a_link_at_the_staging_folder(self):
        self.good_pair()
        self.swap_for_link(self.staging)
        code, out, _ = self.run_script()
        self.assertEqual((code, out), (1, "refused\n"))
        self.assertEqual(os.listdir(self.staging + ".real"), [])

    def test_property_27_absent_component_is_skipped(self):
        shutil.rmtree(os.path.join(self.base, "a"))
        self.assertEqual(self.run_script(), (0, "", ""))
        self.assertEqual(self.staged(), [])

    def make_kind(self, kind, name):
        path = os.path.join(self.tree, name)
        if kind == "regular":
            self.write_good(name)
        elif kind == "fifo":
            os.mkfifo(path)
        elif kind == "dir":
            os.mkdir(path)
        elif kind == "symlink":
            self.write_good(name + ".real")
            os.symlink(name + ".real", path)
        else:
            raise AssertionError(kind)

    def test_property_28_accepts_only_regular_right_owner_one_link(self):
        rng = random.Random(28)
        kinds = ("regular", "fifo", "dir", "symlink")
        for draw in range(DRAWS):
            self.reset()
            kind = rng.choice(kinds)
            foreign = rng.random() < 0.4
            extra_link = kind == "regular" and rng.random() < 0.4
            name = rng.choice(NAMES)
            self.make_kind(kind, name)
            if extra_link:
                os.link(os.path.join(self.tree, name), os.path.join(self.tree, "twin"))
            owner = self.uid + 1 if foreign else self.uid
            accepted = kind == "regular" and not foreign and not extra_link
            with self.subTest(draw=draw, kind=kind, foreign=foreign, extra_link=extra_link):
                result = self.run_script(owner_uid=owner)
                if accepted:
                    self.assertEqual(result, (0, "", ""))
                    self.assertEqual(self.staged(), sorted([name, DROPPED]))
                else:
                    self.assert_refused_and_empty(result)

    def test_property_29_tail_copy_is_bounded_with_right_owner_group_and_mode(self):
        rng = random.Random(29)
        sizes = [0, 1, MAX_COPY - 1, MAX_COPY, MAX_COPY + 1]
        sizes += [rng.randrange(0, 3000) for _ in range(5)]
        sizes += [MAX_COPY + rng.randrange(2, 1_500_000) for _ in range(3)]
        for size in sizes:
            self.reset()
            content = rand_bytes(rng, size)
            self.write_good("census.jsonl", content)
            self.write_good("fields.jsonl", content[:7])
            with self.subTest(size=size):
                self.assertEqual(self.run_script(), (0, "", ""))
                self.assertEqual(self.staged(), WITH_DROPPED)
                target = os.path.join(self.staging, "census.jsonl")
                with open(target, "rb") as handle:
                    copied = handle.read()
                self.assertLessEqual(len(copied), MAX_COPY)
                self.assertEqual(copied, expected_tail(content, MAX_COPY))
                info = os.stat(target)
                self.assertEqual(info.st_uid, self.uid)
                self.assertEqual(info.st_gid, self.gid)
                self.assertEqual(info.st_mode & 0o7777, 0o640)

    def read_staged(self, name):
        with open(os.path.join(self.staging, name), "rb") as handle:
            return handle.read()

    def random_text(self, rng, size):
        """Bytes with newlines in random places, so cuts land on, before and after line starts."""
        weights = rng.choice([0.0, 0.02, 0.2, 0.6])
        return bytes(10 if rng.random() < weights else rng.randrange(97, 123) for _ in range(size))

    def test_property_49_staged_file_starts_on_a_line_and_dropped_json_says_how_much(self):
        rng = random.Random(49)
        for draw in range(60):
            self.reset()
            cap = rng.randrange(1, 40)
            contents = {name: self.random_text(rng, rng.randrange(0, 120)) for name in NAMES}
            for name, content in contents.items():
                self.write_good(name, content)
            with self.subTest(draw=draw, cap=cap, sizes=[len(c) for c in contents.values()]):
                self.assertEqual(self.run_script(max_copy=cap), (0, "", ""))
                self.assertEqual(self.staged(), WITH_DROPPED)
                dropped = {}
                for name, content in contents.items():
                    staged = self.read_staged(name)
                    self.assertLessEqual(len(staged), cap)
                    self.assertEqual(staged, expected_tail(content, cap))
                    self.assertTrue(content.endswith(staged))
                    start = len(content) - len(staged)
                    if staged:
                        self.assertTrue(start == 0 or content[start - 1] == 10)
                    dropped[name] = start
                record = self.read_staged(DROPPED)
                self.assertEqual(
                    json.loads(record),
                    {"census": dropped["census.jsonl"], "fields": dropped["fields.jsonl"]},
                )
                info = os.stat(os.path.join(self.staging, DROPPED))
                self.assertEqual((info.st_uid, info.st_gid, info.st_mode & 0o7777), (self.uid, self.gid, 0o640))

    def test_property_49_cut_exactly_at_a_line_start_keeps_that_line(self):
        self.write_good("census.jsonl", b"aaaa\nbbbb\ncccc\n")
        self.write_good("fields.jsonl", b"x\n")
        self.assertEqual(self.run_script(max_copy=10), (0, "", ""))
        self.assertEqual(self.read_staged("census.jsonl"), b"bbbb\ncccc\n")
        self.assertEqual(json.loads(self.read_staged(DROPPED)), {"census": 5, "fields": 0})

    def test_property_49_no_newline_after_the_cut_stages_an_empty_file(self):
        self.write_good("census.jsonl", b"aa\n" + b"b" * 20)
        self.write_good("fields.jsonl", b"c" * 30)
        self.assertEqual(self.run_script(max_copy=10), (0, "", ""))
        self.assertEqual(self.read_staged("census.jsonl"), b"")
        self.assertEqual(self.read_staged("fields.jsonl"), b"")
        self.assertEqual(json.loads(self.read_staged(DROPPED)), {"census": 23, "fields": 30})

    def test_property_49_nine_million_byte_census_starts_with_a_source_key(self):
        line = b'{"source":"' + b"a" * 86 + b'"}\n'
        last = b'{"source":"' + b"a" * 70 + b'"}\n'
        content = line * 90_001 + last
        self.assertEqual(len(content), 9_000_184)
        self.write_good("census.jsonl", content)
        self.write_good("fields.jsonl", b"")
        self.assertEqual(self.run_script(), (0, "", ""))
        staged = self.read_staged("census.jsonl")
        self.assertTrue(staged.startswith(b'{"source"'))
        self.assertLessEqual(len(staged), MAX_COPY)
        dropped = json.loads(self.read_staged(DROPPED))
        self.assertEqual(dropped, {"census": 611_600, "fields": 0})
        self.assertEqual(len(content) - len(staged), dropped["census"])

    def test_property_49_dropped_json_is_rewritten_every_run_and_kept_on_refusal(self):
        self.write_good("census.jsonl", b"aaaa\nbbbb\ncccc\n")
        self.write_good("fields.jsonl", b"x\n")
        self.assertEqual(self.run_script(max_copy=10)[0], 0)
        self.assertEqual(json.loads(self.read_staged(DROPPED)), {"census": 5, "fields": 0})
        self.assertEqual(self.run_script()[0], 0)
        self.assertEqual(json.loads(self.read_staged(DROPPED)), {"census": 0, "fields": 0})
        before = self.snapshot()
        self.inject("fifo", "fields.jsonl")
        self.assertEqual(self.run_script(max_copy=3)[:2], (1, "refused\n"))
        self.assertEqual(self.snapshot(), before)

    def test_property_49_a_failed_dropped_write_prints_failed(self):
        self.good_pair()
        os.mkdir(os.path.join(self.staging, DROPPED))
        code, out, err = self.run_script()
        self.assertEqual((code, out, err), (1, "failed\n", ""))

    def test_max_copy_must_be_a_whole_number(self):
        self.good_pair()
        for bad in ("-1", "x", "", "0"):
            with self.subTest(bad=bad):
                self.assertEqual(self.run_script(max_copy=bad)[:2], (1, "failed\n"))

    def inject(self, fault, where):
        """Apply one fault at a walk component (index) or at a data file (name)."""
        if where in NAMES:
            path = os.path.join(self.tree, where)
            os.remove(path)
            if fault == "hardlink":
                self.write_good(where + ".src")
                os.link(path + ".src", path)
            else:
                self.make_kind(fault, where)
            return
        path = self.components[where]
        if fault == "symlink":
            self.swap_for_link(path)
        elif fault == "fifo":
            shutil.rmtree(path)
            os.mkfifo(path)
        else:
            raise AssertionError(fault)

    def test_property_30_exactly_one_fault_stops_the_whole_copy(self):
        cases = []
        for index in range(len(self.components)):
            for fault in ("symlink", "fifo"):
                cases.append((fault, index))
        for name in NAMES:
            for fault in ("symlink", "hardlink", "fifo", "dir"):
                cases.append((fault, name))
        rng = random.Random(30)
        rng.shuffle(cases)
        for fault, where in cases:
            self.reset()
            self.good_pair(rng)
            self.inject(fault, where)
            with self.subTest(fault=fault, where=where):
                self.assert_refused_and_empty(self.run_script())

    def test_property_30_foreign_owner_stops_the_whole_copy(self):
        self.good_pair()
        self.assert_refused_and_empty(self.run_script(owner_uid=self.uid + 1))

    def test_property_31_environment_variables_never_change_behavior(self):
        rng = random.Random(31)
        flags = ["tree", "owner-uid", "staging", "staging-uid", "group"]
        for fixture in ("good", "faulty"):
            self.reset()
            self.good_pair()
            if fixture == "faulty":
                self.inject("fifo", "fields.jsonl")
            baseline = self.run_script(env={})
            baseline_files = self.snapshot()
            for draw in range(DRAWS):
                env = {}
                for _ in range(rng.randrange(1, 8)):
                    flag = rng.choice(flags)
                    style = rng.choice(
                        [
                            lambda f: f.upper().replace("-", "_"),
                            lambda f: f,
                            lambda f: "--" + f,
                            lambda f: "STAGE_" + f.upper().replace("-", "_"),
                        ]
                    )
                    env[style(flag)] = rng.choice(
                        ["/nonexistent", "0", "1", "root", "", str(self.uid + 1), self.base]
                    )
                env["PYTHONPATH"] = self.base
                env["PYTHONHOME"] = "/nonexistent"
                env["PYTHONSTARTUP"] = "/nonexistent"
                with self.subTest(fixture=fixture, draw=draw):
                    self.clear_staging()
                    self.assertEqual(self.run_script(env=env), baseline)
                    self.assertEqual(self.snapshot(), baseline_files)
                self.clear_staging()

    def clear_staging(self):
        for name in os.listdir(self.staging):
            os.remove(os.path.join(self.staging, name))

    def snapshot(self):
        out = {}
        for name in os.listdir(self.staging):
            with open(os.path.join(self.staging, name), "rb") as handle:
                out[name] = handle.read()
        return out


if __name__ == "__main__":
    unittest.main()
