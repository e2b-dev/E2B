---
'e2b': minor
'@e2b/python-sdk': minor
---

Support randomized secret placeholders: `Secret.create` takes `randomizedPlaceholder` / `randomized_placeholder`, `Secret.getInfo` / `get_info` returns the placeholder when called with a secret ID, and `SecretInfo` carries `placeholder` and `randomizedPlaceholder` / `randomized_placeholder`.

`Secret.fill` now also takes a `SecretInfo` and returns its `placeholder`, falling back to `${e2b.secrets.<name>}` for a secret without a randomized placeholder. A secret name still returns `${e2b.secrets.<name>}`.
