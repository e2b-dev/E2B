---
'@e2b/code-interpreter': patch
'@e2b/code-interpreter-python': patch
---

Preserve `Result.data` in JSON serialization, including an empty object. The JS serializer omitted `data` entirely, and the Python serializer dropped `data={}`.
