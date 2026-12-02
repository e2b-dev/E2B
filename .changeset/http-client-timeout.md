---
'e2b': patch
---

The internal HTTP client now applies request timeouts itself: `createHttpClient` takes a default `timeoutMs`, and each request can override it with `timeoutMs` (`0` disables it). Timeout behavior of SDK calls is unchanged.
