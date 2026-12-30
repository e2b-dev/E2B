---
"@e2b/dockerfile-utils-python": patch
---

`ShellLex.process_words` no longer returns an empty word for an empty quoted string (`""` or `''`), matching BuildKit and the JavaScript utility. As a result, `<<""` is no longer parsed as a heredoc marker.
