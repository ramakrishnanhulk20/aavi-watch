import importlib.util
import os
import sys
import types
import unittest

from backend.tests import fake_aiohttp

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP_PACKAGE = "_kirocrew_app_aavi_watch"
BACKEND_PACKAGE = APP_PACKAGE + ".backend"


class CrewNamespaceImportTest(unittest.TestCase):
    """Crew loads the app as _kirocrew_app_aavi_watch.backend while another app owns the name `backend`."""

    def setUp(self):
        self._saved_modules = dict(sys.modules)

        fake_aiohttp.install()

        for name in [n for n in sys.modules if n == "backend" or n.startswith("backend.")]:
            del sys.modules[name]
        decoy = types.ModuleType("backend")
        decoy.__path__ = []
        sys.modules["backend"] = decoy

        app = types.ModuleType(APP_PACKAGE)
        app.__path__ = []
        sys.modules[APP_PACKAGE] = app

        spec = importlib.util.spec_from_file_location(
            BACKEND_PACKAGE,
            os.path.join(BACKEND_DIR, "__init__.py"),
            submodule_search_locations=[BACKEND_DIR],
        )
        package = importlib.util.module_from_spec(spec)
        sys.modules[BACKEND_PACKAGE] = package
        spec.loader.exec_module(package)

    def tearDown(self):
        sys.modules.clear()
        sys.modules.update(self._saved_modules)

    def load(self, name):
        full_name = BACKEND_PACKAGE + "." + name
        spec = importlib.util.spec_from_file_location(full_name, os.path.join(BACKEND_DIR, name + ".py"))
        module = importlib.util.module_from_spec(spec)
        sys.modules[full_name] = module
        spec.loader.exec_module(module)
        return module

    def test_autofix_loads_its_own_state(self):
        autofix = self.load("autofix")
        self.assertIs(autofix.state, sys.modules[BACKEND_PACKAGE + ".state"])
        self.assertIsNot(autofix.state, sys.modules.get("backend"))

    def test_routes_loads(self):
        routes = self.load("routes")
        self.assertIsNotNone(routes)


if __name__ == "__main__":
    unittest.main()
