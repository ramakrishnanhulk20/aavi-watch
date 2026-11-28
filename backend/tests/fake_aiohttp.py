import sys
import types


class FakeResponse:
    def __init__(self, body, status=200):
        self.body = body
        self.status = status


def json_response(obj, status=200):
    return FakeResponse(obj, status)


class FakeRequest:
    # routes.py reads the body only through `await request.read()`.
    def __init__(self, body=b""):
        self._body = body

    async def read(self):
        return self._body


def install():
    # Safe to call more than once. The real aiohttp is not needed on the test machine.
    web = types.ModuleType("aiohttp.web")
    web.json_response = json_response
    web.FakeResponse = FakeResponse

    package = types.ModuleType("aiohttp")
    package.__path__ = []
    package.web = web

    sys.modules["aiohttp"] = package
    sys.modules["aiohttp.web"] = web
    return web
