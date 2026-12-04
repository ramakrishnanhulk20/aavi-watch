import errno
import importlib.util
import os
import random
import stat
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SPEC = importlib.util.spec_from_file_location(
    "strip_acl", os.path.join(ROOT, "ops", "census-push", "strip-acl.py")
)
strip_acl = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(strip_acl)

DRAWS = 200
TAG_USER_OBJ, TAG_GROUP_OBJ, TAG_OTHER = 0x01, 0x04, 0x20
TAG_USER, TAG_GROUP, TAG_MASK = strip_acl.TAG_USER, strip_acl.TAG_GROUP, strip_acl.TAG_MASK
NO_ID = 0xFFFFFFFF
TARGET_UID, TARGET_GID = 4242, 4343
OTHER_IDS = (0, 1000, 4241, 4244, 65534)


def draw_entries(rng):
    entries = [(TAG_USER_OBJ, rng.randrange(8), NO_ID)]
    for _ in range(rng.randrange(0, 5)):
        entries.append((TAG_USER, rng.randrange(8), rng.choice(OTHER_IDS + (TARGET_UID,))))
    entries.append((TAG_GROUP_OBJ, rng.randrange(8), NO_ID))
    for _ in range(rng.randrange(0, 5)):
        entries.append((TAG_GROUP, rng.randrange(8), rng.choice(OTHER_IDS + (TARGET_GID,))))
    if rng.random() < 0.8:
        entries.append((TAG_MASK, rng.randrange(8), NO_ID))
    entries.append((TAG_OTHER, rng.randrange(8), NO_ID))
    rng.shuffle(entries)
    return entries


def base_entries(entries):
    """The three base entries in kernel order, with the owning group's own bits."""
    by_tag = {e[0]: e for e in entries if e[0] in (TAG_USER_OBJ, TAG_GROUP_OBJ, TAG_OTHER)}
    return [by_tag[TAG_USER_OBJ], by_tag[TAG_GROUP_OBJ], by_tag[TAG_OTHER]]


def is_target(entry, uid, gid):
    return (entry[0] == TAG_USER and uid is not None and entry[2] == uid) or (
        entry[0] == TAG_GROUP and gid is not None and entry[2] == gid
    )


class StripEntriesProperties(unittest.TestCase):
    def test_only_targeted_entries_removed_and_mask_follows_named(self):
        rng = random.Random(33)
        for _ in range(DRAWS):
            entries = draw_entries(rng)
            original = list(entries)
            uid = rng.choice((TARGET_UID, None))
            gid = rng.choice((TARGET_GID, None))
            out = strip_acl.strip_entries(entries, uid, gid)

            self.assertEqual(entries, original, "input must not be changed")

            untargeted = [e for e in original if not is_target(e, uid, gid)]
            named_left = any(e[0] in (TAG_USER, TAG_GROUP) for e in untargeted)
            if named_left:
                self.assertEqual(out, untargeted)
            else:
                self.assertEqual(out, base_entries(original))

            for e in original:
                if is_target(e, uid, gid):
                    self.assertNotIn(e, out)
            had_mask = any(e[0] == TAG_MASK for e in original)
            has_mask = any(e[0] == TAG_MASK for e in out)
            if named_left:
                self.assertEqual(has_mask, had_mask)
            else:
                self.assertFalse(has_mask)

    def test_list_without_targets_and_with_named_entry_is_unchanged(self):
        rng = random.Random(34)
        for _ in range(DRAWS):
            entries = [e for e in draw_entries(rng) if not is_target(e, TARGET_UID, TARGET_GID)]
            if any(e[0] in (TAG_USER, TAG_GROUP) for e in entries):
                self.assertEqual(strip_acl.strip_entries(entries, TARGET_UID, TARGET_GID), entries)

    def test_build_and_parse_round_trip(self):
        rng = random.Random(35)
        for _ in range(DRAWS):
            entries = draw_entries(rng)
            self.assertEqual(strip_acl.parse_acl(strip_acl.build_acl(entries)), entries)

    def test_parse_rejects_unknown_header_and_ragged_length(self):
        good = strip_acl.build_acl([(TAG_USER_OBJ, 6, NO_ID)])
        for bad in (b"", b"\x01\x00\x00\x00", b"\x03" + good[1:], good + b"\x00"):
            with self.assertRaises(ValueError):
                strip_acl.parse_acl(bad)

    def test_hand_built_blob(self):
        blob = strip_acl.build_acl(
            [
                (TAG_USER_OBJ, 6, NO_ID),
                (TAG_USER, 4, TARGET_UID),
                (TAG_GROUP_OBJ, 4, NO_ID),
                (TAG_GROUP, 4, TARGET_GID),
                (TAG_MASK, 4, NO_ID),
                (TAG_OTHER, 0, NO_ID),
            ]
        )
        out = strip_acl.strip_entries(strip_acl.parse_acl(blob), TARGET_UID, TARGET_GID)
        self.assertEqual(
            out,
            [(TAG_USER_OBJ, 6, NO_ID), (TAG_GROUP_OBJ, 4, NO_ID), (TAG_OTHER, 0, NO_ID)],
        )


class OwnerModeProperties(unittest.TestCase):
    def test_stripping_all_named_entries_gives_three_entries_with_owner_bits(self):
        rng = random.Random(55)
        for _ in range(DRAWS):
            user, group, other = (rng.randrange(8) for _ in range(3))
            entries = [(TAG_USER_OBJ, user, NO_ID)]
            if rng.random() < 0.8:
                entries.append((TAG_USER, rng.randrange(8), TARGET_UID))
            entries.append((TAG_GROUP_OBJ, group, NO_ID))
            if rng.random() < 0.8:
                entries.append((TAG_GROUP, rng.randrange(8), TARGET_GID))
            entries.append((TAG_MASK, rng.randrange(8), NO_ID))
            entries.append((TAG_OTHER, other, NO_ID))
            rng.shuffle(entries)

            out = strip_acl.parse_acl(
                strip_acl.build_acl(strip_acl.strip_entries(entries, TARGET_UID, TARGET_GID))
            )
            self.assertEqual(
                out,
                [(TAG_USER_OBJ, user, NO_ID), (TAG_GROUP_OBJ, group, NO_ID), (TAG_OTHER, other, NO_ID)],
            )

    def test_acl_without_a_base_entry_is_reported_not_rewritten(self):
        broken = [(TAG_USER_OBJ, 6, NO_ID), (TAG_USER, 4, TARGET_UID), (TAG_MASK, 4, NO_ID), (TAG_OTHER, 0, NO_ID)]
        with self.assertRaises(ValueError):
            strip_acl.strip_entries(broken, TARGET_UID, TARGET_GID)


def acl_support_problem(directory):
    if not sys.platform.startswith("linux"):
        return "POSIX ACL xattrs are only available on Linux"
    if not hasattr(os, "setxattr"):
        return "os.setxattr is not available"
    probe = os.path.join(directory, "probe")
    with open(probe, "w"):
        pass
    blob = strip_acl.build_acl(
        [
            (TAG_USER_OBJ, 6, NO_ID),
            (TAG_USER, 4, TARGET_UID),
            (TAG_GROUP_OBJ, 4, NO_ID),
            (TAG_MASK, 4, NO_ID),
            (TAG_OTHER, 0, NO_ID),
        ]
    )
    try:
        os.setxattr(probe, strip_acl.ACL_ACCESS, blob)
    except OSError as exc:
        if exc.errno in (errno.ENOTSUP, errno.EOPNOTSUPP, errno.EPERM, errno.EACCES, errno.ENOSYS):
            return "the temporary folder's filesystem does not accept POSIX ACLs"
        raise
    return None


class StripFdOnRealFile(unittest.TestCase):
    def test_strips_real_xattr_end_to_end(self):
        with tempfile.TemporaryDirectory() as tmp:
            problem = acl_support_problem(tmp)
            if problem:
                self.skipTest(problem)
            path = os.path.join(tmp, "data.jsonl")
            with open(path, "w"):
                pass
            keep_uid = 4241
            before = [
                (TAG_USER_OBJ, 6, NO_ID),
                (TAG_USER, 4, TARGET_UID),
                (TAG_USER, 4, keep_uid),
                (TAG_GROUP_OBJ, 4, NO_ID),
                (TAG_GROUP, 4, TARGET_GID),
                (TAG_MASK, 4, NO_ID),
                (TAG_OTHER, 0, NO_ID),
            ]
            os.setxattr(path, strip_acl.ACL_ACCESS, strip_acl.build_acl(before))
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
            try:
                strip_acl.strip_fd(fd, TARGET_UID, TARGET_GID)
                after = strip_acl.parse_acl(os.getxattr(fd, strip_acl.ACL_ACCESS))
            finally:
                os.close(fd)
            self.assertEqual(
                sorted(after),
                sorted(e for e in before if not is_target(e, TARGET_UID, TARGET_GID)),
            )


class StripKeepsOwnerMode(unittest.TestCase):
    """Real objects: the group bits of the mode must not stay at the old mask."""

    def make(self, tmp, name, is_dir, mode, user, group, other, default=None):
        path = os.path.join(tmp, name)
        if is_dir:
            os.mkdir(path)
        else:
            with open(path, "w"):
                pass
        os.chmod(path, mode)
        named = [
            (TAG_USER_OBJ, user, NO_ID),
            (TAG_USER, 7, TARGET_UID),
            (TAG_GROUP_OBJ, group, NO_ID),
            (TAG_MASK, 7, NO_ID),
            (TAG_OTHER, other, NO_ID),
        ]
        os.setxattr(path, strip_acl.ACL_ACCESS, strip_acl.build_acl(named))
        if default is not None:
            os.setxattr(path, strip_acl.ACL_DEFAULT, strip_acl.build_acl(default))
        return path

    def strip(self, path, is_dir):
        flags = os.O_RDONLY | os.O_NOFOLLOW | (os.O_DIRECTORY if is_dir else 0)
        fd = os.open(path, flags)
        try:
            strip_acl.strip_fd(fd, TARGET_UID, TARGET_GID)
        finally:
            os.close(fd)

    def check_mode(self, name, is_dir, mode, expected):
        with tempfile.TemporaryDirectory() as tmp:
            problem = acl_support_problem(tmp)
            if problem:
                self.skipTest(problem)
            user, group, other = mode >> 6, (mode >> 3) & 7, mode & 7
            path = self.make(tmp, name, is_dir, mode, user, group, other)
            self.strip(path, is_dir)
            self.assertEqual(stat.filemode(os.stat(path).st_mode), expected)

    def test_0700_folder_ends_private(self):
        self.check_mode("d700", True, 0o700, "drwx------")

    def test_0750_folder_keeps_group_read(self):
        self.check_mode("d750", True, 0o750, "drwxr-x---")

    def test_0600_file_ends_private(self):
        self.check_mode("f600", False, 0o600, "-rw-------")

    def test_default_acl_is_rebuilt_and_absent_one_stays_absent(self):
        with tempfile.TemporaryDirectory() as tmp:
            problem = acl_support_problem(tmp)
            if problem:
                self.skipTest(problem)
            default = [
                (TAG_USER_OBJ, 7, NO_ID),
                (TAG_USER, 5, TARGET_UID),
                (TAG_GROUP_OBJ, 5, NO_ID),
                (TAG_MASK, 7, NO_ID),
                (TAG_OTHER, 0, NO_ID),
            ]
            with_default = self.make(tmp, "withdef", True, 0o700, 7, 0, 0, default)
            without = self.make(tmp, "nodef", True, 0o700, 7, 0, 0)
            self.strip(with_default, True)
            self.strip(without, True)
            self.assertEqual(
                strip_acl.parse_acl(os.getxattr(with_default, strip_acl.ACL_DEFAULT)),
                [(TAG_USER_OBJ, 7, NO_ID), (TAG_GROUP_OBJ, 5, NO_ID), (TAG_OTHER, 0, NO_ID)],
            )
            with self.assertRaises(OSError) as ctx:
                os.getxattr(without, strip_acl.ACL_DEFAULT)
            self.assertEqual(ctx.exception.errno, errno.ENODATA)


if __name__ == "__main__":
    unittest.main()
