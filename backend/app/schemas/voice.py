from datetime import date
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.schemas.domain import Classification, ExpenseResponse, PaymentMethod


class ExtractedTransactionDraft(BaseModel):
    """A single validated draft expense returned by the AI extraction engine."""

    temp_id: str
    description: str = Field(min_length=1, max_length=160)
    amount: Decimal | None = Field(default=None, gt=0, max_digits=12, decimal_places=2)
    currency: str = "INR"
    category_id: UUID
    category: str
    subcategory: str | None = Field(default=None, max_length=80)
    classification: Classification
    transaction_date: date
    payment_method: PaymentMethod | None = None
    notes: str | None = Field(default=None, max_length=1000)
    confidence: Decimal = Field(ge=0, le=1, decimal_places=2)
    needs_clarification: bool = False
    clarification_reason: str | None = None
    low_confidence_fields: list[str] = Field(default_factory=list)
    # Phase 4B optional discount extraction metadata (backwards-compatible)
    original_amount: Decimal | None = Field(default=None, gt=0)
    discount_amount: Decimal | None = Field(default=None, gt=0)
    discount_percentage: Decimal | None = Field(default=None, ge=0, le=100)
    benefit_type: str | None = None
    discount_only: bool = False


class VoiceTranscribeResponse(BaseModel):
    transcript: str
    language_hint: str
    provider: str


class VoiceExtractRequest(BaseModel):
    transcript: str = Field(min_length=2, max_length=4000)
    reference_date: date | None = None

    @field_validator("transcript")
    @classmethod
    def strip_transcript(cls, v: str) -> str:
        s = v.strip()
        if len(s) < 2:
            raise ValueError("Please provide a short expense description first.")
        return s


class VoiceExtractResponse(BaseModel):
    transcript: str
    transactions: list[ExtractedTransactionDraft]
    total_amount: Decimal
    overall_confidence: Decimal
    clarification_required: bool
    summary_message: str
    reference_date: date
    provider: str


class VoiceCorrectRequest(BaseModel):
    instruction: str = Field(min_length=2, max_length=1000)
    transactions: list[ExtractedTransactionDraft] = Field(min_length=1, max_length=50)
    reference_date: date | None = None


class VoiceCorrectResponse(BaseModel):
    instruction: str
    transactions: list[ExtractedTransactionDraft]
    total_amount: Decimal
    overall_confidence: Decimal
    clarification_required: bool
    summary_message: str


class VoiceConfirmItem(BaseModel):
    description: str = Field(min_length=1, max_length=160)
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    category_id: UUID
    subcategory: str | None = Field(default=None, max_length=80)
    classification: Classification
    transaction_date: date
    payment_method: PaymentMethod = "other"
    notes: str | None = Field(default=None, max_length=1000)

    @field_validator("description")
    @classmethod
    def strip_desc(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("Expense description cannot be empty.")
        return s


class VoiceConfirmRequest(BaseModel):
    idempotency_key: str = Field(min_length=8, max_length=120)
    transactions: list[VoiceConfirmItem] = Field(min_length=1, max_length=50)


class VoiceConfirmResponse(BaseModel):
    batch_id: UUID
    idempotency_key: str
    duplicate_prevented: bool
    created_count: int
    total_amount: Decimal
    expenses: list[ExpenseResponse]
    summary_message: str


class VoiceCancelRequest(BaseModel):
    idempotency_key: str = Field(min_length=8, max_length=120)


class VoiceCancelResponse(BaseModel):
    idempotency_key: str
    status: str


class VoiceStatusResponse(BaseModel):
    ai_configured: bool
    stt_fallback_configured: bool
    model: str
    store_transcripts: bool
    max_audio_mb: int
