---
'e2b': patch
'@e2b/python-sdk': patch
---

`Template().fromDockerfile()` / `from_dockerfile()` now resolves `COPY` and `ADD` sources from the root of the build context like Docker, so `COPY /package.json /app/` and `COPY ../shared /app/shared` copy `package.json` and `shared` instead of failing with an invalid source path error.
