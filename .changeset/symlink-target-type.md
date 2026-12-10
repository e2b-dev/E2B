---
'e2b': minor
'@e2b/python-sdk': minor
---

Add `symlinkTargetType` / `symlink_target_type` to `EntryInfo`. For a symlink, it is the type of the object the link points to (`FileType.FILE` or `FileType.DIR`), as reported by envd. Since `type` now reports `FileType.SYMLINK` for every link, this lets callers such as recursive file browsers follow links to directories without an extra `getInfo()` / `get_info()` call per link. It is unset when the entry is not a symlink, when the target does not exist, or when the sandbox runs an envd that does not report target types.
