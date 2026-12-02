---
'e2b': minor
---

Replace `openapi-fetch` with a minimal internal HTTP client typed by the `openapi-typescript` schemas; `e2b` no longer depends on `openapi-fetch`.

Breaking: `ApiClient.api` is now an `HTTPClient<paths>` (exported with `ApiResponse`) instead of an `openapi-fetch` client. It supports `GET`/`PUT`/`POST`/`DELETE`/`PATCH` and `use`/`eject` middleware, but not `HEAD`/`OPTIONS`/`TRACE`, `bodySerializer`, or per-request `middleware`.
