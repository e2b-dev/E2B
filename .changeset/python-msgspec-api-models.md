---
'@e2b/python-sdk': minor
---

Generate the Python SDK's REST and volume API models with `datamodel-code-generator` as `msgspec.Struct` classes, and the endpoint table from the OpenAPI spec, sending requests through a small internal httpx client instead of the `openapi-python-client` output. `msgspec` is now a dependency; `attrs` and `python-dateutil` no longer are.

Breaking for code that imported the generated client directly: `e2b.api.client` and `e2b.volume.client` are gone. Models now live in `e2b.api.models` / `e2b.volume.models` and the operations in `e2b.api.endpoints` / `e2b.volume.endpoints` (named `<method>_<path>`, e.g. `post_v2_sandboxes_sandbox_id_connect`, `put_volumecontent_volume_id_file`), still called as `sync_detailed(...)` / `asyncio_detailed(...)`. Models no longer have `to_dict()` / `from_dict()` / `additional_properties`; use `e2b.api.http.to_builtins` / `convert`, and plain dicts for free-form maps. The public `Sandbox`, `Template`, `Volume` and `Secret` APIs are unchanged.
