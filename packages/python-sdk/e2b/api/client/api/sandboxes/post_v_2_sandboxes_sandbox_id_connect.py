from http import HTTPStatus
from typing import Any, Optional, Union

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.connect_sandbox_v2 import ConnectSandboxV2
from ...models.error import Error
from ...models.sandbox import Sandbox
from ...types import Response


def _get_kwargs(
    sandbox_id: str,
    *,
    body: ConnectSandboxV2,
) -> dict[str, Any]:
    headers: dict[str, Any] = {}

    _kwargs: dict[str, Any] = {
        "method": "post",
        "url": f"/v2/sandboxes/{sandbox_id}/connect",
    }

    _kwargs["json"] = body.to_dict()

    headers["Content-Type"] = "application/json"

    _kwargs["headers"] = headers
    return _kwargs


def _parse_response(
    *, client: Union[AuthenticatedClient, Client], response: httpx.Response
) -> Optional[Union[Error, Sandbox]]:
    if (
        response.status_code in {400, 401, 404, 409, 429, 500, 503, 504}
        and not response.content
    ):
        return None
    if response.status_code == 200:
        response_200 = Sandbox.from_dict(response.json())

        return response_200
    if response.status_code == 201:
        response_201 = Sandbox.from_dict(response.json())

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
    if response.status_code == 429:
        response_429 = Error.from_dict(response.json())

        return response_429
    if response.status_code == 500:
        response_500 = Error.from_dict(response.json())

        return response_500
    if response.status_code == 503:
        response_503 = Error.from_dict(response.json())

        return response_503
    if response.status_code == 504:
        response_504 = Error.from_dict(response.json())

        return response_504
    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(
    *, client: Union[AuthenticatedClient, Client], response: httpx.Response
) -> Response[Union[Error, Sandbox]]:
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
    body: ConnectSandboxV2,
) -> Response[Union[Error, Sandbox]]:
    """Connect sandbox (v2)

     Returns sandbox details. If the sandbox is paused, it will be resumed. TTL is only extended. The
    request body is optional; an omitted timeout defaults to 300 seconds. Answers 409 with error_code
    sandbox_snapshot_guest_agent_unresponsive when the paused sandbox's snapshot was taken while its
    guest agent was not responding and the request did not ask for `memory: false`.

    Args:
        sandbox_id (str):
        body (ConnectSandboxV2):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Union[Error, Sandbox]]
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
    body: ConnectSandboxV2,
) -> Optional[Union[Error, Sandbox]]:
    """Connect sandbox (v2)

     Returns sandbox details. If the sandbox is paused, it will be resumed. TTL is only extended. The
    request body is optional; an omitted timeout defaults to 300 seconds. Answers 409 with error_code
    sandbox_snapshot_guest_agent_unresponsive when the paused sandbox's snapshot was taken while its
    guest agent was not responding and the request did not ask for `memory: false`.

    Args:
        sandbox_id (str):
        body (ConnectSandboxV2):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Union[Error, Sandbox]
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
    body: ConnectSandboxV2,
) -> Response[Union[Error, Sandbox]]:
    """Connect sandbox (v2)

     Returns sandbox details. If the sandbox is paused, it will be resumed. TTL is only extended. The
    request body is optional; an omitted timeout defaults to 300 seconds. Answers 409 with error_code
    sandbox_snapshot_guest_agent_unresponsive when the paused sandbox's snapshot was taken while its
    guest agent was not responding and the request did not ask for `memory: false`.

    Args:
        sandbox_id (str):
        body (ConnectSandboxV2):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Union[Error, Sandbox]]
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
    body: ConnectSandboxV2,
) -> Optional[Union[Error, Sandbox]]:
    """Connect sandbox (v2)

     Returns sandbox details. If the sandbox is paused, it will be resumed. TTL is only extended. The
    request body is optional; an omitted timeout defaults to 300 seconds. Answers 409 with error_code
    sandbox_snapshot_guest_agent_unresponsive when the paused sandbox's snapshot was taken while its
    guest agent was not responding and the request did not ask for `memory: false`.

    Args:
        sandbox_id (str):
        body (ConnectSandboxV2):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Union[Error, Sandbox]
    """

    return (
        await asyncio_detailed(
            sandbox_id=sandbox_id,
            client=client,
            body=body,
        )
    ).parsed
