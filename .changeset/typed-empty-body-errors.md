---
'e2b': patch
'@e2b/python-sdk': patch
---

Raise typed exceptions (`SandboxError`/`SandboxException`, `VolumeError`/`VolumeException`, `SecretError`/`SecretException`) instead of a bare `Error`/`Exception` when the API returns a 2xx response with an empty body or an `Error` model. Previously these paths threw an untyped `Error`/`Exception` that `except <TypedException>` could not catch, and the JS `Sandbox.getInfo` empty-body case threw a misleading generic `Error('Sandbox not found')`. Both SDKs now throw the documented typed exception, matching the behavior already used for `>= 300` status responses.
