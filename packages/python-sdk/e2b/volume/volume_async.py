import asyncio

from typing import (
    BinaryIO,
    AsyncIterator,
    IO,
    List,
    Literal,
    Optional,
    Self,
    Union,
    Unpack,
    cast,
    overload,
)
from http import HTTPStatus

import httpx

from e2b.api import handle_api_exception
from e2b.api.client.api.volumes import (
    post_volumes,
    get_volumes,
    get_volumes_volume_id,
    delete_volumes_volume_id,
)
from e2b.api.client.models import (
    NewVolume as NewVolumeModel,
    Error,
)
from e2b.api.client.types import Response
from e2b.api.client_async import get_api_client as get_core_api_client
from e2b.connection_config import (
    ApiParams,
    ClientFactory,
    ConnectionConfig,
    HttpVersion,
    ProxyTypes,
)
from e2b.exceptions import (
    NotFoundException,
    VolumeException,
    VolumeNotFoundException,
    VolumePathNotFoundException,
)
from e2b.sandbox.filesystem.filesystem import ReadFormat, validate_read_format
from e2b.volume.client.api.volumes import (
    get_volumecontent_volume_id_path as get_path,
    get_volumecontent_volume_id_dir as get_dir,
    post_volumecontent_volume_id_dir as post_dir,
    delete_volumecontent_volume_id_path as delete_path,
    patch_volumecontent_volume_id_path as patch_path,
    put_volumecontent_volume_id_file as put_file,
)
from e2b.volume.client.models import (
    Error as VolumeError,
    PatchVolumecontentVolumeIDPathBody as PatchPathBody,
    VolumeEntryStat as VolumeEntryStatApi,
)
from e2b.volume.client.types import File as FilePayload, UNSET
from e2b.volume.client_async import get_api_client as get_volume_api_client
from e2b.volume.client_async import (
    get_streaming_api_client as get_streaming_volume_api_client,
)
from e2b.volume.connection_config import (
    VolumeApiParams,
    VolumeConnectionConfig,
    FILE_TIMEOUT,
)
from e2b.volume.types import (
    VolumeAndToken,
    VolumeInfo,
    VolumeEntryStat,
)
from e2b.io_utils import aiter_io_chunks
from e2b.volume.utils import (
    DualMethod,
    convert_volume_entry_stat,
)


class AsyncVolume(ClientFactory):
    """E2B Volume for persistent storage that can be mounted to sandboxes (async)."""

    def __init__(
        self,
        volume_id: str,
        name: str,
        token: Optional[str] = None,
        domain: Optional[str] = None,
        debug: Optional[bool] = None,
        proxy: Optional[ProxyTypes] = None,
        *,
        http_version: Optional[HttpVersion] = None,
    ):
        self._volume_id = volume_id
        self._name = name
        self._token = token
        self._domain = domain
        self._debug = debug
        self._proxy = proxy
        self._http_version = http_version

    @property
    def volume_id(self) -> str:
        """
        Unique identifier of the volume.
        """
        return self._volume_id

    @property
    def name(self) -> str:
        """
        Name of the volume.
        """
        return self._name

    @property
    def token(self) -> Optional[str]:
        """
        Access token for the volume content API.
        """
        return self._token

    def _get_volume_config(
        self, **opts: Unpack[VolumeApiParams]
    ) -> VolumeConnectionConfig:
        return VolumeConnectionConfig(
            domain=opts.get("domain") or self._domain,
            debug=opts.get("debug") if opts.get("debug") is not None else self._debug,
            token=opts.get("token") or self._token,
            api_url=opts.get("api_url"),
            request_timeout=opts.get("request_timeout"),
            headers=opts.get("headers"),
            logger=opts.get("logger"),
            proxy=opts.get("proxy") if opts.get("proxy") is not None else self._proxy,
            http_version=(
                opts.get("http_version")
                if opts.get("http_version") is not None
                else self._http_version
            ),
        )

    @classmethod
    async def create(cls, name: str, **opts: Unpack[ApiParams]) -> Self:
        """
        Create a new volume.

        :param name: Name of the volume

        :return: An AsyncVolume instance for the new volume
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))

        api_client = get_core_api_client(config)
        res = await post_volumes.asyncio_detailed(
            body=NewVolumeModel(name=name),
            client=api_client,
        )

        if res.status_code >= 300:
            raise handle_api_exception(res, VolumeException)

        if res.parsed is None:
            raise Exception("Body of the request is None")

        if isinstance(res.parsed, Error):
            raise Exception(f"{res.parsed.message}: Request failed")

        domain = (
            res.parsed.domain
            if isinstance(res.parsed.domain, str) and res.parsed.domain
            else None
        )
        vol = cls(
            volume_id=res.parsed.volume_id,
            name=res.parsed.name,
            token=res.parsed.token,
            domain=domain or config.domain,
            debug=config.debug,
            proxy=config.proxy,
            http_version=config.http_version,
        )
        return vol

    @classmethod
    async def connect(cls, volume_id: str, **opts: Unpack[ApiParams]) -> Self:
        """
        Connect to an existing volume by ID.

        :param volume_id: Volume ID

        :return: An AsyncVolume instance for the existing volume
        """
        info = await cls.get_info(volume_id, **opts)
        config = ConnectionConfig(**cls._resolve_api_params(**opts))
        return cls(
            volume_id=volume_id,
            name=info.name,
            token=info.token,
            domain=info.domain or config.domain,
            debug=config.debug,
            proxy=config.proxy,
            http_version=config.http_version,
        )

    @classmethod
    async def _class_get_info(
        cls, volume_id: str, **opts: Unpack[ApiParams]
    ) -> VolumeAndToken:
        """
        Get information about a volume.

        :param volume_id: Volume ID

        :return: Volume info
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))

        api_client = get_core_api_client(config)
        res = await get_volumes_volume_id.asyncio_detailed(
            volume_id,
            client=api_client,
        )

        if res.status_code == 404:
            raise VolumeNotFoundException(f"Volume {volume_id} not found")

        if res.status_code >= 300:
            raise handle_api_exception(res, VolumeException)

        if res.parsed is None:
            raise Exception("Body of the request is None")

        if isinstance(res.parsed, Error):
            raise Exception(f"{res.parsed.message}: Request failed")

        domain = (
            res.parsed.domain
            if isinstance(res.parsed.domain, str) and res.parsed.domain
            else None
        )
        return VolumeAndToken(
            volume_id=res.parsed.volume_id,
            name=res.parsed.name,
            token=res.parsed.token,
            domain=domain,
        )

    @classmethod
    async def _class_list(cls, **opts: Unpack[ApiParams]) -> List[VolumeInfo]:
        """
        List all volumes.

        :return: List of volumes
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))

        api_client = get_core_api_client(config)
        res = await get_volumes.asyncio_detailed(
            client=api_client,
        )

        if res.status_code >= 300:
            raise handle_api_exception(res, VolumeException)

        if res.parsed is None:
            return []

        if isinstance(res.parsed, Error):
            raise Exception(f"{res.parsed.message}: Request failed")

        return [VolumeInfo(volume_id=v.volume_id, name=v.name) for v in res.parsed]

    @classmethod
    async def destroy(cls, volume_id: str, **opts: Unpack[ApiParams]) -> bool:
        """
        Destroy a volume.

        :param volume_id: Volume ID

        :return: `True` if the volume was destroyed, `False` if it was not found
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))

        api_client = get_core_api_client(config)
        res = await delete_volumes_volume_id.asyncio_detailed(
            volume_id,
            client=api_client,
        )

        if res.status_code == 404:
            return False

        if res.status_code >= 300:
            raise handle_api_exception(res, VolumeException)

        return True

    async def _instance_list(
        self, path: str, depth: Optional[int] = None, **opts: Unpack[VolumeApiParams]
    ) -> List[VolumeEntryStat]:
        """
        List directory contents.

        :param path: Path to the directory
        :param depth: Number of layers deep to recurse into the directory
        :param opts: Connection options

        :return: List of items (files and directories) in the directory
        """
        config = self._get_volume_config(**opts)
        api_client = get_volume_api_client(config)

        res = await get_dir.asyncio_detailed(
            self._volume_id,
            path=path,
            depth=depth if depth is not None else UNSET,
            client=api_client,
        )

        if res.status_code == 404:
            raise VolumePathNotFoundException(f"Path {path} not found")

        if res.status_code >= 300:
            raise handle_api_exception(res, VolumeException)

        if res.parsed is None:
            return []

        if isinstance(res.parsed, VolumeError):
            raise Exception(f"{res.parsed.message}: Request failed")

        # VolumeDirectoryListing is a list according to the spec
        if isinstance(res.parsed, list):
            parsed_entries = cast(List[VolumeEntryStatApi], res.parsed)
            return [convert_volume_entry_stat(entry) for entry in parsed_entries]
        return []

    async def make_dir(
        self,
        path: str,
        uid: Optional[int] = None,
        gid: Optional[int] = None,
        mode: Optional[int] = None,
        force: Optional[bool] = None,
        **opts: Unpack[VolumeApiParams],
    ) -> VolumeEntryStat:
        """
        Create a directory.

        :param path: Path to the directory to create
        :param uid: User ID of the created directory
        :param gid: Group ID of the created directory
        :param mode: Mode of the created directory
        :param force: Create parent directories if they don't exist
        :param opts: Connection options

        :return: Information about the created directory
        """
        config = self._get_volume_config(**opts)
        api_client = get_volume_api_client(config)

        res = await post_dir.asyncio_detailed(
            self._volume_id,
            path=path,
            uid=uid if uid is not None else UNSET,
            gid=gid if gid is not None else UNSET,
            mode=mode if mode is not None else UNSET,
            force=force if force is not None else UNSET,
            client=api_client,
        )

        if res.status_code == 404:
            raise VolumePathNotFoundException(f"Path {path} not found")

        if res.status_code >= 300:
            raise handle_api_exception(res, VolumeException)

        if res.parsed is None:
            raise Exception("Body of the request is None")

        if isinstance(res.parsed, VolumeError):
            raise Exception(f"{res.parsed.message}: Request failed")

        return convert_volume_entry_stat(res.parsed)

    async def exists(self, path: str, **opts: Unpack[VolumeApiParams]) -> bool:
        """
        Check whether a file or directory exists.

        Uses get_info under the hood. Returns True if the path exists,
        False if it does not (404). Other errors are re-raised.

        :param path: Path to the file or directory
        :param opts: Connection options

        :return: True if the path exists, False otherwise
        """
        try:
            await self.get_info(path, **opts)
            return True
        except NotFoundException:
            return False

    async def _instance_get_info(
        self, path: str, **opts: Unpack[VolumeApiParams]
    ) -> VolumeEntryStat:
        """
        Get information about a file or directory.

        :param path: Path to the file or directory
        :param opts: Connection options

        :return: Information about the entry
        """
        config = self._get_volume_config(**opts)
        api_client = get_volume_api_client(config)

        res = await get_path.asyncio_detailed(
            self._volume_id,
            path=path,
            client=api_client,
        )

        if res.status_code == 404:
            raise VolumePathNotFoundException(f"Path {path} not found")

        if res.status_code >= 300:
            raise handle_api_exception(res, VolumeException)

        if res.parsed is None:
            raise Exception("Body of the request is None")

        if isinstance(res.parsed, VolumeError):
            raise Exception(f"{res.parsed.message}: Request failed")

        return convert_volume_entry_stat(cast(VolumeEntryStatApi, res.parsed))

    get_info = DualMethod(_class_get_info, _instance_get_info)
    """
    Get information about a volume or about an entry in it.

    Called on the class, ``AsyncVolume.get_info(volume_id, **opts)`` returns the
    :class:`VolumeAndToken` of the volume with ID ``volume_id``.

    Called on an instance, ``volume.get_info(path, **opts)`` returns the
    :class:`VolumeEntryStat` of the file or directory at ``path``.

    :param volume_id: Volume ID (class form)
    :param path: Path to the file or directory in the volume (instance form)
    :param opts: Connection options

    :return: Volume info and access token (class form), or information about the entry (instance form)

    :raises VolumeNotFoundException: If the volume is not found (class form)
    :raises VolumePathNotFoundException: If ``path`` does not exist (instance form)
    """

    list = DualMethod(_class_list, _instance_list)
    """
    List volumes or the contents of a directory in a volume.

    Called on the class, ``AsyncVolume.list(**opts)`` returns a list of
    :class:`VolumeInfo` for all the team's volumes.

    Called on an instance, ``volume.list(path, depth=None, **opts)`` returns a
    list of :class:`VolumeEntryStat` for the entries in the directory at
    ``path``, recursing ``depth`` layers deep.

    :param path: Path to the directory (instance form)
    :param depth: Number of layers deep to recurse into the directory (instance form)
    :param opts: Connection options

    :return: List of volumes (class form), or list of the entries in the directory (instance form)

    :raises VolumePathNotFoundException: If ``path`` does not exist (instance form)
    """

    async def update_metadata(
        self,
        path: str,
        uid: Optional[int] = None,
        gid: Optional[int] = None,
        mode: Optional[int] = None,
        **opts: Unpack[VolumeApiParams],
    ) -> VolumeEntryStat:
        """
        Update file or directory metadata.

        :param path: Path to the file or directory
        :param uid: User ID of the file or directory
        :param gid: Group ID of the file or directory
        :param mode: Mode of the file or directory
        :param opts: Connection options

        :return: Updated entry information
        """
        config = self._get_volume_config(**opts)
        api_client = get_volume_api_client(config)

        body = PatchPathBody(
            uid=uid if uid is not None else UNSET,
            gid=gid if gid is not None else UNSET,
            mode=mode if mode is not None else UNSET,
        )

        res = await patch_path.asyncio_detailed(
            self._volume_id,
            path=path,
            body=body,
            client=api_client,
        )

        if res.status_code == 404:
            raise VolumePathNotFoundException(f"Path {path} not found")

        if res.status_code >= 300:
            raise handle_api_exception(res, VolumeException)

        if res.parsed is None:
            raise Exception("Body of the request is None")

        return convert_volume_entry_stat(cast(VolumeEntryStatApi, res.parsed))

    @overload
    async def read_file(
        self,
        path: str,
        format: Literal["text"] = "text",
        **opts: Unpack[VolumeApiParams],
    ) -> str:
        """
        Read file content.

        You can pass `text`, `bytes`, or `stream` to `format` to change the return type.

        :param path: Path to the file
        :param format: Format of the file content—`text` by default
        :param opts: Connection options

        :return: File content as a string

        :raises InvalidArgumentException: If `format` is not one of `text`, `bytes`, or `stream`
        """
        ...

    @overload
    async def read_file(
        self,
        path: str,
        format: Literal["bytes"],
        **opts: Unpack[VolumeApiParams],
    ) -> bytes:
        """
        Read file content.

        You can pass `text`, `bytes`, or `stream` to `format` to change the return type.

        :param path: Path to the file
        :param format: Format of the file content—`text` by default
        :param opts: Connection options

        :return: File content as bytes

        :raises InvalidArgumentException: If `format` is not one of `text`, `bytes`, or `stream`
        """
        ...

    @overload
    async def read_file(
        self,
        path: str,
        format: Literal["stream"],
        stream_idle_timeout: Optional[float] = None,
        **opts: Unpack[VolumeApiParams],
    ) -> AsyncIterator[bytes]:
        """
        Read file content.

        You can pass `text`, `bytes`, or `stream` to `format` to change the return type.

        :param path: Path to the file
        :param format: Format of the file content—`text` by default
        :param stream_idle_timeout: Idle timeout in **seconds** for a streamed
            read (`format="stream"`)—abort with `httpx.ReadTimeout` if the
            response head or the next chunk doesn't arrive within this
            window. Resets on every chunk, so it bounds a stalled stream
            without limiting total transfer time. Defaults to the
            transport-wide idle read timeout (60 seconds); pass `0` to
            disable.
        :param opts: Connection options

        :return: Async iterator over the file content in byte chunks

        :raises InvalidArgumentException: If `format` is not one of `text`, `bytes`, or `stream`
        """
        ...

    async def read_file(
        self,
        path: str,
        format: ReadFormat = "text",
        stream_idle_timeout: Optional[float] = None,
        **opts: Unpack[VolumeApiParams],
    ) -> Union[str, bytes, AsyncIterator[bytes]]:
        """
        Read file content.

        You can pass `text`, `bytes`, or `stream` to `format` to change the return type.

        :param path: Path to the file
        :param format: Format of the file content—`text` by default
        :param stream_idle_timeout: Idle timeout in **seconds** for a streamed
            read (`format="stream"`)—abort with `httpx.ReadTimeout` if the
            response head or the next chunk doesn't arrive within this
            window. Resets on every chunk, so it bounds a stalled stream
            without limiting total transfer time. Defaults to the
            transport-wide idle read timeout (60 seconds); pass `0` to
            disable.
        :param opts: Connection options

        :return: File content as string, bytes, or async iterator of bytes

        :raises InvalidArgumentException: If `format` is not one of `text`, `bytes`, or `stream`
        """
        validate_read_format(format)
        config = self._get_volume_config(**opts)
        api_client = get_volume_api_client(config)

        params = {"path": path}
        timeout = ConnectionConfig._get_request_timeout(
            FILE_TIMEOUT, opts.get("request_timeout")
        )

        if format == "stream":
            # Through the pyqwest adapter a per-request timeout is a
            # whole-request deadline that would kill long downloads, so a
            # streamed read is sent with one only when the caller set
            # `request_timeout` explicitly (making it the total-transfer
            # deadline).
            stream_timeout = ConnectionConfig._get_request_timeout(
                None, opts.get("request_timeout")
            )
            # By default a stalled stream is bounded by the streaming
            # transport's idle read timeout (see `get_streaming_transport`).
            # An explicit `stream_idle_timeout` is applied per read with
            # `wait_for` instead, on the regular transport — so values above
            # the transport bound aren't capped by it and `0` disables idle
            # bounding entirely. (The sync client can't interrupt a blocking
            # read, so only the async flavor honors the per-call value.)
            stream_client = (
                get_streaming_volume_api_client(config)
                if stream_idle_timeout is None
                else api_client
            )

            async def read_bounded(awaitable):
                if not stream_idle_timeout:
                    return await awaitable
                return await asyncio.wait_for(awaitable, stream_idle_timeout)

            async def stream_file() -> AsyncIterator[bytes]:
                # `read_bounded` expires as a `wait_for` timeout; keep the
                # httpx exception the streamed-read contract established (the
                # transport-wide bound already surfaces as one).
                try:
                    stream_cm = stream_client.get_async_httpx_client().stream(
                        method="GET",
                        url=f"/volumecontent/{self._volume_id}/file",
                        params=params,
                        timeout=stream_timeout,
                    )
                    response = await read_bounded(stream_cm.__aenter__())
                    try:
                        if response.status_code == 404:
                            raise VolumePathNotFoundException(f"Path {path} not found")

                        if response.status_code >= 300:
                            api_response = Response(
                                status_code=HTTPStatus(response.status_code),
                                content=await response.aread(),
                                headers=response.headers,
                                parsed=None,
                            )
                            raise handle_api_exception(api_response, VolumeException)

                        chunks = response.aiter_bytes()
                        while True:
                            try:
                                chunk = await read_bounded(chunks.__anext__())
                            except StopAsyncIteration:
                                break
                            yield chunk
                    finally:
                        await stream_cm.__aexit__(None, None, None)
                except TimeoutError as e:
                    raise httpx.ReadTimeout(str(e)) from e

            return stream_file()

        response = await api_client.get_async_httpx_client().request(
            method="GET",
            url=f"/volumecontent/{self._volume_id}/file",
            params=params,
            timeout=timeout,
        )

        if response.status_code == 404:
            raise VolumePathNotFoundException(f"Path {path} not found")

        if response.status_code >= 300:
            api_response = Response(
                status_code=HTTPStatus(response.status_code),
                content=response.content,
                headers=response.headers,
                parsed=None,
            )
            raise handle_api_exception(api_response, VolumeException)

        if format == "bytes":
            return response.content
        else:
            return response.text

    async def write_file(
        self,
        path: str,
        data: Union[str, bytes, IO],
        uid: Optional[int] = None,
        gid: Optional[int] = None,
        mode: Optional[int] = None,
        force: Optional[bool] = None,
        **opts: Unpack[VolumeApiParams],
    ) -> VolumeEntryStat:
        """
        Write content to a file.

        Writing to a file that doesn't exist creates the file.
        Writing to a file that already exists overwrites the file.

        :param path: Path to the file
        :param data: Data to write to the file. Data can be a string, bytes, or IO. File-like objects are streamed in chunks instead of being buffered in memory.
        :param uid: User ID of the created file
        :param gid: Group ID of the created file
        :param mode: Mode of the created file
        :param force: Force overwrite of an existing file
        :param opts: Connection options

        :return: Information about the written file
        """
        config = self._get_volume_config(**opts)
        upload_timeout = ConnectionConfig._get_request_timeout(
            FILE_TIMEOUT, opts.get("request_timeout")
        )
        api_client = get_volume_api_client(config)
        if upload_timeout is not None:
            api_client = api_client.with_timeout(httpx.Timeout(upload_timeout))

        content: Union[bytes, AsyncIterator[bytes]]
        if isinstance(data, str):
            content = data.encode("utf-8")
        elif isinstance(data, bytes):
            content = data
        elif hasattr(data, "read"):
            # Stream file-like objects in chunks without buffering them in
            # memory. Async httpx requires an async iterable request body.
            content = aiter_io_chunks(data)
        else:
            raise ValueError(f"Unsupported data type: {type(data)}")

        res = await put_file.asyncio_detailed(
            self._volume_id,
            # httpx accepts bytes and streamable content directly
            body=FilePayload(payload=cast(BinaryIO, content)),
            path=path,
            uid=uid if uid is not None else UNSET,
            gid=gid if gid is not None else UNSET,
            mode=mode if mode is not None else UNSET,
            force=force if force is not None else UNSET,
            client=api_client,
        )

        if res.status_code == 404:
            raise VolumePathNotFoundException(f"Path {path} not found")

        if res.status_code >= 300:
            raise handle_api_exception(res, VolumeException)

        if res.parsed is None:
            raise Exception("Body of the request is None")

        if isinstance(res.parsed, VolumeError):
            raise Exception(f"{res.parsed.message}: Request failed")

        return convert_volume_entry_stat(cast(VolumeEntryStatApi, res.parsed))

    async def remove(
        self,
        path: str,
        **opts: Unpack[VolumeApiParams],
    ) -> None:
        """
        Remove a file or directory.

        :param path: Path to the file or directory to remove
        :param opts: Connection options
        """
        config = self._get_volume_config(**opts)
        api_client = get_volume_api_client(config)

        res = await delete_path.asyncio_detailed(
            self._volume_id,
            path=path,
            client=api_client,
        )

        if res.status_code == 404:
            raise VolumePathNotFoundException(f"Path {path} not found")

        if res.status_code >= 300:
            raise handle_api_exception(res, VolumeException)
