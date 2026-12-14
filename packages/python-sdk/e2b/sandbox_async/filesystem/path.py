from __future__ import annotations

import io
import posixpath
from collections.abc import AsyncIterator, Generator, Iterable
from pathlib import Path, PurePosixPath
from typing import TYPE_CHECKING, Any, Generic, Literal, Self, TypeVar, overload

from e2b.connection_config import Username
from e2b.exceptions import (
    AuthenticationException,
    FileNotFoundException,
    SandboxException,
    SandboxNotRunningException,
    SandboxUnreachableException,
    TimeoutException,
)
from e2b.sandbox.filesystem.filesystem import AsyncWriteEntry, EntryInfo, FileType
from e2b.sandbox.filesystem.path import (
    _BaseSandboxPath,
    collect_local_tree,
    match_glob_pattern,
    parse_open_mode,
)

if TYPE_CHECKING:
    from e2b.sandbox_async.filesystem.filesystem import Filesystem


class _AsyncSandboxTextFile:
    """Async text file-like wrapper that flushes writes back to the sandbox on close."""

    def __init__(
        self,
        sandbox_path: AsyncSandboxPath,
        initial_value: str,
        writable: bool,
        append: bool,
        encoding: str,
        errors: str | None,
        newline: str | None,
    ) -> None:
        self._buf = io.StringIO(initial_value, newline=newline)
        self._sandbox_path = sandbox_path
        self._writable = writable
        self._encoding = encoding
        self._errors = errors
        self._flushed_closed = False
        if append:
            self._buf.seek(0, io.SEEK_END)

    @property
    def closed(self) -> bool:
        return self._buf.closed

    async def read(self, size: int = -1) -> str:
        return self._buf.read(size)

    async def readline(self, size: int = -1) -> str:
        return self._buf.readline(size)

    async def readlines(self, hint: int = -1) -> list[str]:
        return self._buf.readlines(hint)

    async def write(self, data: str) -> int:
        return self._buf.write(data)

    async def writelines(self, lines: Iterable[str]) -> None:
        self._buf.writelines(lines)

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        return self._buf.seek(offset, whence)

    def tell(self) -> int:
        return self._buf.tell()

    def getvalue(self) -> str:
        return self._buf.getvalue()

    async def flush(self) -> None:
        self._buf.flush()
        if self._writable and not self._buf.closed:
            # io.StringIO already translated newlines when buffering writes;
            # pass newline=None so write_text does not translate them a second time.
            await self._sandbox_path.write_text(
                self._buf.getvalue(),
                encoding=self._encoding,
                errors=self._errors,
                newline=None,
            )

    async def close(self) -> None:
        if not self._flushed_closed:
            self._flushed_closed = True
            if self._writable and not self._buf.closed:
                await self.flush()
        self._buf.close()

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
        await self.close()

    def __aiter__(self) -> _AsyncSandboxTextFile:
        return self

    async def __anext__(self) -> str:
        line = self._buf.readline()
        if not line:
            raise StopAsyncIteration
        return line


class _AsyncSandboxBinaryFile:
    """Async binary file-like wrapper that flushes writes back to the sandbox on close."""

    def __init__(
        self,
        sandbox_path: AsyncSandboxPath,
        initial_bytes: bytes,
        writable: bool,
        append: bool,
    ) -> None:
        self._buf = io.BytesIO(initial_bytes)
        self._sandbox_path = sandbox_path
        self._writable = writable
        self._flushed_closed = False
        if append:
            self._buf.seek(0, io.SEEK_END)

    @property
    def closed(self) -> bool:
        return self._buf.closed

    async def read(self, size: int = -1) -> bytes:
        return self._buf.read(size)

    async def readline(self, size: int = -1) -> bytes:
        return self._buf.readline(size)

    async def readlines(self, hint: int = -1) -> list[bytes]:
        return self._buf.readlines(hint)

    async def write(self, data: bytes | bytearray | memoryview) -> int:
        return self._buf.write(data)

    async def writelines(self, lines: Iterable[bytes | bytearray | memoryview]) -> None:
        self._buf.writelines(lines)

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        return self._buf.seek(offset, whence)

    def tell(self) -> int:
        return self._buf.tell()

    def getvalue(self) -> bytes:
        return self._buf.getvalue()

    async def flush(self) -> None:
        self._buf.flush()
        if self._writable and not self._buf.closed:
            await self._sandbox_path.write_bytes(self._buf.getvalue())

    async def close(self) -> None:
        if not self._flushed_closed:
            self._flushed_closed = True
            if self._writable and not self._buf.closed:
                await self.flush()
        self._buf.close()

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
        await self.close()

    def __aiter__(self) -> _AsyncSandboxBinaryFile:
        return self

    async def __anext__(self) -> bytes:
        line = self._buf.readline()
        if not line:
            raise StopAsyncIteration
        return line


_HandleT = TypeVar("_HandleT", "_AsyncSandboxTextFile", "_AsyncSandboxBinaryFile")


class _AsyncSandboxFileOpener(Generic[_HandleT]):
    """Supports both ``async with path.open(...) as f:`` and ``await path.open(...)``."""

    def __init__(
        self,
        sandbox_path: AsyncSandboxPath,
        mode: str,
        encoding: str | None,
        errors: str | None,
        newline: str | None,
    ) -> None:
        self._sandbox_path = sandbox_path
        self._mode = mode
        self._encoding = encoding
        self._errors = errors
        self._newline = newline
        self._handle: _HandleT | None = None

    async def _open(self) -> _HandleT:
        is_binary, is_create, is_append, is_write, is_plus = parse_open_mode(self._mode)
        writable = is_write or is_append or is_create or is_plus

        if is_create:
            if await self._sandbox_path.exists():
                raise FileExistsError(f"File exists: {self._sandbox_path}")
            # Reserve the path immediately so a second exclusive open fails.
            await self._sandbox_path.write_bytes(b"")

        initial_bytes = b""
        if not is_write and not is_create:
            if is_append and not await self._sandbox_path.exists():
                initial_bytes = b""
            else:
                initial_bytes = await self._sandbox_path.read_bytes()

        if is_binary:
            handle: Any = _AsyncSandboxBinaryFile(
                self._sandbox_path,
                initial_bytes=initial_bytes,
                writable=writable,
                append=is_append,
            )
            self._handle = handle
            return handle

        enc = self._encoding or "utf-8"
        initial_text = initial_bytes.decode(enc, errors=self._errors or "strict")
        text_handle: Any = _AsyncSandboxTextFile(
            self._sandbox_path,
            initial_value=initial_text,
            writable=writable,
            append=is_append,
            encoding=enc,
            errors=self._errors,
            newline=self._newline,
        )
        self._handle = text_handle
        return text_handle

    def __await__(self) -> Generator[Any, None, _HandleT]:
        return self._open().__await__()

    async def __aenter__(self) -> _HandleT:
        return await self._open()

    async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
        if self._handle is not None:
            await self._handle.close()


class AsyncSandboxPath(_BaseSandboxPath[Any]):
    """
    An asynchronous :class:`pathlib.Path`-style interface for interacting with
    files and directories inside an :class:`AsyncSandbox`.
    """

    def __init__(
        self,
        path: str | PurePosixPath | _BaseSandboxPath[Any],
        filesystem: Filesystem,
        user: Username | None = None,
    ) -> None:
        super().__init__(path, filesystem, user=user)
        self._fs: Filesystem = filesystem

    async def exists(self, request_timeout: float | None = None) -> bool:
        """Return ``True`` if the path points to an existing file or directory."""
        return await self._fs.exists(
            self.as_posix(), user=self._user, request_timeout=request_timeout
        )

    async def stat(self, request_timeout: float | None = None) -> EntryInfo:
        """Return :class:`EntryInfo` metadata for this path."""
        return await self._fs.get_info(
            self.as_posix(), user=self._user, request_timeout=request_timeout
        )

    async def is_dir(self, request_timeout: float | None = None) -> bool:
        """Return ``True`` if the path points to a directory (or symlink to one)."""
        try:
            info = await self.stat(request_timeout=request_timeout)
        except FileNotFoundException:
            return False
        if info.type == FileType.DIR:
            return True
        return (
            info.type == FileType.SYMLINK and info.symlink_target_type == FileType.DIR
        )

    async def is_file(self, request_timeout: float | None = None) -> bool:
        """Return ``True`` if the path points to a regular file (or symlink to one)."""
        try:
            info = await self.stat(request_timeout=request_timeout)
        except FileNotFoundException:
            return False
        if info.type == FileType.FILE:
            return True
        return (
            info.type == FileType.SYMLINK and info.symlink_target_type == FileType.FILE
        )

    async def is_symlink(self, request_timeout: float | None = None) -> bool:
        """Return ``True`` if the path points to a symbolic link."""
        try:
            info = await self.stat(request_timeout=request_timeout)
        except FileNotFoundException:
            return False
        return info.type == FileType.SYMLINK or info.symlink_target is not None

    async def readlink(self, request_timeout: float | None = None) -> AsyncSandboxPath:
        """Return the path to which the symbolic link points."""
        info = await self.stat(request_timeout=request_timeout)
        if not info.symlink_target:
            raise OSError(f"Not a symbolic link: {self}")
        target = PurePosixPath(info.symlink_target)
        if not target.is_absolute():
            target = self._path.parent / target
        return self._with_path(target)

    async def read_bytes(
        self,
        request_timeout: float | None = None,
        gzip: bool = False,
    ) -> bytes:
        """Return the binary contents of the pointed-to file as ``bytes``."""
        data = await self._fs.read(
            self.as_posix(),
            format="bytes",
            user=self._user,
            request_timeout=request_timeout,
            gzip=gzip,
        )
        return bytes(data)

    async def read_text(
        self,
        encoding: str | None = None,
        errors: str | None = None,
        request_timeout: float | None = None,
        gzip: bool = False,
    ) -> str:
        """Return the decoded contents of the pointed-to file as a ``str``."""
        if encoding is None and errors is None:
            return await self._fs.read(
                self.as_posix(),
                format="text",
                user=self._user,
                request_timeout=request_timeout,
                gzip=gzip,
            )
        raw = await self.read_bytes(request_timeout=request_timeout, gzip=gzip)
        return raw.decode(encoding or "utf-8", errors=errors or "strict")

    async def write_bytes(
        self,
        data: bytes | bytearray | memoryview,
        request_timeout: float | None = None,
        gzip: bool = False,
        metadata: dict[str, str] | None = None,
    ) -> int:
        """Open the file in bytes mode, write ``data`` to it, and return byte count."""
        payload = bytes(data)
        await self._fs.write(
            self.as_posix(),
            payload,
            user=self._user,
            request_timeout=request_timeout,
            gzip=gzip,
            metadata=metadata,
        )
        return len(payload)

    async def write_text(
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
            await self._fs.write(
                self.as_posix(),
                data,
                user=self._user,
                request_timeout=request_timeout,
                gzip=gzip,
                metadata=metadata,
            )
        else:
            encoded = data.encode(encoding or "utf-8", errors=errors or "strict")
            await self._fs.write(
                self.as_posix(),
                encoded,
                user=self._user,
                request_timeout=request_timeout,
                gzip=gzip,
                metadata=metadata,
            )
        return len(data)

    @overload
    def open(
        self,
        mode: Literal[
            "rb",
            "wb",
            "ab",
            "xb",
            "rb+",
            "wb+",
            "ab+",
            "xb+",
            "r+b",
            "w+b",
            "a+b",
            "x+b",
        ],
        buffering: int = -1,
        encoding: None = None,
        errors: None = None,
        newline: None = None,
    ) -> _AsyncSandboxFileOpener[_AsyncSandboxBinaryFile]: ...

    @overload
    def open(
        self,
        mode: str = "r",
        buffering: int = -1,
        encoding: str | None = None,
        errors: str | None = None,
        newline: str | None = None,
    ) -> _AsyncSandboxFileOpener[_AsyncSandboxTextFile]: ...

    def open(
        self,
        mode: str = "r",
        buffering: int = -1,
        encoding: str | None = None,
        errors: str | None = None,
        newline: str | None = None,
    ) -> _AsyncSandboxFileOpener[Any]:
        """
        Open the sandbox file and return an async file-like opener.

        Supports both ``async with path.open(...) as f:`` and
        ``f = await path.open(...)``. Writable modes buffer in memory and flush
        to the sandbox on ``await f.flush()`` or ``await f.close()`` (including
        exiting an ``async with`` block).
        """
        del buffering
        return _AsyncSandboxFileOpener(
            self,
            mode=mode,
            encoding=encoding,
            errors=errors,
            newline=newline,
        )

    async def iterdir(
        self, request_timeout: float | None = None
    ) -> AsyncIterator[AsyncSandboxPath]:
        """Yield path objects of the directory contents."""
        entries = await self._fs.list(
            self.as_posix(),
            depth=1,
            user=self._user,
            request_timeout=request_timeout,
        )
        for entry in entries:
            yield self._with_path(PurePosixPath(entry.path))

    async def glob(
        self, pattern: str, request_timeout: float | None = None
    ) -> AsyncIterator[AsyncSandboxPath]:
        """Iterate over this subtree and yield all existing files matching ``pattern``."""
        base = self._resolved_posix_path()
        if "**" in pattern:
            async for dirpath, dirnames, filenames in self.walk(
                request_timeout=request_timeout
            ):
                for name in (*dirnames, *filenames):
                    candidate = dirpath / name
                    rel = candidate._resolved_posix_path().relative_to(base).as_posix()
                    if match_glob_pattern(rel, pattern):
                        yield candidate
            return

        entries = await self._fs.list(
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

    async def rglob(
        self, pattern: str, request_timeout: float | None = None
    ) -> AsyncIterator[AsyncSandboxPath]:
        """Recursively yield all existing files matching ``pattern`` under this path."""
        recursive_pattern = pattern if pattern.startswith("**/") else f"**/{pattern}"
        async for match in self.glob(
            recursive_pattern, request_timeout=request_timeout
        ):
            yield match

    async def walk(
        self,
        top_down: bool = True,
        request_timeout: float | None = None,
    ) -> AsyncIterator[tuple[AsyncSandboxPath, list[str], list[str]]]:
        """Generate directory tree tuples ``(dirpath, dirnames, filenames)``."""
        dirnames: list[str] = []
        filenames: list[str] = []
        entries = await self._fs.list(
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
            async for item in subdir.walk(
                top_down=top_down, request_timeout=request_timeout
            ):
                yield item
        if not top_down:
            yield self, dirnames, filenames

    async def mkdir(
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
            and not await self.parent.exists(request_timeout=request_timeout)
        ):
            raise FileNotFoundException(
                f"Parent directory does not exist: {self.parent}"
            )
        created = await self._fs.make_dir(
            self.as_posix(), user=self._user, request_timeout=request_timeout
        )
        if not created and not exist_ok:
            raise FileExistsError(f"Directory already exists: {self}")

    async def touch(
        self,
        mode: int = 0o666,
        exist_ok: bool = True,
        request_timeout: float | None = None,
    ) -> None:
        """Create this file with the given access mode, if it doesn't exist."""
        del mode
        if await self.exists(request_timeout=request_timeout):
            if not exist_ok:
                raise FileExistsError(f"File already exists: {self}")
            return
        await self.write_bytes(b"", request_timeout=request_timeout)

    async def unlink(
        self,
        missing_ok: bool = False,
        request_timeout: float | None = None,
    ) -> None:
        """Remove this file or symbolic link."""
        try:
            info = await self.stat(request_timeout=request_timeout)
        except FileNotFoundException:
            if missing_ok:
                return
            raise
        if info.type == FileType.DIR:
            raise IsADirectoryError(f"Is a directory: {self}")
        await self._fs.remove(
            self.as_posix(), user=self._user, request_timeout=request_timeout
        )

    async def rmdir(self, request_timeout: float | None = None) -> None:
        """Remove this directory. The directory must be empty."""
        entries = await self._fs.list(
            self.as_posix(), depth=1, user=self._user, request_timeout=request_timeout
        )
        if entries:
            raise OSError(f"Directory not empty: {self}")
        await self._fs.remove(
            self.as_posix(), user=self._user, request_timeout=request_timeout
        )

    async def rename(
        self,
        target: str | PurePosixPath | _BaseSandboxPath[Any],
        request_timeout: float | None = None,
    ) -> AsyncSandboxPath:
        """Rename this file or directory to ``target`` and return the new path."""
        target_str = (
            target.as_posix()
            if isinstance(target, (_BaseSandboxPath, PurePosixPath))
            else target
        )
        await self._fs.rename(
            self.as_posix(),
            target_str,
            user=self._user,
            request_timeout=request_timeout,
        )
        return self._with_path(PurePosixPath(target_str))

    async def replace(
        self,
        target: str | PurePosixPath | _BaseSandboxPath[Any],
        request_timeout: float | None = None,
    ) -> AsyncSandboxPath:
        """Rename this file or directory to ``target``, overwriting if it exists."""
        return await self.rename(target, request_timeout=request_timeout)

    async def copy_from(
        self,
        local_path: str | Path,
        request_timeout: float | None = None,
    ) -> AsyncSandboxPath:
        """
        Copy a local file or directory tree recursively into this sandbox path.

        Symlinks are not followed.
        """
        is_file, rel_dirs, rel_files = collect_local_tree(local_path)
        if is_file:
            await self.write_bytes(rel_files[0][1], request_timeout=request_timeout)
            return self

        await self.mkdir(parents=True, exist_ok=True, request_timeout=request_timeout)
        for rel_dir in rel_dirs:
            await (self / rel_dir).mkdir(
                parents=True, exist_ok=True, request_timeout=request_timeout
            )
        entries = [
            AsyncWriteEntry(path=(self / rel_file).as_posix(), data=data)
            for rel_file, data in rel_files
        ]
        if entries:
            await self._fs.write_files(
                entries, user=self._user, request_timeout=request_timeout
            )
        return self

    async def copy_to(
        self,
        local_path: str | Path,
        request_timeout: float | None = None,
    ) -> Path:
        """
        Copy this sandbox file or directory tree recursively to ``local_path``.
        """
        dst = Path(local_path)
        if await self.is_file(request_timeout=request_timeout):
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(await self.read_bytes(request_timeout=request_timeout))
            return dst

        dst.mkdir(parents=True, exist_ok=True)
        stack: list[tuple[AsyncSandboxPath, Path]] = [(self, dst)]
        while stack:
            remote_dir, local_dir = stack.pop()
            local_dir.mkdir(parents=True, exist_ok=True)
            entries = await self._fs.list(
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
                        await child_remote.read_bytes(request_timeout=request_timeout)
                    )
                elif (
                    entry.type == FileType.SYMLINK and entry.symlink_target_type is None
                ):
                    # Older envd runtimes do not report symlink_target_type;
                    # attempt to read as a file and skip if it is a dir/dangling link.
                    try:
                        data = await child_remote.read_bytes(
                            request_timeout=request_timeout
                        )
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
