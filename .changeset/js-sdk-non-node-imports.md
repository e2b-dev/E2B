---
'e2b': minor
---

Remove all static `node:*` imports from the JS SDK bundle so `e2b` runs in Cloudflare Workers without `nodejs_compat`, browsers, and WASM/edge runtimes. Node filesystem operations (e.g. `Template().copy()`, reading local `.dockerignore` or GCP service-account files) are now loaded lazily only when called and throw `TemplateError` on non-filesystem runtimes. Also adds an explicit `exports` map to `package.json`, defers `fromGCPRegistry()` disk reads to `Template.build()` / `Template.toJSON()`, fixes non-ASCII Basic auth encoding without `Buffer`, and guards `process.stdout` in `defaultBuildLogger()`.
