"""The volume content API operations, typed with the models generated from its
OpenAPI spec (see :mod:`e2b.volume.models`)."""

from typing import Union

from e2b.api.http import Endpoint
from e2b.volume.models import Error, VolumeEntryStat

get_dir = Endpoint[Union[list[VolumeEntryStat], Error]](
    "get", "/volumecontent/{volume_id}/dir", list[VolumeEntryStat], error=Error
)
post_dir = Endpoint[Union[VolumeEntryStat, Error]](
    "post", "/volumecontent/{volume_id}/dir", VolumeEntryStat, error=Error
)
get_path = Endpoint[Union[VolumeEntryStat, Error]](
    "get", "/volumecontent/{volume_id}/path", VolumeEntryStat, error=Error
)
patch_path = Endpoint[Union[VolumeEntryStat, Error]](
    "patch", "/volumecontent/{volume_id}/path", VolumeEntryStat, error=Error
)
put_file = Endpoint[Union[VolumeEntryStat, Error]](
    "put", "/volumecontent/{volume_id}/file", VolumeEntryStat, error=Error
)
delete_path = Endpoint[Error]("delete", "/volumecontent/{volume_id}/path", error=Error)
