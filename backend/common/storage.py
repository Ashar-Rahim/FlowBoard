"""S3/MinIO storage that never lets risky files render inline."""

from __future__ import annotations

import mimetypes
from typing import Any

from storages.backends.s3 import S3Storage

from .sniff import DOWNLOAD_ONLY


class SafeS3Storage(S3Storage):
    """Private bucket, signed URLs; SVG/XML are served as downloads (they can carry
    script), and every object gets `X-Content-Type-Options: nosniff` semantics by
    having an explicit Content-Type."""

    def get_object_parameters(self, name: str) -> dict[str, Any]:
        params = super().get_object_parameters(name)
        mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
        if mime in DOWNLOAD_ONLY:
            params["ContentDisposition"] = "attachment"
        params.setdefault("ContentType", mime)
        return params

    def presigned_post(self, key: str, *, content_type: str, max_bytes: int, expires: int) -> dict:
        """A browser-direct upload form for exactly this key, type and size range."""
        client = self.connection.meta.client
        fields = {"Content-Type": content_type}
        conditions: list[Any] = [
            {"Content-Type": content_type},
            ["content-length-range", 1, max_bytes],
        ]
        if mimetypes.guess_type(key)[0] in DOWNLOAD_ONLY:
            fields["Content-Disposition"] = "attachment"
            conditions.append({"Content-Disposition": "attachment"})
        return client.generate_presigned_post(
            self.bucket_name,
            self._normalize_name(key),
            Fields=fields,
            Conditions=conditions,
            ExpiresIn=expires,
        )
