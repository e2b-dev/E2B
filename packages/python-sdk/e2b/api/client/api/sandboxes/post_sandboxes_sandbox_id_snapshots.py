from http import HTTPStatus
from typing import Any, Optional, Union

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.error import Error
from ...models.sandbox_snapshot_request import SandboxSnapshotRequest
from ...models.snapshot_info import SnapshotInfo
from ...types import UNSET, Response, Unset


def _get_kwargs(
    sandbox_id: str,
    *,
    body: SandboxSnapshotRequest,
    idempotency_key: Union[Unset, str] = UNSET,
) -> dict[str, Any]:
    headers: dict[str, Any] = {}
    if not isinstance(idempotency_key, Unset):
        headers["Idempotency-Key"] = idempotency_key

    _kwargs: dict[str, Any] = {
        "method": "post",
        "url": f"/sandboxes/{sandbox_id}/snapshots",
    }

    _kwargs["json"] = body.to_dict()

    headers["Content-Type"] = "application/json"

    _kwargs["headers"] = headers
    return _kwargs


def _parse_response(
    *, client: Union[AuthenticatedClient, Client], response: httpx.Response
) -> Optional[Union[Error, SnapshotInfo]]:
    if (
        response.status_code in {400, 401, 404, 409, 422, 429, 500, 503}
        and not response.content
    ):
        return None
    if response.status_code == 201:
        response_201 = SnapshotInfo.from_dict(response.json())

        return response_201
    if response.status_code == 400:
        response_400 = Error.from_dict(response.json())

        return response_400
    if response.status_code == 401:
        response_401 = Error.from_dict(response.json())

        return response_401
    if response.status_code == 404:
        response_404 = Error.from_dict(response.json())

        return response_404
    if response.status_code == 409:
        response_409 = Error.from_dict(response.json())

        return response_409
    if response.status_code == 422:
        response_422 = Error.from_dict(response.json())

        return response_422
    if response.status_code == 429:
        response_429 = Error.from_dict(response.json())

        return response_429
    if response.status_code == 500:
        response_500 = Error.from_dict(response.json())

        return response_500
    if response.status_code == 503:
        response_503 = Error.from_dict(response.json())

        return response_503
    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(
    *, client: Union[AuthenticatedClient, Client], response: httpx.Response
) -> Response[Union[Error, SnapshotInfo]]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    sandbox_id: str,
    *,
    client: AuthenticatedClient,
    body: SandboxSnapshotRequest,
    idempotency_key: Union[Unset, str] = UNSET,
) -> Response[Union[Error, SnapshotInfo]]:
    """Create snapshot

     Create a persistent snapshot from the sandbox's current state. Snapshots can be used to create new
    sandboxes and persist beyond the original sandbox's lifetime.

    Args:
        sandbox_id (str):
        idempotency_key (Union[Unset, str]):
        body (SandboxSnapshotRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Union[Error, SnapshotInfo]]
    """

    kwargs = _get_kwargs(
        sandbox_id=sandbox_id,
        body=body,
        idempotency_key=idempotency_key,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    sandbox_id: str,
    *,
    client: AuthenticatedClient,
    body: SandboxSnapshotRequest,
    idempotency_key: Union[Unset, str] = UNSET,
) -> Optional[Union[Error, SnapshotInfo]]:
    """Create snapshot

     Create a persistent snapshot from the sandbox's current state. Snapshots can be used to create new
    sandboxes and persist beyond the original sandbox's lifetime.

    Args:
        sandbox_id (str):
        idempotency_key (Union[Unset, str]):
        body (SandboxSnapshotRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Union[Error, SnapshotInfo]
    """

    return sync_detailed(
        sandbox_id=sandbox_id,
        client=client,
        body=body,
        idempotency_key=idempotency_key,
    ).parsed


async def asyncio_detailed(
    sandbox_id: str,
    *,
    client: AuthenticatedClient,
    body: SandboxSnapshotRequest,
    idempotency_key: Union[Unset, str] = UNSET,
) -> Response[Union[Error, SnapshotInfo]]:
    """Create snapshot

     Create a persistent snapshot from the sandbox's current state. Snapshots can be used to create new
    sandboxes and persist beyond the original sandbox's lifetime.

    Args:
        sandbox_id (str):
        idempotency_key (Union[Unset, str]):
        body (SandboxSnapshotRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Union[Error, SnapshotInfo]]
    """

    kwargs = _get_kwargs(
        sandbox_id=sandbox_id,
        body=body,
        idempotency_key=idempotency_key,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    sandbox_id: str,
    *,
    client: AuthenticatedClient,
    body: SandboxSnapshotRequest,
    idempotency_key: Union[Unset, str] = UNSET,
) -> Optional[Union[Error, SnapshotInfo]]:
    """Create snapshot

     Create a persistent snapshot from the sandbox's current state. Snapshots can be used to create new
    sandboxes and persist beyond the original sandbox's lifetime.

    Args:
        sandbox_id (str):
        idempotency_key (Union[Unset, str]):
        body (SandboxSnapshotRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Union[Error, SnapshotInfo]
    """

    return (
        await asyncio_detailed(
            sandbox_id=sandbox_id,
            client=client,
            body=body,
            idempotency_key=idempotency_key,
        )
    ).parsed
