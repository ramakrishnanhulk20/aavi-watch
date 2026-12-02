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


def _read_open(path, owner_uid, max_bytes, tail):
    try:
        fd = os.open(path, os.O_RDONLY | _NOFOLLOW | _NONBLOCK | _BINARY)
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


def safe_write(dirpath, filename, data):
    """Write data to a new random-named file in dirpath, then rename it over filename."""
    temp = os.path.join(dirpath, _temp_name())
    try:
        fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | _NOFOLLOW | _BINARY, 0o600)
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
        os.replace(temp, os.path.join(dirpath, filename))
    except OSError:
        try:
            os.unlink(temp)
        except OSError:
            pass
        raise Refused() from None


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
