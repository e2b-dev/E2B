---
'@e2b/python-sdk': patch
---

Close the underlying RPC stream (`events.aclose()`) when an async streaming call (`commands.run`, `commands.connect`, `pty.create`, `pty.connect`, `files.watch_dir`) is cancelled before receiving its opening event, and re-raise `BaseException` subclasses (including `asyncio.CancelledError`) directly without running RPC exception/health handling.
