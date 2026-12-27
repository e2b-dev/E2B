import json
import struct
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from e2b import CommandExitException

from e2b_desktop import Sandbox


def frame(payload, flags=0):
    data = json.dumps(payload).encode()
    return struct.pack(">BI", flags, len(data)) + data


def test_failed_drag_releases_the_mouse_button():
    commands = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            if self.path == "/v2/sandboxes":
                payload = json.dumps(
                    {
                        "sandboxID": "test-sandbox",
                        "clientID": "test-client",
                        "templateID": "desktop",
                        "envdVersion": "0.2.4",
                    }
                ).encode()
                content_type = "application/json"
            elif self.path == "/process.Process/Start":
                command = json.loads(body[5:])["process"]["args"][-1]
                commands.append(command)
                exit_code = int(command == "xdotool mousemove 30 40")
                payload = (
                    frame({"event": {"start": {"pid": len(commands)}}})
                    + frame({"event": {"end": {"exited": True, "exitCode": exit_code}}})
                    + frame({}, 2)
                )
                content_type = "application/connect+json"
            else:
                self.send_error(404)
                return
            self.send_response(201 if self.path == "/v2/sandboxes" else 200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}"
            sandbox = Sandbox.create(api_key="test-key", api_url=url, sandbox_url=url)
            with pytest.raises(CommandExitException) as error:
                sandbox.drag((10, 20), (30, 40))
            assert error.value.exit_code == 1
            assert commands[-3:] == [
                "xdotool mousedown 1",
                "xdotool mousemove 30 40",
                "xdotool mouseup 1",
            ]
        finally:
            server.shutdown()
            thread.join()
