---
'@e2b/code-interpreter': patch
'@e2b/code-interpreter-python': patch
---

Send the envd `X-Access-Token` and traffic access token on all code interpreter context endpoints (`create`, `remove`, `list`, `restart`) so they work on secured sandboxes just like `runCode`/`run_code`.
