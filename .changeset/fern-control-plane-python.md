---
'@e2b/python-sdk': patch
---

The sandbox and snapshot control-plane calls now go through a client generated with Fern from the API spec. Requests, responses, errors and retries are unchanged.

The SDK now depends on `pydantic>=2`. Sandbox calls such as `Sandbox.get_info`, `kill` and `set_timeout` now raise `SandboxNotFoundException` for a 404 with an empty body instead of failing to parse it.
