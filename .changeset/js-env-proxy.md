---
'e2b': patch
---

Honor `HTTPS_PROXY`, `HTTP_PROXY`, and `NO_PROXY` environment variables (and their lowercase equivalents) in the Node.js undici dispatcher when no explicit `proxy` option is configured.
