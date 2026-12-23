---
'@e2b/python-sdk': patch
---

Preserve `request_timeout=0` (disabled timeout) across sandbox and volume API param rebuilds, so instance control-plane calls and paginators no longer silently revert to the 60-second default.
