---
'e2b': patch
'@e2b/python-sdk': patch
---

Fix `with_credentials` in the deprecated `sandbox.git` module: replace credentials already embedded in an HTTP(S) clone URL instead of prepending a second `userinfo`, URL-encode the supplied username and password, and preserve an explicitly configured port, including `:0`. Callers must percent-encode literal reserved characters; existing `%XX` sequences are preserved rather than double-encoded.
