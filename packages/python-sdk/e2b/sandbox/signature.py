import base64
import hashlib
import time

from typing import Optional, TypedDict, Literal

Operation = Literal["read", "write"]


class Signature(TypedDict):
    signature: str
    expiration: Optional[int]  # Unix timestamp or None


def get_signature(
    path: str,
    operation: Operation,
    user: Optional[str],
    envd_access_token: Optional[str],
    expiration_in_seconds: Optional[int] = None,
) -> Signature:
    """
    Generate a v1 signature for sandbox file URLs.

    :param path: Path to the file in the sandbox
    :param operation: File system operation, `read` or `write`
    :param user: Sandbox user. `None` means the default user
    :param envd_access_token: Access token of the sandbox's envd
    :param expiration_in_seconds: Signature expiration time in **seconds**. Defaults to no expiration

    :return: Signature and its expiration as a Unix timestamp, or `None` when it does not expire

    :raises ValueError: If `envd_access_token` is not set
    """
    if not envd_access_token:
        raise ValueError("Access token is not set and signature cannot be generated!")

    expiration = (
        int(time.time()) + expiration_in_seconds
        if expiration_in_seconds is not None
        else None
    )

    # if user is None, set it to empty string to handle default user
    if user is None:
        user = ""

    raw = (
        f"{path}:{operation}:{user}:{envd_access_token}"
        if expiration is None
        else f"{path}:{operation}:{user}:{envd_access_token}:{expiration}"
    )

    digest = hashlib.sha256(raw.encode("utf-8")).digest()
    encoded = base64.b64encode(digest).rstrip(b"=").decode("ascii")

    return {"signature": f"v1_{encoded}", "expiration": expiration}
