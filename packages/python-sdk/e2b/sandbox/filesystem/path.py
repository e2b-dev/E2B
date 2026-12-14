import os
import posixpath
import stat
from pathlib import Path, PurePosixPath
from typing import Any, Generic, Self, TypeVar, Union

from wcmatch import glob as wcglob

from e2b.connection_config import Username, default_username
from e2b.exceptions import (
    FileNotFoundException,
    InvalidArgumentException,
    SandboxException,
)

_FS = TypeVar("_FS")


def resolve_user_home(user: Username | None = None) -> str:
    """Return the sandbox home directory for ``user`` (defaults to ``/home/user``)."""
    effective_user = user or default_username
    if effective_user == "root":
        return "/root"
    return f"/home/{effective_user}"


def match_glob_pattern(rel_path: str, pattern: str) -> bool:
    """Match a POSIX relative path against a glob pattern (supporting ``**``)."""
    return wcglob.globmatch(
        rel_path,
        pattern,
        flags=wcglob.GLOBSTAR | wcglob.DOTGLOB,
    )


_BROKEN_SYMLINK_MARKERS = (
    "too many levels of symbolic links",
    "not a directory",
    "no such file or directory",
    "is a directory",
)


def is_broken_symlink_error(err: Exception) -> bool:
    """
    Return ``True`` if ``err`` indicates a dangling, looping, or non-file
    symlink target (including HTTP 500 ``ELOOP`` / ``ENOTDIR`` from ``envd``),
    while returning ``False`` for permission or connectivity errors.
    """
    if isinstance(err, (FileNotFoundException, InvalidArgumentException)):
        return True
    if isinstance(err, SandboxException):
        msg = str(err).lower().strip()
        # envd wraps OS errors as "<context> '<path>': <errno>"; inspect only
        # the trailing error reason so path segments never match a marker.
        reason = msg.rsplit(": ", 1)[-1].strip()
        return reason in _BROKEN_SYMLINK_MARKERS
    return False


def parse_open_mode(mode: str) -> tuple[bool, bool, bool, bool, bool]:
    """
    Validate and parse a Python file ``mode`` string.

    Returns ``(is_binary, is_create, is_append, is_write, is_plus)`` or raises
    ``ValueError`` for invalid modes (such as ``"rw"``).
    """
    if not mode or any(ch not in "rwaxbt+" for ch in mode):
        raise ValueError(f"invalid mode: {mode!r}")
    if len(set(mode)) != len(mode):
        raise ValueError(f"invalid mode: {mode!r}")
    if "b" in mode and "t" in mode:
        raise ValueError("can't have text and binary mode at once")
    action_chars = [ch for ch in mode if ch in "rwax"]
    if len(action_chars) != 1:
        raise ValueError("must have exactly one of create/read/write/append mode")
    return (
        "b" in mode,
        "x" in mode,
        "a" in mode,
        "w" in mode,
        "+" in mode,
    )


def collect_local_tree(
    local_path: str | Path,
) -> tuple[bool, list[str], list[tuple[str, bytes]]]:
    """
    Collect directories and regular files under ``local_path`` without
    following symlinks or reading special files (e.g. named pipes/FIFOs).

    Returns ``(is_file, rel_dirs, rel_files)`` where ``rel_files`` is a list
    of ``(relative_posix_path, bytes)`` pairs. Symlinks and non-regular files
    are skipped (or rejected if ``local_path`` itself is one).
    """
    src = Path(local_path)
    try:
        src_stat = src.lstat()
    except FileNotFoundError:
        raise FileNotFoundError(f"Local path does not exist: {src}") from None

    if stat.S_ISLNK(src_stat.st_mode):
        raise InvalidArgumentException(f"Refusing to copy symlink: {src}")
    if stat.S_ISREG(src_stat.st_mode):
        return True, [], [("", src.read_bytes())]
    if not stat.S_ISDIR(src_stat.st_mode):
        raise InvalidArgumentException(f"Refusing to copy non-regular file: {src}")

    src_resolved = src.resolve()
    rel_dirs: list[str] = []
    rel_files: list[tuple[str, bytes]] = []

    for root, dirnames, filenames in os.walk(src, followlinks=False):
        root_path = Path(root)
        # Prune symlinked directories so os.walk never descends into them,
        # and skip any symlinked entries.
        kept_dirs: list[str] = []
        for dname in dirnames:
            dpath = root_path / dname
            if dpath.is_symlink():
                continue
            if not dpath.resolve().is_relative_to(src_resolved):
                continue
            kept_dirs.append(dname)
            rel_dirs.append(dpath.relative_to(src).as_posix())
        dirnames[:] = kept_dirs

        for fname in filenames:
            fpath = root_path / fname
            fstat = fpath.lstat()
            if not stat.S_ISREG(fstat.st_mode):
                continue
            if not fpath.resolve().is_relative_to(src_resolved):
                continue
            rel_files.append((fpath.relative_to(src).as_posix(), fpath.read_bytes()))

    return False, rel_dirs, rel_files


def _coerce_path_part(
    part: Union[str, PurePosixPath, "_BaseSandboxPath[Any]"],
) -> str | PurePosixPath:
    if isinstance(part, _BaseSandboxPath):
        return part._path
    return part


class _BaseSandboxPath(Generic[_FS]):
    """
    Shared pure-POSIX path behavior for :class:`SandboxPath` and
    :class:`AsyncSandboxPath`.

    Wraps :class:`pathlib.PurePosixPath` so path manipulation works identically
    across Python versions and client operating systems.
    """

    def __init__(
        self,
        path: Union[str, PurePosixPath, "_BaseSandboxPath[_FS]"],
        filesystem: _FS,
        user: Username | None = None,
    ) -> None:
        self._path: PurePosixPath = (
            path._path if isinstance(path, _BaseSandboxPath) else PurePosixPath(path)
        )
        self._fs: _FS = filesystem
        self._user: Username | None = user

    def _with_path(self, new_path: PurePosixPath) -> Self:
        return type(self)(new_path, self._fs, user=self._user)

    @property
    def name(self) -> str:
        """The final path component, if any."""
        return self._path.name

    @property
    def suffix(self) -> str:
        """The final component's last suffix, if any (including leading dot)."""
        return self._path.suffix

    @property
    def suffixes(self) -> list[str]:
        """A list of the final component's suffixes, if any."""
        return self._path.suffixes

    @property
    def stem(self) -> str:
        """The final path component, minus its last suffix."""
        return self._path.stem

    @property
    def parts(self) -> tuple[str, ...]:
        """Tuple giving access to the path's components."""
        return self._path.parts

    @property
    def anchor(self) -> str:
        """The concatenation of the drive and root, or ``''``."""
        return self._path.anchor

    @property
    def drive(self) -> str:
        """Always ``''`` for POSIX sandbox paths."""
        return self._path.drive

    @property
    def root(self) -> str:
        """``'/'`` for absolute sandbox paths, or ``''``."""
        return self._path.root

    @property
    def parent(self) -> Self:
        """The logical parent of the path."""
        return self._with_path(self._path.parent)

    @property
    def parents(self) -> tuple[Self, ...]:
        """A sequence of this path's logical ancestors."""
        return tuple(self._with_path(p) for p in self._path.parents)

    def as_posix(self) -> str:
        """Return the string representation of the path with forward slashes."""
        return self._path.as_posix()

    def is_absolute(self) -> bool:
        """Return ``True`` if the path is absolute."""
        return self._path.is_absolute()

    def joinpath(
        self, *other: Union[str, PurePosixPath, "_BaseSandboxPath[Any]"]
    ) -> Self:
        """Combine this path with one or several arguments."""
        coerced = [_coerce_path_part(part) for part in other]
        return self._with_path(self._path.joinpath(*coerced))

    def __truediv__(
        self, other: Union[str, PurePosixPath, "_BaseSandboxPath[Any]"]
    ) -> Self:
        return self.joinpath(other)

    def __rtruediv__(self, other: str | PurePosixPath) -> Self:
        return self._with_path(PurePosixPath(other) / self._path)

    def with_name(self, name: str) -> Self:
        """Return a new path with the :attr:`name` changed."""
        return self._with_path(self._path.with_name(name))

    def with_stem(self, stem: str) -> Self:
        """Return a new path with the :attr:`stem` changed."""
        return self._with_path(self._path.with_stem(stem))

    def with_suffix(self, suffix: str) -> Self:
        """Return a new path with the :attr:`suffix` changed."""
        return self._with_path(self._path.with_suffix(suffix))

    def relative_to(
        self, other: Union[str, PurePosixPath, "_BaseSandboxPath[Any]"]
    ) -> PurePosixPath:
        """Compute a version of this path relative to the path represented by ``other``."""
        return self._path.relative_to(_coerce_path_part(other))

    def is_relative_to(
        self, other: Union[str, PurePosixPath, "_BaseSandboxPath[Any]"]
    ) -> bool:
        """Return ``True`` if this path is relative to ``other``."""
        return self._path.is_relative_to(_coerce_path_part(other))

    def match(self, path_pattern: str) -> bool:
        """Return ``True`` if this path matches the given glob-style pattern."""
        return self._path.match(path_pattern)

    def _resolved_posix_path(self) -> PurePosixPath:
        """
        Return the normalized absolute POSIX path in sandbox coordinates.

        Relative paths are anchored at :func:`resolve_user_home(self._user)`.
        """
        if self._path.is_absolute():
            return PurePosixPath(posixpath.normpath(self._path.as_posix()))
        home = resolve_user_home(self._user)
        return PurePosixPath(posixpath.normpath(f"{home}/{self._path.as_posix()}"))

    def __str__(self) -> str:
        return self._path.as_posix()

    def __repr__(self) -> str:
        return f"{type(self).__name__}({self._path.as_posix()!r})"

    def __eq__(self, other: object) -> bool:
        if isinstance(other, _BaseSandboxPath):
            return self._path == other._path and self._fs is other._fs
        return NotImplemented

    def __hash__(self) -> int:
        return hash((self._path, id(self._fs)))

    def __lt__(self, other: object) -> bool:
        if isinstance(other, _BaseSandboxPath):
            return self._path < other._path
        return NotImplemented

    def __le__(self, other: object) -> bool:
        if isinstance(other, _BaseSandboxPath):
            return self._path <= other._path
        return NotImplemented

    def __gt__(self, other: object) -> bool:
        if isinstance(other, _BaseSandboxPath):
            return self._path > other._path
        return NotImplemented

    def __ge__(self, other: object) -> bool:
        if isinstance(other, _BaseSandboxPath):
            return self._path >= other._path
        return NotImplemented
