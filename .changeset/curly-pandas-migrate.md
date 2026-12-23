---
'@e2b/cli': patch
---

Fix `e2b template migrate` emitting invalid TypeScript and Python when Dockerfile instructions contain quotes, backslashes, or newlines, and preserve COPY `--chown`/`--chmod` and RUN user options in the generated template.
