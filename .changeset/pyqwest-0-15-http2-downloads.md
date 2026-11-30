---
'@e2b/python-sdk': patch
---

Upgrade pyqwest to 0.15. `files.read` downloads in `text` and `bytes` format now use the configured HTTP version (HTTP/2 by default) instead of always HTTP/1.1, as pyqwest no longer closes connections that receive empty DATA frames between payload frames. Streamed reads (`format="stream"`) stay on HTTP/1.1. httpx timeouts through pyqwest are no longer doubled: a request now times out at the configured value instead of twice it.
