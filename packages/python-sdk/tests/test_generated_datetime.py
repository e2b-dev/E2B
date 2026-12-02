import datetime

import pytest

from e2b.api.client.models import BuildLogEntry


@pytest.mark.parametrize(
    "timestamp, expected",
    [
        (
            "2024-05-06T07:08:09Z",
            datetime.datetime(2024, 5, 6, 7, 8, 9, tzinfo=datetime.timezone.utc),
        ),
        (
            "2024-05-06T07:08:09.123456789Z",
            datetime.datetime(
                2024, 5, 6, 7, 8, 9, 123456, tzinfo=datetime.timezone.utc
            ),
        ),
        (
            "2024-05-06T09:08:09.5+02:00",
            datetime.datetime(
                2024, 5, 6, 7, 8, 9, 500000, tzinfo=datetime.timezone.utc
            ),
        ),
    ],
)
def test_generated_models_parse_api_timestamps(timestamp, expected):
    entry = BuildLogEntry.from_dict(
        {"timestamp": timestamp, "message": "hello", "level": "info"}
    )

    assert entry.timestamp == expected
