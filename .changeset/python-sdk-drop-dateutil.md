---
'@e2b/python-sdk': patch
---

Drop the `python-dateutil` dependency. Generated API models now parse timestamps with `datetime.datetime.fromisoformat`.
