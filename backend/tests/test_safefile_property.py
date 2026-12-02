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


if __name__ == "__main__":
    unittest.main()
