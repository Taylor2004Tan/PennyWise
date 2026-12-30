from datetime import date, datetime, time
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.domain import Classification, EntrySource, PaymentMethod

ReceiptType = Literal["itemized", "payment_only"]
ReconciliationStatus = Literal["matched", "mismatch", "incomplete", "not_applicable"]
ItemConsistencyStatus = Literal["consistent", "inconsistent", "needs_review"]
UnitName = Literal["kg", "g", "l", "ml", "pcs", "pack", "dozen", "box", "other"]
NormalizedUnit = Literal["kg", "l", "pcs"]


class ExtractedReceiptItemDraft(BaseModel):
    """Strict validated draft for a single receipt line item (analytics only)."""

    temp_id: str
    raw_name: str = Field(min_length=1, max_length=200)
    normalized_name: str | None = Field(default=None, max_length=160)
    brand: str | None = Field(default=None, max_length=120)
    variant: str | None = Field(default=None, max_length=120)
    package_size: Decimal | None = Field(default=None, gt=0)
    package_unit: UnitName | None = None
    quantity: Decimal | None = Field(default=None, gt=0)
    quantity_unit: UnitName | None = None
    normalized_total_qty: Decimal | None = Field(default=None, gt=0)
    normalized_unit: NormalizedUnit | None = None
    unit_price: Decimal | None = Field(default=None, ge=0)
    discount_amount: Decimal | None = Field(default=None, ge=0)
    tax_amount: Decimal | None = Field(default=None, ge=0)
    line_total: Decimal | None = Field(default=None, ge=0)
    category_id: UUID | None = None
    category: str | None = None
    classification: Classification | None = None
    is_grocery: bool = False
    confidence: Decimal | None = Field(default=None, ge=0, le=1)
    consistency_status: ItemConsistencyStatus = "needs_review"
    consistency_reason: str | None = None
    needs_clarification: bool = False
    low_confidence_fields: list[str] = Field(default_factory=list)


class DuplicateExpenseCandidate(BaseModel):
    """Advisory cross-channel duplicate candidate (never silently merged)."""

    expense_id: UUID
    description: str
    amount: Decimal
    transaction_date: date
    payment_method: PaymentMethod
    entry_source: EntrySource
    match_strength: Literal["strong", "possible"]
    match_reason: str


class DuplicateReceiptFileMatch(BaseModel):
    receipt_id: UUID
    file_id: UUID
    file_sha256: str
    merchant_name: str | None = None
    receipt_date: date | None = None
    grand_total: Decimal | None = None


class ExtractedReceiptDraft(BaseModel):
    """Validated purchase-level OCR extraction result. NEVER auto-saved as an expense."""

    receipt_type: ReceiptType
    merchant_name: str | None = Field(default=None, max_length=180)
    invoice_number: str | None = Field(default=None, max_length=120)
    payment_reference_id: str | None = Field(default=None, max_length=120)
    receipt_date: date | None = None
    receipt_time: time | None = None
    receipt_timestamp: datetime | None = None
    currency: str = "INR"
    subtotal: Decimal | None = Field(default=None, ge=0)
    tax_amount: Decimal | None = Field(default=None, ge=0)
    bill_discount_amount: Decimal | None = Field(default=None, ge=0)
    delivery_fee: Decimal | None = Field(default=None, ge=0)
    round_off: Decimal | None = None
    grand_total: Decimal | None = Field(default=None, gt=0)
    line_totals_include_tax: bool | None = None
    payment_method: PaymentMethod | None = None
    reconciliation_status: ReconciliationStatus
    expected_grand_total: Decimal | None = None
    reconciliation_diff: Decimal | None = None
    reconciliation_reason: str | None = None
    ocr_provider: str
    confidence: Decimal | None = Field(default=None, ge=0, le=1)
    needs_clarification: bool = False
    low_confidence_fields: list[str] = Field(default_factory=list)
    items: list[ExtractedReceiptItemDraft] = Field(default_factory=list)
    notes: str | None = None
    external_ai_disclosure: str = (
        "Files sent for OCR are processed externally by Google Gemini regardless of "
        "whether you save the original file privately in Supabase Storage."
    )
    duplicate_file_matches: list[DuplicateReceiptFileMatch] = Field(default_factory=list)
    duplicate_expense_candidates: list[DuplicateExpenseCandidate] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Step 5: Receipt API Request / Response Schemas
# ---------------------------------------------------------------------------
class ReceiptFileMetaInput(BaseModel):
    page_order: int = Field(default=1, ge=1, le=50)
    file_sha256: str = Field(min_length=64, max_length=64)
    mime_type: Literal["image/jpeg", "image/png", "image/webp", "application/pdf"]
    file_size_bytes: int = Field(gt=0, le=10485760)


class ReceiptExtractResponse(BaseModel):
    draft: ExtractedReceiptDraft
    files_meta: list[ReceiptFileMetaInput]


class ReceiptConfirmItemInput(BaseModel):
    raw_name: str = Field(min_length=1, max_length=200)
    normalized_name: str | None = Field(default=None, max_length=160)
    brand: str | None = Field(default=None, max_length=120)
    variant: str | None = Field(default=None, max_length=120)
    package_size: Decimal | None = Field(default=None, gt=0)
    package_unit: UnitName | None = None
    quantity: Decimal | None = Field(default=None, gt=0)
    quantity_unit: UnitName | None = None
    unit_price: Decimal | None = Field(default=None, ge=0)
    discount_amount: Decimal | None = Field(default=None, ge=0)
    tax_amount: Decimal | None = Field(default=None, ge=0)
    line_total: Decimal | None = Field(default=None, ge=0)
    category_id: UUID | None = None
    classification: Classification | None = None
    is_grocery: bool = False
    confidence: Decimal | None = Field(default=None, ge=0, le=1)
    low_confidence_fields: list[str] = Field(default_factory=list)


class ReceiptConfirmRequest(BaseModel):
    idempotency_key: str | None = Field(default=None, min_length=8, max_length=128)
    receipt_type: ReceiptType
    expense_action: Literal["create_new", "link_existing", "none"] = "create_new"
    linked_expense_id: UUID | None = None
    expense_category_id: UUID | None = None
    expense_classification: Classification | None = None
    expense_description: str | None = Field(default=None, max_length=160)
    expense_date: date | None = None
    merchant_name: str | None = Field(default=None, max_length=180)
    invoice_number: str | None = Field(default=None, max_length=120)
    payment_reference_id: str | None = Field(default=None, max_length=120)
    receipt_date: date | None = None
    receipt_time: time | None = None
    subtotal: Decimal | None = Field(default=None, ge=0)
    tax_amount: Decimal | None = Field(default=None, ge=0)
    bill_discount_amount: Decimal | None = Field(default=None, ge=0)
    delivery_fee: Decimal | None = Field(default=None, ge=0)
    round_off: Decimal | None = None
    grand_total: Decimal | None = Field(default=None, gt=0)
    line_totals_include_tax: bool | None = None
    payment_method: PaymentMethod | None = None
    ocr_provider: str = Field(default="gemini", max_length=60)
    confidence: Decimal | None = Field(default=None, ge=0, le=1)
    notes: str | None = Field(default=None, max_length=1000)
    files_meta: list[ReceiptFileMetaInput] = Field(default_factory=list)
    items: list[ReceiptConfirmItemInput] = Field(default_factory=list)


class ReceiptUpdateRequest(BaseModel):
    merchant_name: str | None = Field(default=None, max_length=180)
    invoice_number: str | None = Field(default=None, max_length=120)
    payment_reference_id: str | None = Field(default=None, max_length=120)
    receipt_date: date | None = None
    receipt_time: time | None = None
    payment_method: PaymentMethod | None = None
    expense_id: UUID | None = None
    notes: str | None = Field(default=None, max_length=1000)


class ReceiptFileResponse(BaseModel):
    id: UUID
    receipt_id: UUID
    page_order: int
    file_sha256: str
    mime_type: str
    file_size_bytes: int
    file_retained: bool
    storage_delete_pending: bool
    created_at: datetime


class ReceiptItemResponse(BaseModel):
    id: UUID
    receipt_id: UUID
    product_id: UUID | None = None
    raw_name: str
    normalized_name: str | None = None
    brand: str | None = None
    variant: str | None = None
    package_size: Decimal | None = None
    package_unit: str | None = None
    quantity: Decimal | None = None
    quantity_unit: str | None = None
    normalized_total_qty: Decimal | None = None
    normalized_unit: str | None = None
    unit_price: Decimal | None = None
    discount_amount: Decimal | None = None
    tax_amount: Decimal | None = None
    line_total: Decimal | None = None
    category_id: UUID | None = None
    classification: str | None = None
    is_grocery: bool
    confidence: Decimal | None = None
    needs_clarification: bool
    low_confidence_fields: list[str] = Field(default_factory=list)
    created_at: datetime


class ReceiptResponse(BaseModel):
    id: UUID
    expense_id: UUID | None = None
    receipt_type: ReceiptType
    merchant_name: str | None = None
    invoice_number: str | None = None
    payment_reference_id: str | None = None
    receipt_date: date | None = None
    receipt_time: time | None = None
    receipt_timestamp: datetime | None = None
    currency: str
    subtotal: Decimal | None = None
    tax_amount: Decimal | None = None
    bill_discount_amount: Decimal | None = None
    delivery_fee: Decimal | None = None
    round_off: Decimal | None = None
    grand_total: Decimal | None = None
    line_totals_include_tax: bool | None = None
    payment_method: str | None = None
    reconciliation_diff: Decimal | None = None
    reconciliation_status: ReconciliationStatus
    ocr_provider: str
    confidence: Decimal | None = None
    needs_clarification: bool
    low_confidence_fields: list[str] = Field(default_factory=list)
    status: str
    notes: str | None = None
    files: list[ReceiptFileResponse] = Field(default_factory=list)
    items: list[ReceiptItemResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class ReceiptConfirmResponse(BaseModel):
    receipt: ReceiptResponse
    expense_id: UUID | None = None
    expense_created: bool
    duplicate_prevented: bool
    summary_message: str


class PaginatedReceiptsResponse(BaseModel):
    items: list[ReceiptResponse]
    total: int
    page: int
    page_size: int
    total_pages: int


class ProductResponse(BaseModel):
    id: UUID
    normalized_name: str
    brand: str | None = None
    variant: str | None = None
    package_size: Decimal | None = None
    package_unit: str | None = None
    default_category_id: UUID | None = None
    is_grocery: bool
    created_at: datetime
    updated_at: datetime


class PurchaseItemHistoryResponse(BaseModel):
    id: UUID
    receipt_id: UUID
    merchant_name: str | None = None
    receipt_date: date | None = None
    product_id: UUID | None = None
    raw_name: str
    normalized_name: str | None = None
    brand: str | None = None
    variant: str | None = None
    package_size: Decimal | None = None
    package_unit: str | None = None
    quantity: Decimal | None = None
    quantity_unit: str | None = None
    normalized_total_qty: Decimal | None = None
    normalized_unit: str | None = None
    unit_price: Decimal | None = None
    discount_amount: Decimal | None = None
    tax_amount: Decimal | None = None
    line_total: Decimal | None = None
    category_id: UUID | None = None
    classification: str | None = None
    is_grocery: bool


class PaginatedPurchaseItemsResponse(BaseModel):
    items: list[PurchaseItemHistoryResponse]
    total: int
    page: int
    page_size: int
    total_pages: int


class ReceiptStatusResponse(BaseModel):
    ocr_provider: str
    ocr_configured: bool
    model: str
    max_files_per_receipt: int
    max_file_mb: int
    default_retain_file: bool = False
    external_ai_disclosure: str


class CheckDuplicatesRequest(BaseModel):
    amount: Decimal | None = Field(default=None, gt=0)
    transaction_date: date | None = None
    description: str | None = Field(default=None, max_length=200)
    payment_reference_id: str | None = Field(default=None, max_length=120)
    file_sha256_list: list[str] = Field(default_factory=list)


class CheckDuplicatesResponse(BaseModel):
    expense_candidates: list[DuplicateExpenseCandidate]
    file_matches: list[DuplicateReceiptFileMatch]
