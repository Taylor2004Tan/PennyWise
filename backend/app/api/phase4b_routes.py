from datetime import date
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.money import parse_month_string, to_decimal, today_ist
from app.core.security import get_current_user
from app.database.session import get_db
from app.models.entities import Category, Discount, Expense, Receipt, ReceiptItem, User
from app.services.analytics import (
    get_discount_analytics,
    get_extended_analytics,
    get_grocery_analytics,
    get_product_price_history,
)
from app.services.discounts import (
    AllocationInputItem,
    allocate_bill_discount,
    resolve_discount_amounts,
)
from app.services.exports import build_csv_bytes, build_pdf_bytes, build_xlsx_bytes

router = APIRouter(prefix="/api/v1", tags=["Discounts, Analytics & Reports"])

DbDep = Annotated[Session, Depends(get_db)]
UserDep = Annotated[User, Depends(get_current_user)]

BenefitType = Literal["discount", "cashback"]
DiscountType = Literal["fixed", "percentage", "coupon", "item_level", "bill_level", "promotional", "cashback"]


class DiscountCreate(BaseModel):
    benefit_type: BenefitType = "discount"
    discount_type: DiscountType = "fixed"
    original_amount: Decimal | None = Field(default=None, gt=0)
    discount_amount: Decimal | None = Field(default=None, gt=0)
    discount_percentage: Decimal | None = Field(default=None, ge=0, le=100)
    net_paid_amount: Decimal | None = Field(default=None, ge=0)
    expense_id: UUID | None = None
    receipt_id: UUID | None = None
    category_id: UUID | None = None
    merchant_name: str | None = Field(default=None, max_length=160)
    description: str | None = Field(default=None, max_length=240)
    discount_date: date | None = None
    entry_source: Literal["manual", "voice", "receipt", "import"] = "manual"


class DiscountUpdate(BaseModel):
    expense_id: UUID | None = None
    receipt_id: UUID | None = None
    category_id: UUID | None = None
    merchant_name: str | None = Field(default=None, max_length=160)
    description: str | None = Field(default=None, max_length=240)
    discount_date: date | None = None


class DiscountResponse(BaseModel):
    id: UUID
    expense_id: UUID | None = None
    receipt_id: UUID | None = None
    category_id: UUID | None = None
    category_name: str | None = None
    benefit_type: BenefitType
    discount_type: DiscountType
    original_amount: Decimal | None = None
    discount_amount: Decimal
    discount_percentage: Decimal | None = None
    net_paid_amount: Decimal | None = None
    merchant_name: str | None = None
    description: str | None = None
    discount_date: date
    association_status: Literal["linked", "unlinked"]
    entry_source: str


class AllocateItemIn(BaseModel):
    label: str = Field(min_length=1, max_length=160)
    eligible_amount: Decimal = Field(gt=0)


class AllocateRequest(BaseModel):
    items: list[AllocateItemIn] = Field(min_length=1, max_length=100)
    bill_discount_amount: Decimal = Field(gt=0)


def _serialize_discount(d: Discount) -> DiscountResponse:
    return DiscountResponse(
        id=d.id,
        expense_id=d.expense_id,
        receipt_id=d.receipt_id,
        category_id=d.category_id,
        category_name=d.category.name if d.category else None,
        benefit_type=d.benefit_type,  # type: ignore[arg-type]
        discount_type=d.discount_type,  # type: ignore[arg-type]
        original_amount=d.original_amount,
        discount_amount=d.discount_amount,
        discount_percentage=d.discount_percentage,
        net_paid_amount=d.net_paid_amount,
        merchant_name=d.merchant_name,
        description=d.description,
        discount_date=d.discount_date,
        association_status=d.association_status,  # type: ignore[arg-type]
        entry_source=d.entry_source,
    )


def _validate_discount_refs(
    db: Session,
    user_id: UUID,
    expense_id: UUID | None,
    receipt_id: UUID | None,
    category_id: UUID | None,
) -> None:
    if expense_id is not None:
        if db.scalar(select(Expense).where(Expense.id == expense_id, Expense.user_id == user_id)) is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Linked expense not found.")
    if receipt_id is not None:
        if db.scalar(select(Receipt).where(Receipt.id == receipt_id, Receipt.user_id == user_id)) is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Linked receipt not found.")
    if category_id is not None:
        cat = db.scalar(
            select(Category).where(
                Category.id == category_id,
                Category.type == "expense",
                or_(
                    (Category.is_system.is_(True) & Category.user_id.is_(None)),
                    Category.user_id == user_id,
                ),
            )
        )
        if cat is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found.")


# ---------------------------------------------------------------------------
# Discounts & Cashback CRUD
# ---------------------------------------------------------------------------
@router.post("/discounts", response_model=DiscountResponse, status_code=status.HTTP_201_CREATED)
def create_discount(payload: DiscountCreate, user: UserDep, db: DbDep):
    _validate_discount_refs(db, user.id, payload.expense_id, payload.receipt_id, payload.category_id)
    try:
        resolved = resolve_discount_amounts(
            original_amount=payload.original_amount,
            discount_amount=payload.discount_amount,
            discount_percentage=payload.discount_percentage,
            net_paid_amount=payload.net_paid_amount,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    assoc = "linked" if (payload.expense_id or payload.receipt_id) else "unlinked"
    d_type = "cashback" if payload.benefit_type == "cashback" else payload.discount_type

    row = Discount(
        user_id=user.id,
        expense_id=payload.expense_id,
        receipt_id=payload.receipt_id,
        category_id=payload.category_id,
        benefit_type=payload.benefit_type,
        discount_type=d_type,
        original_amount=resolved.original_amount,
        discount_amount=resolved.discount_amount,
        discount_percentage=resolved.discount_percentage,
        net_paid_amount=resolved.net_paid_amount,
        merchant_name=payload.merchant_name.strip() if payload.merchant_name else None,
        description=payload.description.strip() if payload.description else None,
        discount_date=payload.discount_date or today_ist(),
        association_status=assoc,
        entry_source=payload.entry_source,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_discount(row)


@router.get("/discounts", response_model=list[DiscountResponse])
def list_discounts(
    user: UserDep,
    db: DbDep,
    month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
    benefit_type: BenefitType | None = None,
    association_status: Literal["linked", "unlinked"] | None = None,
):
    stmt = select(Discount).where(Discount.user_id == user.id)
    if month:
        _, _, start_d, end_d = parse_month_string(month)
        stmt = stmt.where(Discount.discount_date >= start_d, Discount.discount_date <= end_d)
    if benefit_type:
        stmt = stmt.where(Discount.benefit_type == benefit_type)
    if association_status:
        stmt = stmt.where(Discount.association_status == association_status)
    rows = list(db.scalars(stmt.order_by(Discount.discount_date.desc(), Discount.created_at.desc())).all())
    return [_serialize_discount(r) for r in rows]


@router.patch("/discounts/{discount_id}", response_model=DiscountResponse)
def update_discount(discount_id: UUID, payload: DiscountUpdate, user: UserDep, db: DbDep):
    row = db.scalar(select(Discount).where(Discount.id == discount_id, Discount.user_id == user.id))
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Discount record not found.")

    data = payload.model_dump(exclude_unset=True)
    _validate_discount_refs(
        db,
        user.id,
        data.get("expense_id", row.expense_id),
        data.get("receipt_id", row.receipt_id),
        data.get("category_id", row.category_id),
    )
    for k, v in data.items():
        setattr(row, k, v.strip() if isinstance(v, str) else v)
    row.association_status = "linked" if (row.expense_id or row.receipt_id) else "unlinked"
    db.commit()
    db.refresh(row)
    return _serialize_discount(row)


@router.delete("/discounts/{discount_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_discount(discount_id: UUID, user: UserDep, db: DbDep):
    row = db.scalar(select(Discount).where(Discount.id == discount_id, Discount.user_id == user.id))
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Discount record not found.")
    db.delete(row)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/discounts/allocate")
def preview_discount_allocation(payload: AllocateRequest, _user: UserDep):
    try:
        items = allocate_bill_discount(
            [AllocationInputItem(label=i.label, eligible_amount=i.eligible_amount) for i in payload.items],
            payload.bill_discount_amount,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return {
        "bill_discount_amount": str(to_decimal(payload.bill_discount_amount)),
        "allocated_total": str(sum((it.allocated_discount for it in items), Decimal("0.00"))),
        "items": [
            {
                "label": it.label,
                "original_amount": str(it.original_amount),
                "allocated_discount": str(it.allocated_discount),
                "net_amount": str(it.net_amount),
            }
            for it in items
        ],
    }


# ---------------------------------------------------------------------------
# Extended Phase 3, Discount, Grocery & Price-History Analytics
# ---------------------------------------------------------------------------
@router.get("/analytics/overview")
def analytics_overview(
    user: UserDep,
    db: DbDep,
    month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
):
    return get_extended_analytics(db, user.id, month)


@router.get("/analytics/discounts")
def analytics_discounts(
    user: UserDep,
    db: DbDep,
    month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
):
    return get_discount_analytics(db, user.id, month)


@router.get("/analytics/groceries")
def analytics_groceries(
    user: UserDep,
    db: DbDep,
    month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
):
    return get_grocery_analytics(db, user.id, month)


@router.get("/analytics/products/{product_id}/price-history")
def analytics_product_price_history(product_id: UUID, user: UserDep, db: DbDep):
    res = get_product_price_history(db, user.id, product_id)
    if res is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found.")
    return res


# ---------------------------------------------------------------------------
# Reports & Exports (CSV, Excel .xlsx, PDF)
# ---------------------------------------------------------------------------
@router.get("/reports/export")
def export_report(
    user: UserDep,
    db: DbDep,
    report: Literal["transactions", "discounts", "groceries", "summary"] = "transactions",
    format: Literal["csv", "xlsx", "pdf"] = "csv",
    month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
):
    year, mon, start_d, end_d = parse_month_string(month)
    m_label = f"{year:04d}-{mon:02d}"

    if report == "transactions":
        title = f"Expenses Statement ({m_label})"
        headers = ["Date", "Description", "Category", "Classification", "Payment", "Source", "Amount (INR)"]
        exps = list(
            db.scalars(
                select(Expense)
                .where(
                    Expense.user_id == user.id,
                    Expense.transaction_date >= start_d,
                    Expense.transaction_date <= end_d,
                )
                .order_by(Expense.transaction_date.desc())
            ).all()
        )
        rows = [
            [
                e.transaction_date.isoformat(),
                e.description,
                e.category.name if e.category else "",
                e.classification,
                e.payment_method,
                e.entry_source,
                str(to_decimal(e.amount)),
            ]
            for e in exps
        ]
    elif report == "discounts":
        title = f"Discounts & Cashback Report ({m_label})"
        headers = ["Date", "Type", "Merchant", "Description", "Original (INR)", "Discount/Cashback (INR)", "Net Paid (INR)", "Status"]
        discs = list(
            db.scalars(
                select(Discount)
                .where(
                    Discount.user_id == user.id,
                    Discount.discount_date >= start_d,
                    Discount.discount_date <= end_d,
                )
                .order_by(Discount.discount_date.desc())
            ).all()
        )
        rows = [
            [
                d.discount_date.isoformat(),
                d.benefit_type,
                d.merchant_name or "",
                d.description or "",
                str(d.original_amount) if d.original_amount is not None else "Unknown",
                str(d.discount_amount),
                str(d.net_paid_amount) if d.net_paid_amount is not None else "Unknown",
                d.association_status,
            ]
            for d in discs
        ]
    elif report == "groceries":
        title = f"Grocery Item History ({m_label})"
        headers = ["Date", "Merchant", "Product", "Brand", "Norm Qty", "Unit", "Line Total (INR)"]
        items = db.execute(
            select(ReceiptItem, Receipt)
            .join(Receipt, (Receipt.id == ReceiptItem.receipt_id) & (Receipt.user_id == ReceiptItem.user_id))
            .where(
                ReceiptItem.user_id == user.id,
                ReceiptItem.is_grocery.is_(True),
                Receipt.receipt_date >= start_d,
                Receipt.receipt_date <= end_d,
            )
            .order_by(Receipt.receipt_date.desc())
        ).all()
        rows = [
            [
                r.receipt_date.isoformat() if r.receipt_date else "",
                r.merchant_name or "",
                it.normalized_name or it.raw_name,
                it.brand or "",
                str(it.normalized_total_qty) if it.normalized_total_qty is not None else "",
                it.normalized_unit or "",
                str(it.line_total) if it.line_total is not None else "",
            ]
            for it, r in items
        ]
    else:
        ov = get_extended_analytics(db, user.id, m_label)
        da = get_discount_analytics(db, user.id, m_label)
        title = f"Monthly Financial Summary ({m_label})"
        headers = ["Metric", "Value"]
        rows = [
            ["Month", m_label],
            ["Income (INR)", ov["month_income"]],
            ["Expenses (INR)", ov["month_expenses"]],
            ["Monthly Surplus (INR)", ov["monthly_surplus"]],
            ["Savings Rate (%)", ov["savings_rate_pct"]],
            ["Avg Daily Expense (INR)", ov["avg_daily_expense"]],
            ["Essential Needs Ratio (%)", ov["financial_health"]["essential_ratio_pct"]],
            ["Wants Ratio (%)", ov["financial_health"]["wants_ratio_pct"]],
            ["Discount Savings (INR)", da["month_discounts"]],
            ["Cashback Separate (INR)", da["month_cashback"]],
            ["Unlinked Discounts Count", str(da["unlinked_count"])],
        ]

    filename = f"pennywise_{report}_{m_label}.{format}"
    if format == "csv":
        content = build_csv_bytes(headers, rows)
        media = "text/csv; charset=utf-8"
    elif format == "xlsx":
        content = build_xlsx_bytes(title, headers, rows)
        media = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    else:
        content = build_pdf_bytes(title, f"Currency: INR | Timezone: Asia/Kolkata | Month: {m_label}", headers, rows)
        media = "application/pdf"

    return Response(
        content=content,
        media_type=media,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
