import datetime
import os
from collections.abc import Sequence
from pathlib import Path, PurePosixPath
from typing import Literal, cast
from unittest.mock import MagicMock

import pytest
from packaging.version import Version

from e2b import AsyncSandboxPath, SandboxPath
from e2b.connection_config import ConnectionConfig, Username
from e2b.exceptions import (
    FileNotFoundException,
    InvalidArgumentException,
    SandboxException,
)
from e2b.sandbox.filesystem.filesystem import EntryInfo, FileType, WriteInfo
from e2b.sandbox_async.filesystem.filesystem import Filesystem as AsyncFilesystem
from e2b.sandbox_sync.filesystem.filesystem import Filesystem as SyncFilesystem


class FakeSyncFilesystem:
    """In-memory fake sync Filesystem implementing the methods SandboxPath uses."""

    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}
        self.dirs: set[str] = {"/", "/home", "/home/user"}
        self.symlinks: dict[str, str] = {}

    def _norm(self, path: str) -> str:
        if not path.startswith("/"):
            path = f"/home/user/{path}"
        parts: list[str] = []
        for p in path.split("/"):
            if not p or p == ".":
                continue
            if p == "..":
                if parts:
                    parts.pop()
            else:
                parts.append(p)
        return "/" + "/".join(parts)

    def read(
        self,
        path: str,
        format: Literal["text", "bytes"] = "text",
        user: Username | None = None,
        request_timeout: float | None = None,
        gzip: bool = False,
    ) -> str | bytearray:
        p = self._norm(path)
        if p in self.symlinks:
            p = self._norm(self.symlinks[p])
        if p not in self.files:
            raise FileNotFoundException(f"File not found: {path}")
        data = self.files[p]
        if format == "bytes":
            return bytearray(data)
        return data.decode("utf-8")

    def write(
        self,
        path: str,
        data: str | bytes,
        user: Username | None = None,
        request_timeout: float | None = None,
        gzip: bool = False,
        use_octet_stream: bool | None = None,
        metadata: dict[str, str] | None = None,
    ) -> WriteInfo:
        p = self._norm(path)
        parent = p.rsplit("/", 1)[0] or "/"
        self.make_dir(parent)
        raw = data.encode("utf-8") if isinstance(data, str) else bytes(data)
        self.files[p] = raw
        return WriteInfo(name=p.rsplit("/", 1)[-1], type=FileType.FILE, path=p)

    def write_files(
        self,
        files: Sequence,
        user: Username | None = None,
        request_timeout: float | None = None,
        gzip: bool = False,
        use_octet_stream: bool | None = None,
        metadata: dict[str, str] | None = None,
    ) -> list[WriteInfo]:
        out: list[WriteInfo] = []
        for entry in files:
            out.append(self.write(entry["path"], entry["data"], user=user))
        return out

    def exists(
        self,
        path: str,
        user: Username | None = None,
        request_timeout: float | None = None,
    ) -> bool:
        p = self._norm(path)
        return p in self.files or p in self.dirs or p in self.symlinks

    def get_info(
        self,
        path: str,
        user: Username | None = None,
        request_timeout: float | None = None,
    ) -> EntryInfo:
        p = self._norm(path)
        now = datetime.datetime.now(datetime.UTC)
        name = p.rsplit("/", 1)[-1] or "/"
        if p in self.symlinks:
            target = self.symlinks[p]
            target_norm = self._norm(target)
            target_type: Literal[FileType.FILE, FileType.DIR] | None = None
            if target_norm in self.dirs:
                target_type = FileType.DIR
            elif target_norm in self.files:
                target_type = FileType.FILE
            return EntryInfo(
                name=name,
                type=FileType.SYMLINK,
                path=p,
                size=0,
                mode=0o777,
                permissions="lrwxrwxrwx",
                owner="user",
                group="user",
                modified_time=now,
                symlink_target=target,
                symlink_target_type=target_type,
            )
        if p in self.dirs:
            return EntryInfo(
                name=name,
                type=FileType.DIR,
                path=p,
                size=4096,
                mode=0o755,
                permissions="drwxr-xr-x",
                owner="user",
                group="user",
                modified_time=now,
            )
        if p in self.files:
            return EntryInfo(
                name=name,
                type=FileType.FILE,
                path=p,
                size=len(self.files[p]),
                mode=0o644,
                permissions="-rw-r--r--",
                owner="user",
                group="user",
                modified_time=now,
            )
        raise FileNotFoundException(f"Path not found: {path}")

    def list(
        self,
        path: str,
        depth: int | None = 1,
        user: Username | None = None,
        request_timeout: float | None = None,
    ) -> list[EntryInfo]:
        p = self._norm(path)
        if p not in self.dirs:
            raise FileNotFoundException(f"Dir not found: {path}")
        prefix = "/" if p == "/" else f"{p}/"
        max_depth = depth or 1
        entries: list[EntryInfo] = []
        seen: set[str] = set()
        for candidate in sorted(
            list(self.dirs) + list(self.files) + list(self.symlinks)
        ):
            if candidate == p or not candidate.startswith(prefix):
                continue
            rel = candidate[len(prefix) :]
            if rel.count("/") + 1 <= max_depth and candidate not in seen:
                seen.add(candidate)
                entries.append(self.get_info(candidate))
        return entries

    def make_dir(
        self,
        path: str,
        user: Username | None = None,
        request_timeout: float | None = None,
    ) -> bool:
        p = self._norm(path)
        if p in self.dirs:
            return False
        cur = ""
        for part in p.strip("/").split("/"):
            if not part:
                continue
            cur = f"{cur}/{part}"
            self.dirs.add(cur)
        return True

    def remove(
        self,
        path: str,
        user: Username | None = None,
        request_timeout: float | None = None,
    ) -> None:
        p = self._norm(path)
        if p in self.files:
            del self.files[p]
            return
        if p in self.symlinks:
            del self.symlinks[p]
            return
        if p in self.dirs:
            prefix = f"{p}/"
            self.dirs = {d for d in self.dirs if d != p and not d.startswith(prefix)}
            self.files = {
                k: v for k, v in self.files.items() if not k.startswith(prefix)
            }
            self.symlinks = {
                k: v for k, v in self.symlinks.items() if not k.startswith(prefix)
            }
            return
        raise FileNotFoundException(f"Path not found: {path}")

    def rename(
        self,
        old_path: str,
        new_path: str,
        user: Username | None = None,
        request_timeout: float | None = None,
    ) -> EntryInfo:
        src = self._norm(old_path)
        dst = self._norm(new_path)
        if src in self.files:
            self.files[dst] = self.files.pop(src)
            return self.get_info(dst)
        if src in self.dirs:
            self.dirs.remove(src)
            self.dirs.add(dst)
            return self.get_info(dst)
        raise FileNotFoundException(f"Path not found: {old_path}")


class FakeAsyncFilesystem:
    """Async wrapper over FakeSyncFilesystem for testing AsyncSandboxPath."""

    def __init__(self) -> None:
        self._sync = FakeSyncFilesystem()

    async def read(
        self, path: str, format: Literal["text", "bytes"] = "text", **kwargs
    ):
        return self._sync.read(path, format=format, **kwargs)

    async def write(self, path: str, data: str | bytes, **kwargs):
        return self._sync.write(path, data, **kwargs)

    async def write_files(self, files: Sequence, **kwargs):
        return self._sync.write_files(files, **kwargs)

    async def exists(self, path: str, **kwargs) -> bool:
        return self._sync.exists(path, **kwargs)

    async def get_info(self, path: str, **kwargs) -> EntryInfo:
        return self._sync.get_info(path, **kwargs)

    async def list(self, path: str, depth: int | None = 1, **kwargs) -> list[EntryInfo]:
        return self._sync.list(path, depth=depth, **kwargs)

    async def make_dir(self, path: str, **kwargs) -> bool:
        return self._sync.make_dir(path, **kwargs)

    async def remove(self, path: str, **kwargs) -> None:
        return self._sync.remove(path, **kwargs)

    async def rename(self, old_path: str, new_path: str, **kwargs) -> EntryInfo:
        return self._sync.rename(old_path, new_path, **kwargs)


def test_filesystem_path_factories():
    config = ConnectionConfig(api_key="e2b_" + "0" * 40)
    sync_fs = SyncFilesystem("http://localhost", Version("0.6.2"), config, MagicMock())
    assert str(sync_fs.root_path()) == "/"
    assert str(sync_fs.user_path()) == "/home/user"
    assert str(sync_fs.user_path(user="root")) == "/root"
    assert str(sync_fs.user_path(user="alice")) == "/home/alice"
    assert str(sync_fs.path("/tmp/foo")) == "/tmp/foo"

    async_fs = AsyncFilesystem(
        "http://localhost", Version("0.6.2"), config, MagicMock()
    )
    assert isinstance(async_fs.root_path(), AsyncSandboxPath)
    assert str(async_fs.root_path()) == "/"
    assert str(async_fs.user_path()) == "/home/user"
    assert str(async_fs.user_path(user="root")) == "/root"


def test_pure_path_operations():
    fs = cast(SyncFilesystem, FakeSyncFilesystem())
    p = SandboxPath("/home/user/project/src/main.py", fs)

    assert p.name == "main.py"
    assert p.stem == "main"
    assert p.suffix == ".py"
    assert p.suffixes == [".py"]
    assert p.anchor == "/"
    assert p.root == "/"
    assert p.drive == ""
    assert p.parts == ("/", "home", "user", "project", "src", "main.py")
    assert p.is_absolute()
    assert str(p.parent) == "/home/user/project/src"
    assert [str(par) for par in p.parents][:2] == [
        "/home/user/project/src",
        "/home/user/project",
    ]

    joined = SandboxPath("/home/user", fs) / "dir" / "file.txt"
    assert isinstance(joined, SandboxPath)
    assert str(joined) == "/home/user/dir/file.txt"
    assert str(joined.with_name("other.md")) == "/home/user/dir/other.md"
    assert str(joined.with_stem("renamed")) == "/home/user/dir/renamed.txt"
    assert str(joined.with_suffix(".json")) == "/home/user/dir/file.json"
    assert str(joined.relative_to("/home/user")) == "dir/file.txt"
    assert joined.is_relative_to("/home/user")
    assert joined.match("*.txt")
    assert joined.as_posix() == "/home/user/dir/file.txt"

    assert SandboxPath("/a/b", fs) == SandboxPath("/a/b", fs)
    assert hash(SandboxPath("/a/b", fs)) == hash(SandboxPath("/a/b", fs))
    assert SandboxPath("/a/b", fs) < SandboxPath("/a/c", fs)
    # Cross-type equality is rejected so hashes remain consistent with equality.
    assert SandboxPath("/a/b", fs) != PurePosixPath("/a/b")
    assert PurePosixPath("/a/b") not in {SandboxPath("/a/b", fs)}


def test_sync_sandbox_path_io_and_management(tmp_path: Path):
    fs = FakeSyncFilesystem()
    sync_fs = cast(SyncFilesystem, fs)
    user_dir = SandboxPath("/home/user", sync_fs)

    # write_text / read_text
    example = user_dir / "example.txt"
    assert not example.exists()
    written = example.write_text("hello sandbox")
    assert written == len("hello sandbox")
    assert example.exists()
    assert example.is_file()
    assert not example.is_dir()
    assert example.read_text() == "hello sandbox"

    # write_bytes / read_bytes
    bin_file = user_dir / "data.bin"
    bin_file.write_bytes(b"\x00\x01\x02")
    assert bin_file.read_bytes() == b"\x00\x01\x02"

    # open context manager (read and write)
    with (user_dir / "streamed.txt").open("w", encoding="utf-8") as f:
        f.write("line1\nline2")
    with (user_dir / "streamed.txt").open("r", encoding="utf-8") as f:
        assert f.read() == "line1\nline2"

    # mkdir & iterdir & glob
    sub = user_dir / "sub" / "nested"
    sub.mkdir(parents=True, exist_ok=True)
    assert sub.is_dir()
    (sub / "a.py").write_text("print(1)")
    (sub / "b.txt").write_text("text")

    top_names = sorted(p.name for p in user_dir.iterdir())
    assert "example.txt" in top_names
    assert "sub" in top_names

    assert [p.name for p in user_dir.rglob("*.py")] == ["a.py"]
    assert [p.name for p in sub.glob("*.txt")] == ["b.txt"]

    # rename / replace / unlink / rmdir
    renamed = example.rename(user_dir / "moved.txt")
    assert renamed.read_text() == "hello sandbox"
    assert not example.exists()
    renamed.unlink()
    assert not renamed.exists()
    renamed.unlink(missing_ok=True)

    empty_dir = user_dir / "empty"
    empty_dir.mkdir()
    empty_dir.rmdir()
    assert not empty_dir.exists()

    # touch
    touched = user_dir / "touched.txt"
    touched.touch()
    assert touched.exists()
    assert touched.read_bytes() == b""

    # symlink & stat & readlink
    fs.symlinks["/home/user/link.txt"] = "/home/user/streamed.txt"
    link_path = user_dir / "link.txt"
    assert link_path.is_symlink()
    assert link_path.is_file()
    assert str(link_path.readlink()) == "/home/user/streamed.txt"
    assert link_path.stat().type == FileType.SYMLINK

    # copy_from & copy_to
    local_src = tmp_path / "upload_src"
    (local_src / "inner").mkdir(parents=True)
    (local_src / "root.txt").write_text("root", encoding="utf-8")
    (local_src / "inner" / "leaf.txt").write_text("leaf", encoding="utf-8")

    remote_dest = user_dir / "uploaded"
    remote_dest.copy_from(local_src)
    assert (remote_dest / "root.txt").read_text() == "root"
    assert (remote_dest / "inner" / "leaf.txt").read_text() == "leaf"

    local_dst = tmp_path / "download_dst"
    remote_dest.copy_to(local_dst)
    assert (local_dst / "root.txt").read_text(encoding="utf-8") == "root"
    assert (local_dst / "inner" / "leaf.txt").read_text(encoding="utf-8") == "leaf"

    # open newline translation happens only once
    crlf_path = user_dir / "crlf.txt"
    with crlf_path.open("w", encoding="utf-8", newline="\r\n") as f:
        f.write("one\n")
    assert crlf_path.read_bytes() == b"one\r\n"

    # unlink rejects directories but allows symlinks to directories
    with pytest.raises(IsADirectoryError):
        remote_dest.unlink()
    assert remote_dest.exists()
    fs.symlinks["/home/user/dir_link"] = "/home/user/uploaded"
    dir_link = user_dir / "dir_link"
    dir_link.unlink()
    assert not dir_link.exists()
    assert remote_dest.exists()

    # relative paths work with glob, rglob, and copy_to
    rel_proj = SandboxPath("relproj", sync_fs)
    rel_proj.mkdir(parents=True)
    (rel_proj / "main.py").write_text("x = 1")
    (rel_proj / "notes.txt").write_text("hi")
    assert [p.name for p in rel_proj.glob("*.txt")] == ["notes.txt"]
    assert [p.name for p in rel_proj.rglob("*.py")] == ["main.py"]
    rel_dst = tmp_path / "rel_download"
    rel_proj.copy_to(rel_dst)
    assert (rel_dst / "notes.txt").read_text(encoding="utf-8") == "hi"

    # walk respects in-place dirnames pruning
    walk_root = user_dir / "walk_root"
    (walk_root / "keep").mkdir(parents=True)
    (walk_root / "skip").mkdir(parents=True)
    (walk_root / "keep" / "a.txt").write_text("a")
    (walk_root / "skip" / "b.txt").write_text("b")
    visited_dirs: list[str] = []
    for dirpath, dirnames, _ in walk_root.walk():
        visited_dirs.append(dirpath.name)
        if "skip" in dirnames:
            dirnames.remove("skip")
    assert visited_dirs == ["walk_root", "keep"]

    # copy_from skips symlinks (files and dirs) and rejects symlink root
    outside_secret = tmp_path / "secret.txt"
    outside_secret.write_text("TOP_SECRET", encoding="utf-8")
    outside_dir = tmp_path / "outside_dir"
    outside_dir.mkdir()
    (outside_dir / "secret2.txt").write_text("SECRET_2", encoding="utf-8")

    sym_src = tmp_path / "sym_src"
    sym_src.mkdir()
    (sym_src / "safe.txt").write_text("safe", encoding="utf-8")
    (sym_src / "leak.txt").symlink_to(outside_secret)
    (sym_src / "leak_dir").symlink_to(outside_dir)

    sym_remote = user_dir / "sym_uploaded"
    sym_remote.copy_from(sym_src)
    assert (sym_remote / "safe.txt").read_text() == "safe"
    assert not (sym_remote / "leak.txt").exists()
    assert not (sym_remote / "leak_dir").exists()
    with pytest.raises(InvalidArgumentException):
        (user_dir / "bad_sym").copy_from(sym_src / "leak.txt")


async def test_async_sandbox_path_io(tmp_path: Path):
    fake = FakeAsyncFilesystem()
    fs = cast(AsyncFilesystem, fake)
    user_dir = AsyncSandboxPath("/home/user", fs)

    example = user_dir / "async_example.txt"
    assert not await example.exists()
    await example.write_text("hello async")
    assert await example.exists()
    assert await example.is_file()
    assert await example.read_text() == "hello async"

    # async open (async with and await, plus single newline translation)
    async_streamed = user_dir / "async_streamed.txt"
    async with async_streamed.open("w", encoding="utf-8", newline="\r\n") as f:
        await f.write("one\n")
    assert await async_streamed.read_bytes() == b"one\r\n"
    f_read = await async_streamed.open("r", encoding="utf-8", newline="")
    assert await f_read.read() == "one\r\n"
    await f_read.close()

    sub = user_dir / "async_sub"
    await sub.mkdir(parents=True, exist_ok=True)
    await (sub / "f.py").write_bytes(b"abc")

    children = [p.name async for p in sub.iterdir()]
    assert children == ["f.py"]

    globbed = [p.name async for p in user_dir.rglob("*.py")]
    assert globbed == ["f.py"]

    # async unlink rejects dirs, allows symlinks to dirs
    with pytest.raises(IsADirectoryError):
        await sub.unlink()
    assert await sub.exists()
    fake._sync.symlinks["/home/user/async_dir_link"] = "/home/user/async_sub"
    async_link = user_dir / "async_dir_link"
    await async_link.unlink()
    assert not await async_link.exists()
    assert await sub.exists()

    # async relative glob & copy_to
    rel_async = AsyncSandboxPath("rel_async", fs)
    await rel_async.mkdir(parents=True)
    await (rel_async / "a.txt").write_text("hi")
    assert [p.name async for p in rel_async.glob("*.txt")] == ["a.txt"]

    # async walk pruning
    walk_root = user_dir / "async_walk"
    await (walk_root / "keep").mkdir(parents=True)
    await (walk_root / "skip").mkdir(parents=True)
    visited: list[str] = []
    async for dirpath, dirnames, _ in walk_root.walk():
        visited.append(dirpath.name)
        if "skip" in dirnames:
            dirnames.remove("skip")
    assert visited == ["async_walk", "keep"]

    local_src = tmp_path / "async_up"
    local_src.mkdir()
    (local_src / "one.txt").write_text("1", encoding="utf-8")
    outside = tmp_path / "async_secret.txt"
    outside.write_text("SECRET", encoding="utf-8")
    (local_src / "leak.txt").symlink_to(outside)

    remote_dir = user_dir / "async_uploaded"
    await remote_dir.copy_from(local_src)
    assert await (remote_dir / "one.txt").read_text() == "1"
    assert not await (remote_dir / "leak.txt").exists()

    local_dst = tmp_path / "async_down"
    await remote_dir.copy_to(local_dst)
    assert (local_dst / "one.txt").read_text(encoding="utf-8") == "1"


def test_open_mode_validation_and_exclusive_create(tmp_path: Path):
    fs = FakeSyncFilesystem()
    sync_fs = cast(SyncFilesystem, fs)
    user_dir = SandboxPath("/home/user", sync_fs)

    # Invalid modes must raise ValueError without truncating existing files
    existing = user_dir / "keep.txt"
    existing.write_text("important")
    for bad_mode in ("rw", "ww", "rbwt", "", "z"):
        with pytest.raises(ValueError):
            existing.open(bad_mode)
    assert existing.read_text() == "important"

    # Second exclusive open must fail even while first handle is still open
    excl = user_dir / "exclusive.txt"
    with excl.open("x") as f1:
        f1.write("first")
        with pytest.raises(FileExistsError):
            excl.open("x")
    assert excl.read_text() == "first"

    # Named pipe (FIFO) in upload tree is skipped without hanging
    fifo_dir = tmp_path / "fifo_src"
    fifo_dir.mkdir()
    (fifo_dir / "regular.txt").write_text("ok", encoding="utf-8")
    os.mkfifo(fifo_dir / "pipe.fifo")
    remote_fifo = user_dir / "fifo_out"
    remote_fifo.copy_from(fifo_dir)
    assert (remote_fifo / "regular.txt").read_text() == "ok"
    assert not (remote_fifo / "pipe.fifo").exists()
    with pytest.raises(InvalidArgumentException):
        (user_dir / "bad_fifo").copy_from(fifo_dir / "pipe.fifo")

    # Directory symlink inside copy_to source tree is skipped instead of failing
    (remote_fifo / "subdir").mkdir()
    (remote_fifo / "subdir" / "inner.txt").write_text("inner")
    fs.symlinks["/home/user/fifo_out/dir_link"] = "/home/user/fifo_out/subdir"
    dl_dir = tmp_path / "fifo_dl"
    remote_fifo.copy_to(dl_dir)
    assert (dl_dir / "regular.txt").read_text(encoding="utf-8") == "ok"
    assert (dl_dir / "subdir" / "inner.txt").read_text(encoding="utf-8") == "inner"
    assert not (dl_dir / "dir_link").exists()


async def test_async_open_mode_validation_exclusive_and_symlinks(tmp_path: Path):
    fake = FakeAsyncFilesystem()
    fs = cast(AsyncFilesystem, fake)
    user_dir = AsyncSandboxPath("/home/user", fs)

    existing = user_dir / "keep.txt"
    await existing.write_text("important")
    for bad_mode in ("rw", "ww", "rbwt", "", "z"):
        with pytest.raises(ValueError):
            async with existing.open(bad_mode):
                pass
    assert await existing.read_text() == "important"

    excl = user_dir / "exclusive.txt"
    async with excl.open("x") as f1:
        await f1.write("first")
        with pytest.raises(FileExistsError):
            async with excl.open("x"):
                pass
    assert await excl.read_text() == "first"

    # Directory symlink inside async copy_to source tree is skipped
    dl_src = user_dir / "dl_src"
    await (dl_src / "sub").mkdir(parents=True)
    await (dl_src / "sub" / "file.txt").write_text("data")
    fake._sync.symlinks["/home/user/dl_src/dir_link"] = "/home/user/dl_src/sub"
    dl_dst = tmp_path / "async_dl_dst"
    await dl_src.copy_to(dl_dst)
    assert (dl_dst / "sub" / "file.txt").read_text(encoding="utf-8") == "data"
    assert not (dl_dst / "dir_link").exists()


def test_copy_from_propagates_lstat_permission_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    fs = FakeSyncFilesystem()
    sync_fs = cast(SyncFilesystem, fs)
    user_dir = SandboxPath("/home/user", sync_fs)

    src_dir = tmp_path / "perm_src"
    src_dir.mkdir()
    secret = src_dir / "unreadable.txt"
    secret.write_text("data", encoding="utf-8")

    orig_lstat = Path.lstat

    def fake_lstat(self: Path):
        if self.name == "unreadable.txt":
            raise PermissionError("Permission denied")
        return orig_lstat(self)

    monkeypatch.setattr(Path, "lstat", fake_lstat)
    with pytest.raises(PermissionError):
        (user_dir / "perm_out").copy_from(src_dir)


async def test_copy_to_downloads_file_symlinks_when_target_type_is_none(tmp_path: Path):
    fake = FakeSyncFilesystem()
    sync_fs = cast(SyncFilesystem, fake)
    user_dir = SandboxPath("/home/user", sync_fs)

    src = user_dir / "legacy_src"
    (src / "sub").mkdir(parents=True)
    (src / "target.txt").write_text("linked_content")
    fake.symlinks["/home/user/legacy_src/file_link"] = (
        "/home/user/legacy_src/target.txt"
    )
    fake.symlinks["/home/user/legacy_src/dir_link"] = "/home/user/legacy_src/sub"

    # Simulate older envd that omits symlink_target_type
    orig_get_info = fake.get_info

    def legacy_get_info(
        path: str,
        user: Username | None = None,
        request_timeout: float | None = None,
    ) -> EntryInfo:
        info = orig_get_info(path, user=user, request_timeout=request_timeout)
        info.symlink_target_type = None
        return info

    fake.get_info = legacy_get_info

    sync_dst = tmp_path / "legacy_sync_dl"
    src.copy_to(sync_dst)
    assert (sync_dst / "target.txt").read_text(encoding="utf-8") == "linked_content"
    assert (sync_dst / "file_link").read_text(encoding="utf-8") == "linked_content"
    assert not (sync_dst / "dir_link").exists()

    async_fake = FakeAsyncFilesystem()
    async_fake._sync = fake
    async_src = AsyncSandboxPath(
        "/home/user/legacy_src", cast(AsyncFilesystem, async_fake)
    )
    async_dst = tmp_path / "legacy_async_dl"
    await async_src.copy_to(async_dst)
    assert (async_dst / "file_link").read_text(encoding="utf-8") == "linked_content"
    assert not (async_dst / "dir_link").exists()

    fake.symlinks["/home/user/legacy_src/loop_link"] = "/home/user/legacy_src/loop_link"
    fake.symlinks["/home/user/legacy_src/notdir_link"] = (
        "/home/user/legacy_src/target.txt/child"
    )
    orig_read = fake.read

    def read_with_symlink_errors(
        path: str,
        format: Literal["text", "bytes"] = "text",
        user: Username | None = None,
        request_timeout: float | None = None,
        gzip: bool = False,
    ) -> str | bytearray:
        if path == "/home/user/legacy_src/loop_link":
            raise SandboxException(
                "error opening file: too many levels of symbolic links",
                status_code=500,
            )
        if path == "/home/user/legacy_src/notdir_link":
            raise SandboxException(
                "error opening file: not a directory",
                status_code=500,
            )
        if path == "/home/user/legacy_src/perm_link":
            raise SandboxException(
                "error opening file '/home/user/not a directory/perm_link': permission denied",
                status_code=500,
            )
        return orig_read(
            path,
            format=format,
            user=user,
            request_timeout=request_timeout,
            gzip=gzip,
        )

    fake.read = read_with_symlink_errors

    # Broken symlinks (ELOOP / ENOTDIR HTTP 500) are skipped without aborting
    broken_sync_dst = tmp_path / "broken_sync_dl"
    src.copy_to(broken_sync_dst)
    assert (broken_sync_dst / "file_link").read_text(
        encoding="utf-8"
    ) == "linked_content"
    assert not (broken_sync_dst / "loop_link").exists()
    assert not (broken_sync_dst / "notdir_link").exists()

    broken_async_dst = tmp_path / "broken_async_dl"
    await async_src.copy_to(broken_async_dst)
    assert (broken_async_dst / "file_link").read_text(
        encoding="utf-8"
    ) == "linked_content"
    assert not (broken_async_dst / "loop_link").exists()
    assert not (broken_async_dst / "notdir_link").exists()

    # HTTP 500 permission errors on symlinks without target type must propagate
    fake.symlinks["/home/user/legacy_src/perm_link"] = "/root/secret.txt"
    with pytest.raises(SandboxException, match="permission denied"):
        src.copy_to(tmp_path / "perm_sync_dl")
    with pytest.raises(SandboxException, match="permission denied"):
        await async_src.copy_to(tmp_path / "perm_async_dl")
