import asyncio
import contextlib
import io
import logging
import os
import random
import shutil
import tempfile
import unittest

from backend.tests import fake_aiohttp

fake_aiohttp.install()

from backend import autofix, safefile  # noqa: E402
from backend.tests import autofix_fakes as fakes  # noqa: E402

DRAWS = 60
ALPHABET = "QZXJ0123456789_-"
POSIX = hasattr(os, "mkfifo") and hasattr(os, "O_NOFOLLOW") and hasattr(os, "getuid")
SKIP_REASON = "needs symlinks, FIFOs, O_NOFOLLOW and uids, which Windows lacks"


def draw_token(rng):
    return "".join(rng.choice(ALPHABET) for _ in range(rng.randrange(8, 60)))


class OpenPrTokenBase(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="open-pr-token-")
        self.addCleanup(shutil.rmtree, self.root, True)
        self.uid = os.getuid()
        self.real_safe_read = autofix.safe_read
        self.real_token_file = autofix.TOKEN_FILE
        self.addCleanup(self.restore)
        fake_aiohttp.install()
        self.addCleanup(fake_aiohttp.use_pulls_server, fake_aiohttp.FakePullsServer())
        self.reads = []

    def restore(self):
        autofix.safe_read = self.real_safe_read
        autofix.TOKEN_FILE = self.real_token_file

    def pretend_root_is(self, uid):
        """Runs the real safe_read, but treats `uid` as root.

        The test user cannot create files owned by uid 0, so the owner the code asks for (0) is mapped
        to the uid the fixture file really has, or to a different one for the other-owner fixture.
        """
        real = self.real_safe_read

        def read(path, owner_uid, max_bytes=None):
            self.reads.append((path, owner_uid, max_bytes))
            return real(path, uid if owner_uid == 0 else owner_uid, max_bytes)

        autofix.safe_read = read

    def make_fixture(self, kind, token, name):
        """Returns (path, expected_accepted). The token file is planted at path."""
        path = os.path.join(self.root, name)
        content = (token + "\n").encode("utf-8")
        if kind in ("regular-root", "regular-other"):
            with open(path, "wb") as handle:
                handle.write(content)
            self.pretend_root_is(self.uid if kind == "regular-root" else self.uid + 1)
            return path, kind == "regular-root"
        if kind == "link":
            target = path + ".target"
            with open(target, "wb") as handle:
                handle.write(content)
            os.symlink(target, path)
        elif kind == "fifo":
            os.mkfifo(path)
        else:
            os.mkdir(path)
            with open(os.path.join(path, "token"), "wb") as handle:
                handle.write(content)
        self.pretend_root_is(self.uid)
        return path, False

    def run_check(self, path, answers=None):
        autofix.TOKEN_FILE = path
        server = fake_aiohttp.FakePullsServer(answers)
        fake_aiohttp.use_pulls_server(server)
        result = asyncio.run(fakes.REAL_OPEN_PR_CHECK("alpha"))
        return result, server.requests


@unittest.skipUnless(POSIX, SKIP_REASON)
class TokenOwnershipProperty(OpenPrTokenBase):
    def test_property_38_token_is_sent_only_from_a_root_owned_regular_file(self):
        rng = random.Random(38)
        kinds = ["regular-root", "regular-other", "link", "fifo", "folder"]
        for draw in range(DRAWS):
            kind = rng.choice(kinds)
            token = draw_token(rng)
            path, accepted = self.make_fixture(kind, token, "token-%d" % draw)
            result, requests = self.run_check(path)
            label = "%s draw %d" % (kind, draw)

            self.assertIs(result, True, label)
            self.assertEqual(len(requests), 2, label)
            for request in requests:
                header = request["headers"].get("Authorization")
                if accepted:
                    self.assertEqual(header, "Bearer " + token, label)
                else:
                    self.assertIsNone(header, label)

            # A refused token must behave exactly like a missing one.
            missing, missing_requests = self.run_check(os.path.join(self.root, "absent-%d" % draw))
            self.assertEqual(result, missing, label)
            if not accepted:
                self.assertEqual(requests, missing_requests, label)

    def test_property_38_the_code_asks_for_owner_root_and_the_token_cap(self):
        rng = random.Random(381)
        path, _ = self.make_fixture("regular-root", draw_token(rng), "token")
        self.run_check(path)
        self.assertEqual(self.reads, [(path, 0, autofix.MAX_TOKEN_BYTES)])

    def test_property_38_the_real_reader_refuses_every_unsafe_fixture(self):
        rng = random.Random(382)
        for kind in ("regular-other", "link", "fifo", "folder"):
            path, accepted = self.make_fixture(kind, draw_token(rng), "unsafe-" + kind)
            self.assertFalse(accepted)
            with self.assertRaises(safefile.Refused):
                autofix.safe_read(path, 0, autofix.MAX_TOKEN_BYTES)


class Capture:
    """Collects everything printed to stdout or stderr and everything sent to the logging module."""

    def __init__(self):
        self.out = io.StringIO()
        self.err = io.StringIO()
        self.records = []
        outer = self

        class Handler(logging.Handler):
            def emit(self, record):
                outer.records.append(self.format(record))
                outer.records.append(record.getMessage())
                outer.records.append(repr(record.args))

        self.handler = Handler(level=1)

    def __enter__(self):
        self.stack = contextlib.ExitStack()
        self.stack.enter_context(contextlib.redirect_stdout(self.out))
        self.stack.enter_context(contextlib.redirect_stderr(self.err))
        root = logging.getLogger()
        self.old_level = root.level
        root.setLevel(1)
        root.addHandler(self.handler)
        return self

    def __exit__(self, *exc):
        root = logging.getLogger()
        root.removeHandler(self.handler)
        root.setLevel(self.old_level)
        self.stack.close()
        return False

    def text(self):
        return "\n".join([self.out.getvalue(), self.err.getvalue()] + self.records)


def leaks(text, token):
    """True when text holds the token or any run of five or more of its characters."""
    return any(token[i:i + 5] in text for i in range(len(token) - 4))


@unittest.skipUnless(POSIX, SKIP_REASON)
class TokenNeverShownProperty(OpenPrTokenBase):
    def test_capture_sees_a_print_and_a_log_line(self):
        with Capture() as capture:
            print("QZXJ0-marker")
            logging.getLogger("probe").warning("%s", "QZXJ9-marker")
        self.assertTrue(leaks(capture.text(), "QZXJ0-marker"))
        self.assertTrue(leaks(capture.text(), "QZXJ9-marker"))

    def test_property_39_token_content_never_appears_in_printed_or_logged_text(self):
        rng = random.Random(39)
        for draw in range(DRAWS):
            token = draw_token(rng)
            kind = rng.choice(["regular-root", "regular-other", "link"])
            path, accepted = self.make_fixture(kind, token, "token-%d" % draw)
            # Server failures that carry the token in their text must not reach any output either.
            answers = rng.choice(
                [
                    None,
                    {"crew/fix-alpha": (200, '[{"head": "%s"}]' % token)},
                    {"crew/onboard-alpha": (401, "bad credentials " + token)},
                    {"crew/fix-alpha": RuntimeError("Bearer " + token)},
                    {"crew/onboard-alpha": (200, "not json " + token)},
                ]
            )
            with Capture() as capture:
                self.run_check(path, answers)
            self.assertFalse(
                leaks(capture.text(), token),
                "%s draw %d (accepted %s)" % (kind, draw, accepted),
            )

    def test_property_39_marker_tokens_are_never_shown(self):
        for draw, token in enumerate(["MARKERQZX%d" % n for n in range(10)]):
            path, _ = self.make_fixture("regular-root", token, "marker-%d" % draw)
            with Capture() as capture:
                self.run_check(path, {"crew/fix-alpha": RuntimeError(token)})
            self.assertNotIn("MARKER", capture.text())


if __name__ == "__main__":
    unittest.main()
