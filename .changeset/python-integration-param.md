---
'@e2b/python-sdk': minor
---

Add an `integration` param that tags the `User-Agent` of requests made with those params, and of sandboxes created or connected with them, without changing the process-wide `ConnectionConfig.set_integration` value.
