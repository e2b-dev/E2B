---
'@e2b/python-sdk': minor
---

Add startup failure classification helpers for sync and async sandbox creation. `classify_startup_failure()` returns a `StartupFailureResult`, and `start_sandbox_with_classification()` / `async_start_sandbox_with_classification()` retry only transport-level failures and explicitly replayable statuses (429/502/503/504).
