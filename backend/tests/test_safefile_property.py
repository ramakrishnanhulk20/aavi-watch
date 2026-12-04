import os
import random
import shutil
import tempfile
import threading
import unittest

from backend import safefile
from backend.safefile import Refused

DRAWS = 60
POSIX = hasattr(os, "mkfifo") and hasattr(os, "O_NOFOLLOW") and hasattr(os, "getuid")


class Logger:
    def __init__(self):
        self.lines = []

    def warning(self, text):
        self.lines.append(text)


class Ctx:
    def __init__(self):
        self.logger = Logger()


def draw_bytes(rng):
    return bytes(rng.randrange(256) for _ in range(rng.randrange(0, 200)))


@unittest.skipUnless(POSIX, "needs links, FIFOs and uids")
class SafeFileProperties(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="safefile-")
        self.uid = os.getuid()

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def path(self, name):
        return os.path.join(self.root, name)

    def refuse_and_log(self, target):
        ctx = Ctx()
        try:
            safefile.safe_read(target, self.uid)
        except Refused as error:
            self.assertEqual(str(error), "refused")
            safefile.log_refusal(ctx)
        else:
            self.fail("expected a refusal")
        self.assertEqual(ctx.logger.lines, ["refused"])

    def test_property_2_read_refuses_exactly_the_unsafe_cases(self):
        rng = random.Random(2)
        for draw in range(DRAWS):
            content = draw_bytes(rng)
            secret = "secret-%d-%s" % (draw, rng.random())
            target = self.path("target-%d" % draw)
            with open(target, "wb") as handle:
                handle.write(content)
            kind = rng.choice(["regular", "link", "fifo", "folder", "owner", "missing"])
            probe = self.path("probe-%d-%s" % (draw, secret))
            if kind == "regular":
                shutil.copy(target, probe)
                self.assertEqual(safefile.safe_read(probe, self.uid), content)
                continue
            if kind == "link":
                os.symlink(target, probe)
                self.refuse_and_log(probe)
            elif kind == "fifo":
                os.mkfifo(probe)
                self.refuse_and_log(probe)
            elif kind == "folder":
                os.mkdir(probe)
                self.refuse_and_log(probe)
            elif kind == "owner":
                shutil.copy(target, probe)
                with self.assertRaises(Refused) as caught:
                    safefile.safe_read(probe, self.uid + 1)
                self.assertEqual(str(caught.exception), "refused")
            else:
                self.refuse_and_log(probe)

    def test_property_22_a_refusal_carries_the_fixed_word_only(self):
        rng = random.Random(22)
        for draw in range(DRAWS):
            secret = "secret-%d-%s" % (draw, rng.random())
            target = self.path("target-" + secret)
            with open(target, "wb") as handle:
                handle.write(secret.encode("utf-8"))
            probe = self.path("probe-" + secret)
            kind = rng.choice(["link", "fifo", "folder", "owner"])
            owner = self.uid
            if kind == "link":
                os.symlink(target, probe)
            elif kind == "fifo":
                os.mkfifo(probe)
            elif kind == "folder":
                os.mkdir(probe)
            else:
                shutil.copy(target, probe)
                owner = self.uid + 1
            ctx = Ctx()
            with self.assertRaises(Refused) as caught:
                safefile.safe_read(probe, owner, 1024)
            safefile.log_refusal(ctx)
            shown = [str(caught.exception), repr(caught.exception)] + ctx.logger.lines
            self.assertEqual(str(caught.exception), "refused")
            self.assertEqual(ctx.logger.lines, ["refused"])
            for text in shown:
                self.assertNotIn("secret", text)
                self.assertNotIn(self.root, text)
    def test_log_line_holds_no_path_or_content(self):
        ctx = Ctx()
        secret_path = self.path("very-secret-name")
        os.symlink("/etc/hostname", secret_path)
        try:
            safefile.safe_read(secret_path, self.uid)
        except Refused:
            safefile.log_refusal(ctx)
        self.assertEqual(ctx.logger.lines, ["refused"])
        self.assertNotIn("secret", ctx.logger.lines[0])

    def test_property_3_write_never_goes_through_a_planted_temp_name(self):
        rng = random.Random(3)
        real_temp = safefile._temp_name
        try:
            for draw in range(DRAWS):
                decoy = self.path("decoy-%d" % draw)
                before = draw_bytes(rng)
                with open(decoy, "wb") as handle:
                    handle.write(before)
                planted = ".tmp-planted-%d" % draw
                os.symlink(decoy, self.path(planted))
                safefile._temp_name = lambda name=planted: name
                with self.assertRaises(Refused):
                    safefile.safe_write(self.root, "ledger.json", draw_bytes(rng) + b"x")
                with open(decoy, "rb") as handle:
                    self.assertEqual(handle.read(), before)
                self.assertFalse(os.path.exists(self.path("ledger.json")))
        finally:
            safefile._temp_name = real_temp

    def test_property_3_write_replaces_a_link_at_the_target_without_following_it(self):
        rng = random.Random(33)
        for draw in range(DRAWS):
            decoy = self.path("decoy-%d" % draw)
            before = draw_bytes(rng)
            with open(decoy, "wb") as handle:
                handle.write(before)
            name = "ledger-%d.json" % draw
            os.symlink(decoy, self.path(name))
            data = draw_bytes(rng)
            safefile.safe_write(self.root, name, data)
            with open(decoy, "rb") as handle:
                self.assertEqual(handle.read(), before)
            self.assertFalse(os.path.islink(self.path(name)))
            with open(self.path(name), "rb") as handle:
                self.assertEqual(handle.read(), data)
        leftovers = [n for n in os.listdir(self.root) if n.startswith(".tmp-")]
        self.assertEqual(leftovers, [])

    def test_append_refuses_a_link_and_leaves_its_target(self):
        decoy = self.path("decoy")
        with open(decoy, "wb") as handle:
            handle.write(b"keep")
        os.symlink(decoy, self.path("runs.jsonl"))
        with self.assertRaises(Refused):
            safefile.safe_append(self.path("runs.jsonl"), b"line\n")
        with open(decoy, "rb") as handle:
            self.assertEqual(handle.read(), b"keep")

    def test_append_adds_to_a_regular_file(self):
        safefile.safe_append(self.path("runs.jsonl"), b"a\n")
        safefile.safe_append(self.path("runs.jsonl"), b"b\n")
        with open(self.path("runs.jsonl"), "rb") as handle:
            self.assertEqual(handle.read(), b"a\nb\n")

    def test_property_4_read_on_a_fifo_never_blocks(self):
        for draw in range(10):
            fifo = self.path("fifo-%d" % draw)
            os.mkfifo(fifo)
            outcome = []

            def attempt():
                try:
                    safefile.safe_read(fifo, self.uid)
                    outcome.append("read")
                except Refused:
                    outcome.append("refused")

            worker = threading.Thread(target=attempt, daemon=True)
            worker.start()
            worker.join(5)
            self.assertFalse(worker.is_alive(), "safe_read blocked on a FIFO")
            self.assertEqual(outcome, ["refused"])


class CountingRead:
    """Wraps os.read and totals the bytes it hands back."""

    def __init__(self):
        self.total = 0
        self.real = os.read

    def __call__(self, fd, size):
        data = self.real(fd, size)
        self.total += len(data)
        return data


class ReadCapProperty(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="safefile-cap-")
        self.addCleanup(shutil.rmtree, self.root, True)
        self.uid = os.getuid() if hasattr(os, "getuid") else 0

    def counted(self, call):
        counter = CountingRead()
        real = os.read
        os.read = counter
        try:
            result = call()
        finally:
            os.read = real
        return result, counter.total

    def test_property_21_safe_read_never_reads_past_the_cap(self):
        rng = random.Random(21)
        caps = [rng.randrange(1, 5000) for _ in range(DRAWS)] + [1024 * 1024] * 3
        for draw, cap in enumerate(caps):
            size = cap + rng.choice([0, 1, 2, rng.randrange(0, 3 * cap)])
            target = os.path.join(self.root, "big-%d" % draw)
            with open(target, "wb") as handle:
                handle.write(b"x" * size)
            data, total = self.counted(lambda: safefile.safe_read(target, self.uid, cap))
            self.assertLessEqual(total, cap + 1, "cap %d size %d" % (cap, size))
            self.assertEqual(len(data), min(size, cap + 1))

    def test_property_21_safe_read_tail_never_reads_past_the_cap(self):
        rng = random.Random(210)
        for draw in range(DRAWS):
            cap = rng.randrange(1, 5000)
            size = cap + rng.randrange(0, 4 * cap)
            target = os.path.join(self.root, "tail-%d" % draw)
            with open(target, "wb") as handle:
                handle.write(b"y" * size)
            (data, cut), total = self.counted(lambda: safefile.safe_read_tail(target, self.uid, cap))
            self.assertLessEqual(total, cap + 1, "cap %d size %d" % (cap, size))
            self.assertEqual(len(data), cap)
            self.assertEqual(cut, size > cap)

@unittest.skipUnless(POSIX, "needs links and uids")
class LinkFreeReaderProperty(unittest.TestCase):
    """Property 53: the reader never follows a link and never reads past its cap."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="linkfree-")
        self.addCleanup(shutil.rmtree, self.root, True)
        self.uid = os.getuid()
        self.app = os.path.join(self.root, "app")
        self.outside = os.path.join(self.root, "outside")
        os.mkdir(self.app)
        self.addCleanup(setattr, safefile, "_before_open", safefile._before_open)

    def build(self, folder, text):
        os.makedirs(os.path.join(folder, "agent-runs"))
        with open(os.path.join(folder, "agent-runs", "r1.json"), "w", encoding="utf-8") as handle:
            handle.write(text)

    def read_record(self):
        with safefile.open_dir(self.app, "data", "agent-runs") as folder:
            return safefile.list_names(folder), safefile.read_in(folder, "r1.json", self.uid, 4096)

    def test_a_link_at_data_at_the_runs_folder_at_a_file_or_a_leaf_reads_nothing(self):
        rng = random.Random(53)
        for draw in range(DRAWS):
            secret = "secret-%d-%s" % (draw, rng.random())
            where = rng.choice(["data", "runs", "file", "leaf"])
            outside = os.path.join(self.outside, str(draw))
            self.build(outside, secret)
            app = os.path.join(self.app, "case-%d" % draw)
            data = os.path.join(app, "data")
            if where == "data":
                os.makedirs(app)
                os.symlink(outside, data)
            else:
                os.makedirs(os.path.join(data, "agent-runs"))
                runs = os.path.join(data, "agent-runs")
                if where == "runs":
                    os.rmdir(runs)
                    os.symlink(os.path.join(outside, "agent-runs"), runs)
                else:
                    os.symlink(os.path.join(outside, "agent-runs", "r1.json"), os.path.join(runs, "r1.json"))
            seen = []
            try:
                with safefile.open_dir(app, "data", "agent-runs") as folder:
                    for name in safefile.list_names(folder):
                        seen.append(safefile.read_in(folder, name, self.uid, 4096))
            except Refused as error:
                self.assertEqual(str(error), "refused")
            self.assertEqual(seen, [], where)

    def test_a_link_swapped_in_after_the_parent_was_opened_is_not_followed(self):
        rng = random.Random(530)
        for draw in range(DRAWS):
            secret = "secret-%d-%s" % (draw, rng.random())
            outside = os.path.join(self.outside, str(draw))
            self.build(outside, secret)
            app = os.path.join(self.app, "swap-%d" % draw)
            self.build(os.path.join(app, "data"), "plain")
            swap = rng.choice(["data", "agent-runs", "r1.json"])

            def seam(name, swap=swap, app=app, outside=outside):
                if name != swap:
                    return
                target = {
                    "data": os.path.join(app, "data"),
                    "agent-runs": os.path.join(app, "data", "agent-runs"),
                    "r1.json": os.path.join(app, "data", "agent-runs", "r1.json"),
                }[swap]
                source = {
                    "data": outside,
                    "agent-runs": os.path.join(outside, "agent-runs"),
                    "r1.json": os.path.join(outside, "agent-runs", "r1.json"),
                }[swap]
                os.rename(target, target + ".moved")
                os.symlink(source, target)

            safefile._before_open = seam
            seen = []
            try:
                with safefile.open_dir(app, "data", "agent-runs") as folder:
                    seen.append(safefile.read_in(folder, "r1.json", self.uid, 4096))
            except Refused:
                pass
            finally:
                safefile._before_open = lambda name: None
            self.assertNotIn(secret.encode("utf-8"), seen, swap)

    def test_a_missing_part_is_absent_and_not_a_refusal(self):
        with self.assertRaises(safefile.Absent):
            safefile.open_dir(self.app, "data")
        os.makedirs(os.path.join(self.app, "data"))
        with safefile.open_dir(self.app, "data") as folder:
            with self.assertRaises(safefile.Absent):
                safefile.read_in(folder, "flags.json", self.uid, 100)

    def test_a_fifo_or_folder_leaf_is_refused_without_blocking(self):
        os.makedirs(os.path.join(self.app, "data", "sub"))
        os.mkfifo(os.path.join(self.app, "data", "pipe"))
        with safefile.open_dir(self.app, "data") as folder:
            for name in ("pipe", "sub"):
                with self.assertRaises(Refused):
                    safefile.read_in(folder, name, self.uid, 100)

    def test_reads_stop_at_the_cap_and_a_plain_tree_reads_like_a_plain_read(self):
        rng = random.Random(5300)
        for draw in range(DRAWS):
            cap = rng.randrange(1, 3000)
            size = cap + rng.choice([0, 1, 2, rng.randrange(0, 3 * cap)])
            content = bytes(rng.randrange(256) for _ in range(size))
            app = os.path.join(self.app, "cap-%d" % draw)
            os.makedirs(os.path.join(app, "data"))
            path = os.path.join(app, "data", "census.jsonl")
            with open(path, "wb") as handle:
                handle.write(content)
            counter = CountingRead()
            os.read = counter
            try:
                with safefile.open_dir(app, "data") as folder:
                    head = safefile.read_in(folder, "census.jsonl", self.uid, cap)
                    tail, cut = safefile.read_tail_in(folder, "census.jsonl", self.uid, cap)
                    names = safefile.list_names(folder)
            finally:
                os.read = counter.real
            self.assertLessEqual(counter.total, (cap + 1) + cap, "cap %d size %d" % (cap, size))
            self.assertEqual(head, content[: cap + 1])
            self.assertEqual(tail, content[-cap:])
            self.assertEqual(cut, size > cap)
            self.assertEqual(names, os.listdir(os.path.join(app, "data")))

    def test_write_in_replaces_a_link_at_the_target_and_never_follows_a_planted_temp_name(self):
        os.makedirs(os.path.join(self.app, "data"))
        decoy = os.path.join(self.root, "decoy")
        with open(decoy, "wb") as handle:
            handle.write(b"keep")
        os.symlink(decoy, os.path.join(self.app, "data", "flags.json"))
        with safefile.open_dir(self.app, "data") as folder:
            safefile.write_in(folder, "flags.json", b"new")
            planted = ".tmp-planted"
            os.symlink(decoy, os.path.join(self.app, "data", planted))
            real = safefile._temp_name
            safefile._temp_name = lambda: planted
            try:
                with self.assertRaises(Refused):
                    safefile.write_in(folder, "flags.json", b"newer")
            finally:
                safefile._temp_name = real
        with open(decoy, "rb") as handle:
            self.assertEqual(handle.read(), b"keep")
        with open(os.path.join(self.app, "data", "flags.json"), "rb") as handle:
            self.assertEqual(handle.read(), b"new")


if __name__ == "__main__":
    unittest.main()
