---
"@e2b/python-sdk": patch
---

Close the async `watch_dir` stream when `on_event` raises, even if the caller retains the watch handle without calling `stop()`.
