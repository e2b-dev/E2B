from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field

T = TypeVar("T", bound="SandboxNetworkTransformHeaders")


@_attrs_define
class SandboxNetworkTransformHeaders:
    """HTTP headers to inject or override in matching requests. An existing header with the same name is replaced. A value
    may contain secret placeholders, which the egress proxy resolves when it forwards the request. A value that contains
    a randomized placeholder (${e2b.secrets.v2.<random>}) is applied only to a request that sends this header with
    exactly the configured value, and the header is removed from any other request. The API trims spaces and tabs from
    the ends of the configured value before matching. The value must not reference a workload identity token, and its
    header name must not repeat in the domain's rules in any letter case. The API stores the complete value and sends it
    to the sandbox's node, which compares it with the header of the request. Sandbox details omit the header.

    """

    additional_properties: dict[str, str] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        sandbox_network_transform_headers = cls()

        sandbox_network_transform_headers.additional_properties = d
        return sandbox_network_transform_headers

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> str:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: str) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
