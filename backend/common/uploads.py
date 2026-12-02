"""Upload path helpers for FileField/ImageField."""

from __future__ import annotations

import uuid
from pathlib import PurePosixPath

from django.utils.deconstruct import deconstructible
from django.utils.text import get_valid_filename


@deconstructible
class UploadTo:
    """`upload_to` callable: `<prefix>/<uuid>/<sanitized filename>`.

    The random directory keeps object keys unguessable and collision-free.
    """

    def __init__(self, prefix: str) -> None:
        self.prefix = prefix.strip("/")

    def __call__(self, instance: object, filename: str) -> str:
        name = get_valid_filename(PurePosixPath(filename).name)[:120] or "file"
        return f"{self.prefix}/{uuid.uuid4().hex}/{name}"

    def __eq__(self, other: object) -> bool:
        return isinstance(other, UploadTo) and other.prefix == self.prefix
