---
'@e2b/cli': patch
---

Wait for piped stdout and stderr to drain before `e2b sandbox exec` exits, so a slow reader no longer gets truncated output.
