"""The one lease file that says an agent session may be running.

Standard library only and no import from the rest of backend: the onboard
script runs this file as `python3 -I <path>/backend/lease.py`, and -I removes
the current folder from the import path.
"""

import errno
import json
import logging
import os
import secrets
import stat
import sys
from datetime import datetime, timedelta, timezone

LEASE_TERM = 3900
LEASE_NAME = "agent.lease"
DEFAULT_STATE_FOLDER = "/home/ubuntu/.aavi-watch-state"
HELD_WORD = "held"

KINDS = ("fix", "onboard")
WRITERS = ("app", "script")
MAX_LEASE_BYTES = 4096
_TIME_FORMAT = "%Y-%m-%dT%H:%M:%SZ"

_NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)
_NONBLOCK = getattr(os, "O_NONBLOCK", 0)
_BINARY = getattr(os, "O_BINARY", 0)
_DIRECTORY = getattr(os, "O_DIRECTORY", 0)
_BY_HANDLE = all(
    fn in os.supports_dir_fd for fn in (os.open, os.rename, os.link, os.unlink)
)

# Test seam: runs between the rename and the check in remove_lease.
_after_rename = None


class LeaseHeld(Exception):
    def __init__(self):
        super().__init__(HELD_WORD)


def _format(moment):
    return moment.astimezone(timezone.utc).strftime(_TIME_FORMAT)


def _parse(text):
    return datetime.strptime(text, _TIME_FORMAT).replace(tzinfo=timezone.utc)


def _shape_ok(lease):
    if not isinstance(lease, dict):
        return False
    if lease.get("kind") not in KINDS or lease.get("by") not in WRITERS:
        return False
    if not isinstance(lease.get("key"), str):
        return False
    try:
        _parse(lease["startedAt"])
        _parse(lease["expiresAt"])
    except (KeyError, TypeError, ValueError):
        return False
    return True


def _path(state_dir):
    return os.path.join(os.fspath(state_dir), LEASE_NAME)


def read_lease(state_dir):
    """Return the lease dict, or None when absent.

    A link, a non-regular file, a foreign owner or unreadable content is
    reported as held, so a bad lease stays until the owner removes it.
    """
    return _read_record(_path(state_dir))


def _read_record(path, dir_fd=None):
    try:
        fd = os.open(path, os.O_RDONLY | _NOFOLLOW | _NONBLOCK | _BINARY, dir_fd=dir_fd)
    except FileNotFoundError:
        return None
    except OSError:
        raise LeaseHeld()
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise LeaseHeld()
        if hasattr(os, "geteuid") and info.st_uid != os.geteuid():
            raise LeaseHeld()
        data = os.read(fd, MAX_LEASE_BYTES + 1)
    except OSError:
        raise LeaseHeld()
    finally:
        os.close(fd)
    if len(data) > MAX_LEASE_BYTES:
        raise LeaseHeld()
    try:
        lease = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise LeaseHeld()
    if not _shape_ok(lease):
        raise LeaseHeld()
    return lease


def is_expired(lease, now):
    return _parse(lease["expiresAt"]) <= now


def _same(a, b):
    return all(a.get(f) == b.get(f) for f in ("by", "key", "startedAt"))


def write_lease(state_dir, kind, key, now, by):
    if kind not in KINDS or by not in WRITERS or not isinstance(key, str):
        raise ValueError("lease")
    state_dir = os.fspath(state_dir)
    started = now.astimezone(timezone.utc).replace(microsecond=0)
    record = {
        "kind": kind,
        "key": key,
        "startedAt": _format(started),
        "expiresAt": _format(started + timedelta(seconds=LEASE_TERM)),
        "by": by,
    }
    payload = json.dumps(record).encode("utf-8")

    existing = read_lease(state_dir)
    if existing is not None and not is_expired(existing, now):
        raise LeaseHeld()

    temp = os.path.join(state_dir, ".lease-%s.tmp" % secrets.token_hex(8))
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | _NOFOLLOW | _BINARY
    fd = os.open(temp, flags, 0o600)
    try:
        try:
            view = memoryview(payload)
            while view:
                view = view[os.write(fd, view):]
            os.fsync(fd)
        finally:
            os.close(fd)

        if existing is not None:
            # Only the exact expired record we saw may be removed. A different
            # record is put back, and the link below then reports it as held.
            remove_lease(
                state_dir,
                {
                    "by": existing["by"],
                    "key": existing["key"],
                    "startedAt": existing["startedAt"],
                    "expired_at": now,
                },
            )

        # link fails with EEXIST when a lease exists, so a live lease is never
        # replaced. rename would replace it and let two starters both win.
        try:
            os.link(temp, _path(state_dir))
        except FileExistsError:
            raise LeaseHeld()
        except OSError as exc:
            if exc.errno == errno.EEXIST:
                raise LeaseHeld()
            raise
    finally:
        try:
            os.unlink(temp)
        except FileNotFoundError:
            pass


def _matches(record, expect):
    if not _same(record, expect) or record.get("key") != expect.get("key"):
        return False
    expired_at = expect.get("expired_at")
    return expired_at is None or is_expired(record, expired_at)


def remove_lease(state_dir, expect):
    """Remove the lease only when it is the record in `expect`.

    `expect` holds `by`, `key` and `startedAt`, and `expired_at` (a datetime)
    when the caller clears an expired lease. The lease is renamed to a name only
    this call knows, then read, so a lease that another starter links in
    afterwards is never the file that gets deleted. Any other record is linked
    back. Returns True only when the lease was removed.
    """
    state_dir = os.fspath(state_dir)
    dir_fd = None
    try:
        if _BY_HANDLE:
            dir_fd = os.open(state_dir, os.O_RDONLY | _DIRECTORY | _NOFOLLOW)

        def name(base):
            return base if dir_fd is not None else os.path.join(state_dir, base)

        unique = ".lease.rm.%d.%s" % (os.getpid(), secrets.token_hex(8))
        try:
            os.rename(name(LEASE_NAME), name(unique), src_dir_fd=dir_fd, dst_dir_fd=dir_fd)
        except OSError:
            return False

        if _after_rename is not None:
            _after_rename(state_dir)

        try:
            record = _read_record(name(unique), dir_fd)
        except LeaseHeld:
            record = None
        if record is not None and _matches(record, expect):
            try:
                os.unlink(name(unique), dir_fd=dir_fd)
            except OSError:
                return False
            return True

        link_args = {"src_dir_fd": dir_fd, "dst_dir_fd": dir_fd}
        if os.link in os.supports_follow_symlinks:
            link_args["follow_symlinks"] = False
        try:
            os.link(name(unique), name(LEASE_NAME), **link_args)
        except FileExistsError:
            pass
        except OSError as exc:
            if exc.errno != errno.EEXIST:
                logging.getLogger("backend.lease").warning("lease-restore-failed")
                return False
        try:
            os.unlink(name(unique), dir_fd=dir_fd)
        except OSError:
            pass
        return False
    except OSError:
        return False
    finally:
        if dir_fd is not None:
            os.close(dir_fd)

def main(argv):
    args = list(argv)
    state_dir = DEFAULT_STATE_FOLDER
    if len(args) >= 2 and args[-2] == "--state-dir":
        state_dir = args[-1]
        args = args[:-2]
    if len(args) == 4 and args[0] == "remove" and args[1] in WRITERS:
        expect = {"by": args[1], "key": args[2], "startedAt": args[3]}
        return 0 if remove_lease(state_dir, expect) else 1
    if len(args) != 4 or args[0] != "write" or args[1] not in KINDS or args[3] not in WRITERS:
        print("usage")
        return 2
    try:
        write_lease(state_dir, args[1], args[2], datetime.now(timezone.utc), args[3])
    except LeaseHeld:
        print(HELD_WORD)
        return 1
    except (OSError, ValueError):
        print(HELD_WORD)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
