"""Property 19, Gateway side: the fixed-word logger never carries a path, an error text or a URL.

Validates: Requirements 14.3, 14.4
"""
import os
import random
import shutil
import tempfile
import unittest

from backend import autofix
from backend.safefile import REFUSAL_WORD, Refused, log_refusal, safe_append, safe_read, safe_write
from backend.tests import autofix_fakes as fakes

DRAWS = 100
UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"


def secret_for(rng):
    word = lambda: "".join(rng.choice(UPPER) for _ in range(rng.randint(4, 12)))
    return "%s://USER:%s@HOST:5432/DB?SSLMODE=REQUIRE %s" % (word(), word(), word())


def shares(output, secret, minimum=4):
    return any(secret[i:i + minimum] in output for i in range(len(secret) - minimum + 1))


class RefusalOutput(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.addCleanup(fakes.restore_paths)

    def test_p19_refusal_text_and_log_hold_the_fixed_word_only(self):
        uid = os.getuid() if hasattr(os, "getuid") else 0
        for seed in range(DRAWS):
            rng = random.Random(19000 + seed)
            secret = secret_for(rng)
            # A name made of the secret cannot exist, so every call below fails with an OS error
            # whose own text names the path.
            name = secret.replace("/", "_").replace(":", "_").replace("?", "_").replace("@", "_").replace(" ", "_")
            missing = os.path.join(self.dir, name, name)
            attempts = (
                lambda: safe_read(missing, uid),
                lambda: safe_write(os.path.join(self.dir, name), name, secret.encode()),
                lambda: safe_append(missing, secret.encode()),
            )
            for attempt in attempts:
                ctx = fakes.make_ctx(self.dir)
                with self.assertRaises(Refused) as caught:
                    attempt()
                text = str(caught.exception)
                self.assertEqual(text, REFUSAL_WORD)
                self.assertIsNone(caught.exception.__cause__)
                log_refusal(ctx)
                logged = " ".join(str(part) for _, args in ctx.logger.records for part in args)
                self.assertEqual(logged, REFUSAL_WORD)
                self.assertFalse(shares(logged + text, secret))

    def test_p19_gateway_word_logger_prints_the_word_given_and_nothing_else(self):
        for seed in range(DRAWS):
            rng = random.Random(19500 + seed)
            word = rng.choice(["job-mismatch", "record-failed", "round-failed", "setup-failed"])
            ctx = fakes.make_ctx(self.dir)
            autofix._log(ctx, word)
            logged = [part for _, args in ctx.logger.records for part in args]
            self.assertEqual(logged, [word])

    def test_logging_survives_a_broken_logger(self):
        ctx = fakes.make_ctx(self.dir, logger_raises=True)
        log_refusal(ctx)
        autofix._log(ctx, "round-failed")


if __name__ == "__main__":
    unittest.main()
