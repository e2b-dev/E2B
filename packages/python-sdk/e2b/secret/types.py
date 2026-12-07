from dataclasses import dataclass
from datetime import datetime
from typing import Dict, Optional

from e2b.api.client.models import Secret as SecretModel
from e2b.api.client.types import Unset


@dataclass
class SecretInfo:
    """Metadata of a secret. Secret values are write-only and never returned."""

    secret_id: str
    """Secret ID."""
    name: str
    """Secret name, unique within the project."""
    version: int
    """Version served to readers that do not name one."""
    metadata: Dict[str, str]
    """Customer metadata of the secret."""
    created_at: datetime
    """Time when the secret was created."""
    updated_at: datetime
    """Time when the secret was last updated."""
    randomized_placeholder: Optional[bool] = None
    """Whether the secret uses a randomized placeholder. ``None`` when the API does not report it."""
    placeholder: Optional[str] = None
    """
    String that stands for the secret in sandbox environment variables and
    network rule headers. Returned by ``create`` and, for a caller with
    write access, by ``get_info`` and ``list``. Treat a randomized placeholder
    like a credential: ``repr()`` and ``print()`` of a ``SecretInfo`` include it.
    """

    @classmethod
    def _from_model(cls, secret: SecretModel) -> "SecretInfo":
        return cls(
            secret_id=secret.secret_id,
            name=secret.name,
            version=secret.current_version,
            metadata=dict(secret.metadata.additional_properties),
            created_at=secret.created_at,
            updated_at=secret.updated_at,
            randomized_placeholder=(
                None
                if isinstance(secret.randomized_placeholder, Unset)
                else secret.randomized_placeholder
            ),
            placeholder=(
                None if isinstance(secret.placeholder, Unset) else secret.placeholder
            ),
        )
