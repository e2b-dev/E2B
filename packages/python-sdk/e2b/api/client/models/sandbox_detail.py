import datetime
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar, Union, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field
from dateutil.parser import isoparse

from ..models.sandbox_pause_mode import SandboxPauseMode
from ..models.sandbox_state import SandboxState
from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.sandbox_lifecycle import SandboxLifecycle
    from ..models.sandbox_network_config import SandboxNetworkConfig
    from ..models.sandbox_volume_mount import SandboxVolumeMount


T = TypeVar("T", bound="SandboxDetail")


@_attrs_define
class SandboxDetail:
    """
    Attributes:
        template_id (str): Identifier of the template from which is the sandbox created
        sandbox_id (str): Identifier of the sandbox
        client_id (str): Identifier of the client
        started_at (datetime.datetime): Time when the sandbox was started
        end_at (datetime.datetime): Time when the sandbox will expire
        envd_version (str): Version of the envd running in the sandbox
        cpu_count (int): CPU cores for the sandbox
        memory_mb (int): Memory for the sandbox in MiB
        disk_size_mb (int): Disk size for the sandbox in MiB
        state (SandboxState): State of the sandbox
        paused_retention_seconds (Union[None, int]): Seconds the sandbox may stay paused and unused before it is
            deleted. Null when no retention is set.
        expires_at (Union[None, datetime.datetime]): When the paused sandbox will be deleted. Null while the sandbox is
            running or pausing, and when no retention is set.
        alias (Union[Unset, str]): Alias of the template
        envd_unresponsive_at_pause (Union[Unset, bool]): True when the snapshot a paused sandbox would resume from was
            taken while the sandbox guest agent was not responding. A plain resume of it is refused with 409 and error_code
            sandbox_snapshot_guest_agent_unresponsive, because restoring that memory would bring the unresponsive agent
            back; resume it without memory (`memory: false`), which cold-boots the sandbox from its disk. Omitted for a
            running sandbox and for a snapshot whose agent answered.
        envd_access_token (Union[Unset, str]): Access token used for envd communication
        allow_internet_access (Union[None, Unset, bool]): Whether internet access was explicitly enabled or disabled for
            the sandbox. Null means it was not explicitly set.
        domain (Union[None, Unset, str]): Base domain where the sandbox traffic is accessible
        max_cpu_count (Union[Unset, int]): CPU cores for the sandbox
        max_memory_mb (Union[Unset, int]): Memory for the sandbox in MiB
        metadata (Union[Unset, Any]):
        network (Union[Unset, SandboxNetworkConfig]):
        lifecycle (Union[Unset, SandboxLifecycle]): Sandbox lifecycle policy returned by sandbox info.
        pause_mode (Union[Unset, SandboxPauseMode]): What the sandbox's latest pause saved. `full` saved the filesystem
            and the memory, and resuming restores the sandbox where it left off. `filesystem` saved only the filesystem, and
            resuming reboots the sandbox from disk. Returned for a paused sandbox once its pause has finished, and omitted
            while it is still pausing.
        volume_mounts (Union[Unset, list['SandboxVolumeMount']]):
    """

    template_id: str
    sandbox_id: str
    client_id: str
    started_at: datetime.datetime
    end_at: datetime.datetime
    envd_version: str
    cpu_count: int
    memory_mb: int
    disk_size_mb: int
    state: SandboxState
    paused_retention_seconds: Union[None, int]
    expires_at: Union[None, datetime.datetime]
    alias: Union[Unset, str] = UNSET
    envd_unresponsive_at_pause: Union[Unset, bool] = UNSET
    envd_access_token: Union[Unset, str] = UNSET
    allow_internet_access: Union[None, Unset, bool] = UNSET
    domain: Union[None, Unset, str] = UNSET
    max_cpu_count: Union[Unset, int] = UNSET
    max_memory_mb: Union[Unset, int] = UNSET
    metadata: Union[Unset, Any] = UNSET
    network: Union[Unset, "SandboxNetworkConfig"] = UNSET
    lifecycle: Union[Unset, "SandboxLifecycle"] = UNSET
    pause_mode: Union[Unset, SandboxPauseMode] = UNSET
    volume_mounts: Union[Unset, list["SandboxVolumeMount"]] = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        template_id = self.template_id

        sandbox_id = self.sandbox_id

        client_id = self.client_id

        started_at = self.started_at.isoformat()

        end_at = self.end_at.isoformat()

        envd_version = self.envd_version

        cpu_count = self.cpu_count

        memory_mb = self.memory_mb

        disk_size_mb = self.disk_size_mb

        state = self.state.value

        paused_retention_seconds: Union[None, int]
        paused_retention_seconds = self.paused_retention_seconds

        expires_at: Union[None, str]
        if isinstance(self.expires_at, datetime.datetime):
            expires_at = self.expires_at.isoformat()
        else:
            expires_at = self.expires_at

        alias = self.alias

        envd_unresponsive_at_pause = self.envd_unresponsive_at_pause

        envd_access_token = self.envd_access_token

        allow_internet_access: Union[None, Unset, bool]
        if isinstance(self.allow_internet_access, Unset):
            allow_internet_access = UNSET
        else:
            allow_internet_access = self.allow_internet_access

        domain: Union[None, Unset, str]
        if isinstance(self.domain, Unset):
            domain = UNSET
        else:
            domain = self.domain

        max_cpu_count = self.max_cpu_count

        max_memory_mb = self.max_memory_mb

        metadata = self.metadata

        network: Union[Unset, dict[str, Any]] = UNSET
        if not isinstance(self.network, Unset):
            network = self.network.to_dict()

        lifecycle: Union[Unset, dict[str, Any]] = UNSET
        if not isinstance(self.lifecycle, Unset):
            lifecycle = self.lifecycle.to_dict()

        pause_mode: Union[Unset, str] = UNSET
        if not isinstance(self.pause_mode, Unset):
            pause_mode = self.pause_mode.value

        volume_mounts: Union[Unset, list[dict[str, Any]]] = UNSET
        if not isinstance(self.volume_mounts, Unset):
            volume_mounts = []
            for volume_mounts_item_data in self.volume_mounts:
                volume_mounts_item = volume_mounts_item_data.to_dict()
                volume_mounts.append(volume_mounts_item)

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "templateID": template_id,
                "sandboxID": sandbox_id,
                "clientID": client_id,
                "startedAt": started_at,
                "endAt": end_at,
                "envdVersion": envd_version,
                "cpuCount": cpu_count,
                "memoryMB": memory_mb,
                "diskSizeMB": disk_size_mb,
                "state": state,
                "pausedRetentionSeconds": paused_retention_seconds,
                "expiresAt": expires_at,
            }
        )
        if alias is not UNSET:
            field_dict["alias"] = alias
        if envd_unresponsive_at_pause is not UNSET:
            field_dict["envdUnresponsiveAtPause"] = envd_unresponsive_at_pause
        if envd_access_token is not UNSET:
            field_dict["envdAccessToken"] = envd_access_token
        if allow_internet_access is not UNSET:
            field_dict["allowInternetAccess"] = allow_internet_access
        if domain is not UNSET:
            field_dict["domain"] = domain
        if max_cpu_count is not UNSET:
            field_dict["maxCpuCount"] = max_cpu_count
        if max_memory_mb is not UNSET:
            field_dict["maxMemoryMB"] = max_memory_mb
        if metadata is not UNSET:
            field_dict["metadata"] = metadata
        if network is not UNSET:
            field_dict["network"] = network
        if lifecycle is not UNSET:
            field_dict["lifecycle"] = lifecycle
        if pause_mode is not UNSET:
            field_dict["pauseMode"] = pause_mode
        if volume_mounts is not UNSET:
            field_dict["volumeMounts"] = volume_mounts

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.sandbox_lifecycle import SandboxLifecycle
        from ..models.sandbox_network_config import SandboxNetworkConfig
        from ..models.sandbox_volume_mount import SandboxVolumeMount

        d = dict(src_dict)
        template_id = d.pop("templateID")

        sandbox_id = d.pop("sandboxID")

        client_id = d.pop("clientID")

        started_at = isoparse(d.pop("startedAt"))

        end_at = isoparse(d.pop("endAt"))

        envd_version = d.pop("envdVersion")

        cpu_count = d.pop("cpuCount")

        memory_mb = d.pop("memoryMB")

        disk_size_mb = d.pop("diskSizeMB")

        state = SandboxState(d.pop("state"))

        def _parse_paused_retention_seconds(data: object) -> Union[None, int]:
            if data is None:
                return data
            return cast(Union[None, int], data)

        paused_retention_seconds = _parse_paused_retention_seconds(
            d.pop("pausedRetentionSeconds")
        )

        def _parse_expires_at(data: object) -> Union[None, datetime.datetime]:
            if data is None:
                return data
            try:
                if not isinstance(data, str):
                    raise TypeError()
                expires_at_type_0 = isoparse(data)

                return expires_at_type_0
            except:  # noqa: E722
                pass
            return cast(Union[None, datetime.datetime], data)

        expires_at = _parse_expires_at(d.pop("expiresAt"))

        alias = d.pop("alias", UNSET)

        envd_unresponsive_at_pause = d.pop("envdUnresponsiveAtPause", UNSET)

        envd_access_token = d.pop("envdAccessToken", UNSET)

        def _parse_allow_internet_access(data: object) -> Union[None, Unset, bool]:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(Union[None, Unset, bool], data)

        allow_internet_access = _parse_allow_internet_access(
            d.pop("allowInternetAccess", UNSET)
        )

        def _parse_domain(data: object) -> Union[None, Unset, str]:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(Union[None, Unset, str], data)

        domain = _parse_domain(d.pop("domain", UNSET))

        max_cpu_count = d.pop("maxCpuCount", UNSET)

        max_memory_mb = d.pop("maxMemoryMB", UNSET)

        metadata = d.pop("metadata", UNSET)

        _network = d.pop("network", UNSET)
        network: Union[Unset, SandboxNetworkConfig]
        if isinstance(_network, Unset):
            network = UNSET
        else:
            network = SandboxNetworkConfig.from_dict(_network)

        _lifecycle = d.pop("lifecycle", UNSET)
        lifecycle: Union[Unset, SandboxLifecycle]
        if isinstance(_lifecycle, Unset):
            lifecycle = UNSET
        else:
            lifecycle = SandboxLifecycle.from_dict(_lifecycle)

        _pause_mode = d.pop("pauseMode", UNSET)
        pause_mode: Union[Unset, SandboxPauseMode]
        if isinstance(_pause_mode, Unset):
            pause_mode = UNSET
        else:
            pause_mode = SandboxPauseMode(_pause_mode)

        volume_mounts = []
        _volume_mounts = d.pop("volumeMounts", UNSET)
        for volume_mounts_item_data in _volume_mounts or []:
            volume_mounts_item = SandboxVolumeMount.from_dict(volume_mounts_item_data)

            volume_mounts.append(volume_mounts_item)

        sandbox_detail = cls(
            template_id=template_id,
            sandbox_id=sandbox_id,
            client_id=client_id,
            started_at=started_at,
            end_at=end_at,
            envd_version=envd_version,
            cpu_count=cpu_count,
            memory_mb=memory_mb,
            disk_size_mb=disk_size_mb,
            state=state,
            paused_retention_seconds=paused_retention_seconds,
            expires_at=expires_at,
            alias=alias,
            envd_unresponsive_at_pause=envd_unresponsive_at_pause,
            envd_access_token=envd_access_token,
            allow_internet_access=allow_internet_access,
            domain=domain,
            max_cpu_count=max_cpu_count,
            max_memory_mb=max_memory_mb,
            metadata=metadata,
            network=network,
            lifecycle=lifecycle,
            pause_mode=pause_mode,
            volume_mounts=volume_mounts,
        )

        sandbox_detail.additional_properties = d
        return sandbox_detail

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
