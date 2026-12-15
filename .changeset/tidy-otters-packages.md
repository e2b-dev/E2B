---
'e2b': patch
'@e2b/python-sdk': patch
---

Quote package specifiers and MCP server names in template install helpers (`pipInstall`/`npmInstall`/`bunInstall`/`aptInstall`/`addMcpServer` and Python equivalents), preserving version constraints and extras while preventing shell metacharacters from being interpreted.
