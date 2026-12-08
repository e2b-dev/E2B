---
'e2b': minor
'@e2b/python-sdk': minor
---

Support randomized secret placeholders: `Secret.create` takes `randomizedPlaceholder` / `randomized_placeholder`, `Secret.create`, and for a caller with write access `Secret.getInfo` / `get_info` and `Secret.list`, return the secret's placeholder, `getInfo` / `get_info` takes an optional `includePlaceholder` / `include_placeholder`, and `SecretInfo` carries `placeholder` and `randomizedPlaceholder` / `randomized_placeholder`.

`Secret.fill` now also takes a `SecretInfo` and returns its `placeholder`, falling back to `${e2b.secrets.<name>}` only when `randomizedPlaceholder` / `randomized_placeholder` is `false`; otherwise it throws `InvalidArgumentError` / `InvalidArgumentException`. A secret name still returns `${e2b.secrets.<name>}`.
