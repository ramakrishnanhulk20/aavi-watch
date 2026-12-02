import random
import unittest

from backend import autofix

DRAWS = 200
KEYS = ["alpha", "bravo", "charlie", "delta", "echo"]


def count_drop(rng):
    return {
        "kind": "count-drop",
        "since": "2025-03-0%dT00:00:00Z" % rng.randint(1, 9),
        "lead": {"previous": rng.randint(10, 500), "current": rng.randint(0, 9)},
        "unknown": {"previous": rng.randint(10, 500), "current": rng.randint(0, 9)},
    }


class CountDropNeverStartsAnAgent(unittest.TestCase):
    def test_p11_a_map_of_count_drop_records_gives_no_key(self):
        for seed in range(DRAWS):
            rng = random.Random(9000 + seed)
            flags = {key: count_drop(rng) for key in rng.sample(KEYS, rng.randint(1, len(KEYS)))}
            with self.subTest(seed=seed):
                self.assertIsNone(autofix.choose_key(flags, set(KEYS), {}, set(), "2025-03-04"))


if __name__ == "__main__":
    unittest.main()
