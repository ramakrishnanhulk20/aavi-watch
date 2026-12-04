"""The read inventory scan: no direct open, listing or existence check on a Data_Folder path."""

import ast
import os
import unittest

BACKEND = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")

# The reader itself, and the tests, are the only places that may touch these calls directly.
SKIPPED = {"safefile.py"}

DIRECT_CALLS = {
    "open",
    "os.open",
    "os.listdir",
    "os.scandir",
    "os.lstat",
    "os.stat",
    "os.path.lexists",
    "os.path.exists",
    "os.path.isdir",
    "os.path.isfile",
    "os.path.islink",
    "Path",
    "glob.glob",
    "json.load",
    "safe_read",
    "safe_read_tail",
    "safe_write",
    "safe_append",
}
DIRECT_ATTRS = {"read_text", "read_bytes", "iterdir"}

DATA_NAMES = {"data_dir", "_data_path", "RUNS_DIR", "FLAGS_FILE", "CENSUS_FILE", "SOURCES_FILE"}
DATA_TEXT = ("agent-runs", "flags.json", "census.jsonl", "fields.jsonl")


def dotted(node):
    parts = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if isinstance(node, ast.Name):
        parts.append(node.id)
        return ".".join(reversed(parts))
    return None


def touches_data(scope):
    for node in ast.walk(scope):
        if isinstance(node, ast.Name) and node.id in DATA_NAMES:
            return True
        if isinstance(node, ast.Attribute) and node.attr in DATA_NAMES:
            return True
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            if any(text in node.value for text in DATA_TEXT):
                return True
    return False


def direct_calls(scope):
    found = []
    for node in ast.walk(scope):
        if not isinstance(node, ast.Call):
            continue
        name = dotted(node.func)
        if name in DIRECT_CALLS or (isinstance(node.func, ast.Attribute) and node.func.attr in DIRECT_ATTRS):
            found.append(name or node.func.attr)
    return found


def scopes(tree):
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            yield node


def violations(source):
    problems = []
    for scope in scopes(ast.parse(source)):
        if touches_data(scope):
            for call in direct_calls(scope):
                problems.append("%s calls %s" % (scope.name, call))
    return problems


class ReadsInventory(unittest.TestCase):
    def test_no_backend_module_reads_the_data_folder_by_name(self):
        problems = []
        for name in sorted(os.listdir(BACKEND)):
            if not name.endswith(".py") or name in SKIPPED:
                continue
            with open(os.path.join(BACKEND, name), encoding="utf-8") as handle:
                problems += ["%s: %s" % (name, line) for line in violations(handle.read())]
        self.assertEqual(problems, [])

    def test_the_scan_flags_a_listing_by_name(self):
        sample = "def f(ctx):\n    folder = os.path.join(ctx.data_dir, RUNS_DIR)\n    return os.listdir(folder)\n"
        self.assertEqual(violations(sample), ["f calls os.listdir"])

    def test_the_scan_allows_the_state_folder(self):
        sample = "def f():\n    return safe_read(os.path.join(STATE_FOLDER, 'x'), 0)\n"
        self.assertEqual(violations(sample), [])


if __name__ == "__main__":
    unittest.main()
