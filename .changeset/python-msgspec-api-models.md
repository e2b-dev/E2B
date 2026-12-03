---
'@e2b/python-sdk': minor
---

Generate the Python SDK's REST and volume API clients with `datamodel-code-generator` (`--generate-client httpx2`, `msgspec.Struct` models) instead of `openapi-python-client`, running them on the SDK's pyqwest transports through an httpx2 adapter. `msgspec` and `httpx2` are now dependencies; `attrs` and `python-dateutil` no longer are.

Breaking for code that imported the generated client directly: the old `e2b.api.client` / `e2b.volume.client` modules are replaced by the generated httpx2 clients (`ApiClient.api.sandboxes.get_v2_sandboxes(...)` and the like). Models live in `e2b.api.models` / `e2b.volume.models` and no longer have `to_dict()` / `from_dict()` / `additional_properties`; use `e2b.api.http.to_builtins` / `convert`, and plain dicts for free-form maps. The public `Sandbox`, `Template`, `Volume` and `Secret` APIs are unchanged.
