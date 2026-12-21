---
'e2b': patch
'@e2b/python-sdk': patch
---

Honor an explicit `requestTimeoutMs` / `request_timeout` on streamed `files.write` uploads as the whole-request deadline, matching buffered uploads. Omitting it (or passing `0`) still leaves streamed uploads without a client-side deadline.
