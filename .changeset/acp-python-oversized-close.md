---
'@e2b/acp-python': patch
---

Close the agent when oversized output arrives before `start()` finishes, and stop delivering buffered output after the stream has ended.
