---
'@e2b/cli': patch
---

Fix `e2b sandbox connect` leaving the local terminal in raw mode when PTY setup fails, reject non-interactive stdin/stdout with a clear error, and handle terminal resize failures without aborting cleanup.
