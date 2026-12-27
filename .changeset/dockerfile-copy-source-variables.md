---
'e2b': patch
'@e2b/python-sdk': patch
---

`Template().fromDockerfile()` / `from_dockerfile()` now resolves `ARG` and `ENV` values in `COPY` and `ADD` sources, so `ARG JAR=target/app.jar` followed by `COPY ${JAR} /app.jar` copies `target/app.jar` instead of looking for a file named `${JAR}`.
