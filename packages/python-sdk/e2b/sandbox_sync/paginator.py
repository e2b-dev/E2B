import urllib.parse
from typing import Optional, List, Unpack

from e2b.api import handle_api_exception
from e2b.connection_config import ApiParams, ConnectionConfig, merge_api_params
from e2b.api.control_plane import call_control_plane, get_control_plane
from e2b.exceptions import InvalidArgumentException
from e2b.sandbox.sandbox_api import (
    SandboxPaginatorBase,
    SandboxInfo,
    SnapshotPaginatorBase,
    SnapshotInfo,
)
from e2b.api.client_sync import get_api_client


class SandboxPaginator(SandboxPaginatorBase):
    """
    Paginator for listing sandboxes.

    Example:
    ```python
    paginator = Sandbox.list()

    while paginator.has_next:
        sandboxes = paginator.next_items()
        print(sandboxes)
    ```
    """

    def next_items(self, **opts: Unpack[ApiParams]) -> List[SandboxInfo]:
        """
        Returns the next page of sandboxes.

        Call this method only if `has_next` is `True`, otherwise it will raise an exception.

        :param opts: Per-call connection options (e.g. `api_key`, `domain`,
            `headers`, `request_timeout`). When provided, this call uses these
            options on top of the ones the paginator was constructed with.

        :returns: List of sandboxes
        """
        if not self.has_next:
            raise Exception("No more items to fetch")

        # Convert filters to the format expected by the API
        metadata: Optional[str] = None
        if self.query and self.query.metadata:
            quoted_metadata = {
                urllib.parse.quote(k): urllib.parse.quote(v)
                for k, v in self.query.metadata.items()
            }
            metadata = urllib.parse.urlencode(quoted_metadata)

        if self.order is not None and self.order not in ("asc", "desc"):
            raise InvalidArgumentException(
                f"Invalid order {self.order!r}, expected 'asc' or 'desc'"
            )

        config = ConnectionConfig(**merge_api_params(self._opts, opts))
        cp = get_control_plane(get_api_client(config))
        res = call_control_plane(
            lambda: cp.sandboxes.with_raw_response.list(
                metadata=metadata if metadata else None,
                state=self.query.state if self.query and self.query.state else None,
                started_after=(
                    self.query.started_after.astimezone()
                    if self.query and self.query.started_after
                    else None
                ),
                template=(
                    self.query.template if self.query and self.query.template else None
                ),
                order=self.order,
                limit=self.limit if self.limit else None,
                next_token=self._next_token if self._next_token else None,
            )
        )

        if res.status_code >= 300:
            raise handle_api_exception(res)

        self._update_pagination(res.headers)

        if res.parsed is None:
            return []

        return [SandboxInfo._from_listed_sandbox(sandbox) for sandbox in res.parsed]


class SnapshotPaginator(SnapshotPaginatorBase):
    """
    Paginator for listing snapshots.

    Example:
    ```python
    paginator = Sandbox.list_snapshots()

    while paginator.has_next:
        snapshots = paginator.next_items()
        print(snapshots)
    ```
    """

    def next_items(self, **opts: Unpack[ApiParams]) -> List[SnapshotInfo]:
        """
        Returns the next page of snapshots.

        Call this method only if `has_next` is `True`, otherwise it will raise an exception.

        :param opts: Per-call connection options (e.g. `api_key`, `domain`,
            `headers`, `request_timeout`). When provided, this call uses these
            options on top of the ones the paginator was constructed with.

        :returns: List of snapshots
        """
        if not self.has_next:
            raise Exception("No more items to fetch")

        config = ConnectionConfig(**merge_api_params(self._opts, opts))
        cp = get_control_plane(get_api_client(config))
        res = call_control_plane(
            lambda: cp.snapshots.with_raw_response.list(
                sandbox_id=self.sandbox_id if self.sandbox_id else None,
                name=self.name if self.name else None,
                limit=self.limit if self.limit else None,
                next_token=self._next_token if self._next_token else None,
            )
        )

        if res.status_code >= 300:
            raise handle_api_exception(res)

        self._update_pagination(res.headers)

        if res.parsed is None:
            return []

        return [
            SnapshotInfo(
                snapshot_id=snapshot.snapshot_id,
                names=list(snapshot.names) if snapshot.names else [],
            )
            for snapshot in res.parsed
        ]
