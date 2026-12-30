import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    JSON,
    Numeric,
    SmallInteger,
    String,
    Text,
    Time,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.money import ZERO, now_utc
from app.database.session import Base

StringListType = ARRAY(Text).with_variant(JSON(), "sqlite")
UuidListType = ARRAY(Uuid(as_uuid=False)).with_variant(JSON(), "sqlite")


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    full_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Kolkata", nullable=False)
    opening_balance: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=ZERO, nullable=False)
    default_monthly_salary: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), default=ZERO, nullable=False
    )
    salary_day: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    theme: Mapped[str] = mapped_column(String(10), default="dark", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )


class Category(Base):
    __tablename__ = "categories"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=True
    )
    name: Mapped[str] = mapped_column(Text, nullable=False)
    type: Mapped[str] = mapped_column(String(16), nullable=False)
    default_classification: Mapped[str | None] = mapped_column(String(32), nullable=True)
    icon: Mapped[str] = mapped_column(String(64), default="circle", nullable=False)
    color: Mapped[str] = mapped_column(String(16), default="#64748b", nullable=False)
    subcategories: Mapped[list[str]] = mapped_column(StringListType, default=list, nullable=False)
    is_system: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )


class Income(Base):
    __tablename__ = "income"
    __table_args__ = (CheckConstraint("amount > 0", name="chk_income_amount_positive"),)

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("categories.id", ondelete="SET NULL"), nullable=True
    )
    source: Mapped[str] = mapped_column(Text, nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    received_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_recurring: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    recurrence_day: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    recurring_group_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)
    recurrence_month: Mapped[str | None] = mapped_column(String(7), nullable=True)
    is_sample: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )

    category: Mapped[Category | None] = relationship("Category", lazy="joined")


class Expense(Base):
    __tablename__ = "expenses"
    __table_args__ = (
        CheckConstraint("amount > 0", name="chk_expense_amount_positive"),
        UniqueConstraint("id", "user_id", name="uq_expenses_id_user"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    category_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("categories.id", ondelete="RESTRICT"), nullable=False
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    subcategory: Mapped[str | None] = mapped_column(Text, nullable=True)
    classification: Mapped[str] = mapped_column(String(32), nullable=False)
    transaction_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    payment_method: Mapped[str] = mapped_column(String(32), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    entry_source: Mapped[str] = mapped_column(String(24), default="manual", nullable=False)
    content_fingerprint: Mapped[str | None] = mapped_column(Text, nullable=True)
    payment_reference_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_sample: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )

    category: Mapped[Category] = relationship("Category", lazy="joined")


class Budget(Base):
    __tablename__ = "budgets"
    __table_args__ = (CheckConstraint("amount >= 0", name="chk_budget_amount_non_negative"),)

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("categories.id", ondelete="CASCADE"), nullable=True
    )
    month: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )

    category: Mapped[Category | None] = relationship("Category", lazy="joined")


class Debt(Base):
    __tablename__ = "debts"
    __table_args__ = (
        CheckConstraint("initial_balance > 0", name="chk_debt_initial_positive"),
        CheckConstraint("current_balance >= 0", name="chk_debt_current_non_negative"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(Text, nullable=False)
    lender: Mapped[str | None] = mapped_column(Text, nullable=True)
    initial_balance: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    current_balance: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    interest_rate: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_sample: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )

    payments: Mapped[list["DebtPayment"]] = relationship(
        "DebtPayment",
        back_populates="debt",
        cascade="all, delete-orphan",
        order_by="DebtPayment.payment_date.desc()",
        lazy="selectin",
    )


class DebtPayment(Base):
    __tablename__ = "debt_payments"
    __table_args__ = (CheckConstraint("amount > 0", name="chk_debt_payment_positive"),)

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    debt_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("debts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    payment_date: Mapped[date] = mapped_column(Date, nullable=False)
    payment_method: Mapped[str] = mapped_column(String(32), default="upi", nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_sample: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )

    debt: Mapped[Debt] = relationship("Debt", back_populates="payments")


class SavingsGoal(Base):
    __tablename__ = "savings_goals"
    __table_args__ = (
        CheckConstraint("target_amount > 0", name="chk_goal_target_positive"),
        CheckConstraint("current_amount >= 0", name="chk_goal_current_non_negative"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(Text, nullable=False)
    target_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    current_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=ZERO, nullable=False)
    target_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_sample: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )


class VoiceBatch(Base):
    """Idempotency record for confirmed/cancelled voice expense batches.
    Privacy-first: stores NO raw audio and NO transcripts.
    """

    __tablename__ = "voice_batches"
    __table_args__ = (
        UniqueConstraint("user_id", "idempotency_key", name="uq_voice_batches_user_key"),
        CheckConstraint("created_count >= 0", name="chk_voice_batch_count_non_negative"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    idempotency_key: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="confirmed", nullable=False)
    created_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    expense_ids: Mapped[list[str]] = mapped_column(UuidListType, default=list, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )


class IdempotencyKey(Base):
    """Shared submission idempotency across manual, voice, receipt, and import."""

    __tablename__ = "idempotency_keys"
    __table_args__ = (
        UniqueConstraint("user_id", "entry_source", "idempotency_key", name="uq_idempotency_user_source_key"),
        CheckConstraint("entry_source IN ('manual', 'voice', 'receipt', 'import')", name="chk_idempotency_entry_source"),
        CheckConstraint("resource_type IN ('expense', 'expense_batch', 'receipt')", name="chk_idempotency_resource_type"),
        CheckConstraint("status IN ('completed', 'cancelled')", name="chk_idempotency_status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    entry_source: Mapped[str] = mapped_column(String(24), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(Text, nullable=False)
    resource_type: Mapped[str] = mapped_column(String(32), nullable=False)
    resource_ids: Mapped[list[str]] = mapped_column(UuidListType, default=list, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="completed", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )


class Receipt(Base):
    """Purchase-level receipt record supporting both itemized and payment_only types."""

    __tablename__ = "receipts"
    __table_args__ = (
        UniqueConstraint("id", "user_id", name="uq_receipts_id_user"),
        UniqueConstraint("user_id", "idempotency_key", name="uq_receipts_user_idempotency"),
        CheckConstraint("receipt_type IN ('itemized', 'payment_only')", name="chk_receipt_type"),
        CheckConstraint(
            "reconciliation_status IN ('matched', 'mismatch', 'incomplete', 'not_applicable')",
            name="chk_receipt_reconciliation_status",
        ),
        CheckConstraint(
            "(receipt_type = 'payment_only' AND reconciliation_status = 'not_applicable' AND reconciliation_diff IS NULL) "
            "OR (receipt_type = 'itemized' AND reconciliation_status IN ('matched', 'mismatch', 'incomplete'))",
            name="chk_receipt_reconciliation_by_type",
        ),
        CheckConstraint("status IN ('draft', 'needs_review', 'confirmed', 'cancelled')", name="chk_receipt_status"),
        CheckConstraint("grand_total IS NULL OR grand_total > 0", name="chk_receipt_grand_total"),
        ForeignKeyConstraint(
            ["expense_id", "user_id"],
            ["expenses.id", "expenses.user_id"],
            name="fk_receipts_expense_owner",
            use_alter=False,
        ),
        Index("idx_receipts_user_expense", "user_id", "expense_id"),
        Index("idx_receipts_user_date", "user_id", "receipt_date"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    expense_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)
    idempotency_key: Mapped[str] = mapped_column(Text, nullable=False)
    receipt_type: Mapped[str] = mapped_column(String(20), nullable=False)
    merchant_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    invoice_number: Mapped[str | None] = mapped_column(Text, nullable=True)
    payment_reference_id: Mapped[str | None] = mapped_column(Text, nullable=True)
    receipt_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    receipt_time: Mapped[datetime | None] = mapped_column(Time, nullable=True)
    receipt_timestamp: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    subtotal: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    tax_amount: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    bill_discount_amount: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    delivery_fee: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    round_off: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)
    grand_total: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    line_totals_include_tax: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    payment_method: Mapped[str | None] = mapped_column(String(32), nullable=True)
    reconciliation_diff: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    reconciliation_status: Mapped[str] = mapped_column(String(20), default="incomplete", nullable=False)
    ocr_provider: Mapped[str] = mapped_column(Text, default="gemini", nullable=False)
    confidence: Mapped[Decimal | None] = mapped_column(Numeric(3, 2), nullable=True)
    needs_clarification: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    low_confidence_fields: Mapped[list[str]] = mapped_column(StringListType, default=list, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="draft", nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )

    files: Mapped[list["ReceiptFile"]] = relationship(
        "ReceiptFile",
        back_populates="receipt",
        cascade="all, delete-orphan",
        order_by="ReceiptFile.page_order",
        lazy="selectin",
    )
    items: Mapped[list["ReceiptItem"]] = relationship(
        "ReceiptItem",
        back_populates="receipt",
        cascade="all, delete-orphan",
        lazy="selectin",
    )


class ReceiptFile(Base):
    """Individual image or PDF attached to a receipt (supports opt-in retention)."""

    __tablename__ = "receipt_files"
    __table_args__ = (
        CheckConstraint("page_order >= 1", name="chk_receipt_file_page_order"),
        CheckConstraint(
            "mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')",
            name="chk_receipt_file_mime",
        ),
        CheckConstraint("file_size_bytes > 0 AND file_size_bytes <= 10485760", name="chk_receipt_file_size"),
        CheckConstraint("file_retained = FALSE OR storage_path IS NOT NULL", name="chk_receipt_file_retention"),
        ForeignKeyConstraint(
            ["receipt_id", "user_id"],
            ["receipts.id", "receipts.user_id"],
            name="fk_receipt_files_receipt_owner",
            ondelete="CASCADE",
        ),
        Index("idx_receipt_files_user_sha256", "user_id", "file_sha256"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    receipt_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    page_order: Mapped[int] = mapped_column(SmallInteger, default=1, nullable=False)
    storage_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    file_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    mime_type: Mapped[str] = mapped_column(Text, nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    file_retained: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    storage_delete_pending: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )

    receipt: Mapped[Receipt] = relationship("Receipt", back_populates="files")


class Product(Base):
    """Per-user SKU-level product catalog for grocery & price-history analytics."""

    __tablename__ = "products"
    __table_args__ = (
        UniqueConstraint("id", "user_id", name="uq_products_id_user"),
        CheckConstraint("package_size IS NULL OR package_size > 0", name="chk_product_package_size"),
        CheckConstraint(
            "package_unit IS NULL OR package_unit IN ('kg', 'g', 'l', 'ml', 'pcs', 'pack', 'dozen', 'box', 'other')",
            name="chk_product_package_unit",
        ),
        Index("idx_products_user_grocery", "user_id", "is_grocery"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    normalized_name: Mapped[str] = mapped_column(Text, nullable=False)
    brand: Mapped[str | None] = mapped_column(Text, nullable=True)
    variant: Mapped[str | None] = mapped_column(Text, nullable=True)
    package_size: Mapped[Decimal | None] = mapped_column(Numeric(10, 3), nullable=True)
    package_unit: Mapped[str | None] = mapped_column(Text, nullable=True)
    default_category_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("categories.id", ondelete="SET NULL"), nullable=True
    )
    is_grocery: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )


class ReceiptItem(Base):
    """Analytics-only receipt line item. NEVER summed into expenses, budgets, or balances."""

    __tablename__ = "receipt_items"
    __table_args__ = (
        CheckConstraint("package_size IS NULL OR package_size > 0", name="chk_item_package_size"),
        CheckConstraint("quantity IS NULL OR quantity > 0", name="chk_item_quantity"),
        CheckConstraint("normalized_total_qty IS NULL OR normalized_total_qty > 0", name="chk_item_norm_qty"),
        CheckConstraint(
            "normalized_unit IS NULL OR normalized_unit IN ('kg', 'l', 'pcs')",
            name="chk_item_norm_unit",
        ),
        ForeignKeyConstraint(
            ["receipt_id", "user_id"],
            ["receipts.id", "receipts.user_id"],
            name="fk_receipt_items_receipt_owner",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["product_id", "user_id"],
            ["products.id", "products.user_id"],
            name="fk_receipt_items_product_owner",
        ),
        Index("idx_receipt_items_receipt", "receipt_id"),
        Index("idx_receipt_items_user_product", "user_id", "product_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    receipt_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    product_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)
    raw_name: Mapped[str] = mapped_column(Text, nullable=False)
    normalized_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    brand: Mapped[str | None] = mapped_column(Text, nullable=True)
    variant: Mapped[str | None] = mapped_column(Text, nullable=True)
    package_size: Mapped[Decimal | None] = mapped_column(Numeric(10, 3), nullable=True)
    package_unit: Mapped[str | None] = mapped_column(Text, nullable=True)
    quantity: Mapped[Decimal | None] = mapped_column(Numeric(10, 3), nullable=True)
    quantity_unit: Mapped[str | None] = mapped_column(Text, nullable=True)
    normalized_total_qty: Mapped[Decimal | None] = mapped_column(Numeric(12, 4), nullable=True)
    normalized_unit: Mapped[str | None] = mapped_column(Text, nullable=True)
    unit_price: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    discount_amount: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    tax_amount: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    line_total: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("categories.id", ondelete="SET NULL"), nullable=True
    )
    classification: Mapped[str | None] = mapped_column(String(32), nullable=True)
    is_grocery: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    confidence: Mapped[Decimal | None] = mapped_column(Numeric(3, 2), nullable=True)
    needs_clarification: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    low_confidence_fields: Mapped[list[str]] = mapped_column(StringListType, default=list, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )

    receipt: Mapped[Receipt] = relationship("Receipt", back_populates="items")


class Discount(Base):
    """Standalone discount & cashback savings tracker (Phase 4B).
    Rules:
    - Discounts are NOT income and NEVER auto-create an expense.
    - Cashback is distinguished strictly via benefit_type = 'cashback'.
    - Unknown original_amount / net_paid_amount stay NULL (never fabricated).
    """

    __tablename__ = "discounts"
    __table_args__ = (
        CheckConstraint("benefit_type IN ('discount', 'cashback')", name="chk_discount_benefit_type"),
        CheckConstraint(
            "discount_type IN ('fixed', 'percentage', 'coupon', 'item_level', 'bill_level', 'promotional', 'cashback')",
            name="chk_discount_type",
        ),
        CheckConstraint("discount_amount > 0", name="chk_discount_amount_positive"),
        CheckConstraint("original_amount IS NULL OR original_amount > 0", name="chk_discount_original_positive"),
        CheckConstraint(
            "discount_percentage IS NULL OR (discount_percentage >= 0 AND discount_percentage <= 100)",
            name="chk_discount_pct_range",
        ),
        CheckConstraint("net_paid_amount IS NULL OR net_paid_amount >= 0", name="chk_discount_net_non_negative"),
        CheckConstraint("association_status IN ('linked', 'unlinked')", name="chk_discount_assoc_status"),
        CheckConstraint(
            "(association_status = 'linked' AND (expense_id IS NOT NULL OR receipt_id IS NOT NULL)) "
            "OR (association_status = 'unlinked' AND expense_id IS NULL AND receipt_id IS NULL)",
            name="chk_discount_association_sync",
        ),
        ForeignKeyConstraint(
            ["expense_id", "user_id"],
            ["expenses.id", "expenses.user_id"],
            name="fk_discounts_expense_owner",
        ),
        ForeignKeyConstraint(
            ["receipt_id", "user_id"],
            ["receipts.id", "receipts.user_id"],
            name="fk_discounts_receipt_owner",
        ),
        Index("idx_discounts_user_date", "user_id", "discount_date"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    expense_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)
    receipt_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("categories.id", ondelete="SET NULL"), nullable=True
    )
    benefit_type: Mapped[str] = mapped_column(String(16), default="discount", nullable=False)
    discount_type: Mapped[str] = mapped_column(String(24), default="fixed", nullable=False)
    original_amount: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    discount_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    discount_percentage: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)
    net_paid_amount: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    merchant_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    discount_date: Mapped[date] = mapped_column(Date, nullable=False)
    association_status: Mapped[str] = mapped_column(String(16), default="unlinked", nullable=False)
    entry_source: Mapped[str] = mapped_column(String(24), default="manual", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )

    category: Mapped[Category | None] = relationship("Category", lazy="joined")
