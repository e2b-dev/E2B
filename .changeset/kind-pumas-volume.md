---
'@e2b/python-sdk': patch
---

Preserve `api_url`, custom headers, logger, and request timeout from `Volume.create()` / `Volume.connect()` (including bound `E2B` clients) on the returned volume's content operations, with per-call options still taking precedence.
