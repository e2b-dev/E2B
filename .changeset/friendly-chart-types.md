---
'@e2b/code-interpreter': patch
'@e2b/code-interpreter-python': patch
---

Decode `Result.chart` and nested SuperChart elements from the response. Represent missing and unrecognized point-chart scales as `ScaleType.UNKNOWN`, matching the Python SDK, and preserve charts with unrecognized types.

In Python, return an unknown chart for a chart object with a missing or unsupported type. An absent chart still returns `None`.
