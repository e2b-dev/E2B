---
'e2b': minor
---

Support the `proxy` option natively on Bun (`fetch(..., { proxy })`), and throw `InvalidArgumentError` instead of silently bypassing the proxy on unsupported runtimes (browser, Deno, Cloudflare Workers, Vercel Edge) or on Node.js when `undici` cannot be loaded.
