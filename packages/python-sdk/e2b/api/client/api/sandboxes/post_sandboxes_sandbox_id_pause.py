from http import HTTPStatus
from typing import Any, Optional, Union, cast

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.error import Error
from ...models.sandbox_pause_request import SandboxPauseRequest
from ...types import Response


def _get_kwargs(
    sandbox_id: str,
    *,
    body: SandboxPauseRequest,
) -> dict[str, Any]:
    headers: dict[str, Any] = {}

    _kwargs: dict[str, Any] = {
        "method": "post",
        "url": f"/sandboxes/{sandbox_id}/pause",
    }

    _kwargs["json"] = body.to_dict()

    headers["Content-Type"] = "application/json"

    _kwargs["headers"] = headers
    return _kwargs


def _parse_response(
    *, client: Union[AuthenticatedClient, Client], response: httpx.Response
) -> Optional[Union[Any, Error]]:
    if (
        response.status_code in {400, 401, 404, 409, 429, 500, 503}
        and not response.content
    ):
        return None
    if response.status_code == 204:
        response_204 = cast(Any, None)
        return response_204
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
) -> Response[Union[Any, Error]]:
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
    body: SandboxPauseRequest,
) -> Response[Union[Any, Error]]:
    """Pause sandbox

     Pause the sandbox. Answers 503 and leaves the sandbox running when it cannot be paused right now:
    its node is busy, it is being snapshotted, or `requireHealthyGuest` was set and the sandbox guest
    agent is not responding; retry later.

    Args:
        sandbox_id (str):
        body (SandboxPauseRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Union[Any, Error]]
    """

    kwargs = _get_kwargs(
        sandbox_id=sandbox_id,
        body=body,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    sandbox_id: str,
    *,
    client: AuthenticatedClient,
    body: SandboxPauseRequest,
) -> Optional[Union[Any, Error]]:
    """Pause sandbox

     Pause the sandbox. Answers 503 and leaves the sandbox running when it cannot be paused right now:
    its node is busy, it is being snapshotted, or `requireHealthyGuest` was set and the sandbox guest
    agent is not responding; retry later.

    Args:
        sandbox_id (str):
        body (SandboxPauseRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Union[Any, Error]
    """

    return sync_detailed(
        sandbox_id=sandbox_id,
        client=client,
        body=body,
    ).parsed


async def asyncio_detailed(
    sandbox_id: str,
    *,
    client: AuthenticatedClient,
    body: SandboxPauseRequest,
) -> Response[Union[Any, Error]]:
    """Pause sandbox

     Pause the sandbox. Answers 503 and leaves the sandbox running when it cannot be paused right now:
    its node is busy, it is being snapshotted, or `requireHealthyGuest` was set and the sandbox guest
    agent is not responding; retry later.

    Args:
        sandbox_id (str):
        body (SandboxPauseRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Union[Any, Error]]
    """

    kwargs = _get_kwargs(
        sandbox_id=sandbox_id,
        body=body,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    sandbox_id: str,
    *,
    client: AuthenticatedClient,
    body: SandboxPauseRequest,
) -> Optional[Union[Any, Error]]:
    """Pause sandbox

     Pause the sandbox. Answers 503 and leaves the sandbox running when it cannot be paused right now:
    its node is busy, it is being snapshotted, or `requireHealthyGuest` was set and the sandbox guest
    agent is not responding; retry later.

    Args:
        sandbox_id (str):
        body (SandboxPauseRequest):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Union[Any, Error]
    """

    return (
        await asyncio_detailed(
            sandbox_id=sandbox_id,
            client=client,
            body=body,
        )
    ).parsed
