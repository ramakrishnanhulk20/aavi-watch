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


class FakePullsServer:
    """Answers the GitHub pulls request. `answers` maps a branch to (status, body text) or an exception.

    A branch with no entry answers 200 with an empty list.
    """

    def __init__(self, answers=None):
        self.answers = dict(answers or {})
        self.requests = []

    def answer(self, params):
        head = params.get("head", "")
        branch = head.split(":", 1)[-1]
        return self.answers.get(branch, (200, "[]"))


class _FakeGet:
    def __init__(self, server, url, params, headers):
        self._server = server
        self._record = {"url": url, "params": dict(params or {}), "headers": dict(headers or {})}

    async def __aenter__(self):
        self._server.requests.append(self._record)
        answer = self._server.answer(self._record["params"])
        if isinstance(answer, BaseException):
            raise answer
        status, text = answer
        return types.SimpleNamespace(status=status, text=_async_value(text))

    async def __aexit__(self, *exc):
        return False


def _async_value(value):
    async def read():
        return value

    return read


class FakeClientSession:
    server = FakePullsServer()

    def __init__(self, *args, **kwargs):
        pass

    def get(self, url, params=None, headers=None):
        return _FakeGet(FakeClientSession.server, url, params, headers)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


def use_pulls_server(server):
    """Routes the fake ClientSession to this server. Call install() first."""
    FakeClientSession.server = server


def install():
    # Safe to call more than once. The real aiohttp is not needed on the test machine.
    web = types.ModuleType("aiohttp.web")
    web.json_response = json_response
    web.FakeResponse = FakeResponse

    package = types.ModuleType("aiohttp")
    package.__path__ = []
    package.web = web
    package.ClientSession = FakeClientSession
    package.ClientTimeout = lambda total=None: types.SimpleNamespace(total=total)

    sys.modules["aiohttp"] = package
    sys.modules["aiohttp.web"] = web
    return web
