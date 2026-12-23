---
'@e2b/cli': patch
---

Detect Windows piped stdin via `S_IFIFO` mode bits and stop `e2b sandbox exec` from hanging when the remote command exits while local stdin stays open.
