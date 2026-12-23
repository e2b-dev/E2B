---
'e2b': patch
---

Drop the `platform` dependency: the runtime metadata sent with API requests is read from `process` and `navigator.userAgent` directly.
