import asyncio
from datetime import datetime
from typing import Callable, List, Optional, Union, Unpack

from e2b.api.client.client import AuthenticatedClient
from e2b.api.client.types import Unset
from e2b.connection_config import ApiParams, ConnectionConfig
from e2b.template.consts import GZIP, RESOLVE_SYMLINKS
from e2b.template.logger import LogEntry, LogEntryEnd, LogEntryStart
from e2b.template.main import TemplateBase, TemplateClass
from e2b.template_async.paginator import (
    AsyncTemplateBuildPaginator,
    AsyncTemplatePaginator,
)
from e2b.template.types import (
    BuildInfo,
    Instruction,
    InstructionType,
    TemplateBuildStatus,
    TemplateDetail,
    TemplateTag,
    TemplateTagInfo,
)
from e2b.template.utils import (
    normalize_build_arguments,
    read_dockerignore,
    validate_name_or_id_without_tag,
)

from .build_api import (
    assign_tags,
    check_alias_exists,
    delete_template,
    get_template_info,
    get_template_tags,
    remove_tags,
    get_build_status,
    get_file_upload_link,
    request_build,
    trigger_build,
    upload_file,
    wait_for_build_finish,
)
from e2b.api.client_async import get_api_client


class AsyncTemplate(TemplateBase):
    """
    Asynchronous template builder for E2B sandboxes.
    """

    @staticmethod
    async def _build(
        api_client: AuthenticatedClient,
        template: TemplateClass,
        name: str,
        tags: Optional[List[str]] = None,
        cpu_count: Optional[int] = None,
        max_cpu_count: Optional[int] = None,
        memory_mb: Optional[int] = None,
        max_memory_mb: Optional[int] = None,
        min_free_disk_mb: Optional[int] = None,
        skip_cache: bool = False,
        on_build_logs: Optional[Callable[[LogEntry], None]] = None,
        request_timeout: Optional[float] = None,
    ) -> BuildInfo:
        """
        Internal implementation of the template build process

        :param api_client: Authenticated API client
        :param template: The template to build
        :param name: Name for the template
        :param tags: Optional tags for the template
        :param cpu_count: Number of CPUs allocated to the sandbox.
        :param max_cpu_count: Maximum number of CPUs allocated to the sandbox. Setting it makes the template resizable. Must be at least ``cpu_count``.
        :param memory_mb: Amount of memory in MB allocated to the sandbox.
        :param max_memory_mb: Memory in MiB a sandbox can grow to. Setting it makes the template's memory resizable: sandboxes boot with ``memory_mb`` and can ask for more on create. Must be at least ``memory_mb``, and the difference a multiple of 128 MiB.
        :param min_free_disk_mb: Requested minimum free space after the build steps, in MiB. Growth is best effort and the filesystem is never shrunk. Omit to use the team default or set to 0 to request no growth.
        :param skip_cache: If True, forces a complete rebuild ignoring cache
        :param on_build_logs: Callback function to receive build logs during the build process
        """
        if skip_cache:
            template._template._force = True

        # Create template
        if on_build_logs:
            tags_msg = f" with tags: {', '.join(tags)}" if tags else ""
            on_build_logs(
                LogEntry(
                    timestamp=datetime.now(),
                    level="info",
                    message=f"Requesting build for template: {name}{tags_msg}",
                )
            )

        response = await request_build(
            api_client,
            name=name,
            cpu_count=cpu_count,
            max_cpu_count=max_cpu_count,
            memory_mb=memory_mb,
            max_memory_mb=max_memory_mb,
            min_free_disk_mb=min_free_disk_mb,
            tags=tags,
        )

        template_id = response.template_id
        build_id = response.build_id
        response_tags = response.tags

        if on_build_logs:
            on_build_logs(
                LogEntry(
                    timestamp=datetime.now(),
                    level="info",
                    message=f"Template created with ID: {template_id}, Build ID: {build_id}",
                )
            )

        instructions_with_hashes = template._template._instructions_with_hashes()

        # Upload files in parallel. Each COPY instruction fetches its own upload
        # link (keyed by its files_hash) and uploads to its own S3 URL, so the
        # uploads are independent and can run concurrently — mirroring the JS
        # SDK's `Promise.all`. `gather`'s default behavior cancels the remaining
        # uploads and re-raises on the first failure, matching the previous
        # sequential loop's `raise` semantics.
        async def _upload_one(index: int, file_upload: Instruction) -> None:
            if file_upload["type"] != InstructionType.COPY:
                return

            args = file_upload.get("args", [])
            src = args[0] if len(args) > 0 else None
            force_upload = file_upload.get("forceUpload")
            files_hash = file_upload.get("filesHash", None)
            resolve_symlinks = file_upload.get("resolveSymlinks")
            if resolve_symlinks is None:
                resolve_symlinks = RESOLVE_SYMLINKS
            gzip = file_upload.get("gzip")
            if gzip is None:
                gzip = GZIP

            if src is None or files_hash is None:
                raise ValueError("Source path and files hash are required")

            stack_trace = None
            if index + 1 < len(template._template._stack_traces):
                stack_trace = template._template._stack_traces[index + 1]

            file_info = await get_file_upload_link(
                api_client, template_id, files_hash, stack_trace
            )

            if (force_upload and file_info.url) or (
                file_info.present is False and file_info.url
            ):
                await upload_file(
                    api_client,
                    src,
                    template._template._file_context_path,
                    file_info.url,
                    [
                        *read_dockerignore(template._template._file_context_path),
                        *template._template._file_ignore_patterns,
                    ],
                    resolve_symlinks,
                    gzip,
                    stack_trace,
                    headers=(
                        file_info.headers.to_dict()
                        if not isinstance(file_info.headers, Unset)
                        else None
                    ),
                    request_timeout=request_timeout,
                )
                if on_build_logs:
                    on_build_logs(
                        LogEntry(
                            timestamp=datetime.now(),
                            level="info",
                            message=f"Uploaded '{src}'",
                        )
                    )
            else:
                if on_build_logs:
                    on_build_logs(
                        LogEntry(
                            timestamp=datetime.now(),
                            level="info",
                            message=f"Skipping upload of '{src}', already cached",
                        )
                    )

        await asyncio.gather(
            *(
                _upload_one(index, file_upload)
                for index, file_upload in enumerate(instructions_with_hashes)
            )
        )

        if on_build_logs:
            on_build_logs(
                LogEntry(
                    timestamp=datetime.now(),
                    level="info",
                    message="All file uploads completed",
                )
            )

        # Start build
        if on_build_logs:
            on_build_logs(
                LogEntry(
                    timestamp=datetime.now(),
                    level="info",
                    message="Starting building...",
                )
            )

        await trigger_build(
            api_client,
            template_id,
            build_id,
            template._template._serialize(instructions_with_hashes),
        )

        return BuildInfo(
            template_id=template_id,
            build_id=build_id,
            alias=name,
            name=name,
            tags=response_tags,
        )

    @classmethod
    async def build(
        cls,
        template: TemplateClass,
        name: Optional[str] = None,
        *,
        alias: Optional[str] = None,
        tags: Optional[List[str]] = None,
        cpu_count: Optional[int] = None,
        max_cpu_count: Optional[int] = None,
        memory_mb: Optional[int] = None,
        max_memory_mb: Optional[int] = None,
        min_free_disk_mb: Optional[int] = None,
        skip_cache: bool = False,
        on_build_logs: Optional[Callable[[LogEntry], None]] = None,
        **opts: Unpack[ApiParams],
    ) -> BuildInfo:
        """
        Build and deploy a template to E2B infrastructure.

        :param template: The template to build
        :param name: Template name in 'name' or 'name:tag' format
        :param alias: (Deprecated) Alias name for the template. Use name instead.
        :param tags: Optional additional tags to assign to the template
        :param cpu_count: Number of CPUs allocated to the sandbox.
        :param max_cpu_count: Maximum number of CPUs allocated to the sandbox. Setting it makes the template resizable. Must be at least ``cpu_count``.
        :param memory_mb: Amount of memory in MB allocated to the sandbox.
        :param max_memory_mb: Memory in MiB a sandbox can grow to. Setting it makes the template's memory resizable: sandboxes boot with ``memory_mb`` and can ask for more on create. Must be at least ``memory_mb``, and the difference a multiple of 128 MiB.
        :param min_free_disk_mb: Requested minimum free space after the build steps, in MiB. Growth is best effort and the filesystem is never shrunk. Omit to use the team default or set to 0 to request no growth.
        :param skip_cache: If True, forces a complete rebuild ignoring cache
        :param on_build_logs: Callback function to receive build logs during the build process

        Example
        ```python
        from e2b import AsyncTemplate

        template = (
            AsyncTemplate()
            .from_python_image('3')
            .copy('requirements.txt', '/home/user/')
            .run_cmd('pip install -r /home/user/requirements.txt')
        )

        # Build with single tag
        await AsyncTemplate.build(template, 'my-python-env:v1.0')

        # Build with multiple tags
        await AsyncTemplate.build(template, 'my-python-env', tags=['v1.1.0', 'stable'])
        ```
        """
        name = normalize_build_arguments(name, alias)

        try:
            if on_build_logs:
                on_build_logs(
                    LogEntryStart(
                        timestamp=datetime.now(),
                        message="Build started",
                    )
                )

            api_params = cls._resolve_api_params(**opts)
            config = ConnectionConfig(**api_params)
            api_client = get_api_client(
                config,
            )

            data = await cls._build(
                api_client,
                template,
                name,
                tags=tags,
                cpu_count=cpu_count,
                max_cpu_count=max_cpu_count,
                memory_mb=memory_mb,
                max_memory_mb=max_memory_mb,
                min_free_disk_mb=min_free_disk_mb,
                skip_cache=skip_cache,
                on_build_logs=on_build_logs,
                # Only honor an explicitly set request_timeout for uploads;
                # otherwise upload_file applies its 1-hour default.
                request_timeout=api_params.get("request_timeout"),
            )

            if on_build_logs:
                on_build_logs(
                    LogEntry(
                        timestamp=datetime.now(),
                        level="info",
                        message="Waiting for logs...",
                    )
                )

            await wait_for_build_finish(
                api_client,
                data.template_id,
                data.build_id,
                on_build_logs,
                logs_refresh_frequency=cls._logs_refresh_frequency,
                stack_traces=template._template._stack_traces,
            )

            return data
        finally:
            if on_build_logs:
                on_build_logs(
                    LogEntryEnd(
                        timestamp=datetime.now(),
                        message="Build finished",
                    )
                )

    @classmethod
    async def build_in_background(
        cls,
        template: TemplateClass,
        name: Optional[str] = None,
        *,
        alias: Optional[str] = None,
        tags: Optional[List[str]] = None,
        cpu_count: Optional[int] = None,
        max_cpu_count: Optional[int] = None,
        memory_mb: Optional[int] = None,
        max_memory_mb: Optional[int] = None,
        min_free_disk_mb: Optional[int] = None,
        skip_cache: bool = False,
        on_build_logs: Optional[Callable[[LogEntry], None]] = None,
        **opts: Unpack[ApiParams],
    ) -> BuildInfo:
        """
        Build and deploy a template to E2B infrastructure without waiting for completion.

        :param template: The template to build
        :param name: Template name in 'name' or 'name:tag' format
        :param alias: (Deprecated) Alias name for the template. Use name instead.
        :param tags: Optional additional tags to assign to the template
        :param cpu_count: Number of CPUs allocated to the sandbox.
        :param max_cpu_count: Maximum number of CPUs allocated to the sandbox. Setting it makes the template resizable. Must be at least ``cpu_count``.
        :param memory_mb: Amount of memory in MB allocated to the sandbox.
        :param max_memory_mb: Memory in MiB a sandbox can grow to. Setting it makes the template's memory resizable: sandboxes boot with ``memory_mb`` and can ask for more on create. Must be at least ``memory_mb``, and the difference a multiple of 128 MiB.
        :param min_free_disk_mb: Requested minimum free space after the build steps, in MiB. Growth is best effort and the filesystem is never shrunk. Omit to use the team default or set to 0 to request no growth.
        :param skip_cache: If True, forces a complete rebuild ignoring cache
        :return: BuildInfo containing the template ID and build ID

        Example
        ```python
        from e2b import AsyncTemplate

        template = (
            AsyncTemplate()
            .from_python_image('3')
            .run_cmd('echo "test"')
            .set_start_cmd('echo "Hello"', 'sleep 1')
        )

        # Build with single tag
        build_info = await AsyncTemplate.build_in_background(template, 'my-python-env:v1.0')

        # Build with multiple tags
        build_info = await AsyncTemplate.build_in_background(template, 'my-python-env', tags=['v1.1.0', 'stable'])
        ```
        """
        name = normalize_build_arguments(name, alias)

        api_params = cls._resolve_api_params(**opts)
        config = ConnectionConfig(**api_params)
        api_client = get_api_client(
            config,
        )

        return await cls._build(
            api_client,
            template,
            name,
            tags=tags,
            cpu_count=cpu_count,
            max_cpu_count=max_cpu_count,
            memory_mb=memory_mb,
            max_memory_mb=max_memory_mb,
            min_free_disk_mb=min_free_disk_mb,
            skip_cache=skip_cache,
            on_build_logs=on_build_logs,
            # Only honor an explicitly set request_timeout for uploads;
            # otherwise upload_file applies its 1-hour default.
            request_timeout=api_params.get("request_timeout"),
        )

    @classmethod
    async def get_build_status(
        cls,
        build_info: BuildInfo,
        logs_offset: Optional[int] = None,
        **opts: Unpack[ApiParams],
    ):
        """
        Get the status of a build.

        :param build_info: Build identifiers returned from build_in_background
        :param logs_offset: Offset for fetching logs; when omitted, the API default applies
        :return: TemplateBuild containing the build status and logs

        Example
        ```python
        from e2b import AsyncTemplate

        build_info = await AsyncTemplate.build_in_background(template, alias='my-template')
        status = await AsyncTemplate.get_build_status(build_info)
        ```
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))
        api_client = get_api_client(
            config,
        )
        return await get_build_status(
            api_client,
            build_info.template_id,
            build_info.build_id,
            logs_offset,
        )

    @classmethod
    async def exists(
        cls,
        name: str,
        **opts: Unpack[ApiParams],
    ) -> bool:
        """
        Check if a template with the given name exists.

        :param name: Template name to check
        :return: True if the name exists, False otherwise

        Example
        ```python
        from e2b import AsyncTemplate

        exists = await AsyncTemplate.exists('my-python-env')
        if exists:
            print('Template exists!')
        ```
        """

        return await cls.alias_exists(name, **opts)

    @classmethod
    async def alias_exists(
        cls,
        alias: str,
        **opts: Unpack[ApiParams],
    ) -> bool:
        """
        Check if a template with the given alias exists.

        Deprecated Use `exists` instead.

        :param alias: Template alias to check
        :return: True if the alias exists, False otherwise

        Example
        ```python
        from e2b import AsyncTemplate

        exists = await AsyncTemplate.alias_exists('my-python-env')
        if exists:
            print('Template exists!')
        ```
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))
        api_client = get_api_client(
            config,
        )

        return await check_alias_exists(api_client, alias)

    @classmethod
    async def assign_tags(
        cls,
        target_name: str,
        tags: Union[str, List[str]],
        **opts: Unpack[ApiParams],
    ) -> TemplateTagInfo:
        """
        Assign tag(s) to an existing template build.

        :param target_name: Template name in 'name:tag' format (the source build to tag from)
        :param tags: Tag or tags to assign
        :return: TemplateTagInfo with build_id and assigned tags

        Example
        ```python
        from e2b import AsyncTemplate

        # Assign a single tag
        result = await AsyncTemplate.assign_tags('my-template:v1.0', 'production')

        # Assign multiple tags
        result = await AsyncTemplate.assign_tags('my-template:v1.0', ['production', 'stable'])
        ```
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))
        api_client = get_api_client(
            config,
        )

        normalized_tags = [tags] if isinstance(tags, str) else tags
        return await assign_tags(api_client, target_name, normalized_tags)

    @classmethod
    async def remove_tags(
        cls,
        name: str,
        tags: Union[str, List[str]],
        **opts: Unpack[ApiParams],
    ) -> None:
        """
        Remove tag(s) from a template.

        :param name: Template name
        :param tags: Tag or tags to remove

        Example
        ```python
        from e2b import AsyncTemplate

        # Remove a single tag
        await AsyncTemplate.remove_tags('my-template', 'production')

        # Remove multiple tags
        await AsyncTemplate.remove_tags('my-template', ['production', 'stable'])
        ```
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))
        api_client = get_api_client(
            config,
        )

        normalized_tags = [tags] if isinstance(tags, str) else tags
        await remove_tags(api_client, name, normalized_tags)

    @classmethod
    async def get_tags(
        cls,
        template_id: str,
        **opts: Unpack[ApiParams],
    ) -> List[TemplateTag]:
        """
        Get all tags for a template.

        :param template_id: Template ID or name
        :return: List of TemplateTag with tag name, build_id, and created_at

        Example
        ```python
        from e2b import AsyncTemplate

        tags = await AsyncTemplate.get_tags('my-template')
        for tag in tags:
            print(f"Tag: {tag.tag}, Build: {tag.build_id}, Created: {tag.created_at}")
        ```
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))
        api_client = get_api_client(
            config,
        )

        return await get_template_tags(api_client, template_id)

    @classmethod
    async def get_info(
        cls,
        name_or_id: str,
        **opts: Unpack[ApiParams],
    ) -> TemplateDetail:
        """
        Get a template with its default build.

        `default_build` is the build sandboxes start from, and is not set until one
        is ready. `build_status` follows the latest build tagged `default`, so it can
        show a rebuild that is still running. For the build another tag points at,
        use `list_builds(name_or_id, tags=[tag])`.

        :param name_or_id: Name or ID of one of your team's templates, without a tag
        :return: The template ID, names, visibility, `build_status` of the latest
            `default`-tagged build, build and spawn counts, timestamps, and
            `default_build` (its build ID, status, `cpu_count`, `max_cpu_count`,
            `memory_mb`, `max_memory_mb` and disk size); `default_build` is `None`
            until a build is ready
        :raises InvalidArgumentException: If `name_or_id` is not a name or ID, or includes a tag
        :raises TemplateNotFoundException: If the template is not found

        Example
        ```python
        info = await AsyncTemplate.get_info('my-template')
        if info.default_build:
            print(info.default_build.cpu_count, info.default_build.max_cpu_count)
        ```
        """
        validate_name_or_id_without_tag(name_or_id)

        config = ConnectionConfig(**cls._resolve_api_params(**opts))
        api_client = get_api_client(
            config,
        )

        return await get_template_info(api_client, name_or_id)

    @classmethod
    def list_builds(
        cls,
        name_or_id: str,
        *,
        statuses: Optional[List[TemplateBuildStatus]] = None,
        tags: Optional[List[str]] = None,
        limit: Optional[int] = None,
        next_token: Optional[str] = None,
        **opts: Unpack[ApiParams],
    ) -> AsyncTemplateBuildPaginator:
        """
        List the builds of a template, newest first.

        :param name_or_id: Name or ID of one of your team's templates, without a tag
        :param statuses: Statuses. Only builds with one of them are listed.
        :param tags: Tags. Only the builds they point at are listed. A tag points only
            at a ready build, so a tag with no ready build gives an empty page.
        :param limit: Maximum number of builds per page, at most 100. Defaults to 100.
        :param next_token: Token to the next page.

        :return: Paginator over the builds, each with the tags that point at it.
            Fetching a page raises `TemplateNotFoundException` if the template is
            not found. Drain it page by page:

            ```python
            paginator = AsyncTemplate.list_builds('my-template')
            while paginator.has_next:
                builds = await paginator.next_items()
            ```
        :raises InvalidArgumentException: If `name_or_id` is not a name or ID or includes
            a tag, a filter is not a list, a status is unknown, or a tag is empty or
            contains a comma

        Example
        ```python
        # The build the `v2` tag points at, with its CPU counts
        builds = await AsyncTemplate.list_builds('my-template', tags=['v2']).next_items()
        if builds:
            print(builds[0].cpu_count, builds[0].max_cpu_count)
        ```
        """
        return AsyncTemplateBuildPaginator(
            name_or_id,
            statuses=statuses,
            tags=tags,
            limit=limit,
            next_token=next_token,
            **cls._resolve_api_params(**opts),
        )

    @classmethod
    def list(
        cls,
        *,
        limit: Optional[int] = None,
        next_token: Optional[str] = None,
        **opts: Unpack[ApiParams],
    ) -> AsyncTemplatePaginator:
        """
        List the project's templates.

        :param limit: Maximum number of templates to return per page. Defaults to 100.
        :param next_token: Token to the next page.

        :return: Paginator over the project's templates. Drain it page by page:

            ```python
            paginator = AsyncTemplate.list(limit=50)
            while paginator.has_next:
                templates = await paginator.next_items()
            ```
        """
        return AsyncTemplatePaginator(
            limit=limit,
            next_token=next_token,
            **cls._resolve_api_params(**opts),
        )

    @classmethod
    async def delete(
        cls,
        name_or_id: str,
        **opts: Unpack[ApiParams],
    ) -> bool:
        """
        Delete a template or snapshot.

        :param name_or_id: Template or snapshot name or ID
        :return: True if the template was deleted, False if it was not found
        :raises TemplateException: If the API returns an error other than not found

        Example
        ```python
        from e2b import AsyncTemplate

        deleted = await AsyncTemplate.delete('my-template')
        ```
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))
        api_client = get_api_client(
            config,
        )

        return await delete_template(api_client, name_or_id)
