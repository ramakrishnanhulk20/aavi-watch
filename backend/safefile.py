import os
import stat as statmod
import uuid

REFUSAL_WORD = "refused"

# Windows has no O_NOFOLLOW; the Gateway runs on Linux, so 0 only keeps imports working elsewhere.
_NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)
_NONBLOCK = getattr(os, "O_NONBLOCK", 0)
_BINARY = getattr(os, "O_BINARY", 0)


class Refused(Exception):
    """Raised for a link, FIFO, folder, wrong owner or any OS error. The text is always the fixed word."""

    def __init__(self):
        super().__init__(REFUSAL_WORD)


def log_refusal(ctx):
    """The one place that logs a refusal. It takes no path, no error text and no content."""
    try:
        ctx.logger.warning(REFUSAL_WORD)
    except Exception:
        pass


class Absent(Exception):
    """Raised when a part of the path does not exist. A missing file is not a refusal."""


# Tests replace this to run code between two opens, so they can swap a link in after a check.
def _before_open(name):
    pass


def _read_open(path, owner_uid, max_bytes, tail, dir_fd=None, absent=False):
    _before_open(path)
    try:
        if dir_fd is None:
            fd = os.open(path, os.O_RDONLY | _NOFOLLOW | _NONBLOCK | _BINARY)
        else:
            fd = os.open(path, os.O_RDONLY | _NOFOLLOW | _NONBLOCK | _BINARY, dir_fd=dir_fd)
    except FileNotFoundError:
        if absent:
            raise Absent() from None
        raise Refused() from None
    except OSError:
        raise Refused() from None
    try:
        info = os.fstat(fd)
        if not statmod.S_ISREG(info.st_mode) or info.st_uid != owner_uid:
            raise Refused()
        cut = False
        if tail and max_bytes is not None and info.st_size > max_bytes:
            os.lseek(fd, info.st_size - max_bytes, os.SEEK_SET)
            cut = True
        # One byte past the limit lets the caller tell "exactly the limit" from "too big".
        remaining = None if max_bytes is None or tail else max_bytes + 1
        if tail and max_bytes is not None:
            remaining = max_bytes
        chunks = []
        while remaining is None or remaining > 0:
            size = 65536 if remaining is None else min(65536, remaining)
            chunk = os.read(fd, size)
            if not chunk:
                break
            chunks.append(chunk)
            if remaining is not None:
                remaining -= len(chunk)
        return b"".join(chunks), cut
    except OSError:
        raise Refused() from None
    finally:
        os.close(fd)


def safe_read(path, owner_uid, max_bytes=None):
    """Read a regular file owned by owner_uid. The type and owner are checked on the open handle.

    With max_bytes, at most max_bytes + 1 bytes are read, so a caller can refuse an oversized file
    without loading it.
    """
    return _read_open(path, owner_uid, max_bytes, False)[0]


def safe_read_tail(path, owner_uid, max_bytes):
    """Read the last max_bytes of a file. Returns (bytes, cut), cut being True when the start was skipped."""
    return _read_open(path, owner_uid, max_bytes, True)

def _temp_name():
    return ".tmp-" + uuid.uuid4().hex


def _write_named(dirpath, dir_fd, filename, data):
    # With a folder handle every name is relative to it. Without one, names are joined to dirpath.
    base = _temp_name()
    temp = base if dir_fd is not None else os.path.join(dirpath, base)
    target = filename if dir_fd is not None else os.path.join(dirpath, filename)
    handle = {} if dir_fd is None else {"dir_fd": dir_fd}
    try:
        fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | _NOFOLLOW | _BINARY, 0o600, **handle)
    except OSError:
        raise Refused() from None
    try:
        try:
            view = memoryview(data)
            while view:
                view = view[os.write(fd, view):]
            os.fsync(fd)
        finally:
            os.close(fd)
        if dir_fd is None:
            os.replace(temp, target)
        else:
            # rename replaces an existing name on Linux, as replace does.
            os.rename(temp, target, src_dir_fd=dir_fd, dst_dir_fd=dir_fd)
    except OSError:
        try:
            os.unlink(temp, **handle)
        except OSError:
            pass
        raise Refused() from None


def safe_write(dirpath, filename, data):
    """Write data to a new random-named file in dirpath, then rename it over filename."""
    _write_named(dirpath, None, filename, data)


_DIRECTORY = getattr(os, "O_DIRECTORY", 0)
_BY_HANDLE = (
    all(fn in os.supports_dir_fd for fn in (os.open, os.rename, os.unlink)) and os.listdir in os.supports_fd
)


class Dir:
    """An open folder. On Linux it holds a handle. Elsewhere it holds the path, which is for tests only."""

    def __init__(self, fd, path):
        self.fd = fd
        self.path = path

    def close(self):
        if self.fd is not None:
            try:
                os.close(self.fd)
            except OSError:
                pass
            self.fd = None

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
        return False


def open_dir(root, *parts):
    """Open root, then each part relative to the folder before it, with O_NOFOLLOW and O_DIRECTORY.

    root is the app folder or its parent, which only the owner can change. A link at any part
    raises Refused. A part that does not exist raises Absent.
    """
    if not _BY_HANDLE:
        path = root
        for part in parts:
            _before_open(part)
            path = os.path.join(path, part)
            if not os.path.lexists(path):
                raise Absent()
            if os.path.islink(path) or not os.path.isdir(path):
                raise Refused()
        return Dir(None, path)
    try:
        fd = os.open(root, os.O_RDONLY | _DIRECTORY)
    except FileNotFoundError:
        raise Absent() from None
    except OSError:
        raise Refused() from None
    for part in parts:
        _before_open(part)
        try:
            child = os.open(part, os.O_RDONLY | _DIRECTORY | _NOFOLLOW, dir_fd=fd)
        except FileNotFoundError:
            os.close(fd)
            raise Absent() from None
        except OSError:
            os.close(fd)
            raise Refused() from None
        os.close(fd)
        fd = child
    return Dir(fd, os.path.join(root, *parts))


def list_names(folder):
    """List the names in an open folder, through its handle."""
    try:
        return os.listdir(folder.fd if folder.fd is not None else folder.path)
    except OSError:
        raise Refused() from None


def read_in(folder, name, owner_uid, max_bytes=None):
    """Read a regular file by name inside an open folder. Absent when it does not exist."""
    if folder.fd is None:
        return _read_open(os.path.join(folder.path, name), owner_uid, max_bytes, False, absent=True)[0]
    return _read_open(name, owner_uid, max_bytes, False, dir_fd=folder.fd, absent=True)[0]


def read_tail_in(folder, name, owner_uid, max_bytes):
    """Read the last max_bytes of a file inside an open folder. Returns (bytes, cut)."""
    if folder.fd is None:
        return _read_open(os.path.join(folder.path, name), owner_uid, max_bytes, True, absent=True)
    return _read_open(name, owner_uid, max_bytes, True, dir_fd=folder.fd, absent=True)


def write_in(folder, filename, data):
    """Write data to a new random-named file in an open folder, then rename it over filename."""
    _write_named(folder.path, folder.fd, filename, data)


def safe_append(path, data):
    """Append data to a file, never following a link at path."""
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND | _NOFOLLOW | _BINARY, 0o600)
    except OSError:
        raise Refused() from None
    try:
        info = os.fstat(fd)
        if not statmod.S_ISREG(info.st_mode):
            raise Refused()
        view = memoryview(data)
        while view:
            view = view[os.write(fd, view):]
    except OSError:
        raise Refused() from None
    finally:
        os.close(fd)
