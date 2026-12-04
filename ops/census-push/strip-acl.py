#!/usr/bin/python3 -I
"""Remove the aavi-census ACL entries that grant-read.sh used to add.

Run once as root by install.sh: python3 -I strip-acl.py --uid-of aavi-census

Every object is opened with O_NOFOLLOW and the ACL is read and written through
that open handle, so a path swapped for a link after the check cannot redirect
the change. setfacl and chacl take path strings, which is why they are not used.
Output is one word: "refused" or "failed". No path or content is ever printed.
"""

import errno
import os
import stat
import struct
import sys

ACL_ACCESS = "system.posix_acl_access"
ACL_DEFAULT = "system.posix_acl_default"

TAG_USER_OBJ, TAG_GROUP_OBJ, TAG_OTHER = 0x01, 0x04, 0x20
TAG_USER, TAG_GROUP, TAG_MASK = 0x02, 0x08, 0x10
NAMED_TAGS = (TAG_USER, TAG_GROUP)

ACL_VERSION = 2
HEADER = struct.Struct("<I")
ENTRY = struct.Struct("<HHI")

ALLOWED_OWNERS = frozenset({0, 1000})

# Same folders grant-read.sh touched, in walk order, then the two data files.
FOLDERS = ("home", "ubuntu", ".kiro", "crew", "apps", "aavi-watch", "data")
FILES = ("census.jsonl", "fields.jsonl")


class Refused(Exception):
    pass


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


def build_acl(entries):
    out = bytearray(HEADER.pack(ACL_VERSION))
    for tag, perm, ident in entries:
        out += ENTRY.pack(tag, perm, ident)
    return bytes(out)


def strip_entries(entries, uid, gid):
    """Drop the user entry for uid and the group entry for gid (None skips that kind).

    The mask goes only when no named user or group entry is left, because a mask
    without named entries has no meaning and a named entry without one is invalid.
    """
    kept = [
        e
        for e in entries
        if not (e[0] == TAG_USER and uid is not None and e[2] == uid)
        and not (e[0] == TAG_GROUP and gid is not None and e[2] == gid)
    ]
    if any(e[0] in NAMED_TAGS for e in kept):
        return kept
    return _three_entries(entries)


def _three_entries(entries):
    """Rebuild user::, group:: and other:: from the entries as they were.

    The group entry is the owning group's own bits. While a mask exists the
    mode shows the mask in its group bits, so the mode cannot be used for them.
    Raise ValueError when a base entry is missing or repeated.
    """
    out = []
    for tag in (TAG_USER_OBJ, TAG_GROUP_OBJ, TAG_OTHER):
        found = [e for e in entries if e[0] == tag]
        if len(found) != 1:
            raise ValueError("bad base entries")
        out.append(found[0])
    return out


def _strip_one(fd, name, uid, gid):
    try:
        blob = os.getxattr(fd, name)
    except OSError as exc:
        if exc.errno in (errno.ENODATA, errno.ENOTSUP, errno.EOPNOTSUPP):
            return
        raise
    # An ACL that does not parse raises ValueError and the object is not touched.
    entries = parse_acl(blob)
    stripped = strip_entries(entries, uid, gid)
    if stripped == entries:
        return
    # Never removexattr: deleting the ACL leaves the mode's group bits at the old
    # mask. Writing the three-entry form sets the mode from the owner's own bits.
    os.setxattr(fd, name, build_acl(stripped))


def strip_fd(fd, uid, gid):
    _strip_one(fd, ACL_ACCESS, uid, gid)
    _strip_one(fd, ACL_DEFAULT, uid, gid)


def _check(fd, want_dir):
    st = os.fstat(fd)
    kind_ok = stat.S_ISDIR(st.st_mode) if want_dir else stat.S_ISREG(st.st_mode)
    if not kind_ok or st.st_uid not in ALLOWED_OWNERS:
        raise Refused()


def _open_at(dir_fd, name, want_dir):
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC
    flags |= os.O_DIRECTORY if want_dir else os.O_NONBLOCK
    try:
        return os.open(name, flags, dir_fd=dir_fd)
    except OSError as exc:
        if exc.errno == errno.ENOENT:
            return None
        if exc.errno in (errno.ELOOP, errno.ENOTDIR):
            raise Refused()
        raise


def collect(handles):
    """Open and check every object first, so a refusal changes nothing."""
    parent = os.open("/", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    handles.append(parent)
    _check(parent, True)
    for name in FOLDERS:
        fd = _open_at(parent, name, True)
        if fd is None:
            return
        handles.append(fd)
        _check(fd, True)
        parent = fd
    for name in FILES:
        fd = _open_at(parent, name, False)
        if fd is None:
            continue
        handles.append(fd)
        _check(fd, False)


def _ids(user):
    # Imported here so the pure functions above load on platforms without pwd and grp.
    import grp
    import pwd

    try:
        uid = pwd.getpwnam(user).pw_uid
    except KeyError:
        uid = None
    try:
        gid = grp.getgrnam(user).gr_gid
    except KeyError:
        gid = None
    return uid, gid


def main(argv):
    if len(argv) != 2 or argv[0] != "--uid-of" or not argv[1]:
        print("failed")
        return 1
    uid, gid = _ids(argv[1])
    handles = []
    try:
        collect(handles)
        if uid is not None or gid is not None:
            for fd in handles:
                strip_fd(fd, uid, gid)
    except Refused:
        print("refused")
        return 1
    except Exception:
        print("failed")
        return 1
    finally:
        for fd in handles:
            try:
                os.close(fd)
            except OSError:
                pass
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
