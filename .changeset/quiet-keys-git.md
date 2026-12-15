---
'@e2b/python-sdk': patch
---

Restore the original git remote URL even when a credentialed push/pull is cancelled or interrupted, preventing temporary credentials from remaining in the sandbox repository config.
