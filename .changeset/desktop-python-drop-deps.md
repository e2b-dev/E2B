---
'@e2b/desktop-python': patch
---

Drop the unused `requests` and `urllib3` dependencies, and move `pillow` to the dev dependency group, since only the tests use it.
