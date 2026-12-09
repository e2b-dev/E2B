---
'e2b': patch
'@e2b/dockerfile-utils': patch
---

Load on JavaScript engines without Unicode property escapes in regular expressions, like StarlingMonkey under Jco. Dockerfile variable names fall back to ASCII letters and digits on such engines.
