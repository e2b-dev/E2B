---
'@e2b/python-sdk': patch
'e2b': patch
---

Give forked sandboxes a 5-minute timeout again when `Sandbox.fork()` / `fork()` is called without one. Since 2.51.0 the SDKs left the timeout out of the request, and the fork endpoint's own default is 15 seconds. An explicit `timeoutMs` / `timeout` is still sent unchanged.
