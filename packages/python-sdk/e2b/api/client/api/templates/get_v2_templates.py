from http import HTTPStatus
from typing import Any, Optional, Union

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.error import Error
from ...models.template import Template
from ...types import UNSET, Response, Unset


def _get_kwargs(
    *,
    team_id: Union[Unset, str] = UNSET,
    next_token: Union[Unset, str] = UNSET,
    limit: Union[Unset, int] = 100,
) -> dict[str, Any]:
    params: dict[str, Any] = {}

    params["teamID"] = team_id

    params["nextToken"] = next_token

    params["limit"] = limit

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/v2/templates",
        "params": params,
    }

    return _kwargs


def _parse_response(
    *, client: Union[AuthenticatedClient, Client], response: httpx.Response
) -> Optional[Union[Error, list["Template"]]]:
    if response.status_code in {400, 401, 403, 429, 500} and not response.content:
        return None
    if response.status_code == 200:
        response_200 = []
        _response_200 = response.json()
        for response_200_item_data in _response_200:
            response_200_item = Template.from_dict(response_200_item_data)

            response_200.append(response_200_item)

        return response_200
    if response.status_code == 400:
        response_400 = Error.from_dict(response.json())

        return response_400
    if response.status_code == 401:
        response_401 = Error.from_dict(response.json())

        return response_401
    if response.status_code == 403:
        response_403 = Error.from_dict(response.json())

        return response_403
    if response.status_code == 429:
        response_429 = Error.from_dict(response.json())

        return response_429
    if response.status_code == 500:
        response_500 = Error.from_dict(response.json())

        return response_500
    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(
    *, client: Union[AuthenticatedClient, Client], response: httpx.Response
) -> Response[Union[Error, list["Template"]]]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    *,
    client: AuthenticatedClient,
    team_id: Union[Unset, str] = UNSET,
    next_token: Union[Unset, str] = UNSET,
    limit: Union[Unset, int] = 100,
) -> Response[Union[Error, list["Template"]]]:
    """List templates (v2)

     List all templates

    Args:
        team_id (Union[Unset, str]): Identifier of the team, as its UUID or its public project ID
            (prj_)
        next_token (Union[Unset, str]):
        limit (Union[Unset, int]):  Default: 100.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Union[Error, list['Template']]]
    """

    kwargs = _get_kwargs(
        team_id=team_id,
        next_token=next_token,
        limit=limit,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    *,
    client: AuthenticatedClient,
    team_id: Union[Unset, str] = UNSET,
    next_token: Union[Unset, str] = UNSET,
    limit: Union[Unset, int] = 100,
) -> Optional[Union[Error, list["Template"]]]:
    """List templates (v2)

     List all templates

    Args:
        team_id (Union[Unset, str]): Identifier of the team, as its UUID or its public project ID
            (prj_)
        next_token (Union[Unset, str]):
        limit (Union[Unset, int]):  Default: 100.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Union[Error, list['Template']]
    """

    return sync_detailed(
        client=client,
        team_id=team_id,
        next_token=next_token,
        limit=limit,
    ).parsed


async def asyncio_detailed(
    *,
    client: AuthenticatedClient,
    team_id: Union[Unset, str] = UNSET,
    next_token: Union[Unset, str] = UNSET,
    limit: Union[Unset, int] = 100,
) -> Response[Union[Error, list["Template"]]]:
    """List templates (v2)

     List all templates

    Args:
        team_id (Union[Unset, str]): Identifier of the team, as its UUID or its public project ID
            (prj_)
        next_token (Union[Unset, str]):
        limit (Union[Unset, int]):  Default: 100.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Union[Error, list['Template']]]
    """

    kwargs = _get_kwargs(
        team_id=team_id,
        next_token=next_token,
        limit=limit,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    *,
    client: AuthenticatedClient,
    team_id: Union[Unset, str] = UNSET,
    next_token: Union[Unset, str] = UNSET,
    limit: Union[Unset, int] = 100,
) -> Optional[Union[Error, list["Template"]]]:
    """List templates (v2)

     List all templates

    Args:
        team_id (Union[Unset, str]): Identifier of the team, as its UUID or its public project ID
            (prj_)
        next_token (Union[Unset, str]):
        limit (Union[Unset, int]):  Default: 100.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Union[Error, list['Template']]
    """

    return (
        await asyncio_detailed(
            client=client,
            team_id=team_id,
            next_token=next_token,
            limit=limit,
        )
    ).parsed
