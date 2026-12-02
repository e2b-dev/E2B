---
'e2b': patch
---

Drop the `chalk` dependency: `defaultBuildLogger` writes ANSI colors directly, using the terminal's color depth or `FORCE_COLOR`.
