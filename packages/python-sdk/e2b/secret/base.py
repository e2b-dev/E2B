import re
from typing import Union


from e2b.connection_config import ApiParams, ClientFactory
from e2b.exceptions import InvalidArgumentException
from e2b.paginator import PaginatorBase
from e2b.sandbox.sandbox_api import SandboxIamToken, SandboxIamTokenType
from e2b.secret.types import SecretInfo


class SecretPaginatorBase(PaginatorBase[SecretInfo, ApiParams]):
    pass


INVALID_SECRET_NAME_CHARS = re.compile(r"[{}\x00-\x1f\x7f-\x9f]")


def _validate_secret_name(name: str) -> None:
    if not isinstance(name, str) or not name or INVALID_SECRET_NAME_CHARS.search(name):
        raise InvalidArgumentException(
            "secret name is not usable: a secret name must be a "
            "non-empty string and cannot contain '{', '}' or control "
            "characters, because it is interpolated into the "
            "'${e2b.secrets.<name>}' placeholder the runtime resolves."
        )


class SecretBase(ClientFactory):
    """
    Module for managing E2B secrets and workload identity helpers.

    Secret values are write-only: they are accepted by ``create`` and
    ``update`` but never returned by any read surface.
    """

    @staticmethod
    def fill(secret: Union[str, SecretInfo]) -> str:
        """
        Get the placeholder that the runtime resolves to the secret's current
        value.

        Given a ``SecretInfo``, uses its ``placeholder`` when present.
        Otherwise, or given a secret name, falls back to the name reference,
        ``${e2b.secrets.<name>}``. A ``SecretInfo`` falls back only when its
        ``randomized_placeholder`` is ``False``, since a secret with a
        randomized placeholder does not resolve through its name.

        This makes no network call.

        :param secret: Secret info returned by ``create``, ``update``,
            ``get_info`` or ``list``, or a secret name.

        :return: Placeholder string resolving to the secret's value.

        :raises InvalidArgumentException: If ``placeholder`` is missing and
            the secret uses a randomized placeholder or does not report whether
            it does, if the name is invalid, or if ``secret`` is neither a
            ``str`` nor a ``SecretInfo``.

        Example:
        ```python
        secret = Secret.create("openai-api-key", "sk-...", randomized_placeholder=True)
        Secret.fill(secret)
        # '${e2b.secrets.v2.<random>}'
        ```
        """
        if isinstance(secret, str):
            _validate_secret_name(secret)
            return f"${{e2b.secrets.{secret}}}"

        if not isinstance(secret, SecretInfo):
            raise InvalidArgumentException(
                "secret must be a secret name or a SecretInfo."
            )

        if secret.placeholder:
            return secret.placeholder

        if secret.randomized_placeholder is not False:
            raise InvalidArgumentException(
                f"secret {secret.name!r} has no placeholder in this SecretInfo, "
                "and it may not resolve through its name. Get it with "
                f"Secret.get_info({secret.secret_id!r})."
            )

        _validate_secret_name(secret.name)
        return f"${{e2b.secrets.{secret.name}}}"

    @staticmethod
    def iam_token(*, audience: str, token_type: SandboxIamTokenType) -> SandboxIamToken:
        """
        Define a workload identity token to pass to ``iam.tokens`` when
        creating a sandbox.

        :param audience: Audience of the workload token, stored exactly as provided.
        :param token_type: Workload token type.

        :return: A token definition passable to ``iam.tokens``.

        Example:
        ```python
        sandbox = Sandbox.create(
            iam={
                "tokens": {
                    "aws": Secret.iam_token(
                        audience="sts.amazonaws.com",
                        token_type="JWT-SVID",
                    ),
                },
            },
        )
        ```
        """
        return SandboxIamToken(audience=audience, token_type=token_type)
