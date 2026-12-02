---
'e2b': patch
---

Retries move from a `fetch` wrapper into the internal HTTP client: `createHttpClient` takes `retries`, each request can override it, and streaming bodies are always sent once. Retry behavior of SDK calls is unchanged.
