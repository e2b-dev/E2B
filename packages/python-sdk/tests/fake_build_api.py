"""Local HTTP server standing in for the E2B template build API.

Every build gets a template ID equal to its name, and its build status reports
an error at the step ``failed_step(template_id)`` returns (``None`` for no
step), so tests can drive ``Template.build`` end to end without a backend.
Not a test module itself — imported by test modules (``pythonpath = tests`` in
pytest.ini makes it importable under ``--import-mode=importlib``).
"""

import contextlib
import json
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Generator, Callable, Optional
from uuid import uuid4


@contextlib.contextmanager
def failing_build_api(
    failed_step: Callable[[str], Optional[int]],
) -> Generator[str, None, None]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):  # silence the default stderr log
            pass

        def _reply(self, status: int, body=None):
            data = json.dumps(body).encode() if body is not None else b""
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self):
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length else b""
            path = self.path.split("?")[0]
            if path == "/v3/templates":
                body = json.loads(raw)
                return self._reply(
                    202,
                    {
                        "templateID": body["name"],
                        "buildID": str(uuid4()),
                        "public": False,
                        "names": [body["name"]],
                        "tags": body.get("tags") or [],
                        "aliases": [],
                    },
                )
            if re.fullmatch(r"/v2/templates/[^/]+/builds/[^/]+", path):
                return self._reply(202)
            self._reply(404, {"code": 404, "message": "not found"})

        def do_GET(self):
            path = self.path.split("?")[0]
            if re.fullmatch(r"/templates/[^/]+/files/[^/]+", path):
                return self._reply(201, {"present": True})
            status = re.fullmatch(r"/templates/([^/]+)/builds/([^/]+)/status", path)
            if status:
                template_id, build_id = status.groups()
                step = failed_step(template_id)
                reason = {"message": "Mocked API build error", "logEntries": []}
                if step is not None:
                    reason["step"] = str(step)
                return self._reply(
                    200,
                    {
                        "logs": [],
                        "logEntries": [],
                        "templateID": template_id,
                        "buildID": build_id,
                        "status": "error",
                        "reason": reason,
                    },
                )
            self._reply(404, {"code": 404, "message": "not found"})

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
