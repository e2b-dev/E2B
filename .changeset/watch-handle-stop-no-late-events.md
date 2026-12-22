---
'e2b': patch
---

Stop `WatchHandle` from dispatching `onEvent` after `stop()`, including events already buffered on the watch stream.
