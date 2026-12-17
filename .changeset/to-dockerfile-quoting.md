---
'e2b': patch
'@e2b/python-sdk': patch
---

Quote `ENV` values containing spaces or special characters and use JSON array form for `COPY` paths needing quoting in `Template.toDockerfile()` / `Template.to_dockerfile()`.
