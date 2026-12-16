---
'@e2b/cli': patch
---

Bind `e2b auth login`'s localhost callback to a random per-login path, reject unsolicited requests without ending the login flow, and close the callback server after the response.
