from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar, Union

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.sandbox_network_transform_headers import (
        SandboxNetworkTransformHeaders,
    )


T = TypeVar("T", bound="SandboxNetworkTransform")


@_attrs_define
class SandboxNetworkTransform:
    """Transformations applied to matching egress requests before forwarding.

    Attributes:
        headers (Union[Unset, SandboxNetworkTransformHeaders]): HTTP headers to inject or override in matching requests.
            An existing header with the same name is replaced. A value may contain secret placeholders, which the egress
            proxy resolves when it forwards the request. A value that contains a randomized placeholder
            (${e2b.secrets.v2.<random>}) is applied only to a request that sends this header with exactly the configured
            value, and the header is removed from any other request. The API trims spaces and tabs from the ends of the
            configured value before matching. The value must not reference a workload identity token, and its header name
            must not repeat in the domain's rules in any letter case. The API stores the complete value and sends it to the
            sandbox's node, which compares it with the header of the request. Sandbox details omit the header.
    """

    headers: Union[Unset, "SandboxNetworkTransformHeaders"] = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        headers: Union[Unset, dict[str, Any]] = UNSET
        if not isinstance(self.headers, Unset):
            headers = self.headers.to_dict()

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({})
        if headers is not UNSET:
            field_dict["headers"] = headers

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.sandbox_network_transform_headers import (
            SandboxNetworkTransformHeaders,
        )

        d = dict(src_dict)
        _headers = d.pop("headers", UNSET)
        headers: Union[Unset, SandboxNetworkTransformHeaders]
        if isinstance(_headers, Unset):
            headers = UNSET
        else:
            headers = SandboxNetworkTransformHeaders.from_dict(_headers)

        sandbox_network_transform = cls(
            headers=headers,
        )

        sandbox_network_transform.additional_properties = d
        return sandbox_network_transform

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
