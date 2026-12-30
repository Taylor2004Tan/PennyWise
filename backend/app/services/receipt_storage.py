"""
Private Supabase Storage helper & binary magic-byte validator for receipt files.

Security rules:
- Never trust client Content-Type headers or original filenames.
- Always validate binary magic bytes (JPEG, PNG, WebP, PDF) and max 10 MB size.
- Always compute SHA-256 even when retain_file=False (duplicate detection).
- Forward the caller's verified Supabase JWT directly (zero service-role key).
- Resilient deletion: mark storage_delete_pending=True first; treat HTTP 404
  as already deleted; never silently orphan retained files on transient failure.
"""

import hashlib
import logging
from dataclasses import dataclass
from uuid import UUID, uuid4

import httpx
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.entities import Receipt

logger = logging.getLogger("pennywise.receipt.storage")

RECEIPTS_BUCKET = "receipts"
MAX_RECEIPT_BYTES = 10 * 1024 * 1024  # 10 MB
SIGNED_URL_TTL_SECONDS = 120


class ReceiptFileValidationError(ValueError):
    """Raised when an uploaded file fails magic-byte or size validation."""


class ReceiptStorageError(RuntimeError):
    """Raised when private Supabase Storage upload/sign fails."""


@dataclass(frozen=True)
class ValidatedReceiptFile:
    mime_type: str
    extension: str
    size_bytes: int
    sha256: str


@dataclass(frozen=True)
class DeleteReceiptResult:
    receipt_deleted: bool
    files_deleted: int
    pending_storage_deletes: int


def detect_mime_from_magic_bytes(data: bytes) -> tuple[str, str] | None:
    """Return (mime_type, ext) strictly from binary file signatures."""
    if len(data) >= 3 and data[:3] == b"\xff\xd8\xff":
        return "image/jpeg", "jpg"
    if len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png", "png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp", "webp"
    if len(data) >= 5 and data[:5] == b"%PDF-":
        return "application/pdf", "pdf"
    return None


def validate_receipt_file(data: bytes, max_bytes: int = MAX_RECEIPT_BYTES) -> ValidatedReceiptFile:
    if not data:
        raise ReceiptFileValidationError("Uploaded file is empty.")
    if len(data) > max_bytes:
        raise ReceiptFileValidationError(f"File exceeds the {max_bytes // (1024 * 1024)} MB limit.")
    detected = detect_mime_from_magic_bytes(data)
    if detected is None:
        raise ReceiptFileValidationError(
            "Unsupported or invalid file format. Only JPEG, PNG, WebP, and PDF receipts are allowed."
        )
    mime_type, ext = detected
    digest = hashlib.sha256(data).hexdigest()
    return ValidatedReceiptFile(
        mime_type=mime_type,
        extension=ext,
        size_bytes=len(data),
        sha256=digest,
    )


def build_storage_path(user_id: UUID, receipt_id: UUID, extension: str) -> str:
    """Deterministic owner-prefixed path; never incorporates client filename."""
    clean_ext = extension.lstrip(".").lower()
    if clean_ext not in {"jpg", "png", "webp", "pdf"}:
        raise ReceiptFileValidationError("Invalid file extension.")
    return f"{user_id}/{receipt_id}/{uuid4()}.{clean_ext}"


def _storage_headers(user_jwt: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {user_jwt}"}


def upload_private_receipt_file(
    *,
    user_jwt: str,
    storage_path: str,
    data: bytes,
    mime_type: str,
) -> None:
    base = get_settings().supabase_url.rstrip("/")
    url = f"{base}/storage/v1/object/{RECEIPTS_BUCKET}/{storage_path}"
    headers = {
        **_storage_headers(user_jwt),
        "Content-Type": mime_type,
        "x-upsert": "false",
    }
    try:
        res = httpx.post(url, headers=headers, content=data, timeout=25.0)
    except httpx.RequestError as exc:
        raise ReceiptStorageError("Failed to upload receipt file to private storage.") from exc
    if res.status_code >= 400:
        logger.warning("receipt_storage_upload_failed status=%s", res.status_code)
        raise ReceiptStorageError(f"Private storage upload failed ({res.status_code}).")


def create_signed_receipt_url(
    *,
    user_jwt: str,
    storage_path: str,
    expires_in: int = SIGNED_URL_TTL_SECONDS,
) -> str:
    base = get_settings().supabase_url.rstrip("/")
    url = f"{base}/storage/v1/object/sign/{RECEIPTS_BUCKET}/{storage_path}"
    try:
        res = httpx.post(
            url,
            headers={**_storage_headers(user_jwt), "Content-Type": "application/json"},
            json={"expiresIn": expires_in},
            timeout=15.0,
        )
    except httpx.RequestError as exc:
        raise ReceiptStorageError("Unable to generate signed receipt URL.") from exc
    if res.status_code >= 400:
        raise ReceiptStorageError(f"Failed to sign receipt URL ({res.status_code}).")
    signed_path = res.json().get("signedURL") or ""
    if not signed_path:
        raise ReceiptStorageError("Storage did not return a signed URL.")
    return f"{base}/storage/v1{signed_path}" if signed_path.startswith("/") else signed_path


def delete_private_receipt_object(*, user_jwt: str, storage_path: str) -> bool:
    """
    Delete an object from the private `receipts` bucket using caller JWT.
    Returns True if deleted (200/204) OR already missing (404).
    Returns False on transient failure so caller retains tracking row for retry.
    """
    base = get_settings().supabase_url.rstrip("/")
    url = f"{base}/storage/v1/object/{RECEIPTS_BUCKET}/{storage_path}"
    try:
        res = httpx.delete(url, headers=_storage_headers(user_jwt), timeout=15.0)
    except httpx.RequestError:
        logger.warning("receipt_storage_delete_network_error")
        return False

    if res.status_code in (200, 204, 404):
        return True
    logger.warning("receipt_storage_delete_failed status=%s", res.status_code)
    return False


def delete_receipt_resilient(
    *,
    db: Session,
    receipt: Receipt,
    user_jwt: str,
) -> DeleteReceiptResult:
    """
    Resilient two-phase deletion:
    1. Persist storage_delete_pending=True for every retained file before calling Storage.
    2. Delete each retained object (404 counts as already deleted).
    3. If ALL storage deletes succeed -> delete DB receipt row (cascades items & files).
    4. If ANY fails -> keep tracking rows marked pending and return receipt_deleted=False.
    """
    retained = [f for f in receipt.files if f.storage_path]
    for f in retained:
        f.storage_delete_pending = True
    if retained:
        db.commit()

    deleted_count = 0
    pending_count = 0

    for f in retained:
        assert f.storage_path is not None
        ok = delete_private_receipt_object(user_jwt=user_jwt, storage_path=f.storage_path)
        if ok:
            f.storage_path = None
            f.file_retained = False
            f.storage_delete_pending = False
            deleted_count += 1
        else:
            pending_count += 1

    if pending_count > 0:
        db.commit()
        return DeleteReceiptResult(
            receipt_deleted=False,
            files_deleted=deleted_count,
            pending_storage_deletes=pending_count,
        )

    db.delete(receipt)
    db.commit()
    return DeleteReceiptResult(
        receipt_deleted=True,
        files_deleted=deleted_count,
        pending_storage_deletes=0,
    )
