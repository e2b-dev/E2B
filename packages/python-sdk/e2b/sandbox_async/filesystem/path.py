from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path, PurePosixPath
from typing import TYPE_CHECKING, Any

from e2b.connection_config import Username
from e2b.exceptions import FileNotFoundException
from e2b.sandbox.filesystem.filesystem import AsyncWriteEntry, EntryInfo, FileType
from e2b.sandbox.filesystem.path import _BaseSandboxPath, match_glob_pattern

if TYPE_CHECKING:
    from e2b.sandbox_async.filesystem.filesystem import Filesystem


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
        base = self._path
        if "**" in pattern:
            async for dirpath, dirnames, filenames in self.walk(
                request_timeout=request_timeout
            ):
                for name in (*dirnames, *filenames):
                    candidate = dirpath / name
                    rel = candidate.relative_to(base).as_posix()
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
            entry_path = PurePosixPath(entry.path)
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
        subdirs: list[AsyncSandboxPath] = []
        for entry in entries:
            if entry.type == FileType.DIR:
                dirnames.append(entry.name)
                subdirs.append(self._with_path(PurePosixPath(entry.path)))
            else:
                filenames.append(entry.name)

        if top_down:
            yield self, dirnames, filenames
        for subdir in subdirs:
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
        if missing_ok and not await self.exists(request_timeout=request_timeout):
            return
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
        """
        src = Path(local_path)
        if not src.exists():
            raise FileNotFoundError(f"Local path does not exist: {src}")

        if src.is_file():
            await self.write_bytes(src.read_bytes(), request_timeout=request_timeout)
            return self

        await self.mkdir(parents=True, exist_ok=True, request_timeout=request_timeout)
        entries: list[AsyncWriteEntry] = []
        for item in src.rglob("*"):
            rel = item.relative_to(src).as_posix()
            remote = self / rel
            if item.is_dir():
                await remote.mkdir(
                    parents=True, exist_ok=True, request_timeout=request_timeout
                )
            elif item.is_file():
                entries.append(
                    AsyncWriteEntry(path=remote.as_posix(), data=item.read_bytes())
                )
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
        async for dirpath, _, filenames in self.walk(request_timeout=request_timeout):
            rel_dir = dirpath.relative_to(self._path)
            local_dir = dst / rel_dir
            local_dir.mkdir(parents=True, exist_ok=True)
            for fname in filenames:
                remote_file = dirpath / fname
                (local_dir / fname).write_bytes(
                    await remote_file.read_bytes(request_timeout=request_timeout)
                )
        return dst
