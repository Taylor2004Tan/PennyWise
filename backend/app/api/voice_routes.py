import logging
import time
from collections import defaultdict, deque
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.money import ZERO, to_decimal
from app.core.security import get_current_user
from app.database.session import get_db
from app.models.entities import Category, Expense, User, VoiceBatch
from app.schemas.voice import (
    VoiceCancelRequest,
    VoiceCancelResponse,
    VoiceConfirmRequest,
    VoiceConfirmResponse,
    VoiceCorrectRequest,
    VoiceCorrectResponse,
    VoiceExtractRequest,
    VoiceExtractResponse,
    VoiceStatusResponse,
    VoiceTranscribeResponse,
)
from app.services.voice_ai import (
    VoiceProviderError,
    VoiceProviderNotConfiguredError,
    VoiceRateLimitError,
    apply_voice_correction,
    extract_expenses_from_transcript,
    transcribe_audio_with_gemini,
)

logger = logging.getLogger("pennywise.voice.api")
router = APIRouter(prefix="/api/v1/voice", tags=["Voice Assistant"])

DbDep = Annotated[Session, Depends(get_db)]
UserDep = Annotated[User, Depends(get_current_user)]

# Lightweight per-user sliding window rate limiter for AI endpoints
_rate_buckets: dict[UUID, deque[float]] = defaultdict(deque)


def _enforce_rate_limit(user_id: UUID) -> None:
    limit = get_settings().voice_rate_limit_per_minute
    if limit <= 0:
        return
    now = time.monotonic()
    bucket = _rate_buckets[user_id]
    while bucket and now - bucket[0] > 60.0:
        bucket.popleft()
    if len(bucket) >= limit:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many voice AI requests. Please wait a minute and try again.",
        )
    bucket.append(now)


def _get_expense_categories(db: Session, user_id: UUID) -> list[Category]:
    cats = list(
        db.scalars(
            select(Category)
            .where(
                Category.type == "expense",
                or_(
                    (Category.is_system.is_(True) & Category.user_id.is_(None)),
                    Category.user_id == user_id,
                ),
            )
            .order_by(Category.is_system.desc(), Category.name)
        ).all()
    )
    if not cats:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No expense categories found in database. Run database/seed.sql first.",
        )
    return cats


def _handle_provider_error(exc: Exception) -> HTTPException:
    if isinstance(exc, VoiceProviderNotConfiguredError):
        return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    if isinstance(exc, VoiceRateLimitError):
        return HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(exc))
    if isinstance(exc, VoiceProviderError):
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    return HTTPException(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        detail="Unexpected error processing voice request.",
    )


@router.get("/status", response_model=VoiceStatusResponse)
def voice_status(_user: UserDep):
    settings = get_settings()
    configured = settings.is_gemini_configured
    return VoiceStatusResponse(
        ai_configured=configured,
        stt_fallback_configured=configured,
        model=settings.gemini_model,
        store_transcripts=settings.voice_store_transcript,
        max_audio_mb=settings.voice_max_audio_mb,
    )


@router.post("/transcribe", response_model=VoiceTranscribeResponse)
async def transcribe_audio(
    user: UserDep,
    audio: UploadFile = File(...),
    language_hint: str = Form(default="en-IN"),
):
    _enforce_rate_limit(user.id)
    settings = get_settings()
    max_bytes = settings.voice_max_audio_mb * 1024 * 1024

    audio_bytes = await audio.read(max_bytes + 1)
    if not audio_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Recorded audio file is empty. Please record again.",
        )
    if len(audio_bytes) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"Audio recording exceeds the {settings.voice_max_audio_mb} MB limit.",
        )

    started = time.monotonic()
    try:
        transcript = transcribe_audio_with_gemini(
            audio_bytes=audio_bytes,
            mime_type=audio.content_type or "audio/webm",
            language_hint=language_hint,
        )
    except Exception as exc:
        raise _handle_provider_error(exc) from exc
    finally:
        # Explicitly drop reference; audio bytes are never written to disk or DB
        del audio_bytes

    logger.info(
        "voice_transcribe user_id=%s bytes_ok=true lang=%s duration_ms=%d",
        user.id,
        language_hint,
        int((time.monotonic() - started) * 1000),
    )
    return VoiceTranscribeResponse(
        transcript=transcript,
        language_hint=language_hint,
        provider="gemini",
    )


@router.post("/extract", response_model=VoiceExtractResponse)
def extract_expenses(payload: VoiceExtractRequest, user: UserDep, db: DbDep):
    _enforce_rate_limit(user.id)
    categories = _get_expense_categories(db, user.id)
    started = time.monotonic()
    try:
        result = extract_expenses_from_transcript(
            transcript=payload.transcript,
            categories=categories,
            reference_date=payload.reference_date,
        )
    except Exception as exc:
        raise _handle_provider_error(exc) from exc

    logger.info(
        "voice_extract user_id=%s count=%d clarify=%s duration_ms=%d",
        user.id,
        len(result.transactions),
        result.clarification_required,
        int((time.monotonic() - started) * 1000),
    )
    return result


@router.post("/correct", response_model=VoiceCorrectResponse)
def correct_pending_expenses(payload: VoiceCorrectRequest, user: UserDep, db: DbDep):
    _enforce_rate_limit(user.id)
    categories = _get_expense_categories(db, user.id)
    started = time.monotonic()
    try:
        result = apply_voice_correction(
            instruction=payload.instruction,
            pending_transactions=payload.transactions,
            categories=categories,
            reference_date=payload.reference_date,
        )
    except Exception as exc:
        raise _handle_provider_error(exc) from exc

    logger.info(
        "voice_correct user_id=%s count=%d duration_ms=%d",
        user.id,
        len(result.transactions),
        int((time.monotonic() - started) * 1000),
    )
    return result


@router.post(
    "/confirm",
    response_model=VoiceConfirmResponse,
    status_code=status.HTTP_201_CREATED,
)
def confirm_voice_batch(payload: VoiceConfirmRequest, user: UserDep, db: DbDep):
    idem_key = payload.idempotency_key.strip()

    # Check idempotency first: prevent duplicate submissions on retry / double-tap
    existing_batch = db.scalar(
        select(VoiceBatch).where(
            VoiceBatch.user_id == user.id,
            VoiceBatch.idempotency_key == idem_key,
        )
    )
    if existing_batch is not None:
        if existing_batch.status == "cancelled":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This voice batch was already cancelled. Please start a new recording.",
            )
        existing_ids = [UUID(str(eid)) for eid in (existing_batch.expense_ids or [])]
        existing_expenses = (
            list(
                db.scalars(
                    select(Expense).where(
                        Expense.user_id == user.id, Expense.id.in_(existing_ids)
                    )
                ).all()
            )
            if existing_ids
            else []
        )
        total = sum((to_decimal(e.amount) for e in existing_expenses), ZERO)
        return VoiceConfirmResponse(
            batch_id=existing_batch.id,
            idempotency_key=idem_key,
            duplicate_prevented=True,
            created_count=0,
            total_amount=total,
            expenses=existing_expenses,  # type: ignore[arg-type]
            summary_message="This batch was already saved — duplicate entries were prevented.",
        )

    # Validate every category belongs to system defaults or this user
    accessible_cats = {c.id: c for c in _get_expense_categories(db, user.id)}
    for item in payload.transactions:
        if item.category_id not in accessible_cats:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Category not found for expense '{item.description}'.",
            )

    # Atomic transaction: either ALL expenses + batch record commit, or NONE do
    created_expenses: list[Expense] = []
    for item in payload.transactions:
        row = Expense(
            user_id=user.id,
            category_id=item.category_id,
            amount=to_decimal(item.amount),
            description=item.description,
            subcategory=item.subcategory.strip() if item.subcategory else None,
            classification=item.classification,
            transaction_date=item.transaction_date,
            payment_method=item.payment_method,
            notes=item.notes.strip() if item.notes else None,
            entry_source="voice",
        )
        db.add(row)
        created_expenses.append(row)

    db.flush()  # assigns UUIDs inside the open transaction

    batch = VoiceBatch(
        user_id=user.id,
        idempotency_key=idem_key,
        status="confirmed",
        created_count=len(created_expenses),
        expense_ids=[str(e.id) for e in created_expenses],
    )
    db.add(batch)

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Duplicate voice batch submission detected and blocked.",
        ) from exc

    for exp in created_expenses:
        db.refresh(exp)
    db.refresh(batch)

    total = sum((to_decimal(e.amount) for e in created_expenses), ZERO)
    noun = "expense" if len(created_expenses) == 1 else "expenses"
    logger.info(
        "voice_confirm user_id=%s batch_id=%s count=%d",
        user.id,
        batch.id,
        len(created_expenses),
    )
    return VoiceConfirmResponse(
        batch_id=batch.id,
        idempotency_key=idem_key,
        duplicate_prevented=False,
        created_count=len(created_expenses),
        total_amount=total,
        expenses=created_expenses,  # type: ignore[arg-type]
        summary_message=f"Saved {len(created_expenses)} {noun} totaling ₹{total:,.2f}.",
    )


@router.post("/cancel", response_model=VoiceCancelResponse)
def cancel_voice_batch(payload: VoiceCancelRequest, user: UserDep, db: DbDep):
    idem_key = payload.idempotency_key.strip()
    existing = db.scalar(
        select(VoiceBatch).where(
            VoiceBatch.user_id == user.id,
            VoiceBatch.idempotency_key == idem_key,
        )
    )
    if existing is None:
        db.add(
            VoiceBatch(
                user_id=user.id,
                idempotency_key=idem_key,
                status="cancelled",
                created_count=0,
                expense_ids=[],
            )
        )
        db.commit()
    return VoiceCancelResponse(idempotency_key=idem_key, status="cancelled")
