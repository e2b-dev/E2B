---
'e2b': patch
'@e2b/python-sdk': patch
---

Upload template COPY files concurrently in the async Python SDK, mirroring the JS SDK's `Promise.all`. Previously each `COPY` instruction fetched its upload link and uploaded serially, so templates with many `COPY` instructions paid N×(RTT + S3 upload) end to end; the uploads are independent and now run together. Failure semantics are unchanged — `asyncio.gather` cancels the remaining uploads and re-raises on the first failure, matching the previous sequential loop, and a failed upload never reaches the build step. Per-file upload logs now fire in completion order rather than instruction order, matching the JS SDK. The sync Python SDK is intentionally left serial — parallelizing it would require a thread pool and is out of scope for this change.
