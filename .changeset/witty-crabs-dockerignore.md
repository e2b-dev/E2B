---
'@e2b/dockerfile-utils': patch
'@e2b/dockerfile-utils-python': patch
---

Fix `.dockerignore` parent-directory matching in `PatternMatcher.matches`: match patterns against the full path and each parent prefix in pattern order, so re-including a directory also re-includes its contents and later patterns still apply.
