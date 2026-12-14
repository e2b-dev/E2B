import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import List

import pytest
from e2b import CommandExitException
from e2b.sandbox_sync.commands.command import Commands

from e2b_desktop import Sandbox

API_KEY = "e2b_" + "a" * 40


def sandbox_response(sandbox_id: str) -> dict:
    return {
        "templateID": "desktop",
        "sandboxID": sandbox_id,
        "clientID": "client-test",
        "envdVersion": "0.2.0",
        "domain": "sandbox.example.com",
    }


class _Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):  # noqa: A003 - silence the default stderr log
        pass

    def _respond(self, status: int, body):
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            self.rfile.read(length)

        if self.path.endswith("/sandboxes/sbx-test/connect"):
            self._respond(200, sandbox_response("sbx-test"))
        elif self.path.endswith("/sandboxes/sbx-test/fork"):
            self._respond(201, [{"sandbox": sandbox_response("sbx-fork")}])
        else:
            self._respond(404, {"code": 404, "message": "not found"})


class _StubResult:
    pid = 1
    exit_code = 0
    stdout = "tcp 0 0 0.0.0.0:6080 0.0.0.0:* LISTEN"
    stderr = ""

    def disconnect(self):
        pass

    def kill(self):
        return True


@pytest.fixture
def api_url(monkeypatch):
    """Local API server answering the connect and fork requests."""
    monkeypatch.delenv("E2B_DEBUG", raising=False)

    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


@pytest.fixture
def commands(monkeypatch) -> List[str]:
    """Commands sent to the sandbox, which has no envd behind a mocked API."""
    sent: List[str] = []

    def run(self, cmd, *args, **kwargs):
        sent.append(cmd)
        if cmd == "pgrep -x x11vnc":
            # No stream is running yet.
            raise CommandExitException(stderr="", stdout="", exit_code=1, error=None)
        return _StubResult()

    monkeypatch.setattr(Commands, "run", run)
    return sent


def test_connected_sandbox_has_a_stream(api_url):
    sandbox = Sandbox.connect("sbx-test", api_key=API_KEY, api_url=api_url)

    assert (
        sandbox.stream.get_url()
        == "https://6080-sbx-test.sandbox.example.com/vnc.html?autoconnect=true&resize=scale"
    )


def test_forked_sandbox_has_a_stream(api_url):
    [fork] = Sandbox.fork("sbx-test", api_key=API_KEY, api_url=api_url)

    assert isinstance(fork, Sandbox)
    assert (
        fork.stream.get_url()
        == "https://6080-sbx-fork.sandbox.example.com/vnc.html?autoconnect=true&resize=scale"
    )


def test_connected_sandbox_starts_a_stream_on_the_default_display(api_url, commands):
    sandbox = Sandbox.connect("sbx-test", api_key=API_KEY, api_url=api_url)

    sandbox.stream.start()

    assert (
        "x11vnc -bg -display :0 -forever -wait 50 -shared -rfbport 5900 -nopw"
        " 2>/tmp/x11vnc_stderr.log "
    ) in commands
