---
'e2b': minor
'@e2b/cli': patch
---

`ApiClient.api` and the envd/volume API clients now reject with a generic `HttpError` (exported from `e2b`, with `status`, the parsed `body` and the `Response`) on non-2xx responses, including responses with an empty body, instead of returning `{ error }`. The SDK maps these to its typed errors (`SandboxNotFoundError`, `TemplateError`, ...) at each call site, so methods like `Sandbox.kill()` behave as before.

Breaking: requests made directly through `ApiClient.api` resolve to `{ data, response }` only; catch `HttpError` to inspect failed responses.
