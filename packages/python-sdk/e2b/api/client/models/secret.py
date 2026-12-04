import datetime
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar, Union

from attrs import define as _attrs_define
from attrs import field as _attrs_field
from dateutil.parser import isoparse

from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.secret_metadata import SecretMetadata


T = TypeVar("T", bound="Secret")


@_attrs_define
class Secret:
    """Secret metadata. A create and a single-secret read by a caller with write access also return the placeholder. The
    secret value is never returned.

        Attributes:
            secret_id (str): Identifier of the secret
            name (str): Name of the secret, unique within the project
            current_version (int): Version served to readers that do not name one
            metadata (SecretMetadata): Customer metadata of the secret. Always present, empty when unset. At most 32
                entries; keys are limited to 128 bytes, values to 1024 bytes, and a secret's metadata to 8192 bytes in total.
            created_at (datetime.datetime): Time when the secret was created
            updated_at (datetime.datetime): Time when the secret was last updated
            randomized_placeholder (Union[Unset, bool]): Whether the secret uses a randomized placeholder. Omitted when the
                mode is unavailable.
            placeholder (Union[Unset, str]): String that stands for the secret in sandbox environment variables and in
                network rule headers. A secret created without randomizedPlaceholder returns its name reference,
                ${e2b.secrets.<name>}. A secret created with it returns its randomized placeholder, ${e2b.secrets.v2.<random>},
                and resolves only through it, never through its name. Treat a randomized placeholder like a credential. Returned
                by a create and by a single-secret read for a caller with write access unless includePlaceholder is false. Lists
                and updates never return it. A read omits it when the backend does not report it.
    """

    secret_id: str
    name: str
    current_version: int
    metadata: "SecretMetadata"
    created_at: datetime.datetime
    updated_at: datetime.datetime
    randomized_placeholder: Union[Unset, bool] = UNSET
    placeholder: Union[Unset, str] = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        secret_id = self.secret_id

        name = self.name

        current_version = self.current_version

        metadata = self.metadata.to_dict()

        created_at = self.created_at.isoformat()

        updated_at = self.updated_at.isoformat()

        randomized_placeholder = self.randomized_placeholder

        placeholder = self.placeholder

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "secretID": secret_id,
                "name": name,
                "currentVersion": current_version,
                "metadata": metadata,
                "createdAt": created_at,
                "updatedAt": updated_at,
            }
        )
        if randomized_placeholder is not UNSET:
            field_dict["randomizedPlaceholder"] = randomized_placeholder
        if placeholder is not UNSET:
            field_dict["placeholder"] = placeholder

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.secret_metadata import SecretMetadata

        d = dict(src_dict)
        secret_id = d.pop("secretID")

        name = d.pop("name")

        current_version = d.pop("currentVersion")

        metadata = SecretMetadata.from_dict(d.pop("metadata"))

        created_at = isoparse(d.pop("createdAt"))

        updated_at = isoparse(d.pop("updatedAt"))

        randomized_placeholder = d.pop("randomizedPlaceholder", UNSET)

        placeholder = d.pop("placeholder", UNSET)

        secret = cls(
            secret_id=secret_id,
            name=name,
            current_version=current_version,
            metadata=metadata,
            created_at=created_at,
            updated_at=updated_at,
            randomized_placeholder=randomized_placeholder,
            placeholder=placeholder,
        )

        secret.additional_properties = d
        return secret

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
