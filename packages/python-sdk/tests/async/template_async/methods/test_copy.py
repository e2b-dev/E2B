import sys

import pytest

from e2b import AsyncTemplate, TemplateException

pytestmark = pytest.mark.skipif(
    sys.platform != "win32",
    reason="Windows path semantics regression test",
)


def test_copy_rejects_rooted_source_without_drive_letter():
    with pytest.raises(TemplateException, match="absolute paths are not allowed"):
        AsyncTemplate().from_base_image().copy(r"\Windows\System32", "/app")
