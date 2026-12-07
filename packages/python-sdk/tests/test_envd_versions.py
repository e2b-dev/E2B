import pytest

from e2b.envd.versions import Version


@pytest.mark.parametrize(
    "lower, higher",
    [
        ("0.5.2", "0.5.10"),
        ("0.9.9", "0.10.0"),
        ("0.6.4", "99.99.99"),
        ("0.5.2-rc.1", "0.5.2"),
        ("0.5.1", "0.5.2-rc.1"),
        ("0.5.2-rc.9", "0.5.2-rc.10"),
        ("0.5.2-alpha", "0.5.2-alpha.1"),
        ("0.5.2-1", "0.5.2-alpha"),
    ],
)
def test_orders_versions_numerically(lower, higher):
    assert Version(lower) < Version(higher)
    assert Version(higher) >= Version(lower)


def test_treats_missing_parts_as_zero():
    assert Version("0.5") == Version("0.5.0")
    assert hash(Version("0.5")) == hash(Version("0.5.0"))


def test_ignores_build_metadata():
    assert Version("0.6.2+build.1") == Version("0.6.2")
    assert Version("0.6.2-rc.1+build.1") == Version("0.6.2-rc.1")
    assert Version("0.6.2+build.1") >= Version("0.6.2")


def test_rejects_non_numeric_versions():
    with pytest.raises(ValueError):
        Version("latest")
