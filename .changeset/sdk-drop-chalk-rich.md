---
'e2b': patch
'@e2b/python-sdk': patch
---

The default build logger now colors its output with built-in styling: `util.styleText` from `node:util` in the JS SDK instead of `chalk`, and plain ANSI escape codes in the Python SDK instead of `rich`. The WARN and INFO labels now use the standard terminal colors bright red and yellow instead of custom oranges. `rich` is no longer installed with the Python SDK, so code that imports it must declare it as its own dependency.
