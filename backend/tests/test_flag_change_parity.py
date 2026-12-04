import json
import os
import unittest

from backend import autofix

FIXTURE = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "tests",
    "fixtures",
    "flag-change-cases.json",
)


class FlagChangeParity(unittest.TestCase):
    # Feature: crew-fixes-2, Property 45: names_change and flagNamesChange agree on every case
    # **Validates: Requirements 20.1, 20.2, 20.3, 20.4**
    def test_names_change_agrees_with_the_fixture(self):
        with open(FIXTURE, encoding="utf-8") as handle:
            cases = json.load(handle)
        self.assertGreaterEqual(len(cases), 15)
        for case in cases:
            with self.subTest(case=case["name"]):
                self.assertIs(autofix.names_change(case["record"]), case["expected"])


if __name__ == "__main__":
    unittest.main()
