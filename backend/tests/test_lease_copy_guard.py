import ast
import os
import tempfile
import shutil
import unittest

from backend.tests.test_lease_property import run_lease_copy

PROPERTY_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "test_lease_property.py")


class LeaseCopyGuard(unittest.TestCase):
    def tmp(self):
        path = tempfile.mkdtemp(prefix="lease-copy-")
        self.addCleanup(shutil.rmtree, path, True)
        return path

    def test_unchanged_copy_writes_the_lease(self):
        """**Validates: Requirements 29.1**"""
        tmp = self.tmp()
        done = run_lease_copy(tmp)
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertTrue(os.path.isfile(os.path.join(tmp, "state", "agent.lease")))

    def test_hidden_import_of_backend_fails_and_writes_nothing(self):
        """**Validates: Requirements 29.3**"""
        tmp = self.tmp()
        done = run_lease_copy(tmp, mutate=lambda text: "from backend import state\n" + text)
        self.assertNotEqual(done.returncode, 0)
        self.assertFalse(os.path.exists(os.path.join(tmp, "state", "agent.lease")))

    def test_property_test_only_runs_the_copy(self):
        """**Validates: Requirements 29.2**"""
        with open(PROPERTY_FILE, encoding="utf-8") as handle:
            tree = ast.parse(handle.read())
        helper = next(
            (n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef) and n.name == "run_lease_copy"),
            None,
        )
        self.assertIsNotNone(helper)
        inside = {id(n) for n in ast.walk(helper)}
        for node in ast.walk(tree):
            is_process = (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and isinstance(node.func.value, ast.Name)
                and node.func.value.id == "subprocess"
            )
            if is_process:
                self.assertIn(id(node), inside, "subprocess call outside run_lease_copy")
            if isinstance(node, ast.Attribute) and node.attr == "__file__":
                self.assertIn(id(node), inside, "repository path outside run_lease_copy")
        copied_to = [
            n for n in ast.walk(helper)
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr == "run"
        ]
        self.assertEqual(len(copied_to), 1)
        script_arg = copied_to[0].args[0]
        self.assertNotIn("__file__", ast.dump(script_arg))


if __name__ == "__main__":
    unittest.main()
