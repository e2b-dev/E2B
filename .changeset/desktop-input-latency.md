---
'@e2b/desktop': patch
'@e2b/desktop-python': patch
---

Faster, more reliable input: clicking where the pointer already is no longer stalls for ~15 s (`xdotool mousemove` without `--sync`), single clicks no longer sleep 100 ms, `press()` resolves mixed-case X keysyms such as `Return`, `KP_Enter` and `Control_L` in any casing (and maps each part of a combo string like `ctrl+Return`), and clicks at x or y = 0 move the pointer (`null` or `NaN` coordinates in JS still mean the current position).
