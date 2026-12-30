"""
Phase 4B Extended Financial, Discount, Grocery & Unit-Safe Price History Analytics.
Uses exact Decimal arithmetic and existing SQLAlchemy tables ONLY (zero double counting).
"""

from collections import defaultdict
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.money import ZERO, calculate_percentage, parse_month_string, to_decimal
from app.models.entities import (
    Budget,
    Category,
    Discount,
    Expense,
    Income,
    Product,
    Receipt,
    ReceiptItem,
)

TWO_PLACES = Decimal("0.01")


def _q2(v: Decimal) -> Decimal:
    return v.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def _prev_month(year: int, month: int) -> str:
    if month == 1:
        return f"{year - 1:04d}-12"
    return f"{year:04d}-{month - 1:02d}"


def get_extended_analytics(db: Session, user_id: UUID, month_str: str | None = None) -> dict:
    """Extended Phase 3 dashboard analytics derived from real DB records."""
    year, month, start_date, end_date = parse_month_string(month_str)
    prev_str = _prev_month(year, month)
    _, _, prev_start, prev_end = parse_month_string(prev_str)

    month_income = to_decimal(
        db.scalar(
            select(func.coalesce(func.sum(Income.amount), 0)).where(
                Income.user_id == user_id,
                Income.received_date >= start_date,
                Income.received_date <= end_date,
            )
        )
    )
    expenses = list(
        db.scalars(
            select(Expense).where(
                Expense.user_id == user_id,
                Expense.transaction_date >= start_date,
                Expense.transaction_date <= end_date,
            )
        ).all()
    )
    prev_expenses_total = to_decimal(
        db.scalar(
            select(func.coalesce(func.sum(Expense.amount), 0)).where(
                Expense.user_id == user_id,
                Expense.transaction_date >= prev_start,
                Expense.transaction_date <= prev_end,
            )
        )
    )

    budget_row = db.scalar(
        select(Budget).where(
            Budget.user_id == user_id,
            Budget.month == start_date,
            Budget.category_id.is_(None),
        )
    )
    monthly_budget = to_decimal(budget_row.amount) if budget_row else None

    month_expenses = sum((to_decimal(e.amount) for e in expenses), ZERO)
    surplus = month_income - month_expenses
    savings_rate = calculate_percentage(max(ZERO, surplus), month_income)

    # Days elapsed in calendar month for accurate partial-month average
    days_in_period = (end_date - start_date).days + 1
    avg_daily_spend = _q2(month_expenses / Decimal(days_in_period)) if days_in_period > 0 else ZERO

    daily_map: dict[date, Decimal] = defaultdict(lambda: ZERO)
    cls_map: dict[str, Decimal] = {
        "essential_need": ZERO,
        "non_essential_need": ZERO,
        "want": ZERO,
    }
    source_map: dict[str, list] = defaultdict(lambda: [ZERO, 0])
    cat_map: dict[UUID, dict] = {}
    weekday_spend = ZERO
    weekend_spend = ZERO
    small_purchases_count = 0

    for e in expenses:
        amt = to_decimal(e.amount)
        daily_map[e.transaction_date] += amt
        if e.classification in cls_map:
            cls_map[e.classification] += amt
        source_map[e.entry_source][0] += amt
        source_map[e.entry_source][1] += 1
        if e.transaction_date.weekday() >= 5:
            weekend_spend += amt
        else:
            weekday_spend += amt
        if amt <= Decimal("200.00"):
            small_purchases_count += 1

        if e.category_id not in cat_map:
            cat_map[e.category_id] = {
                "category_id": str(e.category_id),
                "category_name": e.category.name if e.category else "Uncategorized",
                "amount": ZERO,
                "count": 0,
            }
        cat_map[e.category_id]["amount"] += amt
        cat_map[e.category_id]["count"] += 1

    highest_day = max(daily_map.items(), key=lambda kv: kv[1], default=None)
    lowest_day = min(daily_map.items(), key=lambda kv: kv[1], default=None)

    mom_diff = month_expenses - prev_expenses_total
    mom_pct = (
        calculate_percentage(mom_diff, prev_expenses_total)
        if prev_expenses_total > ZERO
        else None
    )

    essential_ratio = calculate_percentage(cls_map["essential_need"], month_expenses)
    wants_ratio = calculate_percentage(cls_map["want"], month_expenses)
    budget_util = (
        calculate_percentage(month_expenses, monthly_budget)
        if monthly_budget and monthly_budget > ZERO
        else ZERO
    )
    income_to_expense_ratio = (
        _q2(month_income / month_expenses) if month_expenses > ZERO else None
    )

    category_stats = sorted(
        [
            {
                **c,
                "amount": str(c["amount"]),
                "percentage": str(calculate_percentage(c["amount"], month_expenses)),
                "avg_transaction": str(_q2(c["amount"] / Decimal(c["count"]))),
            }
            for c in cat_map.values()
        ],
        key=lambda x: Decimal(x["amount"]),
        reverse=True,
    )

    # Deterministic, verified insights (zero hallucination!)
    insights: list[str] = []
    if month_expenses > ZERO and category_stats:
        top = category_stats[0]
        insights.append(
            f"{top['category_name']} is your top spending category at ₹{top['amount']} ({top['percentage']}% of expenses)."
        )
    if prev_expenses_total > ZERO:
        direction = "up" if mom_diff > ZERO else "down"
        insights.append(
            f"Total spending is {direction} ₹{abs(mom_diff):.2f} compared to {prev_str} (₹{prev_expenses_total:.2f})."
        )
    if month_expenses > ZERO and wants_ratio > Decimal("30.00"):
        insights.append(f"Wants make up {wants_ratio}% of this month's expenses.")
    if small_purchases_count >= 5:
        insights.append(
            f"You recorded {small_purchases_count} small purchases (≤₹200) this month."
        )
    if monthly_budget and month_expenses > monthly_budget:
        insights.append(
            f"You exceeded your monthly budget by ₹{(month_expenses - monthly_budget):.2f}."
        )

    return {
        "month": f"{year:04d}-{month:02d}",
        "prev_month": prev_str,
        "month_income": str(month_income),
        "month_expenses": str(month_expenses),
        "prev_month_expenses": str(prev_expenses_total),
        "mom_change_amount": str(mom_diff),
        "mom_change_pct": str(mom_pct) if mom_pct is not None else None,
        "monthly_surplus": str(surplus),
        "savings_rate_pct": str(savings_rate),
        "avg_daily_expense": str(avg_daily_spend),
        "highest_spending_day": (
            {"date": highest_day[0].isoformat(), "amount": str(highest_day[1])}
            if highest_day
            else None
        ),
        "lowest_spending_day": (
            {"date": lowest_day[0].isoformat(), "amount": str(lowest_day[1])}
            if lowest_day
            else None
        ),
        "weekday_spend": str(weekday_spend),
        "weekend_spend": str(weekend_spend),
        "small_purchases_count": small_purchases_count,
        "total_transactions": len(expenses),
        "financial_health": {
            "savings_rate_pct": str(savings_rate),
            "essential_ratio_pct": str(essential_ratio),
            "wants_ratio_pct": str(wants_ratio),
            "budget_utilization_pct": str(budget_util),
            "income_to_expense_ratio": (
                str(income_to_expense_ratio) if income_to_expense_ratio is not None else None
            ),
        },
        "entry_source_breakdown": [
            {
                "entry_source": src,
                "amount": str(vals[0]),
                "count": vals[1],
                "percentage": str(calculate_percentage(vals[0], month_expenses)),
            }
            for src, vals in sorted(source_map.items(), key=lambda kv: kv[1][0], reverse=True)
        ],
        "category_stats": category_stats,
        "insights": insights,
    }


def get_discount_analytics(db: Session, user_id: UUID, month_str: str | None = None) -> dict:
    """Discount & cashback analytics (kept strictly separate from income & expenses)."""
    year, month, start_date, end_date = parse_month_string(month_str)
    year_start = date(year, 1, 1)
    year_end = date(year, 12, 31)

    year_rows = list(
        db.scalars(
            select(Discount).where(
                Discount.user_id == user_id,
                Discount.discount_date >= year_start,
                Discount.discount_date <= year_end,
            )
        ).all()
    )

    month_discounts = ZERO
    month_cashback = ZERO
    month_gross = ZERO
    month_net = ZERO
    year_discounts = ZERO
    year_cashback = ZERO
    unlinked_count = 0
    unlinked_amount = ZERO

    by_category: dict[str, Decimal] = defaultdict(lambda: ZERO)
    by_merchant: dict[str, Decimal] = defaultdict(lambda: ZERO)
    monthly_trend: dict[str, dict[str, Decimal]] = {
        f"{year:04d}-{m:02d}": {"discounts": ZERO, "cashback": ZERO} for m in range(1, 13)
    }

    for d in year_rows:
        amt = to_decimal(d.discount_amount)
        m_key = d.discount_date.strftime("%Y-%m")
        in_month = start_date <= d.discount_date <= end_date

        if d.benefit_type == "cashback":
            year_cashback += amt
            monthly_trend[m_key]["cashback"] += amt
            if in_month:
                month_cashback += amt
        else:
            year_discounts += amt
            monthly_trend[m_key]["discounts"] += amt
            if in_month:
                month_discounts += amt
                if d.original_amount is not None:
                    month_gross += to_decimal(d.original_amount)
                if d.net_paid_amount is not None:
                    month_net += to_decimal(d.net_paid_amount)
                cat_name = d.category.name if d.category else "Uncategorized"
                by_category[cat_name] += amt
                if d.merchant_name:
                    by_merchant[d.merchant_name] += amt

        if d.association_status == "unlinked":
            unlinked_count += 1
            unlinked_amount += amt

    # Also include receipt-level bill_discount_amount not duplicated in standalone discounts table
    rcpt_year_rows = list(
        db.scalars(
            select(Receipt).where(
                Receipt.user_id == user_id,
                Receipt.receipt_date >= year_start,
                Receipt.receipt_date <= year_end,
                Receipt.bill_discount_amount.is_not(None),
                Receipt.bill_discount_amount > 0,
            )
        ).all()
    )
    linked_receipt_ids = {d.receipt_id for d in year_rows if d.receipt_id is not None}
    for r in rcpt_year_rows:
        if r.id in linked_receipt_ids:
            continue
        amt = to_decimal(r.bill_discount_amount)
        m_key = r.receipt_date.strftime("%Y-%m") if r.receipt_date else f"{year:04d}-{month:02d}"
        year_discounts += amt
        if m_key in monthly_trend:
            monthly_trend[m_key]["discounts"] += amt
        if r.receipt_date and start_date <= r.receipt_date <= end_date:
            month_discounts += amt
            if r.grand_total is not None:
                net_r = to_decimal(r.grand_total)
                month_net += net_r
                month_gross += net_r + amt
            if r.merchant_name:
                by_merchant[r.merchant_name] += amt

    savings_pct = (
        calculate_percentage(month_discounts, month_gross) if month_gross > ZERO else ZERO
    )

    return {
        "month": f"{year:04d}-{month:02d}",
        "year": year,
        "month_discounts": str(month_discounts),
        "year_discounts": str(year_discounts),
        "month_cashback": str(month_cashback),
        "year_cashback": str(year_cashback),
        "month_gross_purchase_value": str(month_gross),
        "month_net_expenditure": str(month_net),
        "month_savings_pct": str(savings_pct),
        "unlinked_count": unlinked_count,
        "unlinked_amount": str(unlinked_amount),
        "by_category": [
            {"name": k, "amount": str(v)}
            for k, v in sorted(by_category.items(), key=lambda kv: kv[1], reverse=True)
        ],
        "by_merchant": [
            {"name": k, "amount": str(v)}
            for k, v in sorted(by_merchant.items(), key=lambda kv: kv[1], reverse=True)
        ],
        "monthly_trend": [
            {"month": k, "discounts": str(v["discounts"]), "cashback": str(v["cashback"])}
            for k, v in sorted(monthly_trend.items())
        ],
    }


def get_grocery_analytics(db: Session, user_id: UUID, month_str: str | None = None) -> dict:
    """Item-level grocery analytics derived strictly from receipt_items (no double count)."""
    year, month, start_date, end_date = parse_month_string(month_str)
    year_start = date(year, 1, 1)
    year_end = date(year, 12, 31)

    rows = db.execute(
        select(ReceiptItem, Receipt)
        .join(Receipt, (Receipt.id == ReceiptItem.receipt_id) & (Receipt.user_id == ReceiptItem.user_id))
        .where(
            ReceiptItem.user_id == user_id,
            ReceiptItem.is_grocery.is_(True),
            Receipt.receipt_date >= year_start,
            Receipt.receipt_date <= year_end,
        )
    ).all()

    month_spend = ZERO
    year_spend = ZERO
    item_discounts_year = ZERO
    product_stats: dict[str, dict] = {}
    expensive_items: list[dict] = []

    for it, r in rows:
        lt = to_decimal(it.line_total) if it.line_total is not None else ZERO
        year_spend += lt
        if r.receipt_date and start_date <= r.receipt_date <= end_date:
            month_spend += lt
        if it.discount_amount is not None:
            item_discounts_year += to_decimal(it.discount_amount)

        key = str(it.product_id) if it.product_id else (it.normalized_name or it.raw_name).lower()
        if key not in product_stats:
            product_stats[key] = {
                "product_id": str(it.product_id) if it.product_id else None,
                "name": it.normalized_name or it.raw_name,
                "brand": it.brand,
                "purchase_count": 0,
                "total_spend": ZERO,
                "normalized_unit": it.normalized_unit,
                "total_normalized_qty": ZERO,
                "has_comparable_qty": bool(it.normalized_total_qty and it.normalized_unit),
            }
        ps = product_stats[key]
        ps["purchase_count"] += 1
        ps["total_spend"] += lt
        if it.normalized_total_qty and it.normalized_unit == ps["normalized_unit"]:
            ps["total_normalized_qty"] += to_decimal(it.normalized_total_qty)

        if it.line_total is not None:
            expensive_items.append(
                {
                    "name": it.normalized_name or it.raw_name,
                    "brand": it.brand,
                    "merchant": r.merchant_name,
                    "date": r.receipt_date.isoformat() if r.receipt_date else None,
                    "line_total": str(lt),
                }
            )

    top_products = sorted(
        [
            {
                "product_id": p["product_id"],
                "name": p["name"],
                "brand": p["brand"],
                "purchase_count": p["purchase_count"],
                "total_spend": str(p["total_spend"]),
                "avg_price": str(_q2(p["total_spend"] / Decimal(p["purchase_count"]))),
                "normalized_unit": p["normalized_unit"],
                "avg_unit_price": (
                    str(_q2(p["total_spend"] / p["total_normalized_qty"]))
                    if p["has_comparable_qty"] and p["total_normalized_qty"] > ZERO
                    else None
                ),
            }
            for p in product_stats.values()
        ],
        key=lambda x: Decimal(x["total_spend"]),
        reverse=True,
    )
    expensive_items.sort(key=lambda x: Decimal(x["line_total"]), reverse=True)

    return {
        "month": f"{year:04d}-{month:02d}",
        "year": year,
        "month_grocery_spend": str(month_spend),
        "year_grocery_spend": str(year_spend),
        "year_item_discounts": str(item_discounts_year),
        "total_grocery_items": len(rows),
        "top_products": top_products[:20],
        "most_expensive_items": expensive_items[:10],
    }


def get_product_price_history(db: Session, user_id: UUID, product_id: UUID) -> dict | None:
    """
    Unit-safe price history for ONE product SKU.
    Only computes normalized unit prices when items share the exact same
    non-null normalized_unit (kg / l / pcs).
    """
    product = db.scalar(
        select(Product).where(Product.id == product_id, Product.user_id == user_id)
    )
    if product is None:
        return None

    rows = db.execute(
        select(ReceiptItem, Receipt)
        .join(Receipt, (Receipt.id == ReceiptItem.receipt_id) & (Receipt.user_id == ReceiptItem.user_id))
        .where(ReceiptItem.user_id == user_id, ReceiptItem.product_id == product_id)
        .order_by(Receipt.receipt_date.asc(), ReceiptItem.created_at.asc())
    ).all()

    points = []
    comparable_unit: str | None = None
    comparable_prices: list[Decimal] = []

    for it, r in rows:
        if it.line_total is None:
            continue
        effective_payable = to_decimal(it.line_total)
        is_tax_excl_with_tax = r.line_totals_include_tax is False and it.tax_amount is not None
        if is_tax_excl_with_tax:
            effective_payable += to_decimal(it.tax_amount)

        norm_unit_price: Decimal | None = None
        if it.normalized_total_qty and it.normalized_unit:
            qty_dec = Decimal(str(it.normalized_total_qty))
            if qty_dec > ZERO:
                if comparable_unit is None:
                    comparable_unit = it.normalized_unit
                if it.normalized_unit == comparable_unit:
                    norm_unit_price = _q2(effective_payable / qty_dec)
                    comparable_prices.append(norm_unit_price)

        points.append(
            {
                "date": r.receipt_date.isoformat() if r.receipt_date else None,
                "merchant": r.merchant_name,
                "line_total": str(effective_payable),
                "normalized_total_qty": str(it.normalized_total_qty) if it.normalized_total_qty else None,
                "normalized_unit": it.normalized_unit,
                "unit_price_per_normalized_unit": str(norm_unit_price) if norm_unit_price is not None else None,
                "tax_basis": "incl" if r.line_totals_include_tax is True else ("excl_tax_added" if is_tax_excl_with_tax else "pre_tax_or_unknown"),
            }
        )

    avg_unit_price = (
        _q2(sum(comparable_prices, ZERO) / Decimal(len(comparable_prices)))
        if comparable_prices
        else None
    )

    return {
        "product_id": str(product.id),
        "normalized_name": product.normalized_name,
        "brand": product.brand,
        "variant": product.variant,
        "package_size": str(product.package_size) if product.package_size is not None else None,
        "package_unit": product.package_unit,
        "comparable_unit": comparable_unit,
        "avg_normalized_unit_price": str(avg_unit_price) if avg_unit_price is not None else None,
        "points": points,
    }
