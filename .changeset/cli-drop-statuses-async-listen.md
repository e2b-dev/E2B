---
'@e2b/cli': patch
---

Drop the `statuses` and `async-listen` dependencies in favor of `http.STATUS_CODES` and `server.listen` with `events.once`.
