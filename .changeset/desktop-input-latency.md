---
'@e2b/desktop': patch
'@e2b/desktop-python': patch
---

Faster, more reliable input: clicking where the pointer already is no longer stalls for ~15 s (`xdotool mousemove` without `--sync`), single clicks no longer sleep 100 ms, multi-character key names such as `Return` keep their case, clicks at x or y = 0 move the pointer, and Python screenshots take two round trips instead of three.
