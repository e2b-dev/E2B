from http import HTTPStatus
from typing import Any, Optional, Union

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.error import Error
from ...models.volume_entry_stat import VolumeEntryStat
from ...types import UNSET, Response


def _get_kwargs(
    volume_id: str,
    *,
    path: str,
) -> dict[str, Any]:
    params: dict[str, Any] = {}

    params["path"] = path

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": f"/volumecontent/{volume_id}/path",
        "params": params,
    }

    return _kwargs


def _parse_response(
    *, client: Union[AuthenticatedClient, Client], response: httpx.Response
) -> Optional[Union[Error, VolumeEntryStat]]:
    if response.status_code in {404, 413} and not response.content:
        return None
    if response.status_code == 200:
        response_200 = VolumeEntryStat.from_dict(response.json())

        return response_200
    if response.status_code == 404:
        response_404 = Error.from_dict(response.json())

        return response_404
    if response.status_code == 413:
        response_413 = Error.from_dict(response.json())

        return response_413
    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(
    *, client: Union[AuthenticatedClient, Client], response: httpx.Response
) -> Response[Union[Error, VolumeEntryStat]]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    volume_id: str,
    *,
    client: Union[AuthenticatedClient, Client],
    path: str,
) -> Response[Union[Error, VolumeEntryStat]]:
    """Get path information

    Args:
        volume_id (str):
        path (str):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Union[Error, VolumeEntryStat]]
    """

    kwargs = _get_kwargs(
        volume_id=volume_id,
        path=path,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    volume_id: str,
    *,
    client: Union[AuthenticatedClient, Client],
    path: str,
) -> Optional[Union[Error, VolumeEntryStat]]:
    """Get path information

    Args:
        volume_id (str):
        path (str):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Union[Error, VolumeEntryStat]
    """

    return sync_detailed(
        volume_id=volume_id,
        client=client,
        path=path,
    ).parsed


async def asyncio_detailed(
    volume_id: str,
    *,
    client: Union[AuthenticatedClient, Client],
    path: str,
) -> Response[Union[Error, VolumeEntryStat]]:
    """Get path information

    Args:
        volume_id (str):
        path (str):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Union[Error, VolumeEntryStat]]
    """

    kwargs = _get_kwargs(
        volume_id=volume_id,
        path=path,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    volume_id: str,
    *,
    client: Union[AuthenticatedClient, Client],
    path: str,
) -> Optional[Union[Error, VolumeEntryStat]]:
    """Get path information

    Args:
        volume_id (str):
        path (str):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Union[Error, VolumeEntryStat]
    """

    return (
        await asyncio_detailed(
            volume_id=volume_id,
            client=client,
            path=path,
        )
    ).parsed
