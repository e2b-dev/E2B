---
'@e2b/code-interpreter': patch
---

Decode `Result.chart` and nested SuperChart elements from the response. Represent missing and unrecognized point-chart scales as `ScaleType.UNKNOWN`, matching the Python SDK, and preserve charts with unrecognized types.
