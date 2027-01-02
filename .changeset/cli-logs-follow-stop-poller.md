---
'@e2b/cli': patch
---

Remove the redundant background `waitForSandboxEnd` poller from `e2b sandbox logs --follow` so it polls sandbox status once per follow iteration and exits immediately when the sandbox stops.
