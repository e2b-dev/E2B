---
'e2b': minor
'@e2b/python-sdk': minor
---

Reject an unrecognized `format` on `files.read` / `Volume.readFile` (`read_file`) with `InvalidArgumentError` / `InvalidArgumentException` instead of returning None or the file as text. An explicit `format: null` (JS) / `format=None` (Python) is now rejected too; omit `format` to read as text.
