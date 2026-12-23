---
'e2b': minor
---

Remove all static `node:*` imports from the JS SDK bundle so `e2b` runs in Cloudflare Workers without `nodejs_compat`, browsers, and WASM/edge runtimes. Node filesystem operations (e.g. hashing/uploading local files for `Template().copy()`, reading local `.dockerignore` or GCP service-account files) are now loaded lazily only when invoked and throw `BuildError` on non-filesystem runtimes. Also fixes non-ASCII Basic auth encoding without `Buffer` and guards `process.stdout` in `defaultBuildLogger()`.

**Breaking changes:**

- Added an explicit `exports` map to `package.json` exposing `.` and `./package.json`. Deep subpath imports (such as `e2b/dist/index.js` or `e2b/dist/index.mjs`) are no longer resolvable and will throw `ERR_PACKAGE_PATH_NOT_EXPORTED`.
- `Template().fromGCPRegistry()` now defers reading a local service-account JSON file path from builder call time to `Template.build()` / `Template.toJSON()`, so invalid paths or unreadable files now throw asynchronously during build or serialization instead of synchronously when calling `fromGCPRegistry()`.
