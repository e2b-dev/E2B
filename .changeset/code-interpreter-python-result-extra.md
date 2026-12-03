---
'@e2b/code-interpreter': patch
'@e2b/code-interpreter-python': patch
---

Support nested `Result.extra` formats consistently across Python (`Result.__getitem__`, `serialize_results`, `Execution.to_json`) and JavaScript (`Result` parsing and `toJSON`).
