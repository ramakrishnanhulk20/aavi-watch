"""Copy the two census files into a root-owned staging folder.

Run as root with `python3 -I`. The source tree can be changed by another
user, so nothing here acts on a path by name: every open is relative to a
folder handle and refuses links. All settings come from argv, never from the
environment. The only output is one fixed word, never a path or error text.
"""

import errno
import grp
import json
import os
import stat
import sys

REFUSAL_WORD = "refused"
FAILURE_WORD = "failed"
MAX_COPY = 8_388_608
NAMES = ("census.jsonl", "fields.jsonl")
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
SETTINGS = ("--tree", "--owner-uid", "--staging", "--staging-uid", "--group")
OPTIONAL = ("--max-copy",)
DROPPED_NAME = "dropped.json"


class Refused(Exception):
    pass


class Absent(Exception):
    pass


def parse(argv):
    if len(argv) % 2:
        raise ValueError
    found = {}
    for i in range(0, len(argv), 2):
        key = argv[i]
        if key not in SETTINGS + OPTIONAL or key in found:
            raise ValueError
        found[key] = argv[i + 1]
    if not set(SETTINGS) <= set(found):
        raise ValueError
    return found


def resolve_gid(group):
    if group.isascii() and group.isdigit():
        return int(group)
    return grp.getgrnam(group).gr_gid


def walk(tree_path):
    """Return a handle on the folder, opening each component without following links."""
    if not tree_path.startswith("/"):
        raise ValueError
    parts = [p for p in tree_path.split("/") if p]
    if any(p in (".", "..") for p in parts):
        raise Refused
    fd = os.open("/", DIR_FLAGS)
    try:
        for part in parts:
            try:
                nxt = os.open(part, DIR_FLAGS, dir_fd=fd)
            except OSError as exc:
                if exc.errno == errno.ENOENT:
                    raise Absent
                if exc.errno in (errno.ELOOP, errno.ENOTDIR):
                    raise Refused
                raise
            os.close(fd)
            fd = nxt
        return fd
    except BaseException:
        os.close(fd)
        raise


def open_file(dirfd, name, owner_uid):
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dirfd)
    except OSError as exc:
        if exc.errno == errno.ENOENT:
            raise Absent
        if exc.errno in (errno.ELOOP, errno.ENOTDIR):
            raise Refused
        raise
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid != owner_uid or st.st_nlink != 1:
            raise Refused
        return fd
    except BaseException:
        os.close(fd)
        raise


def line_start(fd, size, cap):
    """Return the offset where the staged copy starts: the cut, or the start of the next line."""
    if size <= cap:
        return 0
    cut = size - cap
    offset = cut - 1
    first = True
    while offset < size:
        chunk = os.pread(fd, min(size - offset, 1_048_576), offset)
        if not chunk:
            break
        if first and chunk[0] == 10:
            return cut
        found = chunk.find(b"\n", 1 if first else 0)
        if found >= 0:
            return offset + found + 1
        first = False
        offset += len(chunk)
    return size


def write_through_temp(staging_fd, name, uid, gid, fill):
    temp = ".stage-" + os.urandom(8).hex()
    out = os.open(
        temp,
        os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
        0o600,
        dir_fd=staging_fd,
    )
    try:
        try:
            fill(out)
            os.fchown(out, uid, gid)
            os.fchmod(out, 0o640)
            os.fsync(out)
        finally:
            os.close(out)
        os.rename(temp, name, src_dir_fd=staging_fd, dst_dir_fd=staging_fd)
    except BaseException:
        try:
            os.unlink(temp, dir_fd=staging_fd)
        except OSError:
            pass
        raise


def write_all(out, data):
    view = memoryview(data)
    while view:
        view = view[os.write(out, view):]


def copy_tail(fd, staging_fd, name, uid, gid, cap):
    """Stage the last bytes of the file, starting on a line. Return how many bytes were dropped."""
    size = os.fstat(fd).st_size
    start = line_start(fd, size, cap)

    def fill(out):
        left = size - start
        offset = start
        while left > 0:
            chunk = os.pread(fd, min(left, 1_048_576), offset)
            if not chunk:
                break
            write_all(out, chunk)
            offset += len(chunk)
            left -= len(chunk)

    write_through_temp(staging_fd, name, uid, gid, fill)
    return start


def write_dropped(staging_fd, uid, gid, dropped):
    record = json.dumps({"census": dropped["census.jsonl"], "fields": dropped["fields.jsonl"]})
    write_through_temp(staging_fd, DROPPED_NAME, uid, gid, lambda out: write_all(out, record.encode()))

def stage(settings):
    owner_uid = int(settings["--owner-uid"])
    staging_uid = int(settings["--staging-uid"])
    gid = resolve_gid(settings["--group"])
    handles = {}
    dirfd = None
    staging_fd = None
    try:
        try:
            dirfd = walk(settings["--tree"])
        except Absent:
            return
        refused = False
        for name in NAMES:
            try:
                handles[name] = open_file(dirfd, name, owner_uid)
            except Absent:
                pass
            except Refused:
                refused = True
        if refused:
            raise Refused
        if not handles:
            return
        staging_fd = walk(settings["--staging"])
        cap = int(settings.get("--max-copy", MAX_COPY))
        if cap < 1:
            raise ValueError
        dropped = {name: 0 for name in NAMES}
        for name in NAMES:
            if name in handles:
                dropped[name] = copy_tail(handles[name], staging_fd, name, staging_uid, gid, cap)
        write_dropped(staging_fd, staging_uid, gid, dropped)
    finally:
        for fd in handles.values():
            os.close(fd)
        for fd in (dirfd, staging_fd):
            if fd is not None:
                os.close(fd)


def main(argv):
    try:
        stage(parse(argv))
    except Refused:
        print(REFUSAL_WORD)
        return 1
    except BaseException:
        print(FAILURE_WORD)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
