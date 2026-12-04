#!/usr/bin/python3 -I
"""Refuse any path that a user other than root can write.

Run by install.sh as root: python3 -I /opt/aavi-census/root-only.py PATH...

Each path is walked from "/" one component at a time with O_NOFOLLOW and dir_fd. The owner,
mode and ACL of every folder on the way, and of the last object, are read from the open handle,
so a path swapped for a link after the check cannot change what was checked. A link anywhere
refuses. Output is the one word "unsafe", with no path, and the exit code is 1.

parse_acl is a copy of the one in strip-acl.py. Under python3 -I a script cannot import a
sibling file, and a test keeps the two copies equal.
"""

import errno
import os
import stat
import struct
import sys

ACL_ACCESS = "system.posix_acl_access"
ACL_DEFAULT = "system.posix_acl_default"

TAG_USER, TAG_GROUP = 0x02, 0x08
ACL_WRITE = 0o2

ACL_VERSION = 2
HEADER = struct.Struct("<I")
ENTRY = struct.Struct("<HHI")

GROUP_WRITE = 0o020
WORLD_WRITE = 0o002


def parse_acl(blob):
    """Return (tag, perm, id) tuples. Raise ValueError on a header or size we do not know."""
    if len(blob) < HEADER.size or (len(blob) - HEADER.size) % ENTRY.size != 0:
        raise ValueError("bad length")
    (version,) = HEADER.unpack_from(blob, 0)
    if version != ACL_VERSION:
        raise ValueError("bad version")
    return [
        ENTRY.unpack_from(blob, off)
        for off in range(HEADER.size, len(blob), ENTRY.size)
    ]


def writable_by_other(st_mode, acl_entries):
    """True when a user other than root can write the object.

    A sticky bit is ignored: on a folder, any user can still create entries.
    With an ACL the group bits of the mode show the mask, so the mode test also
    catches a mask that lets a named entry write.
    """
    if st_mode & (GROUP_WRITE | WORLD_WRITE):
        return True
    for tag, perm, ident in acl_entries:
        if tag in (TAG_USER, TAG_GROUP) and ident != 0 and perm & ACL_WRITE:
            return True
    return False


def acceptable(uid, st_mode, acl_entries):
    return uid == 0 and not writable_by_other(st_mode, acl_entries)


def _read_acl(fd, name):
    try:
        return parse_acl(os.getxattr(fd, name))
    except OSError as exc:
        if exc.errno in (errno.ENODATA, errno.ENOTSUP, errno.EOPNOTSUPP):
            return []
        raise


def check_handle(fd):
    """Read owner, mode and ACL from the open handle. Raise ValueError on an ACL that does not parse."""
    st = os.fstat(fd)
    entries = _read_acl(fd, ACL_ACCESS)
    if stat.S_ISDIR(st.st_mode):
        entries += _read_acl(fd, ACL_DEFAULT)
    return acceptable(st.st_uid, st.st_mode, entries)


def check_path(path):
    """Walk an absolute path from "/" with no-follow opens. False on a link or an unsafe handle."""
    if not path.startswith("/"):
        return False
    names = [n for n in path.split("/") if n]
    if any(n in (".", "..") for n in names):
        return False
    fd = os.open("/", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        if not check_handle(fd):
            return False
        for index, name in enumerate(names):
            last = index == len(names) - 1
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK
            if not last:
                flags |= os.O_DIRECTORY
            try:
                child = os.open(name, flags, dir_fd=fd)
            except OSError as exc:
                if exc.errno in (errno.ELOOP, errno.ENOTDIR, errno.ENOENT):
                    return False
                raise
            os.close(fd)
            fd = child
            kind = os.fstat(fd).st_mode
            if not (stat.S_ISDIR(kind) or (last and stat.S_ISREG(kind))):
                return False
            if not check_handle(fd):
                return False
        return True
    finally:
        os.close(fd)


def main(argv):
    if not argv:
        print("unsafe")
        return 1
    try:
        for path in argv:
            if not check_path(path):
                print("unsafe")
                return 1
    except Exception:
        print("unsafe")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
