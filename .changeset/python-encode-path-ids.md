---
'@e2b/python-sdk': patch
---

Percent-encode sandbox, snapshot, volume, secret and build IDs into the request path. The IDs were written into the URL as given, so `Sandbox.kill("../templates/x")` sent `DELETE /templates/x`. The JS SDK already encoded them.

An empty ID or name, `.`, `..` and `None` are now refused with `InvalidArgumentException` before a request is sent, since encoding cannot keep them in their path segment. This also applies to template names and IDs, which were encoded before: `Template.exists("")` raises instead of sending a request to another route.
