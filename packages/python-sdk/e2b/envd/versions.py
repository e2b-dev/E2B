import functools
import re

_RELEASE = re.compile(r"v?(\d+(?:\.\d+)*)([^+]*)(?:\+.*)?", re.ASCII)


@functools.total_ordering
class Version:
    """
    Dotted numeric version (`0.5.2`) of envd.

    Missing parts count as zero (`0.5` == `0.5.0`), and a suffix after the
    numbers (`0.5.2-rc.1`) sorts it before the release it precedes. Build
    metadata (`0.5.2+build.1`) is ignored.
    """

    def __init__(self, version: str):
        match = _RELEASE.fullmatch(version.strip())
        if match is None:
            raise ValueError(f"Invalid version: {version!r}")
        release = [int(part) for part in match.group(1).split(".")]
        while len(release) > 1 and release[-1] == 0:
            release.pop()
        prerelease = match.group(2)
        # Like semver, numeric pre-release identifiers sort numerically and
        # before alphanumeric ones (`rc.9` < `rc.10`, `1` < `alpha`)
        identifiers = tuple(
            (0, int(part), "") if part.isdigit() else (1, 0, part)
            for part in prerelease.lstrip("-").split(".")
        )
        self._version = version
        self._key = (tuple(release), not prerelease, identifiers if prerelease else ())

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, Version):
            return NotImplemented
        return self._key == other._key

    def __lt__(self, other: "Version") -> bool:
        if not isinstance(other, Version):
            return NotImplemented
        return self._key < other._key

    def __hash__(self) -> int:
        return hash(self._key)

    def __str__(self) -> str:
        return self._version

    def __repr__(self) -> str:
        return f"<Version({self._version!r})>"


ENVD_VERSION_RECURSIVE_WATCH = Version("0.1.4")
ENVD_DEBUG_FALLBACK = Version("99.99.99")
ENVD_COMMANDS_STDIN = Version("0.3.0")
ENVD_DEFAULT_USER = Version("0.4.0")
ENVD_ENVD_CLOSE = Version("0.5.2")
ENVD_OCTET_STREAM_UPLOAD = Version("0.5.7")
ENVD_FILE_METADATA = Version("0.6.2")
ENVD_VERSION_FS_EVENT_ENTRY_INFO = Version("0.6.3")
ENVD_VERSION_WATCH_NETWORK_MOUNTS = Version("0.6.4")
ENVD_COMMANDS_DESCENDANTS = Version("0.14.1")
