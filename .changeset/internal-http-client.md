---
'e2b': minor
---

Replace `openapi-fetch` with a minimal internal HTTP client typed by the `openapi-typescript` schemas; `e2b` no longer depends on `openapi-fetch`.

Breaking: `ApiClient.api` is now an `HttpClient<paths>` (exported with `ApiResponse`) instead of an `openapi-fetch` client. It supports `GET`/`PUT`/`POST`/`DELETE`/`PATCH` and `use`/`eject` middleware, but not `HEAD`/`OPTIONS`/`TRACE`, `bodySerializer`, or per-request `middleware`.

Sandbox methods now detect not-found and already-paused responses by HTTP status, so they also handle a 404 or 409 that has no body.
