from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.money import today_ist

Classification = Literal["essential_need", "non_essential_need", "want"]
PaymentMethod = Literal["cash", "upi", "debit_card", "credit_card", "net_banking", "other"]
CategoryType = Literal["income", "expense"]
EntrySource = Literal["manual", "voice", "ai_parsed", "import", "receipt"]
ThemeMode = Literal["dark", "light"]


class OrmModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Profile / Users
# ---------------------------------------------------------------------------
class UserProfileResponse(OrmModel):
    id: UUID
    email: str
    full_name: str | None = None
    currency: str
    timezone: str
    opening_balance: Decimal
    default_monthly_salary: Decimal
    salary_day: int | None = None
    theme: ThemeMode
    created_at: datetime
    updated_at: datetime


class UserProfileUpdate(BaseModel):
    full_name: str | None = Field(default=None, max_length=120)
    opening_balance: Decimal | None = Field(default=None, decimal_places=2)
    default_monthly_salary: Decimal | None = Field(default=None, ge=0, decimal_places=2)
    salary_day: int | None = Field(default=None, ge=1, le=31)
    theme: ThemeMode | None = None


# ---------------------------------------------------------------------------
# Categories
# ---------------------------------------------------------------------------
class CategoryCreate(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    type: CategoryType
    default_classification: Classification | None = None
    icon: str = Field(default="tag", max_length=40)
    color: str = Field(default="#64748b", pattern=r"^#[0-9a-fA-F]{6}$")
    subcategories: list[str] = Field(default_factory=list)


class CategoryResponse(OrmModel):
    id: UUID
    user_id: UUID | None = None
    name: str
    type: CategoryType
    default_classification: Classification | None = None
    icon: str
    color: str
    subcategories: list[str] = Field(default_factory=list)
    is_system: bool


# ---------------------------------------------------------------------------
# Income
# ---------------------------------------------------------------------------
class IncomeCreate(BaseModel):
    category_id: UUID | None = None
    source: str = Field(min_length=1, max_length=120)
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    received_date: date | None = None
    notes: str | None = Field(default=None, max_length=1000)
    is_recurring: bool = False
    recurrence_day: int | None = Field(default=None, ge=1, le=31)

    @field_validator("source")
    @classmethod
    def strip_source(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("Income source cannot be empty.")
        return s

    @field_validator("received_date", mode="before")
    @classmethod
    def default_today_if_none(cls, v):
        if v is None or v == "":
            return today_ist()
        return v


class IncomeUpdate(BaseModel):
    category_id: UUID | None = None
    source: str | None = Field(default=None, min_length=1, max_length=120)
    amount: Decimal | None = Field(default=None, gt=0, max_digits=12, decimal_places=2)
    received_date: date | None = None
    notes: str | None = Field(default=None, max_length=1000)
    is_recurring: bool | None = None
    recurrence_day: int | None = Field(default=None, ge=1, le=31)

    @field_validator("source")
    @classmethod
    def strip_source_opt(cls, v: str | None) -> str | None:
        if v is None:
            return None
        s = v.strip()
        if not s:
            raise ValueError("Income source cannot be empty.")
        return s


class IncomeResponse(OrmModel):
    id: UUID
    user_id: UUID
    category_id: UUID | None = None
    category: CategoryResponse | None = None
    source: str
    amount: Decimal
    received_date: date
    notes: str | None = None
    is_recurring: bool
    recurrence_day: int | None = None
    recurring_group_id: UUID | None = None
    recurrence_month: str | None = None
    is_sample: bool
    created_at: datetime
    updated_at: datetime


class RecurringGenerateRequest(BaseModel):
    month: str | None = Field(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$")


class RecurringGenerateResponse(BaseModel):
    month: str
    created_count: int
    skipped_count: int
    created_entries: list[IncomeResponse]


# ---------------------------------------------------------------------------
# Expenses
# ---------------------------------------------------------------------------
class ExpenseCreate(BaseModel):
    category_id: UUID
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    description: str = Field(min_length=1, max_length=160)
    subcategory: str | None = Field(default=None, max_length=80)
    classification: Classification
    transaction_date: date | None = None
    payment_method: PaymentMethod
    notes: str | None = Field(default=None, max_length=1000)
    entry_source: EntrySource = "manual"

    @field_validator("description")
    @classmethod
    def strip_desc(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("Expense description cannot be empty.")
        return s

    @field_validator("transaction_date", mode="before")
    @classmethod
    def default_tx_date(cls, v):
        if v is None or v == "":
            return today_ist()
        return v


class ExpenseUpdate(BaseModel):
    category_id: UUID | None = None
    amount: Decimal | None = Field(default=None, gt=0, max_digits=12, decimal_places=2)
    description: str | None = Field(default=None, min_length=1, max_length=160)
    subcategory: str | None = Field(default=None, max_length=80)
    classification: Classification | None = None
    transaction_date: date | None = None
    payment_method: PaymentMethod | None = None
    notes: str | None = Field(default=None, max_length=1000)
    entry_source: EntrySource | None = None

    @field_validator("description")
    @classmethod
    def strip_desc_opt(cls, v: str | None) -> str | None:
        if v is None:
            return None
        s = v.strip()
        if not s:
            raise ValueError("Expense description cannot be empty.")
        return s


class ExpenseResponse(OrmModel):
    id: UUID
    user_id: UUID
    category_id: UUID
    category: CategoryResponse
    amount: Decimal
    description: str
    subcategory: str | None = None
    classification: Classification
    transaction_date: date
    payment_method: PaymentMethod
    notes: str | None = None
    entry_source: EntrySource
    is_sample: bool
    created_at: datetime
    updated_at: datetime


# ---------------------------------------------------------------------------
# Unified Transactions
# ---------------------------------------------------------------------------
class TransactionItem(BaseModel):
    id: UUID
    type: Literal["income", "expense"]
    amount: Decimal
    title: str
    category_id: UUID | None = None
    category_name: str
    category_color: str
    category_icon: str
    subcategory: str | None = None
    classification: Classification | None = None
    payment_method: PaymentMethod | None = None
    transaction_date: date
    notes: str | None = None
    entry_source: EntrySource | None = None
    is_recurring: bool = False
    is_sample: bool = False
    created_at: datetime


class PaginatedTransactionsResponse(BaseModel):
    items: list[TransactionItem]
    total: int
    page: int
    page_size: int
    total_pages: int


# ---------------------------------------------------------------------------
# Budgets
# ---------------------------------------------------------------------------
class BudgetUpsert(BaseModel):
    month: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    category_id: UUID | None = None
    amount: Decimal = Field(ge=0, max_digits=12, decimal_places=2)


class BudgetUpdate(BaseModel):
    amount: Decimal = Field(ge=0, max_digits=12, decimal_places=2)


class BudgetStatusResponse(BaseModel):
    id: UUID
    month: str
    category_id: UUID | None = None
    category_name: str
    category_color: str
    budget_amount: Decimal
    spent_amount: Decimal
    remaining_amount: Decimal
    utilization_pct: Decimal
    is_exceeded: bool


class BudgetOverviewResponse(BaseModel):
    month: str
    overall: BudgetStatusResponse | None = None
    categories: list[BudgetStatusResponse]
    total_month_expenses: Decimal
    unbudgeted_spent: Decimal


# ---------------------------------------------------------------------------
# Debts & Debt Payments
# ---------------------------------------------------------------------------
class DebtPaymentCreate(BaseModel):
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    payment_date: date | None = None
    payment_method: PaymentMethod = "upi"
    notes: str | None = Field(default=None, max_length=500)

    @field_validator("payment_date", mode="before")
    @classmethod
    def default_pay_date(cls, v):
        if v is None or v == "":
            return today_ist()
        return v


class DebtPaymentResponse(OrmModel):
    id: UUID
    debt_id: UUID
    amount: Decimal
    payment_date: date
    payment_method: PaymentMethod
    notes: str | None = None
    created_at: datetime


class DebtCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    lender: str | None = Field(default=None, max_length=120)
    initial_balance: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    current_balance: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    interest_rate: Decimal | None = Field(default=None, ge=0, le=100, decimal_places=2)
    due_date: date | None = None
    notes: str | None = Field(default=None, max_length=1000)


class DebtUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    lender: str | None = Field(default=None, max_length=120)
    initial_balance: Decimal | None = Field(default=None, gt=0, max_digits=12, decimal_places=2)
    current_balance: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    interest_rate: Decimal | None = Field(default=None, ge=0, le=100, decimal_places=2)
    due_date: date | None = None
    notes: str | None = Field(default=None, max_length=1000)


class DebtResponse(OrmModel):
    id: UUID
    name: str
    lender: str | None = None
    initial_balance: Decimal
    current_balance: Decimal
    total_paid: Decimal
    interest_rate: Decimal | None = None
    due_date: date | None = None
    notes: str | None = None
    progress_pct: Decimal
    is_paid_off: bool
    payments: list[DebtPaymentResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


# ---------------------------------------------------------------------------
# Savings Goals
# ---------------------------------------------------------------------------
class SavingsGoalCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    target_amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    current_amount: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=12, decimal_places=2)
    target_date: date | None = None
    notes: str | None = Field(default=None, max_length=1000)


class SavingsGoalUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    target_amount: Decimal | None = Field(default=None, gt=0, max_digits=12, decimal_places=2)
    current_amount: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    target_date: date | None = None
    notes: str | None = Field(default=None, max_length=1000)


class SavingsGoalResponse(OrmModel):
    id: UUID
    name: str
    target_amount: Decimal
    current_amount: Decimal
    remaining_amount: Decimal
    progress_pct: Decimal
    target_date: date | None = None
    notes: str | None = None
    is_completed: bool
    created_at: datetime
    updated_at: datetime


# ---------------------------------------------------------------------------
# Dashboard Summary
# ---------------------------------------------------------------------------
class CategoryBreakdownItem(BaseModel):
    category_id: UUID
    category_name: str
    color: str
    icon: str
    amount: Decimal
    percentage: Decimal
    count: int


class ClassificationBreakdownItem(BaseModel):
    classification: Classification
    label: str
    amount: Decimal
    percentage: Decimal
    count: int


class DailyExpenseItem(BaseModel):
    date: date
    amount: Decimal
    count: int


class DashboardSummaryResponse(BaseModel):
    month: str
    currency: str
    timezone: str
    opening_balance: Decimal
    available_balance: Decimal
    month_income: Decimal
    month_expenses: Decimal
    month_debt_payments: Decimal
    monthly_surplus: Decimal
    monthly_budget: Decimal | None = None
    remaining_budget: Decimal | None = None
    budget_utilization_pct: Decimal
    is_budget_exceeded: bool
    total_transactions: int
    total_transactions_all_time: int
    category_breakdown: list[CategoryBreakdownItem]
    classification_breakdown: list[ClassificationBreakdownItem]
    daily_expenses: list[DailyExpenseItem]
    recent_transactions: list[TransactionItem]
