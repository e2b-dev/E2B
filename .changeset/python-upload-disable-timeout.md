---
'@e2b/python-sdk': patch
---

Disable the template build-context upload timeout when `request_timeout=0` (or `0.0`) instead of passing `httpx.Timeout(0)`
