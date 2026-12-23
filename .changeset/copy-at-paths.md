---
'e2b': patch
---

Fix template `copy()` for top-level files and directories whose name starts with `@`, such as `@types/`. They were read as tar archives, so the build failed with `ENOENT`.
