---
'e2b': minor
'@e2b/cli': patch
---

Switch the JS SDK's generated API clients from `openapi-fetch` to the Hey API client (`@hey-api/openapi-ts`). Breaking: `ApiClient.api` and `EnvdApiClient.api` are now Hey API clients — call e.g. `client.api.get({ url: '/sandboxes/{sandboxID}', path: { sandboxID } })` instead of `client.api.GET('/sandboxes/{sandboxID}', { params: { path: { sandboxID } } })`.
