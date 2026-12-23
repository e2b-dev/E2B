---
'e2b': patch
'@e2b/python-sdk': patch
---

Docs: for resizable templates, `memoryMB` / `memory_mb` on resume and on create from a snapshot can be below the size the sandbox was paused with or the snapshot records, where the deployment allows it. A memory restore gives memory back best effort (the sandbox can keep more, never less); a cold boot starts at the size asked for. The sandbox info reports the size the sandbox runs with.
