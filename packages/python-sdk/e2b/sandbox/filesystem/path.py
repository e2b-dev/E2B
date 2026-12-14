from pathlib import PurePosixPath
from typing import Any, Generic, Self, TypeVar, Union

from wcmatch import glob as wcglob

from e2b.connection_config import Username, default_username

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

    def __str__(self) -> str:
        return self._path.as_posix()

    def __repr__(self) -> str:
        return f"{type(self).__name__}({self._path.as_posix()!r})"

    def __eq__(self, other: object) -> bool:
        if isinstance(other, _BaseSandboxPath):
            return self._path == other._path and self._fs is other._fs
        if isinstance(other, PurePosixPath):
            return self._path == other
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
