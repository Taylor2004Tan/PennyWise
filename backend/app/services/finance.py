from collections import defaultdict
from datetime import date
from decimal import Decimal
from math import ceil
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.money import (
    ZERO,
    calculate_percentage,
    clamp_day_to_month,
    parse_month_string,
    to_decimal,
)
from app.models.entities import (
    Budget,
    Category,
    Debt,
    DebtPayment,
    Expense,
    Income,
    SavingsGoal,
    User,
)
from app.schemas.domain import (
    BudgetOverviewResponse,
    BudgetStatusResponse,
    CategoryBreakdownItem,
    ClassificationBreakdownItem,
    DailyExpenseItem,
    DashboardSummaryResponse,
    DebtResponse,
    PaginatedTransactionsResponse,
    SavingsGoalResponse,
    TransactionItem,
)

CLASSIFICATION_LABELS = {
    "essential_need": "Essential Need",
    "non_essential_need": "Non-essential Need",
    "want": "Want",
}


def _to_transaction_from_income(row: Income) -> TransactionItem:
    return TransactionItem(
        id=row.id,
        type="income",
        amount=to_decimal(row.amount),
        title=row.source,
        category_id=row.category_id,
        category_name=row.category.name if row.category else "Income",
        category_color=row.category.color if row.category else "#10b981",
        category_icon=row.category.icon if row.category else "trending-up",
        transaction_date=row.received_date,
        notes=row.notes,
        is_recurring=row.is_recurring,
        is_sample=row.is_sample,
        created_at=row.created_at,
    )


def _to_transaction_from_expense(row: Expense) -> TransactionItem:
    return TransactionItem(
        id=row.id,
        type="expense",
        amount=to_decimal(row.amount),
        title=row.description,
        category_id=row.category_id,
        category_name=row.category.name if row.category else "Uncategorized",
        category_color=row.category.color if row.category else "#64748b",
        category_icon=row.category.icon if row.category else "circle",
        subcategory=row.subcategory,
        classification=row.classification,  # type: ignore[arg-type]
        payment_method=row.payment_method,  # type: ignore[arg-type]
        transaction_date=row.transaction_date,
        notes=row.notes,
        entry_source=row.entry_source,  # type: ignore[arg-type]
        is_sample=row.is_sample,
        created_at=row.created_at,
    )


def get_dashboard_summary(
    db: Session, user: User, month_str: str | None = None
) -> DashboardSummaryResponse:
    year, month, start_date, end_date = parse_month_string(month_str)
    normalized_month = f"{year:04d}-{month:02d}"

    # All-time cumulative totals for Available Balance
    total_income_all = to_decimal(
        db.scalar(select(func.coalesce(func.sum(Income.amount), 0)).where(Income.user_id == user.id))
    )
    total_expenses_all = to_decimal(
        db.scalar(
            select(func.coalesce(func.sum(Expense.amount), 0)).where(Expense.user_id == user.id)
        )
    )
    total_debt_payments_all = to_decimal(
        db.scalar(
            select(func.coalesce(func.sum(DebtPayment.amount), 0)).where(
                DebtPayment.user_id == user.id
            )
        )
    )
    opening_balance = to_decimal(user.opening_balance)
    available_balance = (
        opening_balance + total_income_all - total_expenses_all - total_debt_payments_all
    )

    # Selected month records
    month_incomes = list(
        db.scalars(
            select(Income)
            .where(
                Income.user_id == user.id,
                Income.received_date >= start_date,
                Income.received_date <= end_date,
            )
            .order_by(Income.received_date.desc(), Income.created_at.desc())
        ).all()
    )
    month_expenses_rows = list(
        db.scalars(
            select(Expense)
            .where(
                Expense.user_id == user.id,
                Expense.transaction_date >= start_date,
                Expense.transaction_date <= end_date,
            )
            .order_by(Expense.transaction_date.desc(), Expense.created_at.desc())
        ).all()
    )
    month_debt_payments = to_decimal(
        db.scalar(
            select(func.coalesce(func.sum(DebtPayment.amount), 0)).where(
                DebtPayment.user_id == user.id,
                DebtPayment.payment_date >= start_date,
                DebtPayment.payment_date <= end_date,
            )
        )
    )

    month_income = sum((to_decimal(r.amount) for r in month_incomes), ZERO)
    month_expenses = sum((to_decimal(r.amount) for r in month_expenses_rows), ZERO)
    monthly_surplus = month_income - month_expenses

    # Overall monthly budget (category_id IS NULL)
    overall_budget_row = db.scalar(
        select(Budget).where(
            Budget.user_id == user.id,
            Budget.month == start_date,
            Budget.category_id.is_(None),
        )
    )
    monthly_budget: Decimal | None = (
        to_decimal(overall_budget_row.amount) if overall_budget_row is not None else None
    )
    remaining_budget: Decimal | None = (
        (monthly_budget - month_expenses) if monthly_budget is not None else None
    )
    budget_utilization_pct = (
        calculate_percentage(month_expenses, monthly_budget)
        if monthly_budget is not None and monthly_budget > ZERO
        else ZERO
    )
    is_budget_exceeded = bool(
        monthly_budget is not None and monthly_budget >= ZERO and month_expenses > monthly_budget
    )

    # Breakdown by category
    cat_totals: dict[UUID, dict] = {}
    cls_totals: dict[str, list] = {
        "essential_need": [ZERO, 0],
        "non_essential_need": [ZERO, 0],
        "want": [ZERO, 0],
    }
    daily_totals: dict[date, list] = defaultdict(lambda: [ZERO, 0])

    for exp in month_expenses_rows:
        amt = to_decimal(exp.amount)
        cid = exp.category_id
        if cid not in cat_totals:
            cat_totals[cid] = {
                "category_id": cid,
                "category_name": exp.category.name if exp.category else "Uncategorized",
                "color": exp.category.color if exp.category else "#64748b",
                "icon": exp.category.icon if exp.category else "circle",
                "amount": ZERO,
                "count": 0,
            }
        cat_totals[cid]["amount"] += amt
        cat_totals[cid]["count"] += 1

        if exp.classification in cls_totals:
            cls_totals[exp.classification][0] += amt
            cls_totals[exp.classification][1] += 1

        daily_totals[exp.transaction_date][0] += amt
        daily_totals[exp.transaction_date][1] += 1

    category_breakdown = sorted(
        [
            CategoryBreakdownItem(
                **data,
                percentage=calculate_percentage(data["amount"], month_expenses),
            )
            for data in cat_totals.values()
        ],
        key=lambda item: item.amount,
        reverse=True,
    )

    classification_breakdown = [
        ClassificationBreakdownItem(
            classification=key,  # type: ignore[arg-type]
            label=CLASSIFICATION_LABELS[key],
            amount=vals[0],
            percentage=calculate_percentage(vals[0], month_expenses),
            count=vals[1],
        )
        for key, vals in cls_totals.items()
    ]

    daily_expenses = [
        DailyExpenseItem(date=d, amount=vals[0], count=vals[1])
        for d, vals in sorted(daily_totals.items(), key=lambda kv: kv[0])
    ]

    # Recent transactions across the user's ledger (up to 8 newest)
    latest_inc = list(
        db.scalars(
            select(Income)
            .where(Income.user_id == user.id)
            .order_by(Income.received_date.desc(), Income.created_at.desc())
            .limit(8)
        ).all()
    )
    latest_exp = list(
        db.scalars(
            select(Expense)
            .where(Expense.user_id == user.id)
            .order_by(Expense.transaction_date.desc(), Expense.created_at.desc())
            .limit(8)
        ).all()
    )
    combined_recent = [_to_transaction_from_income(r) for r in latest_inc] + [
        _to_transaction_from_expense(r) for r in latest_exp
    ]
    combined_recent.sort(
        key=lambda t: (t.transaction_date, t.created_at.replace(tzinfo=None)), reverse=True
    )

    all_inc_count = db.scalar(select(func.count(Income.id)).where(Income.user_id == user.id)) or 0
    all_exp_count = db.scalar(select(func.count(Expense.id)).where(Expense.user_id == user.id)) or 0

    return DashboardSummaryResponse(
        month=normalized_month,
        currency=user.currency,
        timezone=user.timezone,
        opening_balance=opening_balance,
        available_balance=available_balance,
        month_income=month_income,
        month_expenses=month_expenses,
        month_debt_payments=month_debt_payments,
        monthly_surplus=monthly_surplus,
        monthly_budget=monthly_budget,
        remaining_budget=remaining_budget,
        budget_utilization_pct=budget_utilization_pct,
        is_budget_exceeded=is_budget_exceeded,
        total_transactions=len(month_incomes) + len(month_expenses_rows),
        total_transactions_all_time=all_inc_count + all_exp_count,
        category_breakdown=category_breakdown,
        classification_breakdown=classification_breakdown,
        daily_expenses=daily_expenses,
        recent_transactions=combined_recent[:8],
    )


def get_paginated_transactions(
    db: Session,
    user: User,
    *,
    search: str | None = None,
    tx_type: str = "all",
    category_id: UUID | None = None,
    classification: str | None = None,
    payment_method: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    sort: str = "newest",
    page: int = 1,
    page_size: int = 20,
) -> PaginatedTransactionsResponse:
    items: list[TransactionItem] = []

    include_income = tx_type in ("all", "income") and not classification and not payment_method
    include_expense = tx_type in ("all", "expense")

    search_term = f"%{search.strip().lower()}%" if search and search.strip() else None

    if include_income:
        inc_stmt = select(Income).where(Income.user_id == user.id)
        if category_id:
            inc_stmt = inc_stmt.where(Income.category_id == category_id)
        if date_from:
            inc_stmt = inc_stmt.where(Income.received_date >= date_from)
        if date_to:
            inc_stmt = inc_stmt.where(Income.received_date <= date_to)
        if search_term:
            inc_stmt = inc_stmt.where(
                or_(
                    func.lower(Income.source).like(search_term),
                    func.lower(func.coalesce(Income.notes, "")).like(search_term),
                )
            )
        items.extend(_to_transaction_from_income(r) for r in db.scalars(inc_stmt).all())

    if include_expense:
        exp_stmt = select(Expense).where(Expense.user_id == user.id)
        if category_id:
            exp_stmt = exp_stmt.where(Expense.category_id == category_id)
        if classification:
            exp_stmt = exp_stmt.where(Expense.classification == classification)
        if payment_method:
            exp_stmt = exp_stmt.where(Expense.payment_method == payment_method)
        if date_from:
            exp_stmt = exp_stmt.where(Expense.transaction_date >= date_from)
        if date_to:
            exp_stmt = exp_stmt.where(Expense.transaction_date <= date_to)
        if search_term:
            exp_stmt = exp_stmt.where(
                or_(
                    func.lower(Expense.description).like(search_term),
                    func.lower(func.coalesce(Expense.subcategory, "")).like(search_term),
                    func.lower(func.coalesce(Expense.notes, "")).like(search_term),
                )
            )
        items.extend(_to_transaction_from_expense(r) for r in db.scalars(exp_stmt).all())

    if sort == "oldest":
        items.sort(key=lambda t: (t.transaction_date, t.created_at.replace(tzinfo=None)))
    elif sort == "amount_desc":
        items.sort(key=lambda t: (t.amount, t.transaction_date), reverse=True)
    elif sort == "amount_asc":
        items.sort(key=lambda t: (t.amount, t.transaction_date))
    else:
        items.sort(
            key=lambda t: (t.transaction_date, t.created_at.replace(tzinfo=None)), reverse=True
        )

    total = len(items)
    total_pages = max(1, ceil(total / page_size)) if total > 0 else 1
    offset = (page - 1) * page_size
    paged = items[offset : offset + page_size]

    return PaginatedTransactionsResponse(
        items=paged,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


def get_budget_overview(
    db: Session, user: User, month_str: str | None = None
) -> BudgetOverviewResponse:
    year, month, start_date, end_date = parse_month_string(month_str)
    normalized_month = f"{year:04d}-{month:02d}"

    budgets = list(
        db.scalars(
            select(Budget).where(Budget.user_id == user.id, Budget.month == start_date)
        ).all()
    )

    # Calculate actual spending per category for the month (income excluded)
    expense_rows = db.execute(
        select(Expense.category_id, func.coalesce(func.sum(Expense.amount), 0))
        .where(
            Expense.user_id == user.id,
            Expense.transaction_date >= start_date,
            Expense.transaction_date <= end_date,
        )
        .group_by(Expense.category_id)
    ).all()

    spent_by_cat: dict[UUID, Decimal] = {cid: to_decimal(total) for cid, total in expense_rows}
    total_month_expenses = sum(spent_by_cat.values(), ZERO)

    overall: BudgetStatusResponse | None = None
    category_statuses: list[BudgetStatusResponse] = []
    budgeted_cat_ids: set[UUID] = set()

    for b in budgets:
        budget_amt = to_decimal(b.amount)
        if b.category_id is None:
            spent = total_month_expenses
            overall = BudgetStatusResponse(
                id=b.id,
                month=normalized_month,
                category_id=None,
                category_name="Overall Monthly Budget",
                category_color="#38bdf8",
                budget_amount=budget_amt,
                spent_amount=spent,
                remaining_amount=budget_amt - spent,
                utilization_pct=calculate_percentage(spent, budget_amt),
                is_exceeded=spent > budget_amt,
            )
        else:
            budgeted_cat_ids.add(b.category_id)
            spent = spent_by_cat.get(b.category_id, ZERO)
            category_statuses.append(
                BudgetStatusResponse(
                    id=b.id,
                    month=normalized_month,
                    category_id=b.category_id,
                    category_name=b.category.name if b.category else "Category",
                    category_color=b.category.color if b.category else "#64748b",
                    budget_amount=budget_amt,
                    spent_amount=spent,
                    remaining_amount=budget_amt - spent,
                    utilization_pct=calculate_percentage(spent, budget_amt),
                    is_exceeded=spent > budget_amt,
                )
            )

    category_statuses.sort(key=lambda s: s.utilization_pct, reverse=True)
    unbudgeted_spent = sum(
        (amt for cid, amt in spent_by_cat.items() if cid not in budgeted_cat_ids),
        ZERO,
    )

    return BudgetOverviewResponse(
        month=normalized_month,
        overall=overall,
        categories=category_statuses,
        total_month_expenses=total_month_expenses,
        unbudgeted_spent=unbudgeted_spent,
    )


def generate_recurring_income(
    db: Session, user: User, month_str: str | None = None
) -> tuple[str, list[Income], int]:
    """
    Idempotently generate recurring monthly salary / income records for the given month.
    Uses (user_id, recurring_group_id, recurrence_month) to guarantee no duplicates.
    """
    year, month, _start, _end = parse_month_string(month_str)
    target_month = f"{year:04d}-{month:02d}"

    # Find distinct recurring income templates (most recent record per group)
    recurring_rows = list(
        db.scalars(
            select(Income)
            .where(Income.user_id == user.id, Income.is_recurring.is_(True))
            .order_by(Income.received_date.desc(), Income.created_at.desc())
        ).all()
    )

    templates: dict[UUID, Income] = {}
    for row in recurring_rows:
        group_id = row.recurring_group_id or row.id
        if group_id not in templates:
            templates[group_id] = row

    created: list[Income] = []
    skipped = 0

    for group_id, tpl in templates.items():
        # Ensure original template carries group_id + recurrence_month if absent
        if tpl.recurring_group_id is None:
            tpl.recurring_group_id = group_id
        if tpl.recurrence_month is None:
            tpl.recurrence_month = tpl.received_date.strftime("%Y-%m")
            db.flush()

        existing = db.scalar(
            select(Income).where(
                Income.user_id == user.id,
                Income.recurring_group_id == group_id,
                Income.recurrence_month == target_month,
            )
        )
        if existing is not None:
            skipped += 1
            continue

        day = tpl.recurrence_day or tpl.received_date.day
        new_entry = Income(
            user_id=user.id,
            category_id=tpl.category_id,
            source=tpl.source,
            amount=to_decimal(tpl.amount),
            received_date=clamp_day_to_month(year, month, day),
            notes=tpl.notes,
            is_recurring=True,
            recurrence_day=day,
            recurring_group_id=group_id,
            recurrence_month=target_month,
            is_sample=tpl.is_sample,
        )
        try:
            db.add(new_entry)
            db.flush()
            created.append(new_entry)
        except IntegrityError:
            db.rollback()
            skipped += 1

    # Fallback: if user configured default_monthly_salary in profile and has no recurring templates
    if not templates and to_decimal(user.default_monthly_salary) > ZERO:
        profile_group_id = uuid5(NAMESPACE_URL, f"pennywise:salary:{user.id}")
        existing = db.scalar(
            select(Income).where(
                Income.user_id == user.id,
                Income.recurring_group_id == profile_group_id,
                Income.recurrence_month == target_month,
            )
        )
        if existing is not None:
            skipped += 1
        else:
            salary_cat = db.scalar(
                select(Category).where(
                    Category.type == "income",
                    func.lower(Category.name) == "salary",
                    or_(Category.user_id.is_(None), Category.user_id == user.id),
                )
            )
            day = user.salary_day or 1
            entry = Income(
                user_id=user.id,
                category_id=salary_cat.id if salary_cat else None,
                source="Monthly Salary",
                amount=to_decimal(user.default_monthly_salary),
                received_date=clamp_day_to_month(year, month, day),
                notes="Generated from recurring salary profile setting",
                is_recurring=True,
                recurrence_day=day,
                recurring_group_id=profile_group_id,
                recurrence_month=target_month,
            )
            db.add(entry)
            db.flush()
            created.append(entry)

    db.commit()
    for item in created:
        db.refresh(item)
    return target_month, created, skipped


def serialize_debt(debt: Debt) -> DebtResponse:
    initial = to_decimal(debt.initial_balance)
    current = to_decimal(debt.current_balance)
    total_paid = sum((to_decimal(p.amount) for p in debt.payments), ZERO)
    paid_from_balance = max(ZERO, initial - current)
    progress = calculate_percentage(paid_from_balance, initial)
    return DebtResponse(
        id=debt.id,
        name=debt.name,
        lender=debt.lender,
        initial_balance=initial,
        current_balance=current,
        total_paid=total_paid,
        interest_rate=to_decimal(debt.interest_rate) if debt.interest_rate is not None else None,
        due_date=debt.due_date,
        notes=debt.notes,
        progress_pct=min(Decimal("100.00"), progress),
        is_paid_off=current <= ZERO,
        payments=debt.payments,  # type: ignore[arg-type]
        created_at=debt.created_at,
        updated_at=debt.updated_at,
    )


def serialize_goal(goal: SavingsGoal) -> SavingsGoalResponse:
    target = to_decimal(goal.target_amount)
    current = to_decimal(goal.current_amount)
    remaining = max(ZERO, target - current)
    progress = min(Decimal("100.00"), calculate_percentage(current, target))
    return SavingsGoalResponse(
        id=goal.id,
        name=goal.name,
        target_amount=target,
        current_amount=current,
        remaining_amount=remaining,
        progress_pct=progress,
        target_date=goal.target_date,
        notes=goal.notes,
        is_completed=current >= target,
        created_at=goal.created_at,
        updated_at=goal.updated_at,
    )


def new_recurring_group_id() -> UUID:
    return uuid4()
