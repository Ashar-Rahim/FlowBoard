"""Minimal clamd client (INSTREAM over TCP); no extra dependency."""

from __future__ import annotations

import socket
import struct
from collections.abc import Iterable

CHUNK = 64 * 1024


class ScanError(Exception):
    pass


def scan_stream(
    chunks: Iterable[bytes], *, host: str, port: int = 3310, timeout: int = 30
) -> str | None:
    """None if clean, else the signature name. Raises ScanError if clamd can't answer."""
    try:
        with socket.create_connection((host, port), timeout=timeout) as conn:
            conn.sendall(b"zINSTREAM\0")
            for chunk in chunks:
                for i in range(0, len(chunk), CHUNK):
                    part = chunk[i : i + CHUNK]
                    conn.sendall(struct.pack("!L", len(part)) + part)
            conn.sendall(struct.pack("!L", 0))
            reply = b""
            while not reply.endswith(b"\0"):
                data = conn.recv(4096)
                if not data:
                    break
                reply += data
    except OSError as exc:
        raise ScanError(f"clamd unreachable: {exc}") from exc
    text = reply.rstrip(b"\0").decode(errors="replace")
    if text.endswith("OK"):
        return None
    if text.endswith("FOUND"):
        return text.split(":", 1)[-1].removesuffix("FOUND").strip()
    raise ScanError(text or "empty reply from clamd")
