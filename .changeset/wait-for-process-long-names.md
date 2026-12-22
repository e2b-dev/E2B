---
'e2b': patch
'@e2b/python-sdk': patch
---

`waitForProcess` / `wait_for_process` now match a plain process name longer than 15 characters. `pgrep` compares against the kernel's process name, which Linux cuts to 15 characters, so the ready check for a longer name never passed. Regex patterns are passed to `pgrep` as before.
