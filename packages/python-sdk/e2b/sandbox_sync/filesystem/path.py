from __future__ import annotations

import io
import posixpath
from collections.abc import Iterator
from pathlib import Path, PurePosixPath
from typing import TYPE_CHECKING, Any

from e2b.connection_config import Username
from e2b.exceptions import (
    AuthenticationException,
    FileNotFoundException,
    SandboxException,
    SandboxNotRunningException,
    SandboxUnreachableException,
    TimeoutException,
)
from e2b.sandbox.filesystem.filesystem import EntryInfo, FileType, SyncWriteEntry
from e2b.sandbox.filesystem.path import (
    _BaseSandboxPath,
    collect_local_tree,
    match_glob_pattern,
    parse_open_mode,
)

if TYPE_CHECKING:
    from e2b.sandbox_sync.filesystem.filesystem import Filesystem


class _SandboxTextFile(io.StringIO):
    """Text file-like wrapper that flushes writes back to the sandbox on close."""

    def __init__(
        self,
        sandbox_path: SandboxPath,
        initial_value: str,
        writable: bool,
        append: bool,
        encoding: str,
        errors: str | None,
        newline: str | None,
    ) -> None:
        super().__init__(initial_value, newline=newline)
        self._sandbox_path = sandbox_path
        self._writable = writable
        self._encoding = encoding
        self._errors = errors
        self._newline = newline
        self._flushed_closed = False
        if append:
            self.seek(0, io.SEEK_END)

    def flush(self) -> None:
        super().flush()
        if self._writable and not self.closed:
            # io.StringIO already translated newlines when buffering writes;
            # pass newline=None so write_text does not translate them a second time.
            self._sandbox_path.write_text(
                self.getvalue(),
                encoding=self._encoding,
                errors=self._errors,
                newline=None,
            )

    def close(self) -> None:
        if not self._flushed_closed:
            self._flushed_closed = True
            if self._writable and not self.closed:
                self.flush()
        super().close()


class _SandboxBinaryFile(io.BytesIO):
    """Binary file-like wrapper that flushes writes back to the sandbox on close."""

    def __init__(
        self,
        sandbox_path: SandboxPath,
        initial_bytes: bytes,
        writable: bool,
        append: bool,
    ) -> None:
        super().__init__(initial_bytes)
        self._sandbox_path = sandbox_path
        self._writable = writable
        self._flushed_closed = False
        if append:
            self.seek(0, io.SEEK_END)

    def flush(self) -> None:
        super().flush()
        if self._writable and not self.closed:
            self._sandbox_path.write_bytes(self.getvalue())

    def close(self) -> None:
        if not self._flushed_closed:
            self._flushed_closed = True
            if self._writable and not self.closed:
                self.flush()
        super().close()


class SandboxPath(_BaseSandboxPath[Any]):
    """
    A :class:`pathlib.Path`-style interface for interacting with files and
    directories inside a synchronous E2B sandbox.
    """

    def __init__(
        self,
        path: str | PurePosixPath | _BaseSandboxPath[Any],
        filesystem: Filesystem,
        user: Username | None = None,
    ) -> None:
        super().__init__(path, filesystem, user=user)
        self._fs: Filesystem = filesystem

    def exists(self, request_timeout: float | None = None) -> bool:
        """
        Check whether this path exists in the sandbox.

        :param request_timeout: Timeout for the request in **seconds**
        :return: ``True`` if the path exists, ``False`` otherwise
        """
        return self._fs.exists(
            self.as_posix(), user=self._user, request_timeout=request_timeout
        )

    def stat(self, request_timeout: float | None = None) -> EntryInfo:
        """Return :class:`EntryInfo` metadata for this path."""
        return self._fs.get_info(
            self.as_posix(), user=self._user, request_timeout=request_timeout
        )

    def is_dir(self, request_timeout: float | None = None) -> bool:
        """Return ``True`` if the path points to a directory (or symlink to one)."""
        try:
            info = self.stat(request_timeout=request_timeout)
        except FileNotFoundException:
            return False
        if info.type == FileType.DIR:
            return True
        return (
            info.type == FileType.SYMLINK and info.symlink_target_type == FileType.DIR
        )

    def is_file(self, request_timeout: float | None = None) -> bool:
        """Return ``True`` if the path points to a regular file (or symlink to one)."""
        try:
            info = self.stat(request_timeout=request_timeout)
        except FileNotFoundException:
            return False
        if info.type == FileType.FILE:
            return True
        return (
            info.type == FileType.SYMLINK and info.symlink_target_type == FileType.FILE
        )

    def is_symlink(self, request_timeout: float | None = None) -> bool:
        """Return ``True`` if the path points to a symbolic link."""
        try:
            info = self.stat(request_timeout=request_timeout)
        except FileNotFoundException:
            return False
        return info.type == FileType.SYMLINK or info.symlink_target is not None

    def readlink(self, request_timeout: float | None = None) -> SandboxPath:
        """Return the path to which the symbolic link points."""
        info = self.stat(request_timeout=request_timeout)
        if not info.symlink_target:
            raise OSError(f"Not a symbolic link: {self}")
        target = PurePosixPath(info.symlink_target)
        if not target.is_absolute():
            target = self._path.parent / target
        return self._with_path(target)

    def read_bytes(
        self,
        request_timeout: float | None = None,
        gzip: bool = False,
    ) -> bytes:
        """Return the binary contents of the pointed-to file as ``bytes``."""
        data = self._fs.read(
            self.as_posix(),
            format="bytes",
            user=self._user,
            request_timeout=request_timeout,
            gzip=gzip,
        )
        return bytes(data)

    def read_text(
        self,
        encoding: str | None = None,
        errors: str | None = None,
        request_timeout: float | None = None,
        gzip: bool = False,
    ) -> str:
        """Return the decoded contents of the pointed-to file as a ``str``."""
        if encoding is None and errors is None:
            return self._fs.read(
                self.as_posix(),
                format="text",
                user=self._user,
                request_timeout=request_timeout,
                gzip=gzip,
            )
        raw = self.read_bytes(request_timeout=request_timeout, gzip=gzip)
        return raw.decode(encoding or "utf-8", errors=errors or "strict")

    def write_bytes(
        self,
        data: bytes | bytearray | memoryview,
        *,
        request_timeout: float | None = None,
        gzip: bool = False,
        metadata: dict[str, str] | None = None,
    ) -> int:
        """Open the file in bytes mode, write ``data`` to it, and return byte count."""
        payload = bytes(data)
        self._fs.write(
            self.as_posix(),
            payload,
            user=self._user,
            request_timeout=request_timeout,
            gzip=gzip,
            metadata=metadata,
        )
        return len(payload)

    def write_text(
        self,
        data: str,
        encoding: str | None = None,
        errors: str | None = None,
        newline: str | None = None,
        request_timeout: float | None = None,
        gzip: bool = False,
        metadata: dict[str, str] | None = None,
    ) -> int:
        """Open the file in text mode, write ``data`` to it, and return char count."""
        if newline is not None:
            data = data.replace("\n", newline)
        if encoding is None and errors is None:
            self._fs.write(
                self.as_posix(),
                data,
                user=self._user,
                request_timeout=request_timeout,
                gzip=gzip,
                metadata=metadata,
            )
        else:
            encoded = data.encode(encoding or "utf-8", errors=errors or "strict")
            self._fs.write(
                self.as_posix(),
                encoded,
                user=self._user,
                request_timeout=request_timeout,
                gzip=gzip,
                metadata=metadata,
            )
        return len(data)

    def open(
        self,
        mode: str = "r",
        buffering: int = -1,
        encoding: str | None = None,
        errors: str | None = None,
        newline: str | None = None,
    ) -> Any:
        """
        Open the sandbox file and return a file-like object.

        Writable modes buffer in memory and flush to the sandbox on ``flush()``
        or ``close()`` (including exiting a ``with`` block).
        """
        del buffering
        is_binary, is_create, is_append, is_write, is_plus = parse_open_mode(mode)
        writable = is_write or is_append or is_create or is_plus

        if is_create:
            if self.exists():
                raise FileExistsError(f"File exists: {self}")
            # Reserve the path immediately so a second exclusive open fails.
            self.write_bytes(b"")

        initial_bytes = b""
        if not is_write and not is_create:
            if is_append and not self.exists():
                initial_bytes = b""
            else:
                initial_bytes = self.read_bytes()

        if is_binary:
            return _SandboxBinaryFile(
                self,
                initial_bytes=initial_bytes,
                writable=writable,
                append=is_append,
            )

        enc = encoding or "utf-8"
        initial_text = initial_bytes.decode(enc, errors=errors or "strict")
        return _SandboxTextFile(
            self,
            initial_value=initial_text,
            writable=writable,
            append=is_append,
            encoding=enc,
            errors=errors,
            newline=newline,
        )

    def iterdir(self, request_timeout: float | None = None) -> Iterator[SandboxPath]:
        """Yield path objects of the directory contents."""
        entries = self._fs.list(
            self.as_posix(),
            depth=1,
            user=self._user,
            request_timeout=request_timeout,
        )
        for entry in entries:
            yield self._with_path(PurePosixPath(entry.path))

    def glob(
        self, pattern: str, request_timeout: float | None = None
    ) -> Iterator[SandboxPath]:
        """Iterate over this subtree and yield all existing files matching ``pattern``."""
        base = self._resolved_posix_path()
        if "**" in pattern:
            for dirpath, dirnames, filenames in self.walk(
                request_timeout=request_timeout
            ):
                for name in (*dirnames, *filenames):
                    candidate = dirpath / name
                    rel = candidate._resolved_posix_path().relative_to(base).as_posix()
                    if match_glob_pattern(rel, pattern):
                        yield candidate
            return

        entries = self._fs.list(
            self.as_posix(),
            depth=pattern.count("/") + 1,
            user=self._user,
            request_timeout=request_timeout,
        )
        for entry in entries:
            entry_path = PurePosixPath(posixpath.normpath(entry.path))
            rel = entry_path.relative_to(base).as_posix()
            if match_glob_pattern(rel, pattern):
                yield self._with_path(entry_path)

    def rglob(
        self, pattern: str, request_timeout: float | None = None
    ) -> Iterator[SandboxPath]:
        """Recursively yield all existing files matching ``pattern`` under this path."""
        recursive_pattern = pattern if pattern.startswith("**/") else f"**/{pattern}"
        return self.glob(recursive_pattern, request_timeout=request_timeout)

    def walk(
        self,
        top_down: bool = True,
        request_timeout: float | None = None,
    ) -> Iterator[tuple[SandboxPath, list[str], list[str]]]:
        """Generate directory tree tuples ``(dirpath, dirnames, filenames)``."""
        dirnames: list[str] = []
        filenames: list[str] = []
        entries = self._fs.list(
            self.as_posix(),
            depth=1,
            user=self._user,
            request_timeout=request_timeout,
        )
        for entry in entries:
            if entry.type == FileType.DIR:
                dirnames.append(entry.name)
            else:
                filenames.append(entry.name)

        if top_down:
            yield self, dirnames, filenames
        for dirname in dirnames:
            subdir = self / dirname
            yield from subdir.walk(top_down=top_down, request_timeout=request_timeout)
        if not top_down:
            yield self, dirnames, filenames

    def mkdir(
        self,
        mode: int = 0o777,
        parents: bool = False,
        exist_ok: bool = False,
        request_timeout: float | None = None,
    ) -> None:
        """Create a new directory at this given path."""
        del mode
        if (
            not parents
            and self._path.parent != self._path
            and not self.parent.exists(request_timeout=request_timeout)
        ):
            raise FileNotFoundException(
                f"Parent directory does not exist: {self.parent}"
            )
        created = self._fs.make_dir(
            self.as_posix(), user=self._user, request_timeout=request_timeout
        )
        if not created and not exist_ok:
            raise FileExistsError(f"Directory already exists: {self}")

    def touch(
        self,
        mode: int = 0o666,
        exist_ok: bool = True,
        request_timeout: float | None = None,
    ) -> None:
        """Create this file with the given access mode, if it doesn't exist."""
        del mode
        if self.exists(request_timeout=request_timeout):
            if not exist_ok:
                raise FileExistsError(f"File already exists: {self}")
            return
        self.write_bytes(b"", request_timeout=request_timeout)

    def unlink(
        self,
        missing_ok: bool = False,
        request_timeout: float | None = None,
    ) -> None:
        """Remove this file or symbolic link."""
        try:
            info = self.stat(request_timeout=request_timeout)
        except FileNotFoundException:
            if missing_ok:
                return
            raise
        if info.type == FileType.DIR:
            raise IsADirectoryError(f"Is a directory: {self}")
        self._fs.remove(
            self.as_posix(), user=self._user, request_timeout=request_timeout
        )

    def rmdir(self, request_timeout: float | None = None) -> None:
        """Remove this directory. The directory must be empty."""
        entries = self._fs.list(
            self.as_posix(), depth=1, user=self._user, request_timeout=request_timeout
        )
        if entries:
            raise OSError(f"Directory not empty: {self}")
        self._fs.remove(
            self.as_posix(), user=self._user, request_timeout=request_timeout
        )

    def rename(
        self,
        target: str | PurePosixPath | _BaseSandboxPath[Any],
        request_timeout: float | None = None,
    ) -> SandboxPath:
        """Rename this file or directory to ``target`` and return the new path."""
        target_str = (
            target.as_posix()
            if isinstance(target, (_BaseSandboxPath, PurePosixPath))
            else target
        )
        self._fs.rename(
            self.as_posix(),
            target_str,
            user=self._user,
            request_timeout=request_timeout,
        )
        return self._with_path(PurePosixPath(target_str))

    def replace(
        self,
        target: str | PurePosixPath | _BaseSandboxPath[Any],
        request_timeout: float | None = None,
    ) -> SandboxPath:
        """Rename this file or directory to ``target``, overwriting if it exists."""
        return self.rename(target, request_timeout=request_timeout)

    def copy_from(
        self,
        local_path: str | Path,
        request_timeout: float | None = None,
    ) -> SandboxPath:
        """
        Copy a local file or directory tree recursively into this sandbox path.

        Symlinks are not followed.
        """
        is_file, rel_dirs, rel_files = collect_local_tree(local_path)
        if is_file:
            self.write_bytes(rel_files[0][1], request_timeout=request_timeout)
            return self

        self.mkdir(parents=True, exist_ok=True, request_timeout=request_timeout)
        for rel_dir in rel_dirs:
            (self / rel_dir).mkdir(
                parents=True, exist_ok=True, request_timeout=request_timeout
            )
        entries = [
            SyncWriteEntry(path=(self / rel_file).as_posix(), data=data)
            for rel_file, data in rel_files
        ]
        if entries:
            self._fs.write_files(
                entries, user=self._user, request_timeout=request_timeout
            )
        return self

    def copy_to(
        self,
        local_path: str | Path,
        request_timeout: float | None = None,
    ) -> Path:
        """
        Copy this sandbox file or directory tree recursively to ``local_path``.
        """
        dst = Path(local_path)
        if self.is_file(request_timeout=request_timeout):
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(self.read_bytes(request_timeout=request_timeout))
            return dst

        dst.mkdir(parents=True, exist_ok=True)
        stack: list[tuple[SandboxPath, Path]] = [(self, dst)]
        while stack:
            remote_dir, local_dir = stack.pop()
            local_dir.mkdir(parents=True, exist_ok=True)
            entries = self._fs.list(
                remote_dir.as_posix(),
                depth=1,
                user=self._user,
                request_timeout=request_timeout,
            )
            for entry in entries:
                child_remote = remote_dir / entry.name
                child_local = local_dir / entry.name
                if entry.type == FileType.DIR:
                    stack.append((child_remote, child_local))
                elif entry.type == FileType.FILE or (
                    entry.type == FileType.SYMLINK
                    and entry.symlink_target_type == FileType.FILE
                ):
                    child_local.write_bytes(
                        child_remote.read_bytes(request_timeout=request_timeout)
                    )
                elif (
                    entry.type == FileType.SYMLINK and entry.symlink_target_type is None
                ):
                    # Older envd runtimes do not report symlink_target_type;
                    # attempt to read as a file and skip if it is a dir/dangling link.
                    try:
                        data = child_remote.read_bytes(request_timeout=request_timeout)
                    except (
                        AuthenticationException,
                        SandboxNotRunningException,
                        SandboxUnreachableException,
                        TimeoutException,
                    ):
                        raise
                    except SandboxException:
                        continue
                    child_local.write_bytes(data)
        return dst
