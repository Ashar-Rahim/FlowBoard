"""Content sniffing for uploads: what a file really is, from its first bytes.

The browser-declared Content-Type is never trusted on its own. Executables and
active web content (HTML, JavaScript) are refused outright; anything else gets the
sniffed type, or the declared one when the bytes agree with it.
"""

from __future__ import annotations

import mimetypes

HEAD_BYTES = 4096

# (prefix, offset, mime)
SIGNATURES: list[tuple[bytes, int, str]] = [
    (b"\x89PNG\r\n\x1a\n", 0, "image/png"),
    (b"\xff\xd8\xff", 0, "image/jpeg"),
    (b"GIF87a", 0, "image/gif"),
    (b"GIF89a", 0, "image/gif"),
    (b"BM", 0, "image/bmp"),
    (b"II*\x00", 0, "image/tiff"),
    (b"MM\x00*", 0, "image/tiff"),
    (b"\x00\x00\x01\x00", 0, "image/x-icon"),
    (b"%PDF-", 0, "application/pdf"),
    (b"PK\x03\x04", 0, "application/zip"),
    (b"PK\x05\x06", 0, "application/zip"),
    (b"\x1f\x8b", 0, "application/gzip"),
    (b"7z\xbc\xaf\x27\x1c", 0, "application/x-7z-compressed"),
    (b"Rar!\x1a\x07", 0, "application/vnd.rar"),
    (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", 0, "application/x-ole-storage"),  # old Office
    (b"ID3", 0, "audio/mpeg"),
    (b"OggS", 0, "audio/ogg"),
    (b"fLaC", 0, "audio/flac"),
    (b"\x1aE\xdf\xa3", 0, "video/webm"),
    (b"{\\rtf", 0, "application/rtf"),
]
# Containers whose declared subtype we accept when the bytes match the family.
ZIP_FAMILY = (
    "application/zip",
    "application/vnd.openxmlformats-officedocument.",
    "application/vnd.oasis.opendocument.",
    "application/epub+zip",
    "application/java-archive",
)
OLE_FAMILY = ("application/msword", "application/vnd.ms-", "application/x-ole-storage")
EXECUTABLES: list[tuple[bytes, str]] = [
    (b"MZ", "Windows executable"),
    (b"\x7fELF", "Linux executable"),
    (b"\xfe\xed\xfa\xce", "macOS executable"),
    (b"\xfe\xed\xfa\xcf", "macOS executable"),
    (b"\xcf\xfa\xed\xfe", "macOS executable"),
    (b"\xce\xfa\xed\xfe", "macOS executable"),
    (b"\xca\xfe\xba\xbe", "macOS/Java binary"),
    (b"#!", "script"),
]
ACTIVE_TYPES = {
    "text/html",
    "application/xhtml+xml",
    "text/javascript",
    "application/javascript",
    "application/x-javascript",
    "application/x-msdownload",
    "application/x-sh",
}
BLOCKED_EXTENSIONS = {
    ".exe", ".dll", ".com", ".bat", ".cmd", ".msi", ".scr", ".ps1", ".vbs", ".js", ".jse",
    ".html", ".htm", ".xhtml", ".hta", ".jar", ".app", ".sh",
}  # fmt: skip
# Served as downloads, never inline (they can carry script).
DOWNLOAD_ONLY = {"image/svg+xml", "application/xml", "text/xml"}
TEXTUAL = {"application/json", "application/x-yaml", "application/yaml", "application/x-ndjson"}


class UnsafeFile(ValueError):
    pass


def _text_kind(head: bytes) -> str | None:
    """text/plain-ish (or the risky markup kinds) if the head decodes as text."""
    if b"\x00" in head:
        return None
    try:
        text = head.decode("utf-8")
    except UnicodeDecodeError as exc:
        if exc.start < len(head) - 4:  # not just a multi-byte char cut at the end
            return None
        text = head[: exc.start].decode("utf-8")
    start = text.lstrip("﻿ \t\r\n").lower()[:512]
    if start.startswith(("<!doctype html", "<html", "<script", "<head", "<body", "<iframe")):
        return "text/html"
    if start.startswith("<svg") or ("<svg" in start and start.startswith("<?xml")):
        return "image/svg+xml"
    if start.startswith("<?xml"):
        return "application/xml"
    return "text/plain"


def sniff(head: bytes, declared: str = "", filename: str = "") -> str:
    """The MIME type to store, or UnsafeFile if the file must be refused."""
    ext = ("." + filename.rsplit(".", 1)[-1].lower()) if "." in filename else ""
    if ext in BLOCKED_EXTENSIONS:
        raise UnsafeFile(f"{ext} files can't be uploaded.")
    for prefix, label in EXECUTABLES:
        if head.startswith(prefix):
            raise UnsafeFile(f"Executable files can't be uploaded ({label}).")
    declared = (declared or "").split(";")[0].strip().lower()
    guessed = mimetypes.guess_type(filename)[0] or ""
    claimed = declared or guessed
    if claimed in ACTIVE_TYPES:
        raise UnsafeFile("Web pages and scripts can't be uploaded.")

    detected = None
    for prefix, offset, mime in SIGNATURES:
        if head[offset : offset + len(prefix)] == prefix:
            detected = mime
            break
    if detected is None and head[:4] == b"RIFF":
        detected = {b"WEBP": "image/webp", b"WAVE": "audio/wav", b"AVI ": "video/x-msvideo"}.get(
            head[8:12], "application/octet-stream"
        )
    if detected is None and head[4:8] == b"ftyp":
        brand = head[8:12]
        detected = (
            "image/heic" if brand in (b"heic", b"heix", b"mif1") else
            "video/quicktime" if brand == b"qt  " else "video/mp4"
        )  # fmt: skip
    if detected is None and len(head) > 1 and head[0] == 0xFF and head[1] & 0xE0 == 0xE0:
        detected = "audio/mpeg"

    if detected == "application/zip" and claimed.startswith(ZIP_FAMILY):
        return claimed
    if detected == "application/x-ole-storage" and claimed.startswith(OLE_FAMILY):
        return claimed if claimed != "application/x-ole-storage" else "application/msword"
    if detected:
        return detected
    text = _text_kind(head)
    if text in ACTIVE_TYPES:
        raise UnsafeFile("Web pages and scripts can't be uploaded.")
    textual = claimed.startswith("text/") or claimed in TEXTUAL
    if text == "text/plain" and textual:
        return claimed  # csv, markdown, json …: the bytes are text, as claimed
    return text or "application/octet-stream"
