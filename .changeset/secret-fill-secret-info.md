---
'e2b': minor
'@e2b/python-sdk': minor
---

Support randomized secret placeholders: `Secret.create` takes `randomizedPlaceholder` / `randomized_placeholder`, `Secret.getInfo` / `get_info` returns the placeholder when called with a secret ID, and `SecretInfo` carries `placeholder` and `randomizedPlaceholder` / `randomized_placeholder`.

Breaking: `Secret.fill` now takes a `SecretInfo` instead of a secret name and returns its `placeholder`, falling back to `${e2b.secrets.<name>}` for a secret without a randomized placeholder.
