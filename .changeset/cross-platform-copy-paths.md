---
'@e2b/python-sdk': patch
---

Fix `Template.copy()` source validation on Windows with Python 3.13+, where single-separator rooted paths such as `/absolute/path` were no longer rejected because `ntpath.isabs` now returns `False` for them.
