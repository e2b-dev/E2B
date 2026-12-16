---
'@e2b/python-sdk': patch
---

Drop the `wcmatch` dependency: template file globbing uses the `.dockerignore` pattern matcher. A `copy` source matching an ignored directory now still picks up paths a `!` pattern re-includes under it.
