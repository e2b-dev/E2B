---
'e2b': minor
'@e2b/cli': patch
---

The internal HTTP client can throw on non-2xx responses: `createHttpClient` takes `toError`, and each request can override it with `toError` or per-status `errors`. Clients created with `toError` resolve to `{ data, response }`.

Breaking: `ApiClient.api` now throws the SDK error (e.g. `AuthenticationError`, `RateLimitError`, `SandboxError`) for non-2xx responses, including responses with an empty body, instead of returning `{ error }`. `ApiClient` takes an `errorClass` option for the fallback error class.
