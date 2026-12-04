import importlib.util
import os
import random
import stat
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CENSUS_PUSH = os.path.join(ROOT, "ops", "census-push")


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(CENSUS_PUSH, file))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


root_only = load("root_only", "root-only.py")
strip_acl = load("strip_acl", "strip-acl.py")

DRAWS = 300
NO_ID = 0xFFFFFFFF
TAG_USER_OBJ, TAG_USER, TAG_GROUP_OBJ, TAG_GROUP, TAG_MASK, TAG_OTHER = 0x01, 0x02, 0x04, 0x08, 0x10, 0x20
ON_LINUX = sys.platform.startswith("linux")
IS_ROOT = ON_LINUX and os.geteuid() == 0


def draw_entries(rng):
    entries = [(TAG_USER_OBJ, rng.randrange(8), NO_ID), (TAG_GROUP_OBJ, rng.randrange(8), NO_ID)]
    for _ in range(rng.randrange(0, 4)):
        entries.append((rng.choice((TAG_USER, TAG_GROUP)), rng.randrange(8), rng.choice((0, 1000, 4242))))
    entries.append((TAG_MASK, rng.randrange(8), NO_ID))
    entries.append((TAG_OTHER, rng.randrange(8), NO_ID))
    return entries


def expected_accept(uid, mode, entries):
    if uid != 0 or mode & 0o020 or mode & 0o002:
        return False
    return not any(t in (TAG_USER, TAG_GROUP) and i != 0 and p & 2 for t, p, i in entries)


class AcceptanceRule(unittest.TestCase):
    """Property 54, pure half: mode ints and ACL entries."""

    def test_accepts_exactly_when_only_root_can_write(self):
        rng = random.Random(54)
        for _ in range(DRAWS):
            uid = rng.choice((0, 0, 1000))
            mode = rng.randrange(0o10000) | stat.S_IFDIR
            entries = draw_entries(rng)
            self.assertEqual(
                root_only.acceptable(uid, mode, entries),
                expected_accept(uid, mode, entries),
                (uid, oct(mode), entries),
            )

    def test_sticky_bit_changes_nothing(self):
        rng = random.Random(540)
        for _ in range(DRAWS):
            mode = rng.randrange(0o1000) | stat.S_IFDIR
            entries = draw_entries(rng)
            self.assertEqual(
                root_only.acceptable(0, mode, entries),
                root_only.acceptable(0, mode | stat.S_ISVTX, entries),
            )

    def test_examples(self):
        dir_mode = stat.S_IFDIR
        self.assertFalse(root_only.acceptable(0, dir_mode | 0o775, []), "group write on a folder")
        self.assertFalse(root_only.acceptable(0, dir_mode | 0o757, []), "world-writable folder")
        self.assertFalse(root_only.acceptable(0, dir_mode | 0o1777, []), "sticky world-writable folder")
        self.assertFalse(root_only.acceptable(0, stat.S_IFREG | 0o664, []), "group-writable file")
        self.assertFalse(
            root_only.acceptable(
                0,
                dir_mode | 0o775,
                [(TAG_USER_OBJ, 7, NO_ID), (TAG_USER, 2, 1000), (TAG_MASK, 7, NO_ID)],
            ),
            "ACL entry that grants write to another user",
        )
        self.assertFalse(
            root_only.acceptable(0, dir_mode | 0o755, [(TAG_GROUP, 6, 1000), (TAG_MASK, 4, NO_ID)]),
            "a named group entry with write is refused even when the mask hides it",
        )
        self.assertTrue(root_only.acceptable(0, dir_mode | 0o755, []), "root-owned 0755 with no ACL")
        self.assertTrue(
            root_only.acceptable(0, dir_mode | 0o755, [(TAG_USER, 5, 1000), (TAG_MASK, 5, NO_ID)]),
            "read-only named entry",
        )
        self.assertFalse(root_only.acceptable(1000, dir_mode | 0o755, []), "not owned by root")


class HandleOnRealObjects(unittest.TestCase):
    """Property 54, handle half: needs Linux and root, because only root can own a file as uid 0."""

    def setUp(self):
        if not ON_LINUX:
            self.skipTest("the handle check reads Linux ACL attributes")
        if not IS_ROOT:
            self.skipTest("a handle owned by uid 0 needs the test to run as root")

    def make(self, tmp, name, is_dir, mode):
        path = os.path.join(tmp, name)
        if is_dir:
            os.mkdir(path)
        else:
            with open(path, "w"):
                pass
        os.chmod(path, mode)
        return path

    def accepts(self, path, is_dir):
        flags = os.O_RDONLY | os.O_NOFOLLOW | (os.O_DIRECTORY if is_dir else 0)
        fd = os.open(path, flags)
        try:
            return root_only.check_handle(fd)
        finally:
            os.close(fd)

    def test_modes(self):
        with tempfile.TemporaryDirectory() as tmp:
            cases = [
                ("d755", True, 0o755, True),
                ("d775", True, 0o775, False),
                ("d777", True, 0o777, False),
                ("d1777", True, 0o1777, False),
                ("f664", False, 0o664, False),
                ("f644", False, 0o644, True),
            ]
            for name, is_dir, mode, want in cases:
                path = self.make(tmp, name, is_dir, mode)
                self.assertEqual(self.accepts(path, is_dir), want, name)

    def test_link_at_any_component_refuses(self):
        with tempfile.TemporaryDirectory() as tmp:
            real = self.make(tmp, "real", True, 0o755)
            inner = self.make(real, "inner", False, 0o644)
            link = os.path.join(tmp, "link")
            os.symlink(real, link)
            self.assertTrue(root_only.check_path(inner))
            self.assertFalse(root_only.check_path(os.path.join(link, "inner")))
            self.assertFalse(root_only.check_path(link))


class MainOutput(unittest.TestCase):
    def run_main(self, *args):
        return subprocess.run(
            [sys.executable, "-I", os.path.join(CENSUS_PUSH, "root-only.py"), *args],
            capture_output=True,
            text=True,
            timeout=30,
        )

    def test_relative_path_and_no_path_print_one_word(self):
        for args in ((), ("relative/path",), ("/does/not/exist/aavi",)):
            if args and args[0].startswith("/") and not ON_LINUX:
                continue
            result = self.run_main(*args)
            self.assertEqual(result.returncode, 1, args)
            self.assertEqual(result.stdout, "unsafe\n", args)
            self.assertEqual(result.stderr, "", args)


class ParserParity(unittest.TestCase):
    """Property 56: both copies of parse_acl read the same blobs."""

    def outcome(self, module, blob):
        try:
            return ("ok", module.parse_acl(blob))
        except ValueError:
            return ("error",)

    def test_same_entries_or_both_raise(self):
        rng = random.Random(56)
        for _ in range(DRAWS):
            kind = rng.randrange(3)
            if kind == 0:
                blob = bytes(rng.randrange(256) for _ in range(rng.randrange(0, 80)))
            elif kind == 1:
                blob = strip_acl.build_acl(draw_entries(rng))
            else:
                good = bytearray(strip_acl.build_acl(draw_entries(rng)))
                if rng.random() < 0.5:
                    good[0] = rng.randrange(256)
                else:
                    good += bytes(rng.randrange(256) for _ in range(rng.randrange(1, 4)))
                blob = bytes(good)
            self.assertEqual(self.outcome(root_only, blob), self.outcome(strip_acl, blob), blob.hex())


if __name__ == "__main__":
    unittest.main()
