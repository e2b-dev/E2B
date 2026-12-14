---
'@e2b/desktop-python': patch
---

`sandbox.stream` now works on desktop sandboxes returned by `Sandbox.connect()` and `fork()`. It raised `AttributeError` unless the sandbox came from `Sandbox.create()`.
