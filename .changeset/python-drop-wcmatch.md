---
'@e2b/python-sdk': patch
---

Drop the `wcmatch` dependency: template file globbing uses a small built-in matcher with the same semantics.
