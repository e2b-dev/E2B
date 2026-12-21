import hashlib
import os
import posixpath
import tarfile
import tempfile
import json
import stat
import re
import inspect
from types import TracebackType, FrameType
from typing import IO, List, Optional, Union

from e2b.api.client.models import Error
from e2b.exceptions import InvalidArgumentException, TemplateException
from e2b.template.consts import BASE_STEP_NAME, FINALIZE_STEP_NAME
from e2b_dockerfile_utils import PatternMatcher


def make_traceback(caller_frame: Optional[FrameType]) -> Optional[TracebackType]:
    """
    Create a TracebackType from a caller frame for error reporting.

    :param caller_frame: The caller's frame object, or None
    :return: A TracebackType object for use with exception.with_traceback(), or None
    """
    if caller_frame is None:
        return None
    return TracebackType(
        tb_next=None,
        tb_frame=caller_frame,
        tb_lasti=caller_frame.f_lasti,
        tb_lineno=caller_frame.f_lineno,
    )


def validate_relative_path(
    src: str,
    stack_trace: Optional[TracebackType],
) -> None:
    """
    Validate that a source path for copy operations is a relative path that stays
    within the context directory. This prevents path traversal attacks and ensures
    files are copied from within the expected directory.

    :param src: The source path to validate
    :param stack_trace: Optional stack trace for error reporting

    :raises TemplateException: If the path is absolute or escapes the context directory

    Invalid paths:
    - Absolute paths: /absolute/path, C:\\Windows\\path
    - Parent directory escapes: ../foo, foo/../../bar, ./foo/../../../bar

    Valid paths:
    - Simple relative: foo, foo/bar
    - Current directory prefix: ./foo, ./foo/bar
    - Internal parent refs that don't escape: foo/../bar (stays within context)
    """
    # Check for absolute paths using Python's cross-platform implementation.
    # A drive-relative path like `C:foo` isn't absolute but can still leave
    # the context, so any drive or UNC prefix is rejected too. Python 3.13
    # also stopped treating single-separator rooted paths ("/foo", "\foo") as
    # absolute in ntpath.isabs; they are rooted at the current drive and must
    # still be rejected on Windows.
    if (
        os.path.isabs(src)
        or os.path.splitdrive(src)[0]
        or (os.name == "nt" and src.startswith(("/", "\\")))
    ):
        raise TemplateException(
            f'Invalid source path "{src}": absolute paths are not allowed. '
            "Use a relative path within the context directory."
        ).with_traceback(stack_trace)

    # Normalize the path and check if it escapes the context directory
    normalized = os.path.normpath(src)

    # After normalization, a path that escapes would be '..' or start with '../'
    # We check for '..' followed by path separator to avoid false positives on filenames like '..myconfig'
    # Examples:
    # - '../foo' -> '../foo' (escapes)
    # - 'foo/../../bar' -> '../bar' (escapes)
    # - './foo/../../../bar' -> '../../bar' (escapes)
    # - 'foo/../bar' -> 'bar' (doesn't escape)
    # - './foo/bar' -> 'foo/bar' (doesn't escape)
    # - '..myconfig' -> '..myconfig' (valid filename, doesn't escape)
    escapes = normalized == ".." or normalized.startswith(".." + os.sep)

    if escapes:
        raise TemplateException(
            f'Invalid source path "{src}": path escapes the context directory. '
            "The path must stay within the context directory."
        ).with_traceback(stack_trace)


def validate_name_or_id_without_tag(name_or_id: str) -> None:
    """
    Validate a template reference for the calls that take a template name or
    ID and no tag.

    :param name_or_id: Template name or ID
    :raises InvalidArgumentException: If it is empty, `.` or `..` (these would
        address another API route), or includes a tag
    """
    if name_or_id in ("", ".", ".."):
        raise InvalidArgumentException(f"Invalid template name or ID '{name_or_id}'.")

    if ":" in name_or_id:
        raise InvalidArgumentException(
            f"Expected a template name or ID without a tag, got '{name_or_id}'. "
            "To read the build a tag points at, pass the tag to "
            "list_builds(name_or_id, tags=[tag])."
        )


def is_template_not_found(error: object) -> bool:
    """
    Whether an API error says that the template does not exist.

    An API without the route also answers 404 with an error body. Its request
    validator words that as `validation error: ...`, which is not about the
    template.

    :param error: Parsed body of the API response
    """
    return (
        isinstance(error, Error)
        and error.code == 404
        and not error.message.startswith("validation error:")
    )


def normalize_build_arguments(
    name: Optional[str] = None,
    alias: Optional[str] = None,
) -> str:
    """
    Normalize build arguments from different parameter signatures.
    Handles string name or legacy alias parameter.

    :param name: Template name in 'name' or 'name:tag' format
    :param alias: (Deprecated) Alias name for the template. Use name instead.
    :return: Normalized template name
    :raises TemplateException: If no template name is provided
    """
    if name and len(name) > 0:
        return name
    if alias and len(alias) > 0:
        return alias
    raise TemplateException("Name must be provided")


def read_dockerignore(context_path: str) -> List[str]:
    """
    Read and parse a .dockerignore file.

    :param context_path: Directory path containing the .dockerignore file

    :return: Array of ignore patterns (empty lines and comments are filtered out)
    """
    dockerignore_path = os.path.join(context_path, ".dockerignore")
    if not os.path.exists(dockerignore_path):
        return []

    with open(dockerignore_path, "r", encoding="utf-8-sig") as f:
        content = f.read()

    return [
        line.strip()
        for line in content.split("\n")
        if not line.startswith("#") and line.strip()
    ]


def normalize_path(path: str) -> str:
    """
    Normalize path separators to forward slashes for glob patterns (glob expects / even on Windows).

    :param path: The path to normalize
    :return: The normalized path
    """
    return path.replace(os.sep, "/")


def _normalize_ignore_pattern(pattern: str, context_path: str) -> str:
    """
    Make an absolute ignore pattern that points into the context relative to it.
    Other patterns are anchored at the context root, a leading `/` is ignored.

    :param pattern: Ignore pattern
    :param context_path: Absolute path of the context directory
    :return: The normalized pattern
    """
    pattern = pattern.strip()
    negated = pattern.startswith("!")
    if negated:
        pattern = pattern[1:].strip()
    if os.path.isabs(pattern):
        try:
            relative = os.path.relpath(pattern, context_path)
        except ValueError:
            # Different drive on Windows
            relative = None
        if (
            relative is not None
            and relative != "."
            and relative != ".."
            and not relative.startswith(".." + os.sep)
        ):
            pattern = normalize_path(relative)
    return ("!" if negated else "") + pattern


_CASE_SENSITIVE = os.path.normcase("A") != os.path.normcase("a")
_WILDCARD_CHARS = re.compile(r"[*?\[\\]")


def _glob_segment_to_dockerignore(segment: str) -> str:
    # Rewrites one glob path segment so the `.dockerignore` matcher reads it
    # the way glob does: a run of stars inside a segment is a single `*`,
    # `[!...]` negates, and a `[` that doesn't open a class is literal
    if segment == "**":
        return segment
    out = []
    i, n = 0, len(segment)
    while i < n:
        ch = segment[i]
        if ch == "*":
            while i < n and segment[i] == "*":
                i += 1
            out.append("*")
            continue
        if ch == "\\" and i + 1 < n:
            out.append(segment[i : i + 2])
            i += 2
            continue
        if ch == "[":
            j = i + 1
            negated = j < n and segment[j] in "!^"
            if negated:
                j += 1
            start = j
            if j < n and segment[j] == "]":
                j += 1
            while j < n and segment[j] != "]":
                j += 2 if segment[j] == "\\" else 1
            if j < n:
                body = segment[start:j]
                if body.startswith("]"):
                    body = "\\" + body
                if body.startswith("-"):
                    body = "\\" + body
                if body.endswith("-") and not body.endswith("\\-"):
                    body = body[:-1] + "\\-"
                out.append("[" + ("^" if negated else "") + body + "]")
                i = j + 1
                continue
            out.append("\\[")
        elif ch in "]\\":
            out.append("\\" + ch)
        else:
            out.append(ch)
        i += 1
    return "".join(out)


def _glob_to_dockerignore(pattern: str) -> str:
    pattern = "/".join(_glob_segment_to_dockerignore(s) for s in pattern.split("/"))
    # The matcher reads a leading `#` as a comment, a leading `!` as an
    # exclusion and strips surrounding whitespace
    if pattern[:1] in ("#", "!"):
        pattern = "\\" + pattern
    start = len(pattern) - len(pattern.lstrip())
    end = len(pattern.rstrip())
    return (
        "".join(f"[{c}]" for c in pattern[:start])
        + pattern[start:end]
        + "".join(f"[{c}]" for c in pattern[end:])
    )


def _glob(pattern: str, root_dir: str) -> List[str]:
    """
    Match `pattern` against the tree under `root_dir`, returning paths relative to it.

    Uses the `.dockerignore` matcher: `*`, `?` and `[...]` match within one
    path segment, dotfiles included, and `**` matches zero or more directories.
    `**` doesn't follow symlinked directories, and a trailing `/` matches only
    directories. A matched directory is returned without walking into it.
    """
    pattern = normalize_path(pattern)
    dirs_only = pattern.endswith("/")
    if os.path.isabs(pattern):
        pattern = normalize_path(os.path.relpath(pattern, root_dir))
    if not pattern:
        return []
    # Like glob, don't let `missing/..` resolve to an existing path. Each
    # prefix is checked, as Windows drops `missing\..` before looking it up.
    literal_path = root_dir
    for segment in pattern.split("/"):
        if _WILDCARD_CHARS.search(segment):
            break
        literal_path = os.path.join(literal_path, segment)
        if not os.path.lexists(literal_path):
            return []
    pattern = posixpath.normpath(pattern)
    base = ""
    while pattern == ".." or pattern.startswith("../"):
        base = posixpath.join(base, "..")
        pattern = pattern[3:]
    if pattern in ("", "."):
        return [base or "."]

    segments = pattern.split("/")
    pattern = _glob_to_dockerignore(pattern)
    if not _CASE_SENSITIVE:
        pattern = pattern.lower()
    patterns = [pattern]
    dir_patterns = []
    if len(segments) > 1 and segments[-1] == "**":
        # A trailing `**` also matches zero directories
        dir_patterns.append(pattern[: -len("/**")])
    try:
        matcher = PatternMatcher(patterns)
        dir_matcher = PatternMatcher(dir_patterns)
        reach = PatternMatcher(["!" + p for p in patterns + dir_patterns])
    except ValueError as e:
        raise TemplateException(str(e)) from e
    found = []

    def visit(dir_path: str, dir_relative_path: str) -> None:
        try:
            with os.scandir(dir_path) as it:
                entries = list(it)
        except OSError:
            return
        for entry in entries:
            relative_path = posixpath.join(dir_relative_path, entry.name)
            match_path = relative_path if _CASE_SENSITIVE else relative_path.lower()
            if matcher.matches(match_path):
                if not dirs_only or entry.is_dir():
                    found.append(posixpath.join(base, relative_path))
                continue
            if dir_matcher.matches(match_path):
                if entry.is_dir():
                    found.append(posixpath.join(base, relative_path))
                continue
            depth = relative_path.count("/") + 1
            follow_symlinks = "**" not in segments[:depth]
            if entry.is_dir(follow_symlinks=follow_symlinks) and reach.may_match_under(
                match_path
            ):
                visit(entry.path, relative_path)

    visit(os.path.join(root_dir, base), "")
    return found


def get_all_files_in_path(
    src: str,
    context_path: str,
    ignore_patterns: List[str],
    include_directories: bool = True,
) -> List[str]:
    """
    Get all files for a given path and ignore patterns.

    Ignore patterns follow `.dockerignore` semantics: they are relative to the
    context root, a pattern matching a directory excludes everything under it,
    and `!` patterns re-include paths (the last matching pattern wins).
    The context root is never excluded.

    :param src: Path to the source directory
    :param context_path: Base directory for resolving relative paths
    :param ignore_patterns: Ignore patterns in `.dockerignore` syntax
    :param include_directories: Whether to include directories
    :return: Array of files
    """
    files = set()

    abs_context_path = os.path.abspath(context_path)
    try:
        matcher = PatternMatcher(
            [_normalize_ignore_pattern(p, abs_context_path) for p in ignore_patterns],
            backslash_is_separator=os.sep == "\\",
        )
    except ValueError as e:
        raise TemplateException(str(e)) from e

    def walk(dir_path: str, dir_relative_path: str) -> None:
        with os.scandir(dir_path) as entries:
            for entry in entries:
                relative_path = (
                    entry.name
                    if dir_relative_path == "."
                    else f"{dir_relative_path}/{entry.name}"
                )
                ignored = matcher.matches(relative_path)
                if not ignored:
                    files.add(entry.path)
                if entry.is_dir(follow_symlinks=False) and (
                    not ignored or matcher.may_match_under(relative_path)
                ):
                    walk(entry.path, relative_path)

    # Use glob to find all files/directories matching the pattern under context_path
    files_glob = _glob(src, abs_context_path)

    matches = []
    for file in files_glob:
        # Join it with abs_context_path to get the absolute path, dropping
        # any "." and ".." segments from src
        file_path = os.path.normpath(os.path.join(abs_context_path, file))
        relative_path = normalize_path(os.path.relpath(file_path, abs_context_path))
        matches.append((file_path, relative_path))

    # Visit parents before their children, so paths under an already walked
    # directory are not walked again
    matches.sort(key=lambda m: 0 if m[1] == "." else m[1].count("/") + 1)
    walked_dirs = set()

    def is_under_walked_dir(relative_path: str) -> bool:
        if "." in walked_dirs:
            return True
        parent = posixpath.dirname(relative_path)
        while parent:
            if parent in walked_dirs:
                return True
            parent = posixpath.dirname(parent)
        return False

    for file_path, relative_path in matches:
        if is_under_walked_dir(relative_path):
            continue
        is_dir = os.path.isdir(file_path) and not os.path.islink(file_path)
        ignored = relative_path != "." and matcher.matches(relative_path)
        # An ignored directory is still walked when a `!` pattern re-includes
        # a path under it
        if ignored and not (is_dir and matcher.may_match_under(relative_path)):
            continue

        # Symlinks are not followed, the link itself is copied
        if is_dir:
            # If it's a directory, add the directory and all entries recursively
            if include_directories and not ignored:
                files.add(file_path)
            walk(file_path, relative_path)
            walked_dirs.add(relative_path)
        else:
            files.add(file_path)

    return sorted(list(files))


_HASH_CHUNK_SIZE = 1024 * 1024


def calculate_files_hash(
    src: str,
    dest: str,
    context_path: str,
    ignore_patterns: List[str],
    resolve_symlinks: bool,
    stack_trace: Optional[TracebackType],
) -> str:
    """
    Calculate a hash of files being copied to detect changes for cache invalidation.

    The hash includes file content, metadata (mode, size), and relative paths.
    Note: uid, gid, and mtime are excluded to ensure stable hashes across environments.

    :param src: Source path pattern for files to copy
    :param dest: Destination path where files will be copied
    :param context_path: Base directory for resolving relative paths
    :param ignore_patterns: Ignore patterns in `.dockerignore` syntax
    :param resolve_symlinks: Whether to resolve symbolic links when hashing
    :param stack_trace: Optional stack trace for error reporting

    :return: Hex string hash of all files

    :raises ValueError: If no files match the source pattern
    """
    src_path = os.path.join(context_path, src)
    hash_obj = hashlib.sha256()
    content = f"COPY {src} {dest}"

    hash_obj.update(content.encode())

    files = get_all_files_in_path(src, context_path, ignore_patterns, True)

    if len(files) == 0:
        raise ValueError(f"No files found in {src_path}").with_traceback(stack_trace)

    def hash_stats(stat_info: os.stat_result) -> None:
        # Only include stable metadata (mode, size)
        # Exclude uid, gid, and mtime to ensure consistent hashes across environments
        hash_obj.update(str(stat_info.st_mode).encode())
        # A directory's size depends on the filesystem, not on the copied files
        if not stat.S_ISDIR(stat_info.st_mode):
            hash_obj.update(str(stat_info.st_size).encode())

    for file in files:
        # Hash the relative path
        relative_path = os.path.relpath(file, context_path)
        hash_obj.update(relative_path.encode())

        # Add stat information to hash calculation
        if os.path.islink(file):
            stats = os.lstat(file)
            should_follow = resolve_symlinks and (
                os.path.isfile(file) or os.path.isdir(file)
            )

            if not should_follow:
                hash_stats(stats)

                content = os.readlink(file)
                hash_obj.update(content.encode())
                continue

        stats = os.stat(file)
        hash_stats(stats)

        if stat.S_ISREG(stats.st_mode):
            with open(file, "rb") as f:
                while chunk := f.read(_HASH_CHUNK_SIZE):
                    hash_obj.update(chunk)

    return hash_obj.hexdigest()


def tar_file_stream(
    file_name: str,
    file_context_path: str,
    ignore_patterns: List[str],
    resolve_symlinks: bool,
    gzip: bool,
) -> IO[bytes]:
    """
    Create a tar archive of files matching a pattern in a temporary file.

    The archive is spooled to disk so it can be uploaded as a stream instead
    of being buffered in memory. The temporary file is deleted when closed.

    :param file_name: Glob pattern for files to include
    :param file_context_path: Base directory for resolving file paths
    :param ignore_patterns: Ignore patterns
    :param resolve_symlinks: Whether to resolve symbolic links
    :param gzip: Whether to gzip the archive

    :return: Binary file object positioned at the start of the archive
    """
    tar_file = tempfile.TemporaryFile()
    try:
        with tarfile.open(
            fileobj=tar_file,
            mode="w:gz" if gzip else "w",
            dereference=resolve_symlinks,
        ) as tar:
            files = get_all_files_in_path(
                file_name, file_context_path, ignore_patterns, True
            )
            for file in files:
                tar.add(
                    file,
                    arcname=os.path.relpath(file, file_context_path),
                    recursive=False,
                )

        tar_file.seek(0)
        return tar_file
    except Exception:
        # Best-effort cleanup: a close failure must not replace the real
        # archive-creation error.
        try:
            tar_file.close()
        except Exception:
            pass
        raise


def strip_ansi_escape_codes(text: str) -> str:
    """
    Strip ANSI escape codes from a string.

    Source: https://github.com/chalk/ansi-regex/blob/main/index.js

    :param text: String with ANSI escape codes

    :return: String without ANSI escape codes
    """
    # Valid string terminator sequences are BEL, ESC\, and 0x9c
    st = r"(?:\u0007|\u001B\u005C|\u009C)"
    # String controls (OSC, DCS, SOS, PM, APC): ESC ]/P/X/^/_ ... ST
    # (non-greedy until the first ST)
    strings = rf"(?:\u001B[\]PX^_][\s\S]*?{st})"
    # CSI and related: ESC/C1, optional intermediates, optional params
    # (supports ; and :) then final byte
    csi = (
        r"[\u001B\u009B][\[\]()#;?]*(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]"
    )
    # re.ASCII keeps \d to 0-9 like JS; [\s\S] still matches any char
    ansi_escape = re.compile(f"{strings}|{csi}", re.ASCII)
    return ansi_escape.sub("", text)


# Root directory of the e2b package, used as the boundary between SDK frames
# and user frames when capturing stack traces.
_SDK_ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _is_user_file(filename: str) -> bool:
    """Check whether a frame's file lies outside the SDK package."""
    try:
        return (
            os.path.commonpath([_SDK_ROOT_DIR, os.path.abspath(filename)])
            != _SDK_ROOT_DIR
        )
    except ValueError:
        # Different drives on Windows — outside the SDK
        return True


def get_caller_frame() -> Optional[FrameType]:
    """
    Get the caller's stack frame in user code.

    This is used to provide better error messages and debugging information
    by tracking where template methods were called from in user code.

    The caller is the first frame whose file lies outside the SDK package.
    Selecting frames by boundary rather than by fixed depth keeps the result
    stable no matter how many SDK-internal frames sit in between.

    :return: The caller frame, or None if not available
    """
    frame = inspect.currentframe()
    while frame is not None:
        if _is_user_file(frame.f_code.co_filename):
            return frame
        frame = frame.f_back
    return None


def get_caller_directory() -> Optional[str]:
    """
    Get the directory of the caller in user code.

    This is used to determine the file_context_path when creating a template,
    so file paths are resolved relative to the user's template file location.

    :return: The caller's directory path, or None if not available
    """
    try:
        caller_frame = get_caller_frame()
        if caller_frame is None:
            return None

        caller_file = caller_frame.f_code.co_filename

        # Return the directory of the caller file
        return os.path.dirname(os.path.abspath(caller_file))
    except Exception:
        return None


def pad_octal(mode: int) -> str:
    """
    Convert a numeric file mode to a zero-padded octal string.

    :param mode: File mode as a number (e.g., 493 for 0o755)

    :return: Zero-padded 4-digit octal string (e.g., "0755")

    Example
    ```python
    pad_octal(0o755)  # Returns "0755"
    pad_octal(0o644)  # Returns "0644"
    ```
    """
    return f"{mode:04o}"


def get_build_step_index(step: str, stack_traces_length: int) -> Optional[int]:
    """
    Get the array index for a build step based on its name.

    Special steps:
    - BASE_STEP_NAME: Returns 0 (first step)
    - FINALIZE_STEP_NAME: Returns the last index
    - Numeric strings: Converted to number
    - Anything else: None (no matching local stack trace)

    :param step: Build step name or number as string
    :param stack_traces_length: Total number of stack traces

    :return: Index into the stack traces for the build step, or None when the step has no matching local stack trace (unknown step name, or an index outside the stack traces)
    """
    if step == BASE_STEP_NAME:
        return 0 if stack_traces_length > 0 else None

    if step == FINALIZE_STEP_NAME:
        return stack_traces_length - 1 if stack_traces_length > 0 else None

    try:
        index = int(step)
    except ValueError:
        return None

    return index if 0 <= index < stack_traces_length else None


def read_gcp_service_account_json(
    context_path: str, path_or_content: Union[str, dict]
) -> str:
    """
    Read GCP service account JSON from a file or object.

    :param context_path: Base directory for resolving relative file paths
    :param path_or_content: Either a path to a JSON file or a service account object

    :return: Service account JSON as a string
    """
    if isinstance(path_or_content, str):
        with open(
            os.path.join(context_path, path_or_content), "r", encoding="utf-8"
        ) as f:
            return f.read()
    else:
        return json.dumps(path_or_content)
