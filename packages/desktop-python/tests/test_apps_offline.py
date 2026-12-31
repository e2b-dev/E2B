"""Exercise desktop app launch requests at the envd HTTP boundary."""

import json
import struct
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from e2b_desktop import Sandbox


def _envelope(flags, message):
    payload = json.dumps(message).encode()
    return struct.pack(">BI", flags, len(payload)) + payload


@pytest.fixture
def envd():
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            if self.path != "/process.Process/Start":
                self.send_error(404)
                return
            if self.headers.get("Transfer-Encoding", "").lower() == "chunked":
                chunks = []
                while size := int(self.rfile.readline().strip(), 16):
                    chunks.append(self.rfile.read(size))
                    self.rfile.read(2)
                self.rfile.readline()
                body = b"".join(chunks)
            else:
                body = self.rfile.read(int(self.headers["Content-Length"]))
            flags, size = struct.unpack(">BI", body[:5])
            assert flags == 0 and size == len(body) - 5
            requests.append(json.loads(body[5:]))
            response = (
                _envelope(0, {"event": {"start": {"pid": 123}}})
                + _envelope(0, {"event": {"end": {"exited": True, "exitCode": 0}}})
                + _envelope(2, {})
            )
            self.send_response(200)
            self.send_header("Content-Type", "application/connect+json")
            self.send_header("Content-Length", str(len(response)))
            self.end_headers()
            self.wfile.write(response)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        sandbox = Sandbox.connect(
            "test-sandbox-id",
            debug=True,
            api_key="test-api-key",
            sandbox_url=f"http://127.0.0.1:{server.server_port}",
            http_version="1.1",
        )
        yield sandbox, requests
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("/tmp/report final; draft.pdf", "xdg-open '/tmp/report final; draft.pdf'"),
        ("/tmp/it's a report.pdf", "xdg-open '/tmp/it'\"'\"'s a report.pdf'"),
    ],
)
def test_open_preserves_paths_with_spaces_and_shell_metacharacters(
    envd, path, expected
):
    sandbox, requests = envd
    sandbox.open(path)
    assert len(requests) == 1
    assert requests[0]["process"]["args"][-1] == expected


def test_launch_preserves_application_names_and_uris_with_spaces(envd):
    sandbox, requests = envd
    sandbox.launch("my app; draft", "file:///tmp/it's a video.mp4")
    assert len(requests) == 1
    assert requests[0]["process"]["args"][-1] == (
        "gtk-launch 'my app; draft' 'file:///tmp/it'\"'\"'s a video.mp4'"
    )


def test_launch_omits_an_unsupplied_uri(envd):
    sandbox, requests = envd
    sandbox.launch("vlc")
    assert len(requests) == 1
    assert requests[0]["process"]["args"][-1].rstrip() == "gtk-launch vlc"
