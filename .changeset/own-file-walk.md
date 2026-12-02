---
'e2b': minor
---

Drop the `glob` dependency: template `copy()` sources are now matched with the same pattern syntax Docker uses for `COPY` (`*`, `?`, `[...]`, plus `**`). Braces such as `{a,b}` and extglobs such as `+(a)` are no longer expanded and now match literally, like in the Python SDK. Parentheses in file names now match literally, and on macOS and Windows letters match regardless of case, as before.
