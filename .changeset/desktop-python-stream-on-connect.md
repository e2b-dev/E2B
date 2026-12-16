---
'@e2b/desktop': patch
'@e2b/desktop-python': patch
---

`sandbox.stream` now works on Python desktop sandboxes returned by `Sandbox.connect()` and `fork()`. It raised `AttributeError` unless the sandbox came from `Sandbox.create()`. In both SDKs, `stream.stop()` now stops the noVNC proxy as well as the VNC server, including for a stream started through another sandbox object. The proxy used to keep running and hold the stream port.
