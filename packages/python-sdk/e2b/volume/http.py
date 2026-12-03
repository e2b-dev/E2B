from typing import Any, cast

from e2b.api.http import HttpClient
from e2b.volume.client import AsyncClient, Client


class VolumeApiClient(HttpClient):
    """The client for the volume content API calls."""

    def __init__(self, **kwargs: Any):
        super().__init__(client_class=Client, async_client_class=AsyncClient, **kwargs)

    @property
    def api(self) -> Client:
        return cast(Client, super().api)

    @property
    def async_api(self) -> AsyncClient:
        return cast(AsyncClient, super().async_api)
