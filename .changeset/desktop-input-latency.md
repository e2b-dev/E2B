---
'@e2b/desktop': patch
'@e2b/desktop-python': patch
---

Faster, more reliable input: clicking where the pointer already is no longer stalls for ~15 s (`xdotool mousemove` without `--sync`), single clicks no longer sleep 100 ms, multi-character key names such as `Return` keep their case, and clicks at x or y = 0 move the pointer. Python `screenshot()` no longer waits for the temporary file to be deleted (it is removed in the background, as in JS). The click methods now reject a lone `x` or `y` with `InvalidArgumentError` / `InvalidArgumentException` in both SDKs; Python `right_click` previously raised `ValueError` for this, and the other click methods ignored the lone coordinate.
