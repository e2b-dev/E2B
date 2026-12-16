---
'@e2b/desktop': patch
'@e2b/desktop-python': patch
---

Fix Desktop `write()` chunking: JS now splits text on Unicode code points so emoji and other non-BMP characters are not corrupted, and both SDKs reject non-positive or non-integer chunk sizes before sending commands.
