from typing import Dict, List, Optional, Unpack

from e2b.api import handle_api_exception
from e2b.api.client.api.secrets import (
    delete_secrets_secret_id,
    get_secrets,
    get_secrets_secret_id,
    post_secrets,
    post_secrets_secret_id,
)
from e2b.api.client.models import (
    Error,
    NewSecret as NewSecretModel,
    SecretMetadata as SecretMetadataModel,
    SecretUpdate as SecretUpdateModel,
)
from e2b.api.client.types import UNSET
from e2b.api.client_async import get_api_client
from e2b.connection_config import ApiParams, ConnectionConfig, merge_api_params
from e2b.exceptions import SecretException, SecretNotFoundException
from e2b.secret.base import SecretBase, SecretPaginatorBase
from e2b.secret.types import SecretInfo


def _metadata_model(metadata: Optional[Dict[str, str]]) -> SecretMetadataModel:
    model = SecretMetadataModel()
    if metadata:
        model.additional_properties = dict(metadata)
    return model


class AsyncSecretPaginator(SecretPaginatorBase):
    """
    Paginator for listing secrets.

    Example:
    ```python
    paginator = AsyncSecret.list()

    while paginator.has_next:
        secrets = await paginator.next_items()
        print(secrets)
    ```
    """

    async def next_items(self, **opts: Unpack[ApiParams]) -> List[SecretInfo]:
        """
        Returns the next page of secrets.

        Call this method only if `has_next` is `True`, otherwise it will raise an exception.

        :param opts: Per-call connection options (e.g. `api_key`, `domain`,
            `headers`, `request_timeout`). When provided, this call uses these
            options instead of the ones the paginator was constructed with.

        :return: List of secret metadata.
        """
        if not self.has_next:
            raise Exception("No more items to fetch")

        config = ConnectionConfig(**merge_api_params(self._opts, opts))
        api_client = get_api_client(config)
        res = await get_secrets.asyncio_detailed(
            client=api_client,
            limit=self.limit if self.limit else UNSET,
            next_token=self._next_token if self._next_token else UNSET,
        )

        if res.status_code >= 300:
            raise handle_api_exception(res, SecretException)

        self._update_pagination(res.headers)

        if res.parsed is None:
            return []

        if isinstance(res.parsed, Error):
            raise SecretException(f"{res.parsed.message}: Request failed")

        return [SecretInfo._from_model(secret) for secret in res.parsed]


class AsyncSecret(SecretBase):
    """
    Module for managing E2B secrets and workload identity helpers.

    Secret values are write-only: they are accepted by ``create`` and
    ``update`` but never returned by any read surface.
    """

    @classmethod
    async def create(
        cls,
        name: str,
        value: str,
        metadata: Optional[Dict[str, str]] = None,
        *,
        randomized_placeholder: bool = False,
        **opts: Unpack[ApiParams],
    ) -> SecretInfo:
        """
        Create a new secret and its first value.

        :param name: Name of the secret, unique within the project.
        :param value: Secret value. Write-only — never returned by the API.
        :param metadata: Customer metadata to store with the secret.
        :param randomized_placeholder: Give the secret a randomized
            placeholder instead of its name reference. The secret resolves
            only through that placeholder, which updates cannot change. It
            is returned with the created secret.

        :return: The secret's ID, name, current version (`1` for a new
            secret), metadata, and creation and update times.
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))
        api_client = get_api_client(config)
        res = await post_secrets.asyncio_detailed(
            client=api_client,
            body=NewSecretModel(
                name=name,
                value=value,
                metadata=_metadata_model(metadata) if metadata is not None else UNSET,
                randomized_placeholder=randomized_placeholder or UNSET,
            ),
        )

        if res.status_code >= 300:
            raise handle_api_exception(res, SecretException)

        if res.parsed is None:
            raise Exception("Body of the request is None")

        if isinstance(res.parsed, Error):
            raise SecretException(f"{res.parsed.message}: Request failed")

        return SecretInfo._from_model(res.parsed)

    @classmethod
    async def update(
        cls,
        secret: str,
        value: str,
        metadata: Optional[Dict[str, str]] = None,
        **opts: Unpack[ApiParams],
    ) -> SecretInfo:
        """
        Update a secret's value by storing it as the secret's new version.

        :param secret: Secret ID or name.
        :param value: New secret value. Write-only — never returned by the API.
        :param metadata: Customer metadata to store with the secret. When
            provided, replaces the stored metadata.

        :return: The secret's ID, name, new current version, metadata, and
            creation and update times.
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))
        api_client = get_api_client(config)
        res = await post_secrets_secret_id.asyncio_detailed(
            secret,
            client=api_client,
            body=SecretUpdateModel(
                value=value,
                metadata=_metadata_model(metadata) if metadata is not None else UNSET,
            ),
        )

        if res.status_code == 404:
            raise SecretNotFoundException(f"Secret {secret} not found")

        if res.status_code >= 300:
            raise handle_api_exception(res, SecretException)

        if res.parsed is None:
            raise Exception("Body of the request is None")

        if isinstance(res.parsed, Error):
            raise SecretException(f"{res.parsed.message}: Request failed")

        return SecretInfo._from_model(res.parsed)

    @classmethod
    async def get_info(
        cls,
        secret: str,
        *,
        include_placeholder: Optional[bool] = None,
        **opts: Unpack[ApiParams],
    ) -> SecretInfo:
        """
        Get a secret's metadata.

        :param secret: Secret ID or name.
        :param include_placeholder: Whether to include the secret's
            placeholder. When ``None``, the API includes it for a caller with
            write access. ``False`` returns metadata only. ``True`` requires
            write access and fails when the placeholder is unavailable.

        :return: The secret's ID, name, current version, metadata, and
            creation and update times, plus its placeholder for a caller
            with write access.
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))
        api_client = get_api_client(config)
        res = await get_secrets_secret_id.asyncio_detailed(
            secret,
            client=api_client,
            include_placeholder=UNSET
            if include_placeholder is None
            else include_placeholder,
        )

        if res.status_code == 404:
            raise SecretNotFoundException(f"Secret {secret} not found")

        if res.status_code >= 300:
            raise handle_api_exception(res, SecretException)

        if res.parsed is None:
            raise Exception("Body of the request is None")

        if isinstance(res.parsed, Error):
            raise SecretException(f"{res.parsed.message}: Request failed")

        return SecretInfo._from_model(res.parsed)

    @classmethod
    def list(
        cls,
        limit: Optional[int] = None,
        next_token: Optional[str] = None,
        **opts: Unpack[ApiParams],
    ) -> AsyncSecretPaginator:
        """
        List the project's secrets.

        :param limit: Maximum number of secrets to return per page. Defaults to 100.
        :param next_token: Token to the next page.

        :return: Paginator over the project's secrets. Drain it page by page:

            ```python
            paginator = AsyncSecret.list(limit=50)
            while paginator.has_next:
                secrets = await paginator.next_items()
            ```
        """
        return AsyncSecretPaginator(
            limit=limit,
            next_token=next_token,
            **cls._resolve_api_params(**opts),
        )

    @classmethod
    async def exists(cls, secret: str, **opts: Unpack[ApiParams]) -> bool:
        """
        Check whether a secret exists.

        :param secret: Secret ID or name.

        :return: `True` if the secret exists, `False` otherwise.
        """
        try:
            await cls.get_info(secret, **opts)
            return True
        except SecretNotFoundException:
            return False

    @classmethod
    async def destroy(cls, secret: str, **opts: Unpack[ApiParams]) -> bool:
        """
        Destroy a secret, making all its versions inaccessible.

        :param secret: Secret ID or name.

        :return: `True` if the secret was destroyed, `False` if it was not found.
        """
        config = ConnectionConfig(**cls._resolve_api_params(**opts))
        api_client = get_api_client(config)
        res = await delete_secrets_secret_id.asyncio_detailed(
            secret,
            client=api_client,
        )

        if res.status_code == 404:
            return False

        if res.status_code >= 300:
            raise handle_api_exception(res, SecretException)

        return True
