import logging
import time
from collections import defaultdict, deque
from datetime import date
from decimal import Decimal
from math import ceil
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, Response, UploadFile, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.money import to_decimal, today_ist
from app.core.security import bearer_scheme, get_current_user
from app.database.session import get_db
from app.models.entities import Category, Expense, Product, Receipt, ReceiptFile, ReceiptItem, User
from app.schemas.receipt import (
    CheckDuplicatesRequest,
    CheckDuplicatesResponse,
    PaginatedPurchaseItemsResponse,
    PaginatedReceiptsResponse,
    ProductResponse,
    PurchaseItemHistoryResponse,
    ReceiptConfirmRequest,
    ReceiptConfirmResponse,
    ReceiptExtractResponse,
    ReceiptFileMetaInput,
    ReceiptFileResponse,
    ReceiptItemResponse,
    ReceiptResponse,
    ReceiptStatusResponse,
    ReceiptUpdateRequest,
)
from app.services.duplicate_detection import (
    compute_content_fingerprint,
    find_duplicate_expense_candidates,
    find_duplicate_receipt_files,
)
from app.services.gemini_client import GeminiProviderError, GeminiRateLimitError
from app.services.idempotency import claim_idempotency_key, finalize_idempotency_claim
from app.services.receipt_accounting import (
    ItemAccountingInput,
    normalize_purchase_quantity,
    reconcile_receipt,
    validate_item_consistency,
)
from app.services.receipt_ocr import (
    OCRProviderNotConfiguredError,
    ReceiptFilePayload,
    derive_ist_timestamp,
    get_ocr_provider,
)
from app.services.receipt_storage import (
    MAX_RECEIPT_BYTES,
    ReceiptFileValidationError,
    ReceiptStorageError,
    SIGNED_URL_TTL_SECONDS,
    build_storage_path,
    create_signed_receipt_url,
    delete_private_receipt_object,
    delete_receipt_resilient,
    upload_private_receipt_file,
    validate_receipt_file,
)

logger = logging.getLogger("pennywise.receipt.api")
router = APIRouter(prefix="/api/v1", tags=["Receipts & Purchases"])

DbDep = Annotated[Session, Depends(get_db)]
UserDep = Annotated[User, Depends(get_current_user)]

EXTERNAL_AI_DISCLOSURE = (
    "Files sent for OCR are processed externally by Google Gemini regardless of "
    "whether you save the original file privately in Supabase Storage."
)

_ocr_rate_buckets: dict[UUID, deque[float]] = defaultdict(deque)


def _enforce_ocr_rate_limit(user_id: UUID) -> None:
    limit = get_settings().ocr_rate_limit_per_minute
    if limit <= 0:
        return
    now = time.monotonic()
    bucket = _ocr_rate_buckets[user_id]
    while bucket and now - bucket[0] > 60.0:
        bucket.popleft()
    if len(bucket) >= limit:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many receipt scan requests. Please wait a minute and try again.",
        )
    bucket.append(now)


def _raw_user_jwt(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> str:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    return credentials.credentials


def _get_accessible_expense_categories(db: Session, user_id: UUID) -> dict[UUID, Category]:
    rows = db.scalars(
        select(Category).where(
            Category.type == "expense",
            or_(
                (Category.is_system.is_(True) & Category.user_id.is_(None)),
                Category.user_id == user_id,
            ),
        )
    ).all()
    return {c.id: c for c in rows}


def _serialize_receipt(r: Receipt) -> ReceiptResponse:
    return ReceiptResponse(
        id=r.id,
        expense_id=r.expense_id,
        receipt_type=r.receipt_type,  # type: ignore[arg-type]
        merchant_name=r.merchant_name,
        invoice_number=r.invoice_number,
        payment_reference_id=r.payment_reference_id,
        receipt_date=r.receipt_date,
        receipt_time=r.receipt_time,  # type: ignore[arg-type]
        receipt_timestamp=r.receipt_timestamp,
        currency=r.currency,
        subtotal=r.subtotal,
        tax_amount=r.tax_amount,
        bill_discount_amount=r.bill_discount_amount,
        delivery_fee=r.delivery_fee,
        round_off=r.round_off,
        grand_total=r.grand_total,
        line_totals_include_tax=r.line_totals_include_tax,
        payment_method=r.payment_method,
        reconciliation_diff=r.reconciliation_diff,
        reconciliation_status=r.reconciliation_status,  # type: ignore[arg-type]
        ocr_provider=r.ocr_provider,
        confidence=r.confidence,
        needs_clarification=r.needs_clarification,
        low_confidence_fields=list(r.low_confidence_fields or []),
        status=r.status,
        notes=r.notes,
        files=[
            ReceiptFileResponse(
                id=f.id,
                receipt_id=f.receipt_id,
                page_order=f.page_order,
                file_sha256=f.file_sha256,
                mime_type=f.mime_type,
                file_size_bytes=f.file_size_bytes,
                file_retained=f.file_retained,
                storage_delete_pending=f.storage_delete_pending,
                created_at=f.created_at,
            )
            for f in (r.files or [])
        ],
        items=[
            ReceiptItemResponse(
                id=it.id,
                receipt_id=it.receipt_id,
                product_id=it.product_id,
                raw_name=it.raw_name,
                normalized_name=it.normalized_name,
                brand=it.brand,
                variant=it.variant,
                package_size=it.package_size,
                package_unit=it.package_unit,
                quantity=it.quantity,
                quantity_unit=it.quantity_unit,
                normalized_total_qty=it.normalized_total_qty,
                normalized_unit=it.normalized_unit,
                unit_price=it.unit_price,
                discount_amount=it.discount_amount,
                tax_amount=it.tax_amount,
                line_total=it.line_total,
                category_id=it.category_id,
                classification=it.classification,
                is_grocery=it.is_grocery,
                confidence=it.confidence,
                needs_clarification=it.needs_clarification,
                low_confidence_fields=list(it.low_confidence_fields or []),
                created_at=it.created_at,
            )
            for it in (r.items or [])
        ],
        created_at=r.created_at,
        updated_at=r.updated_at,
    )


def _upsert_product_sku(
    db: Session,
    *,
    user_id: UUID,
    normalized_name: str,
    brand: str | None,
    variant: str | None,
    package_size: Decimal | None,
    package_unit: str | None,
    default_category_id: UUID | None,
    is_grocery: bool,
) -> Product:
    clean_name = normalized_name.strip()
    brand_key = (brand or "").strip().lower()
    variant_key = (variant or "").strip().lower()
    size_key = package_size if package_size is not None else Decimal("-1")
    unit_key = (package_unit or "").strip().lower()

    existing = db.scalar(
        select(Product).where(
            Product.user_id == user_id,
            func.lower(Product.normalized_name) == clean_name.lower(),
            func.lower(func.coalesce(Product.brand, "")) == brand_key,
            func.lower(func.coalesce(Product.variant, "")) == variant_key,
            func.coalesce(Product.package_size, Decimal("-1")) == size_key,
            func.coalesce(Product.package_unit, "") == unit_key,
        )
    )
    if existing is not None:
        return existing

    product = Product(
        user_id=user_id,
        normalized_name=clean_name,
        brand=brand.strip() if brand else None,
        variant=variant.strip() if variant else None,
        package_size=package_size,
        package_unit=package_unit,
        default_category_id=default_category_id,
        is_grocery=is_grocery,
    )
    db.add(product)
    db.flush()
    return product


# ---------------------------------------------------------------------------
# Receipt Status & Extraction (never auto-saves)
# ---------------------------------------------------------------------------
@router.get("/receipts/status", response_model=ReceiptStatusResponse)
def get_receipt_status(_user: UserDep):
    s = get_settings()
    return ReceiptStatusResponse(
        ocr_provider=s.ocr_provider,
        ocr_configured=(s.ocr_provider.lower() == "gemini" and s.is_gemini_configured),
        model=s.gemini_model,
        max_files_per_receipt=s.ocr_max_files_per_receipt,
        max_file_mb=MAX_RECEIPT_BYTES // (1024 * 1024),
        default_retain_file=False,
        external_ai_disclosure=EXTERNAL_AI_DISCLOSURE,
    )


@router.post("/receipts/extract", response_model=ReceiptExtractResponse)
async def extract_receipt(
    user: UserDep,
    db: DbDep,
    files: list[UploadFile] = File(...),
    reference_date: date | None = Form(default=None),
):
    _enforce_ocr_rate_limit(user.id)
    settings = get_settings()

    if not files or len(files) > settings.ocr_max_files_per_receipt:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Upload between 1 and {settings.ocr_max_files_per_receipt} files per receipt.",
        )

    payloads: list[ReceiptFilePayload] = []
    files_meta: list[ReceiptFileMetaInput] = []
    sha_list: list[str] = []

    for idx, up in enumerate(files, start=1):
        data = await up.read(MAX_RECEIPT_BYTES + 1)
        try:
            validated = validate_receipt_file(data)
        except ReceiptFileValidationError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        payloads.append(ReceiptFilePayload(data=data, mime_type=validated.mime_type, page_order=idx))
        files_meta.append(
            ReceiptFileMetaInput(
                page_order=idx,
                file_sha256=validated.sha256,
                mime_type=validated.mime_type,  # type: ignore[arg-type]
                file_size_bytes=validated.size_bytes,
            )
        )
        sha_list.append(validated.sha256)

    cats = list(_get_accessible_expense_categories(db, user.id).values())
    if not cats:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No expense categories found in database.",
        )

    try:
        provider = get_ocr_provider()
        draft = provider.extract(payloads, cats, reference_date or today_ist())
    except OCRProviderNotConfiguredError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except GeminiRateLimitError as exc:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(exc)) from exc
    except GeminiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    finally:
        # Immediately release raw bytes from memory — nothing is saved until user confirms
        del payloads

    # Advisory cross-channel duplicate detection (never auto-discards!)
    draft.duplicate_file_matches = find_duplicate_receipt_files(
        db, user_id=user.id, sha256_list=sha_list
    )
    draft.duplicate_expense_candidates = find_duplicate_expense_candidates(
        db,
        user_id=user.id,
        amount=draft.grand_total,
        transaction_date=draft.receipt_date,
        description=draft.merchant_name,
        payment_reference_id=draft.payment_reference_id,
    )

    return ReceiptExtractResponse(draft=draft, files_meta=files_meta)


# ---------------------------------------------------------------------------
# Atomic Confirm & Save (single-expense default, link-existing, or receipt-only)
# ---------------------------------------------------------------------------
@router.post(
    "/receipts/confirm",
    response_model=ReceiptConfirmResponse,
    status_code=status.HTTP_201_CREATED,
)
def confirm_receipt(
    payload: ReceiptConfirmRequest,
    user: UserDep,
    db: DbDep,
    idempotency_key_header: str | None = Header(default=None, alias="Idempotency-Key"),
):
    idem_key = (idempotency_key_header or payload.idempotency_key or "").strip()
    if not (8 <= len(idem_key) <= 128):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A valid Idempotency-Key (8-128 chars) is required in header or body.",
        )

    if payload.receipt_type == "payment_only" and payload.items:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Payment-only receipts cannot contain receipt items.",
        )

    accessible_cats = _get_accessible_expense_categories(db, user.id)
    for item in payload.items:
        if item.category_id is not None and item.category_id not in accessible_cats:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Category not found for item '{item.raw_name}'.",
            )

    if payload.expense_action == "create_new":
        if payload.grand_total is None or payload.grand_total <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Final paid amount (grand_total) is required before creating an expense.",
            )
        if payload.expense_category_id is None or payload.expense_category_id not in accessible_cats:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A valid expense category is required to create an expense.",
            )
    elif payload.expense_action == "link_existing":
        if payload.linked_expense_id is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="linked_expense_id is required when expense_action is 'link_existing'.",
            )

    # Atomic transaction: idempotency claim + expense (optional) + receipt + files + products + items
    claim = claim_idempotency_key(
        db,
        user_id=user.id,
        entry_source="receipt",
        idempotency_key=idem_key,
        resource_type="receipt",
    )
    if not claim.won:
        db.rollback()
        if claim.existing_status == "cancelled":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This receipt confirmation was already cancelled.",
            )
        existing_ids = [UUID(str(x)) for x in (claim.existing_resource_ids or [])]
        existing_receipt = (
            db.scalar(
                select(Receipt).where(Receipt.id == existing_ids[0], Receipt.user_id == user.id)
            )
            if existing_ids
            else None
        )
        if existing_receipt is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Duplicate receipt submission blocked.",
            )
        return ReceiptConfirmResponse(
            receipt=_serialize_receipt(existing_receipt),
            expense_id=existing_receipt.expense_id,
            expense_created=False,
            duplicate_prevented=True,
            summary_message="This receipt was already saved — duplicate submission prevented.",
        )

    try:
        # Resolve linked or newly created expense (SINGLE source of truth for totals!)
        linked_expense_id: UUID | None = None
        expense_created = False

        if payload.expense_action == "link_existing":
            existing_exp = db.scalar(
                select(Expense).where(
                    Expense.id == payload.linked_expense_id, Expense.user_id == user.id
                )
            )
            if existing_exp is None:
                db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Target expense to link not found.",
                )
            linked_expense_id = existing_exp.id
        elif payload.expense_action == "create_new":
            assert payload.grand_total is not None
            assert payload.expense_category_id is not None
            cat = accessible_cats[payload.expense_category_id]
            tx_date = payload.expense_date or payload.receipt_date or today_ist()
            desc = (
                (payload.expense_description or "").strip()
                or (payload.merchant_name or "").strip()
                or ("UPI Payment" if payload.receipt_type == "payment_only" else "Receipt Purchase")
            )
            cls_val = payload.expense_classification or cat.default_classification or "non_essential_need"
            new_exp = Expense(
                user_id=user.id,
                category_id=cat.id,
                amount=to_decimal(payload.grand_total),
                description=desc[:160],
                classification=cls_val,
                transaction_date=tx_date,
                payment_method=payload.payment_method or "other",
                notes=payload.notes,
                entry_source="receipt",
                payment_reference_id=payload.payment_reference_id.strip() if payload.payment_reference_id else None,
                content_fingerprint=compute_content_fingerprint(
                    transaction_date=tx_date,
                    amount=to_decimal(payload.grand_total),
                    description=desc[:160],
                ),
            )
            db.add(new_exp)
            db.flush()
            linked_expense_id = new_exp.id
            expense_created = True

        # Deterministic backend reconciliation (never trusts client math)
        acc_inputs = [
            ItemAccountingInput(
                unit_price=it.unit_price,
                quantity=it.quantity,
                discount_amount=it.discount_amount,
                tax_amount=it.tax_amount,
                line_total=it.line_total,
            )
            for it in payload.items
        ]
        recon = reconcile_receipt(
            receipt_type=payload.receipt_type,
            items=acc_inputs,
            line_totals_include_tax=payload.line_totals_include_tax,
            grand_total=payload.grand_total,
            bill_discount_amount=payload.bill_discount_amount,
            tax_amount=payload.tax_amount,
            delivery_fee=payload.delivery_fee,
            round_off=payload.round_off,
        )

        receipt = Receipt(
            user_id=user.id,
            expense_id=linked_expense_id,
            idempotency_key=idem_key,
            receipt_type=payload.receipt_type,
            merchant_name=payload.merchant_name.strip() if payload.merchant_name else None,
            invoice_number=payload.invoice_number.strip() if payload.invoice_number else None,
            payment_reference_id=payload.payment_reference_id.strip() if payload.payment_reference_id else None,
            receipt_date=payload.receipt_date,
            receipt_time=payload.receipt_time,
            receipt_timestamp=derive_ist_timestamp(payload.receipt_date, payload.receipt_time),
            currency="INR",
            subtotal=payload.subtotal,
            tax_amount=payload.tax_amount,
            bill_discount_amount=payload.bill_discount_amount,
            delivery_fee=payload.delivery_fee,
            round_off=payload.round_off,
            grand_total=payload.grand_total,
            line_totals_include_tax=payload.line_totals_include_tax if payload.receipt_type == "itemized" else None,
            payment_method=payload.payment_method,
            reconciliation_diff=recon.reconciliation_diff,
            reconciliation_status=recon.status,
            ocr_provider=payload.ocr_provider,
            confidence=payload.confidence,
            needs_clarification=recon.needs_clarification,
            low_confidence_fields=[],
            status="confirmed" if linked_expense_id is not None else "needs_review",
            notes=payload.notes,
        )
        db.add(receipt)
        db.flush()

        for fm in payload.files_meta:
            db.add(
                ReceiptFile(
                    user_id=user.id,
                    receipt_id=receipt.id,
                    page_order=fm.page_order,
                    storage_path=None,
                    file_sha256=fm.file_sha256.lower(),
                    mime_type=fm.mime_type,
                    file_size_bytes=fm.file_size_bytes,
                    file_retained=False,  # opt-in only via POST /receipts/{id}/files
                    storage_delete_pending=False,
                )
            )

        for it, acc_in in zip(payload.items, acc_inputs):
            norm_q = normalize_purchase_quantity(
                quantity=it.quantity,
                quantity_unit=it.quantity_unit,
                package_size=it.package_size,
                package_unit=it.package_unit,
            )
            cons = validate_item_consistency(acc_in, payload.line_totals_include_tax)
            product_id: UUID | None = None
            if it.normalized_name and it.normalized_name.strip():
                prod = _upsert_product_sku(
                    db,
                    user_id=user.id,
                    normalized_name=it.normalized_name,
                    brand=it.brand,
                    variant=it.variant,
                    package_size=it.package_size,
                    package_unit=it.package_unit,
                    default_category_id=it.category_id,
                    is_grocery=it.is_grocery,
                )
                product_id = prod.id

            db.add(
                ReceiptItem(
                    user_id=user.id,
                    receipt_id=receipt.id,
                    product_id=product_id,
                    raw_name=it.raw_name.strip(),
                    normalized_name=it.normalized_name.strip() if it.normalized_name else None,
                    brand=it.brand.strip() if it.brand else None,
                    variant=it.variant.strip() if it.variant else None,
                    package_size=it.package_size,
                    package_unit=it.package_unit,
                    quantity=it.quantity,
                    quantity_unit=it.quantity_unit,
                    normalized_total_qty=norm_q.total_qty,
                    normalized_unit=norm_q.unit,
                    unit_price=it.unit_price,
                    discount_amount=it.discount_amount,
                    tax_amount=it.tax_amount,
                    line_total=it.line_total,
                    category_id=it.category_id,
                    classification=it.classification,
                    is_grocery=it.is_grocery,
                    confidence=it.confidence,
                    needs_clarification=bool(it.low_confidence_fields or cons.status != "consistent"),
                    low_confidence_fields=list(it.low_confidence_fields),
                )
            )

        finalize_idempotency_claim(db, claim.record_id, [receipt.id])
        db.commit()
    except HTTPException:
        raise
    except Exception:
        db.rollback()
        raise

    db.refresh(receipt)
    msg = (
        "Receipt saved and new expense recorded."
        if expense_created
        else "Receipt linked to existing expense (no duplicate created)."
        if linked_expense_id is not None
        else "Receipt saved without creating an expense."
    )
    logger.info(
        "receipt_confirm user_id=%s receipt_id=%s type=%s action=%s items=%d",
        user.id,
        receipt.id,
        receipt.receipt_type,
        payload.expense_action,
        len(receipt.items),
    )
    return ReceiptConfirmResponse(
        receipt=_serialize_receipt(receipt),
        expense_id=linked_expense_id,
        expense_created=expense_created,
        duplicate_prevented=False,
        summary_message=msg,
    )


# ---------------------------------------------------------------------------
# Opt-in Private File Retention & Signed URLs
# ---------------------------------------------------------------------------
@router.post("/receipts/{receipt_id}/files", response_model=ReceiptFileResponse, status_code=status.HTTP_201_CREATED)
async def attach_retained_receipt_file(
    receipt_id: UUID,
    user: UserDep,
    db: DbDep,
    user_jwt: Annotated[str, Depends(_raw_user_jwt)],
    file: UploadFile = File(...),
    page_order: int = Form(default=1, ge=1, le=50),
):
    receipt = db.scalar(select(Receipt).where(Receipt.id == receipt_id, Receipt.user_id == user.id))
    if receipt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Receipt not found.")

    data = await file.read(MAX_RECEIPT_BYTES + 1)
    try:
        validated = validate_receipt_file(data)
    except ReceiptFileValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    storage_path = build_storage_path(user.id, receipt.id, validated.extension)
    try:
        upload_private_receipt_file(
            user_jwt=user_jwt,
            storage_path=storage_path,
            data=data,
            mime_type=validated.mime_type,
        )
    except ReceiptStorageError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

    existing = db.scalar(
        select(ReceiptFile).where(
            ReceiptFile.receipt_id == receipt.id,
            ReceiptFile.user_id == user.id,
            ReceiptFile.file_sha256 == validated.sha256,
        )
    )
    if existing is not None:
        existing.storage_path = storage_path
        existing.file_retained = True
        existing.storage_delete_pending = False
        rfile = existing
    else:
        rfile = ReceiptFile(
            user_id=user.id,
            receipt_id=receipt.id,
            page_order=page_order,
            storage_path=storage_path,
            file_sha256=validated.sha256,
            mime_type=validated.mime_type,
            file_size_bytes=validated.size_bytes,
            file_retained=True,
            storage_delete_pending=False,
        )
        db.add(rfile)

    db.commit()
    db.refresh(rfile)
    return ReceiptFileResponse(
        id=rfile.id,
        receipt_id=rfile.receipt_id,
        page_order=rfile.page_order,
        file_sha256=rfile.file_sha256,
        mime_type=rfile.mime_type,
        file_size_bytes=rfile.file_size_bytes,
        file_retained=rfile.file_retained,
        storage_delete_pending=rfile.storage_delete_pending,
        created_at=rfile.created_at,
    )


@router.get("/receipts/{receipt_id}/files/{file_id}/url")
def get_receipt_file_signed_url(
    receipt_id: UUID,
    file_id: UUID,
    user: UserDep,
    db: DbDep,
    user_jwt: Annotated[str, Depends(_raw_user_jwt)],
):
    rfile = db.scalar(
        select(ReceiptFile).where(
            ReceiptFile.id == file_id,
            ReceiptFile.receipt_id == receipt_id,
            ReceiptFile.user_id == user.id,
        )
    )
    if rfile is None or not rfile.file_retained or not rfile.storage_path:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No retained file available for this receipt.",
        )
    try:
        signed_url = create_signed_receipt_url(
            user_jwt=user_jwt,
            storage_path=rfile.storage_path,
            expires_in=SIGNED_URL_TTL_SECONDS,
        )
    except ReceiptStorageError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    return {"signed_url": signed_url, "expires_in": SIGNED_URL_TTL_SECONDS}


# ---------------------------------------------------------------------------
# Receipt CRUD & Resilient Cleanup
# ---------------------------------------------------------------------------
@router.get("/receipts", response_model=PaginatedReceiptsResponse)
def list_receipts(
    user: UserDep,
    db: DbDep,
    receipt_type: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    merchant: str | None = Query(default=None, max_length=120),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    stmt = select(Receipt).where(Receipt.user_id == user.id)
    if receipt_type in ("itemized", "payment_only"):
        stmt = stmt.where(Receipt.receipt_type == receipt_type)
    if date_from:
        stmt = stmt.where(Receipt.receipt_date >= date_from)
    if date_to:
        stmt = stmt.where(Receipt.receipt_date <= date_to)
    if merchant and merchant.strip():
        stmt = stmt.where(func.lower(func.coalesce(Receipt.merchant_name, "")).like(f"%{merchant.strip().lower()}%"))

    all_rows = list(db.scalars(stmt.order_by(Receipt.receipt_date.desc(), Receipt.created_at.desc())).all())
    total = len(all_rows)
    total_pages = max(1, ceil(total / page_size)) if total > 0 else 1
    offset = (page - 1) * page_size
    paged = all_rows[offset : offset + page_size]

    return PaginatedReceiptsResponse(
        items=[_serialize_receipt(r) for r in paged],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


@router.get("/receipts/{receipt_id}", response_model=ReceiptResponse)
def get_receipt(receipt_id: UUID, user: UserDep, db: DbDep):
    r = db.scalar(select(Receipt).where(Receipt.id == receipt_id, Receipt.user_id == user.id))
    if r is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Receipt not found.")
    return _serialize_receipt(r)


@router.patch("/receipts/{receipt_id}", response_model=ReceiptResponse)
def update_receipt(receipt_id: UUID, payload: ReceiptUpdateRequest, user: UserDep, db: DbDep):
    r = db.scalar(select(Receipt).where(Receipt.id == receipt_id, Receipt.user_id == user.id))
    if r is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Receipt not found.")

    data = payload.model_dump(exclude_unset=True)
    if "expense_id" in data and data["expense_id"] is not None:
        exp = db.scalar(
            select(Expense).where(Expense.id == data["expense_id"], Expense.user_id == user.id)
        )
        if exp is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Linked expense not found.")

    for k, v in data.items():
        setattr(r, k, v.strip() if isinstance(v, str) else v)

    r.receipt_timestamp = derive_ist_timestamp(r.receipt_date, r.receipt_time)  # type: ignore[arg-type]
    db.commit()
    db.refresh(r)
    return _serialize_receipt(r)


@router.delete("/receipts/{receipt_id}")
def delete_receipt(
    receipt_id: UUID,
    user: UserDep,
    db: DbDep,
    user_jwt: Annotated[str, Depends(_raw_user_jwt)],
):
    r = db.scalar(select(Receipt).where(Receipt.id == receipt_id, Receipt.user_id == user.id))
    if r is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Receipt not found.")

    res = delete_receipt_resilient(db=db, receipt=r, user_jwt=user_jwt)
    if not res.receipt_deleted:
        return Response(
            status_code=status.HTTP_202_ACCEPTED,
            content=(
                '{"deleted": false, "pending_storage_deletes": '
                + str(res.pending_storage_deletes)
                + ', "detail": "Private storage deletion failed temporarily; marked for retry."}'
            ),
            media_type="application/json",
        )
    return {"deleted": True, "files_deleted": res.files_deleted, "pending_storage_deletes": 0}


@router.post("/receipts/cleanup-pending")
def cleanup_pending_receipt_files(
    user: UserDep,
    db: DbDep,
    user_jwt: Annotated[str, Depends(_raw_user_jwt)],
):
    pending_files = list(
        db.scalars(
            select(ReceiptFile).where(
                ReceiptFile.user_id == user.id,
                ReceiptFile.storage_delete_pending.is_(True),
            )
        ).all()
    )
    cleaned = 0
    still_pending = 0
    for f in pending_files:
        if not f.storage_path:
            f.storage_delete_pending = False
            f.file_retained = False
            cleaned += 1
            continue
        ok = delete_private_receipt_object(user_jwt=user_jwt, storage_path=f.storage_path)
        if ok:
            f.storage_path = None
            f.file_retained = False
            f.storage_delete_pending = False
            cleaned += 1
        else:
            still_pending += 1
    db.commit()
    return {"cleaned": cleaned, "still_pending": still_pending}


# ---------------------------------------------------------------------------
# Products & Item-Level Purchase History
# ---------------------------------------------------------------------------
@router.get("/products", response_model=list[ProductResponse])
def list_products(
    user: UserDep,
    db: DbDep,
    is_grocery: bool | None = None,
    search: str | None = Query(default=None, max_length=120),
):
    stmt = select(Product).where(Product.user_id == user.id)
    if is_grocery is not None:
        stmt = stmt.where(Product.is_grocery.is_(is_grocery))
    if search and search.strip():
        q = f"%{search.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(Product.normalized_name).like(q),
                func.lower(func.coalesce(Product.brand, "")).like(q),
            )
        )
    rows = list(db.scalars(stmt.order_by(Product.normalized_name)).all())
    return [
        ProductResponse(
            id=p.id,
            normalized_name=p.normalized_name,
            brand=p.brand,
            variant=p.variant,
            package_size=p.package_size,
            package_unit=p.package_unit,
            default_category_id=p.default_category_id,
            is_grocery=p.is_grocery,
            created_at=p.created_at,
            updated_at=p.updated_at,
        )
        for p in rows
    ]


@router.get("/purchases/items", response_model=PaginatedPurchaseItemsResponse)
def list_purchase_items(
    user: UserDep,
    db: DbDep,
    product_id: UUID | None = None,
    category_id: UUID | None = None,
    is_grocery: bool | None = None,
    search: str | None = Query(default=None, max_length=120),
    date_from: date | None = None,
    date_to: date | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=100),
):
    stmt = (
        select(ReceiptItem, Receipt)
        .join(Receipt, (Receipt.id == ReceiptItem.receipt_id) & (Receipt.user_id == ReceiptItem.user_id))
        .where(ReceiptItem.user_id == user.id)
    )
    if product_id:
        stmt = stmt.where(ReceiptItem.product_id == product_id)
    if category_id:
        stmt = stmt.where(ReceiptItem.category_id == category_id)
    if is_grocery is not None:
        stmt = stmt.where(ReceiptItem.is_grocery.is_(is_grocery))
    if date_from:
        stmt = stmt.where(Receipt.receipt_date >= date_from)
    if date_to:
        stmt = stmt.where(Receipt.receipt_date <= date_to)
    if search and search.strip():
        q = f"%{search.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(ReceiptItem.raw_name).like(q),
                func.lower(func.coalesce(ReceiptItem.normalized_name, "")).like(q),
                func.lower(func.coalesce(ReceiptItem.brand, "")).like(q),
            )
        )

    rows = db.execute(stmt.order_by(Receipt.receipt_date.desc(), ReceiptItem.created_at.desc())).all()
    total = len(rows)
    total_pages = max(1, ceil(total / page_size)) if total > 0 else 1
    offset = (page - 1) * page_size
    paged = rows[offset : offset + page_size]

    return PaginatedPurchaseItemsResponse(
        items=[
            PurchaseItemHistoryResponse(
                id=it.id,
                receipt_id=it.receipt_id,
                merchant_name=rcpt.merchant_name,
                receipt_date=rcpt.receipt_date,
                product_id=it.product_id,
                raw_name=it.raw_name,
                normalized_name=it.normalized_name,
                brand=it.brand,
                variant=it.variant,
                package_size=it.package_size,
                package_unit=it.package_unit,
                quantity=it.quantity,
                quantity_unit=it.quantity_unit,
                normalized_total_qty=it.normalized_total_qty,
                normalized_unit=it.normalized_unit,
                unit_price=it.unit_price,
                discount_amount=it.discount_amount,
                tax_amount=it.tax_amount,
                line_total=it.line_total,
                category_id=it.category_id,
                classification=it.classification,
                is_grocery=it.is_grocery,
            )
            for it, rcpt in paged
        ],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


# ---------------------------------------------------------------------------
# Shared Cross-Channel Duplicate Check Endpoint (manual, voice, receipt, import)
# ---------------------------------------------------------------------------
@router.post("/transactions/check-duplicates", response_model=CheckDuplicatesResponse)
def check_duplicates(payload: CheckDuplicatesRequest, user: UserDep, db: DbDep):
    return CheckDuplicatesResponse(
        expense_candidates=find_duplicate_expense_candidates(
            db,
            user_id=user.id,
            amount=payload.amount,
            transaction_date=payload.transaction_date,
            description=payload.description,
            payment_reference_id=payload.payment_reference_id,
        ),
        file_matches=find_duplicate_receipt_files(
            db, user_id=user.id, sha256_list=payload.file_sha256_list
        ),
    )
