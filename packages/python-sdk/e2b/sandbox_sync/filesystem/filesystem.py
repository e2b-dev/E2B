from typing import Callable, Dict, List, Literal, Optional, Sequence, Union, overload

import httpx
from connectrpc.code import Code
from connectrpc.errors import ConnectError
from packaging.version import Version

from e2b.api.client_sync import get_envd_api
from e2b.connection_config import (
    KEEPALIVE_PING_HEADER,
    KEEPALIVE_PING_INTERVAL_SEC,
    ConnectionConfig,
    Username,
    default_username,
)

from e2b.envd.api import (
    ENVD_API_FILE_STREAM_HTTP_VERSION,
    ENVD_API_FILES_ROUTE,
    check_sandbox_health,
    handle_envd_api_exception,
    handle_envd_api_transport_exception_with_health,
)
from e2b.envd.filesystem import filesystem_connect, filesystem_pb
from e2b.envd.rpc import handle_rpc_exception_with_health
from e2b.envd.utils import authentication_header, timeout_to_ms
from e2b.envd.client_sync import create_rpc_client
from e2b.envd.versions import (
    ENVD_DEFAULT_USER,
    ENVD_FILE_METADATA,
    ENVD_OCTET_STREAM_UPLOAD,
    ENVD_VERSION_FS_EVENT_ENTRY_INFO,
    ENVD_VERSION_RECURSIVE_WATCH,
    ENVD_VERSION_WATCH_NETWORK_MOUNTS,
)
from e2b.exceptions import (
    FileNotFoundException,
    InvalidArgumentException,
    SandboxException,
    TemplateException,
)
from e2b.sandbox.filesystem.filesystem import (
    EntryInfo,
    FileStreamReader,
    ReadFormat,
    WriteData,
    SyncWriteEntry,
    WriteEntry,
    WriteInfo,
    _to_httpx_file,
    check_stream_upload,
    multipart_body_is_streamed,
    map_entry_info,
    map_file_type,
    metadata_to_headers,
    to_upload_body,
    validate_metadata,
    validate_read_format,
)
from e2b.sandbox.filesystem.path import resolve_user_home
from e2b.sandbox_sync.filesystem.path import SandboxPath
from e2b.sandbox_sync.filesystem.watch_handle import WatchHandle


_FILESYSTEM_RPC_ERROR_MAP: Dict[Code, Callable[[str], Exception]] = {
    Code.NOT_FOUND: FileNotFoundException,
}

_FILESYSTEM_HTTP_ERROR_MAP: Dict[int, Callable[[str], Exception]] = {
    404: FileNotFoundException,
}


def _handle_filesystem_rpc_exception(
    e: Exception,
    envd_api: httpx.Client,
) -> Exception:
    return handle_rpc_exception_with_health(
        e, lambda: check_sandbox_health(envd_api), _FILESYSTEM_RPC_ERROR_MAP
    )


def _handle_filesystem_envd_api_exception(r):
    return handle_envd_api_exception(r, _FILESYSTEM_HTTP_ERROR_MAP)


class Filesystem:
    """
    Module for interacting with the filesystem in the sandbox.
    """

    def __init__(
        self,
        envd_api_url: str,
        envd_version: Version,
        connection_config: ConnectionConfig,
        envd_api: httpx.Client,
    ) -> None:
        self._envd_version = envd_version
        self._connection_config = connection_config
        self._rpc = create_rpc_client(
            filesystem_connect.FilesystemClientSync,
            envd_api_url,
            connection_config,
        )
        self._envd_api = envd_api
        # Streamed downloads take an HTTP/1.1 client (see
        # `ENVD_API_FILE_STREAM_HTTP_VERSION`) whose transport carries the idle
        # read timeout (see `get_transport`). Like the RPC client, the pyqwest
        # transports underneath are thread-safe, so one client serves all
        # threads.
        self._envd_api_streaming = get_envd_api(
            connection_config,
            envd_api_url,
            for_streaming=True,
            http_version=ENVD_API_FILE_STREAM_HTTP_VERSION,
        )
        # The health probe run after a request failed goes without the
        # connection retries, so a sandbox that cannot be reached is not tried
        # all over again.
        self._envd_health_api = get_envd_api(
            connection_config, envd_api_url, retry_connect=False
        )

    @overload
    def read(
        self,
        path: str,
        format: Literal["text"] = "text",
        user: Optional[Username] = None,
        request_timeout: Optional[float] = None,
        gzip: bool = False,
    ) -> str:
        """
        Read file content as a `str`.

        :param path: Path to the file
        :param user: Run the operation as this user
        :param format: Format of the file content—`text` by default
        :param request_timeout: Timeout for the request in **seconds**
        :param gzip: Use gzip compression for the request

        :return: File content as a `str`

        :raises InvalidArgumentException: If `format` is not one of `text`, `bytes`, or `stream`
        """
        ...

    @overload
    def read(
        self,
        path: str,
        format: Literal["bytes"],
        user: Optional[Username] = None,
        request_timeout: Optional[float] = None,
        gzip: bool = False,
    ) -> bytearray:
        """
        Read file content as a `bytearray`.

        :param path: Path to the file
        :param user: Run the operation as this user
        :param format: Format of the file content—`bytes`
        :param request_timeout: Timeout for the request in **seconds**
        :param gzip: Use gzip compression for the request

        :return: File content as a `bytearray`

        :raises InvalidArgumentException: If `format` is not one of `text`, `bytes`, or `stream`
        """
        ...

    @overload
    def read(
        self,
        path: str,
        format: Literal["stream"],
        user: Optional[Username] = None,
        request_timeout: Optional[float] = None,
        gzip: bool = False,
        stream_idle_timeout: Optional[float] = None,
    ) -> FileStreamReader:
        """
        Read file content as a `FileStreamReader` (an `Iterator[bytes]`).

        A `request_timeout` set explicitly for this call is the deadline for
        the whole transfer; by default the download is not bounded in total.
        A stalled stream is reclaimed by a transport-wide idle read timeout
        (raising `httpx.ReadTimeout`). The reader releases its connection
        once fully consumed; if you don't read it to the end, use it as a
        context manager or call `close()` for deterministic cleanup.

        :param path: Path to the file
        :param user: Run the operation as this user
        :param format: Format of the file content—`stream`
        :param request_timeout: Deadline for the whole transfer in **seconds**
        :param gzip: Use gzip compression for the request
        :param stream_idle_timeout: Ignored — the sync client cannot
            interrupt a blocking read. A stalled streamed read is bounded by
            a transport-wide idle read timeout instead (60 seconds), which
            resets on every chunk. (`AsyncSandbox.files.read` honors this
            parameter.)

        :return: File content as a `FileStreamReader`

        :raises InvalidArgumentException: If `format` is not one of `text`, `bytes`, or `stream`
        """
        ...

    def read(
        self,
        path: str,
        format: ReadFormat = "text",
        user: Optional[Username] = None,
        request_timeout: Optional[float] = None,
        gzip: bool = False,
        stream_idle_timeout: Optional[float] = None,
    ):
        validate_read_format(format)
        username = user
        if username is None and self._envd_version < ENVD_DEFAULT_USER:
            username = default_username

        params = {"path": path}
        if username:
            params["username"] = username

        headers = {}
        if gzip:
            headers["Accept-Encoding"] = "gzip"

        timeout = self._connection_config.get_request_timeout(request_timeout)

        if format == "stream":
            # Stream the response body instead of buffering it in memory.
            # Through the pyqwest adapter a per-request timeout is a
            # whole-request deadline that would kill long downloads, so it is
            # sent only when the caller set `request_timeout` explicitly
            # (making it the total-transfer deadline). A stalled stream is
            # instead bounded by the streaming transport's idle read timeout
            # (see `get_transport`), which resets on every chunk.
            stream_timeout = ConnectionConfig._get_request_timeout(
                None, request_timeout
            )
            request = self._envd_api_streaming.build_request(
                "GET",
                ENVD_API_FILES_ROUTE,
                params=params,
                headers=headers,
                timeout=stream_timeout,
            )
            try:
                r = self._envd_api_streaming.send(request, stream=True)
            except httpx.TransportError as e:
                raise handle_envd_api_transport_exception_with_health(
                    e, self._envd_health_api
                )

            err = _handle_filesystem_envd_api_exception(r)
            if err:
                r.close()
                raise err

            return FileStreamReader(r)

        try:
            r = self._envd_api.get(
                ENVD_API_FILES_ROUTE,
                params=params,
                headers=headers,
                timeout=timeout,
            )
        except httpx.TransportError as e:
            raise handle_envd_api_transport_exception_with_health(
                e, self._envd_health_api
            )

        err = _handle_filesystem_envd_api_exception(r)
        if err:
            raise err

        if format == "text":
            return r.text
        elif format == "bytes":
            return bytearray(r.content)

    def write(
        self,
        path: str,
        data: WriteData,
        user: Optional[Username] = None,
        request_timeout: Optional[float] = None,
        gzip: bool = False,
        use_octet_stream: Optional[bool] = None,
        metadata: Optional[Dict[str, str]] = None,
    ) -> WriteInfo:
        """
        Write content to a file on the path.
        Writing to a file that doesn't exist creates the file.
        Writing to a file that already exists overwrites the file.
        Writing to a file at path that doesn't exist creates the necessary directories.

        :param path: Path to the file
        :param data: Data to write to the file, can be a `str`, `bytes`, `IO`, or an `Iterable[bytes]`. File-like objects and iterables are streamed in chunks instead of being buffered in memory.
        :param user: Run the operation as this user
        :param request_timeout: Timeout for the request in **seconds**
        :param gzip: Use gzip compression for the upload. Implies the `application/octet-stream` upload, so combining it with `use_octet_stream=False` raises `InvalidArgumentException`. Requires envd 0.5.7 or later — when not supported, the upload falls back to uncompressed `multipart/form-data`.
        :param use_octet_stream: Upload using `application/octet-stream` instead of `multipart/form-data`. Defaults to `None`, which uses octet-stream when `data` is a file-like object or an iterable (so streamed uploads aren't buffered) and `multipart/form-data` otherwise. Requires envd 0.5.7 or later — when not supported, the upload falls back to `multipart/form-data`, which reads text-mode file-like data into memory (httpx only streams binary file objects in a multipart body). Iterables are only uploaded with octet-stream: `use_octet_stream=False` or an envd without octet-stream support raises an error.
        :param metadata: User-defined metadata to persist on the uploaded file as extended attributes. Keys are lowercased by the sandbox; invalid keys or values raise an `InvalidArgumentException`. Requires envd 0.6.2 or later.

        :return: Information about the written file
        """
        result = self.write_files(
            [SyncWriteEntry(path=path, data=data)],
            user=user,
            request_timeout=request_timeout,
            gzip=gzip,
            use_octet_stream=use_octet_stream,
            metadata=metadata,
        )

        if len(result) != 1:
            raise SandboxException("Received unexpected response from write operation")

        return result[0]

    def write_files(
        self,
        files: Sequence[Union[WriteEntry, SyncWriteEntry]],
        user: Optional[Username] = None,
        request_timeout: Optional[float] = None,
        gzip: bool = False,
        use_octet_stream: Optional[bool] = None,
        metadata: Optional[Dict[str, str]] = None,
    ) -> List[WriteInfo]:
        """
        Writes multiple files.

        Writes a list of files to the filesystem.
        When writing to a file that doesn't exist, the file will get created.
        When writing to a file that already exists, the file will get overwritten.
        When writing to a file at path that doesn't exist, the necessary directories will be created.

        :param files: list of files to write as `WriteEntry` / `SyncWriteEntry` objects, each containing `path` and `data` (a `str`, `bytes`, `IO` or `Iterable[bytes]`)
        :param user: Run the operation as this user
        :param request_timeout: Timeout for the request
        :param gzip: Use gzip compression for the upload. Implies the `application/octet-stream` upload, so combining it with `use_octet_stream=False` raises `InvalidArgumentException`. Requires envd 0.5.7 or later — when not supported, the upload falls back to uncompressed `multipart/form-data`.
        :param use_octet_stream: Upload using `application/octet-stream` instead of `multipart/form-data`. Defaults to `None`, which uses octet-stream when any entry is a file-like object or an iterable (so streamed uploads aren't buffered) and `multipart/form-data` otherwise. Requires envd 0.5.7 or later — when not supported, the upload falls back to `multipart/form-data`, which reads text-mode file-like data into memory (httpx only streams binary file objects in a multipart body). Iterables are only uploaded with octet-stream: `use_octet_stream=False` or an envd without octet-stream support raises an error.
        :param metadata: User-defined metadata to persist on each uploaded file as extended attributes; the same map is applied to every file. Keys are lowercased by the sandbox; invalid keys or values raise an `InvalidArgumentException`. Requires envd 0.6.2 or later.
        :return: Information about the written files
        """
        username = user
        if username is None and self._envd_version < ENVD_DEFAULT_USER:
            username = default_username

        if len(files) == 0:
            return []

        validate_metadata(metadata)

        if metadata and self._envd_version < ENVD_FILE_METADATA:
            raise TemplateException("File metadata requires envd 0.6.2 or later.")

        # A file-like or iterable entry is streamed; str/bytes are sent from memory.
        has_streamable_data = any(
            not isinstance(file["data"], (str, bytes)) for file in files
        )

        if gzip and use_octet_stream is False:
            raise InvalidArgumentException(
                "`gzip` requires the octet-stream upload and can't be combined "
                "with `use_octet_stream=False`."
            )

        if use_octet_stream is None:
            # Streaming an upload only happens on the octet-stream path; the
            # multipart path buffers file-like data. Default to octet-stream
            # when any entry is a file-like object or an iterable so a streamed upload isn't
            # silently buffered.
            use_octet_stream = has_streamable_data

        supports_octet_stream = self._envd_version >= ENVD_OCTET_STREAM_UPLOAD
        # Gzip compression only works with the octet-stream upload (the
        # Content-Encoding header applies to the whole request body), so
        # requesting gzip implies it when envd supports it.
        use_octet_stream = (use_octet_stream or gzip) and supports_octet_stream
        check_stream_upload(
            files, use_octet_stream, supports_octet_stream, is_async=False
        )

        # A buffered upload is bounded by the request timeout as a
        # whole-request deadline, matching the JS SDK. A streamed (file-like)
        # upload carries no client-side timeout — a deadline would kill any
        # transfer outlasting it, and a stalled producer is the caller's own
        # code — so a stuck streamed upload is bounded server-side (envd's
        # per-read idle timeout, envd >= 0.6.7), also matching the JS SDK.
        upload_timeout = self._connection_config.get_request_timeout(request_timeout)

        # Metadata is sent as request-scoped X-Metadata-* headers, so the same
        # metadata is applied to every file in a multi-file upload.
        extra_headers = metadata_to_headers(metadata)

        results: List[WriteInfo] = []

        if use_octet_stream:
            for file in files:
                file_path, file_data = file["path"], file["data"]

                params = {"path": file_path}
                if username:
                    params["username"] = username

                headers = {"Content-Type": "application/octet-stream", **extra_headers}
                if gzip:
                    headers["Content-Encoding"] = "gzip"

                is_streamed = not isinstance(file_data, (str, bytes))
                try:
                    r = self._envd_api.post(
                        ENVD_API_FILES_ROUTE,
                        content=to_upload_body(file_data, gzip),
                        headers=headers,
                        params=params,
                        timeout=None if is_streamed else upload_timeout,
                    )
                except httpx.TransportError as e:
                    raise handle_envd_api_transport_exception_with_health(
                        e, self._envd_health_api
                    )

                err = _handle_filesystem_envd_api_exception(r)
                if err:
                    raise err

                write_result = r.json()

                if not isinstance(write_result, list) or len(write_result) == 0:
                    raise SandboxException(
                        "Expected to receive information about written file"
                    )

                results.extend([WriteInfo.from_dict(f) for f in write_result])
        else:
            params = {}
            if username:
                params["username"] = username
            if len(files) == 1:
                params["path"] = files[0]["path"]

            httpx_files = [
                _to_httpx_file(file["path"], file["data"], is_async=False)
                for file in files
            ]

            if len(httpx_files) == 0:
                return []

            try:
                r = self._envd_api.post(
                    ENVD_API_FILES_ROUTE,
                    files=httpx_files,
                    params=params,
                    headers=extra_headers,
                    # Only a streamed entry drops the deadline: httpx
                    # forwards binary `IOBase` entries in chunks, while text
                    # file-like data was buffered by `_to_httpx_file` (httpx
                    # rejects text-mode objects in multipart).
                    timeout=(
                        None if multipart_body_is_streamed(files) else upload_timeout
                    ),
                )
            except httpx.TransportError as e:
                raise handle_envd_api_transport_exception_with_health(
                    e, self._envd_health_api
                )

            err = _handle_filesystem_envd_api_exception(r)
            if err:
                raise err

            write_result = r.json()

            if not isinstance(write_result, list) or len(write_result) == 0:
                raise SandboxException(
                    "Expected to receive information about written file"
                )

            results.extend([WriteInfo.from_dict(f) for f in write_result])

        return results

    def list(
        self,
        path: str,
        depth: Optional[int] = 1,
        user: Optional[Username] = None,
        request_timeout: Optional[float] = None,
    ) -> List[EntryInfo]:
        """
        List entries in a directory.

        :param path: Path to the directory
        :param depth: Depth of the directory to list
        :param user: Run the operation as this user
        :param request_timeout: Timeout for the request in **seconds**

        :return: List of entries in the directory
        """
        if depth is not None and depth < 1:
            raise InvalidArgumentException("depth should be at least 1")

        try:
            res = self._rpc.list_dir(
                filesystem_pb.ListDirRequest(path=path, depth=depth or 0),
                timeout_ms=timeout_to_ms(
                    self._connection_config.get_request_timeout(request_timeout)
                ),
                headers=authentication_header(self._envd_version, user),
            )

            entries: List[EntryInfo] = []
            for entry in res.entries:
                # Skip entries with an unknown file type.
                if map_file_type(entry.type):
                    entries.append(map_entry_info(entry))

            return entries
        except Exception as e:
            raise _handle_filesystem_rpc_exception(e, self._envd_health_api)

    def exists(
        self,
        path: str,
        user: Optional[Username] = None,
        request_timeout: Optional[float] = None,
    ) -> bool:
        """
        Check if a file or a directory exists.

        :param path: Path to a file or a directory
        :param user: Run the operation as this user
        :param request_timeout: Timeout for the request in **seconds**

        :return: `True` if the file or directory exists, `False` otherwise
        """
        try:
            self._rpc.stat(
                filesystem_pb.StatRequest(path=path),
                timeout_ms=timeout_to_ms(
                    self._connection_config.get_request_timeout(request_timeout)
                ),
                headers=authentication_header(self._envd_version, user),
            )
            return True

        except Exception as e:
            if isinstance(e, ConnectError) and e.code == Code.NOT_FOUND:
                return False
            raise _handle_filesystem_rpc_exception(e, self._envd_health_api)

    def get_info(
        self,
        path: str,
        user: Optional[Username] = None,
        request_timeout: Optional[float] = None,
    ) -> EntryInfo:
        """
        Get information about a file or directory.

        :param path: Path to a file or a directory
        :param user: Run the operation as this user
        :param request_timeout: Timeout for the request in **seconds**

        :return: Information about the file or directory like name, type, and path
        """
        try:
            r = self._rpc.stat(
                filesystem_pb.StatRequest(path=path),
                timeout_ms=timeout_to_ms(
                    self._connection_config.get_request_timeout(request_timeout)
                ),
                headers=authentication_header(self._envd_version, user),
            )

            return map_entry_info(r.entry or filesystem_pb.EntryInfo())
        except Exception as e:
            raise _handle_filesystem_rpc_exception(e, self._envd_health_api)

    def remove(
        self,
        path: str,
        user: Optional[Username] = None,
        request_timeout: Optional[float] = None,
    ) -> None:
        """
        Remove a file or a directory.

        :param path: Path to a file or a directory
        :param user: Run the operation as this user
        :param request_timeout: Timeout for the request in **seconds**
        """
        try:
            self._rpc.remove(
                filesystem_pb.RemoveRequest(path=path),
                timeout_ms=timeout_to_ms(
                    self._connection_config.get_request_timeout(request_timeout)
                ),
                headers=authentication_header(self._envd_version, user),
            )
        except Exception as e:
            raise _handle_filesystem_rpc_exception(e, self._envd_health_api)

    def rename(
        self,
        old_path: str,
        new_path: str,
        user: Optional[Username] = None,
        request_timeout: Optional[float] = None,
    ) -> EntryInfo:
        """
        Rename a file or directory.

        :param old_path: Path to the file or directory to rename
        :param new_path: New path to the file or directory
        :param user: Run the operation as this user
        :param request_timeout: Timeout for the request in **seconds**

        :return: Information about the renamed file or directory
        """
        try:
            r = self._rpc.move(
                filesystem_pb.MoveRequest(
                    source=old_path,
                    destination=new_path,
                ),
                timeout_ms=timeout_to_ms(
                    self._connection_config.get_request_timeout(request_timeout)
                ),
                headers=authentication_header(self._envd_version, user),
            )

            return map_entry_info(r.entry or filesystem_pb.EntryInfo())
        except Exception as e:
            raise _handle_filesystem_rpc_exception(e, self._envd_health_api)

    def make_dir(
        self,
        path: str,
        user: Optional[Username] = None,
        request_timeout: Optional[float] = None,
    ) -> bool:
        """
        Create a new directory and all directories along the way if needed on the specified path.

        :param path: Path to a new directory. For example '/dirA/dirB' when creating 'dirB'.
        :param user: Run the operation as this user
        :param request_timeout: Timeout for the request in **seconds**

        :return: `True` if the directory was created, `False` if the directory already exists
        """
        try:
            self._rpc.make_dir(
                filesystem_pb.MakeDirRequest(path=path),
                timeout_ms=timeout_to_ms(
                    self._connection_config.get_request_timeout(request_timeout)
                ),
                headers=authentication_header(self._envd_version, user),
            )

            return True
        except Exception as e:
            if isinstance(e, ConnectError) and e.code == Code.ALREADY_EXISTS:
                return False
            raise _handle_filesystem_rpc_exception(e, self._envd_health_api)

    def watch_dir(
        self,
        path: str,
        user: Optional[Username] = None,
        request_timeout: Optional[float] = None,
        recursive: bool = False,
        include_entry: bool = False,
        allow_network_mounts: bool = False,
    ) -> WatchHandle:
        """
        Watch directory for filesystem events.

        :param path: Path to a directory to watch
        :param user: Run the operation as this user
        :param request_timeout: Timeout for the request in **seconds**
        :param recursive: Watch directory recursively
        :param include_entry: Include the `EntryInfo` of the affected entry in each event, when available. Requires envd 0.6.3 or later
        :param allow_network_mounts: Allow watching paths on network filesystem mounts (NFS, CIFS, SMB, FUSE), which are rejected by default. Events on network mounts may be unreliable or not delivered at all. Requires envd 0.6.4 or later

        :return: `WatchHandle` object for stopping watching directory
        """
        if recursive and self._envd_version < ENVD_VERSION_RECURSIVE_WATCH:
            raise TemplateException(
                "You need to update the template to use recursive watching."
            )

        if include_entry and self._envd_version < ENVD_VERSION_FS_EVENT_ENTRY_INFO:
            raise TemplateException(
                "You need to update the template to include entry info in watch events."
            )

        if (
            allow_network_mounts
            and self._envd_version < ENVD_VERSION_WATCH_NETWORK_MOUNTS
        ):
            raise TemplateException(
                "You need to update the template to watch directories on network mounts."
            )

        try:
            r = self._rpc.create_watcher(
                filesystem_pb.CreateWatcherRequest(
                    path=path,
                    recursive=recursive,
                    include_entry=include_entry,
                    allow_network_mounts=allow_network_mounts,
                ),
                timeout_ms=timeout_to_ms(
                    self._connection_config.get_request_timeout(request_timeout)
                ),
                headers={
                    **authentication_header(self._envd_version, user),
                    KEEPALIVE_PING_HEADER: str(KEEPALIVE_PING_INTERVAL_SEC),
                },
            )
        except Exception as e:
            raise _handle_filesystem_rpc_exception(e, self._envd_health_api)

        return WatchHandle(
            self._rpc,
            r.watcher_id,
            self._connection_config,
            self._envd_version,
            user,
            lambda: check_sandbox_health(self._envd_health_api),
        )

    def path(
        self,
        path: str = "/home/user",
        user: Optional[Username] = None,
    ) -> SandboxPath:
        """
        Return a :class:`SandboxPath` (``pathlib.Path``-style interface) for ``path``.

        :param path: Path inside the sandbox (defaults to ``"/home/user"``)
        :param user: Optional user to run filesystem operations as
        """
        return SandboxPath(path, self, user=user)

    def root_path(self, user: Optional[Username] = None) -> SandboxPath:
        """
        Return a :class:`SandboxPath` pointing to the sandbox root directory ``"/"``.

        :param user: Optional user to run filesystem operations as
        """
        return SandboxPath("/", self, user=user)

    def user_path(self, user: Optional[Username] = None) -> SandboxPath:
        """
        Return a :class:`SandboxPath` pointing to the user's home directory
        (``"/home/user"`` by default, ``"/root"`` when ``user="root"``).

        :param user: Optional user to resolve home directory and run operations as
        """
        return SandboxPath(resolve_user_home(user), self, user=user)
