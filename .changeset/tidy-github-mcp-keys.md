---
"@e2b/python-sdk": minor
---

Fix custom GitHub MCP servers in the Python SDK being ignored by the MCP gateway: `run_cmd` and `install_cmd` are now converted to the gateway's `runCmd` / `installCmd` wire keys when the sandbox starts the gateway.
