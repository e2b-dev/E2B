---
'@e2b/python-sdk': patch
---

Raise `SandboxException` instead of bare `Exception` when `CommandHandle.wait()` or `AsyncCommandHandle.wait()` ends without an end event.
