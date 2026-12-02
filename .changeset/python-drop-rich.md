---
'@e2b/python-sdk': patch
---

Drop the `rich` dependency: `default_build_logger` writes ANSI colors itself and honors `NO_COLOR`/`FORCE_COLOR`.
