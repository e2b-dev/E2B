---
'@e2b/python-sdk': patch
---

Treat API error responses with an empty body by their status code instead of raising `JSONDecodeError`. For example, `Sandbox.kill` now returns `False` for an empty 404 and `Sandbox.get_info` raises `SandboxNotFoundException`.
