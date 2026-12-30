from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.money import parse_month_string, to_decimal
from app.core.security import get_current_user
from app.database.session import get_db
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
    BudgetUpdate,
    BudgetUpsert,
    CategoryCreate,
    CategoryResponse,
    DashboardSummaryResponse,
    DebtCreate,
    DebtPaymentCreate,
    DebtResponse,
    DebtUpdate,
    ExpenseCreate,
    ExpenseResponse,
    ExpenseUpdate,
    IncomeCreate,
    IncomeResponse,
    IncomeUpdate,
    PaginatedTransactionsResponse,
    RecurringGenerateRequest,
    RecurringGenerateResponse,
    SavingsGoalCreate,
    SavingsGoalResponse,
    SavingsGoalUpdate,
    UserProfileResponse,
    UserProfileUpdate,
)
from app.services.finance import (
    generate_recurring_income,
    get_budget_overview,
    get_dashboard_summary,
    get_paginated_transactions,
    new_recurring_group_id,
    serialize_debt,
    serialize_goal,
)

router = APIRouter(prefix="/api/v1")

DbDep = Annotated[Session, Depends(get_db)]
UserDep = Annotated[User, Depends(get_current_user)]


def _ensure_accessible_category(
    db: Session, user_id: UUID, category_id: UUID, expected_type: str
) -> Category:
    category = db.scalar(
        select(Category).where(
            Category.id == category_id,
            Category.type == expected_type,
            or_(
                (Category.is_system.is_(True) & Category.user_id.is_(None)),
                Category.user_id == user_id,
            ),
        )
    )
    if category is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"{expected_type.capitalize()} category not found.",
        )
    return category


# ---------------------------------------------------------------------------
# Profile
# ---------------------------------------------------------------------------
@router.get("/profile", response_model=UserProfileResponse, tags=["Profile"])
def get_profile(user: UserDep):
    return user


@router.put("/profile", response_model=UserProfileResponse, tags=["Profile"])
def update_profile(payload: UserProfileUpdate, user: UserDep, db: DbDep):
    data = payload.model_dump(exclude_unset=True)
    for field, value in data.items():
        if field in ("opening_balance", "default_monthly_salary") and value is not None:
            value = to_decimal(value)
        setattr(user, field, value)
    db.commit()
    db.refresh(user)
    return user


# ---------------------------------------------------------------------------
# Categories
# ---------------------------------------------------------------------------
@router.get("/categories", response_model=list[CategoryResponse], tags=["Categories"])
def list_categories(
    user: UserDep,
    db: DbDep,
    type: Literal["income", "expense"] | None = None,
):
    stmt = select(Category).where(
        or_(
            (Category.is_system.is_(True) & Category.user_id.is_(None)),
            Category.user_id == user.id,
        )
    )
    if type is not None:
        stmt = stmt.where(Category.type == type)
    stmt = stmt.order_by(Category.type, Category.is_system.desc(), Category.name)
    return list(db.scalars(stmt).all())


@router.post(
    "/categories",
    response_model=CategoryResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Categories"],
)
def create_category(payload: CategoryCreate, user: UserDep, db: DbDep):
    duplicate = db.scalar(
        select(Category).where(
            Category.type == payload.type,
            func.lower(Category.name) == payload.name.strip().lower(),
            or_(Category.user_id.is_(None), Category.user_id == user.id),
        )
    )
    if duplicate is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A category with this name already exists.",
        )

    cat = Category(
        user_id=user.id,
        name=payload.name.strip(),
        type=payload.type,
        default_classification=payload.default_classification if payload.type == "expense" else None,
        icon=payload.icon,
        color=payload.color,
        subcategories=[s.strip() for s in payload.subcategories if s.strip()],
        is_system=False,
    )
    db.add(cat)
    db.commit()
    db.refresh(cat)
    return cat


# ---------------------------------------------------------------------------
# Income
# ---------------------------------------------------------------------------
@router.get("/income", response_model=list[IncomeResponse], tags=["Income"])
def list_income(
    user: UserDep,
    db: DbDep,
    month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
):
    stmt = select(Income).where(Income.user_id == user.id)
    if month:
        _, _, start_date, end_date = parse_month_string(month)
        stmt = stmt.where(Income.received_date >= start_date, Income.received_date <= end_date)
    stmt = stmt.order_by(Income.received_date.desc(), Income.created_at.desc())
    return list(db.scalars(stmt).all())


@router.post(
    "/income",
    response_model=IncomeResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Income"],
)
def create_income(payload: IncomeCreate, user: UserDep, db: DbDep):
    if payload.category_id is not None:
        _ensure_accessible_category(db, user.id, payload.category_id, "income")

    received = payload.received_date
    group_id = new_recurring_group_id() if payload.is_recurring else None
    rec_month = received.strftime("%Y-%m") if (payload.is_recurring and received) else None
    rec_day = (payload.recurrence_day or received.day) if (payload.is_recurring and received) else None

    row = Income(
        user_id=user.id,
        category_id=payload.category_id,
        source=payload.source,
        amount=to_decimal(payload.amount),
        received_date=received,
        notes=payload.notes,
        is_recurring=payload.is_recurring,
        recurrence_day=rec_day,
        recurring_group_id=group_id,
        recurrence_month=rec_month,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.post(
    "/income/generate-recurring",
    response_model=RecurringGenerateResponse,
    tags=["Income"],
)
def generate_recurring(payload: RecurringGenerateRequest, user: UserDep, db: DbDep):
    target_month, created, skipped = generate_recurring_income(db, user, payload.month)
    return RecurringGenerateResponse(
        month=target_month,
        created_count=len(created),
        skipped_count=skipped,
        created_entries=created,  # type: ignore[arg-type]
    )


@router.put("/income/{income_id}", response_model=IncomeResponse, tags=["Income"])
def update_income(income_id: UUID, payload: IncomeUpdate, user: UserDep, db: DbDep):
    row = db.scalar(select(Income).where(Income.id == income_id, Income.user_id == user.id))
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Income record not found.")

    data = payload.model_dump(exclude_unset=True)
    if "category_id" in data and data["category_id"] is not None:
        _ensure_accessible_category(db, user.id, data["category_id"], "income")
    if "amount" in data and data["amount"] is not None:
        data["amount"] = to_decimal(data["amount"])

    for field, value in data.items():
        setattr(row, field, value)

    if row.is_recurring:
        if row.recurring_group_id is None:
            row.recurring_group_id = new_recurring_group_id()
        row.recurrence_month = row.received_date.strftime("%Y-%m")
        if row.recurrence_day is None:
            row.recurrence_day = row.received_date.day

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A recurring income entry already exists for this month.",
        ) from exc
    db.refresh(row)
    return row


@router.delete("/income/{income_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["Income"])
def delete_income(income_id: UUID, user: UserDep, db: DbDep):
    row = db.scalar(select(Income).where(Income.id == income_id, Income.user_id == user.id))
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Income record not found.")
    db.delete(row)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# Expenses
# ---------------------------------------------------------------------------
@router.get("/expenses", response_model=list[ExpenseResponse], tags=["Expenses"])
def list_expenses(
    user: UserDep,
    db: DbDep,
    month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
):
    stmt = select(Expense).where(Expense.user_id == user.id)
    if month:
        _, _, start_date, end_date = parse_month_string(month)
        stmt = stmt.where(
            Expense.transaction_date >= start_date, Expense.transaction_date <= end_date
        )
    stmt = stmt.order_by(Expense.transaction_date.desc(), Expense.created_at.desc())
    return list(db.scalars(stmt).all())


@router.post(
    "/expenses",
    response_model=ExpenseResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Expenses"],
)
def create_expense(payload: ExpenseCreate, user: UserDep, db: DbDep):
    _ensure_accessible_category(db, user.id, payload.category_id, "expense")

    row = Expense(
        user_id=user.id,
        category_id=payload.category_id,
        amount=to_decimal(payload.amount),
        description=payload.description,
        subcategory=payload.subcategory.strip() if payload.subcategory else None,
        classification=payload.classification,
        transaction_date=payload.transaction_date,
        payment_method=payload.payment_method,
        notes=payload.notes,
        entry_source=payload.entry_source,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.put("/expenses/{expense_id}", response_model=ExpenseResponse, tags=["Expenses"])
def update_expense(expense_id: UUID, payload: ExpenseUpdate, user: UserDep, db: DbDep):
    row = db.scalar(select(Expense).where(Expense.id == expense_id, Expense.user_id == user.id))
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Expense not found.")

    data = payload.model_dump(exclude_unset=True)
    if "category_id" in data and data["category_id"] is not None:
        _ensure_accessible_category(db, user.id, data["category_id"], "expense")
    if "amount" in data and data["amount"] is not None:
        data["amount"] = to_decimal(data["amount"])
    if "subcategory" in data and data["subcategory"] is not None:
        data["subcategory"] = data["subcategory"].strip() or None

    for field, value in data.items():
        setattr(row, field, value)

    db.commit()
    db.refresh(row)
    return row


@router.delete("/expenses/{expense_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["Expenses"])
def delete_expense(expense_id: UUID, user: UserDep, db: DbDep):
    row = db.scalar(select(Expense).where(Expense.id == expense_id, Expense.user_id == user.id))
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Expense not found.")
    db.delete(row)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# Unified Transactions & Filtering
# ---------------------------------------------------------------------------
@router.get("/transactions", response_model=PaginatedTransactionsResponse, tags=["Transactions"])
def list_transactions(
    user: UserDep,
    db: DbDep,
    search: str | None = Query(default=None, max_length=120),
    type: Literal["all", "income", "expense"] = "all",
    category_id: UUID | None = None,
    classification: Literal["essential_need", "non_essential_need", "want"] | None = None,
    payment_method: Literal[
        "cash", "upi", "debit_card", "credit_card", "net_banking", "other"
    ]
    | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    sort: Literal["newest", "oldest", "amount_desc", "amount_asc"] = "newest",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    if date_from and date_to and date_from > date_to:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Start date cannot be after end date.",
        )
    return get_paginated_transactions(
        db,
        user,
        search=search,
        tx_type=type,
        category_id=category_id,
        classification=classification,
        payment_method=payment_method,
        date_from=date_from,
        date_to=date_to,
        sort=sort,
        page=page,
        page_size=page_size,
    )


# ---------------------------------------------------------------------------
# Budgets
# ---------------------------------------------------------------------------
@router.get("/budgets", response_model=BudgetOverviewResponse, tags=["Budgets"])
def get_budgets(
    user: UserDep,
    db: DbDep,
    month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
):
    return get_budget_overview(db, user, month)


@router.post("/budgets", response_model=BudgetOverviewResponse, tags=["Budgets"])
def upsert_budget(payload: BudgetUpsert, user: UserDep, db: DbDep):
    _, _, start_date, _ = parse_month_string(payload.month)
    if payload.category_id is not None:
        _ensure_accessible_category(db, user.id, payload.category_id, "expense")
        existing = db.scalar(
            select(Budget).where(
                Budget.user_id == user.id,
                Budget.month == start_date,
                Budget.category_id == payload.category_id,
            )
        )
    else:
        existing = db.scalar(
            select(Budget).where(
                Budget.user_id == user.id,
                Budget.month == start_date,
                Budget.category_id.is_(None),
            )
        )

    if existing is not None:
        existing.amount = to_decimal(payload.amount)
    else:
        db.add(
            Budget(
                user_id=user.id,
                category_id=payload.category_id,
                month=start_date,
                amount=to_decimal(payload.amount),
            )
        )
    db.commit()
    return get_budget_overview(db, user, payload.month)


@router.put("/budgets/{budget_id}", response_model=BudgetStatusResponse, tags=["Budgets"])
def update_budget(budget_id: UUID, payload: BudgetUpdate, user: UserDep, db: DbDep):
    row = db.scalar(select(Budget).where(Budget.id == budget_id, Budget.user_id == user.id))
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Budget not found.")
    row.amount = to_decimal(payload.amount)
    db.commit()
    overview = get_budget_overview(db, user, row.month.strftime("%Y-%m"))
    if row.category_id is None and overview.overall:
        return overview.overall
    for item in overview.categories:
        if item.id == row.id:
            return item
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Budget not found.")


@router.delete("/budgets/{budget_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["Budgets"])
def delete_budget(budget_id: UUID, user: UserDep, db: DbDep):
    row = db.scalar(select(Budget).where(Budget.id == budget_id, Budget.user_id == user.id))
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Budget not found.")
    db.delete(row)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# Debts & Repayments (separate from regular expenses)
# ---------------------------------------------------------------------------
@router.get("/debts", response_model=list[DebtResponse], tags=["Debts"])
def list_debts(user: UserDep, db: DbDep):
    rows = list(
        db.scalars(
            select(Debt).where(Debt.user_id == user.id).order_by(Debt.created_at.desc())
        ).all()
    )
    return [serialize_debt(d) for d in rows]


@router.post(
    "/debts",
    response_model=DebtResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Debts"],
)
def create_debt(payload: DebtCreate, user: UserDep, db: DbDep):
    initial = to_decimal(payload.initial_balance)
    current = (
        to_decimal(payload.current_balance) if payload.current_balance is not None else initial
    )
    debt = Debt(
        user_id=user.id,
        name=payload.name.strip(),
        lender=payload.lender.strip() if payload.lender else None,
        initial_balance=initial,
        current_balance=current,
        interest_rate=to_decimal(payload.interest_rate) if payload.interest_rate is not None else None,
        due_date=payload.due_date,
        notes=payload.notes,
    )
    db.add(debt)
    db.commit()
    db.refresh(debt)
    return serialize_debt(debt)


@router.put("/debts/{debt_id}", response_model=DebtResponse, tags=["Debts"])
def update_debt(debt_id: UUID, payload: DebtUpdate, user: UserDep, db: DbDep):
    debt = db.scalar(select(Debt).where(Debt.id == debt_id, Debt.user_id == user.id))
    if debt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Debt record not found.")

    data = payload.model_dump(exclude_unset=True)
    for field in ("initial_balance", "current_balance", "interest_rate"):
        if field in data and data[field] is not None:
            data[field] = to_decimal(data[field])
    if "name" in data and data["name"] is not None:
        data["name"] = data["name"].strip()
    if "lender" in data and data["lender"] is not None:
        data["lender"] = data["lender"].strip() or None

    for field, value in data.items():
        setattr(debt, field, value)
    db.commit()
    db.refresh(debt)
    return serialize_debt(debt)


@router.delete("/debts/{debt_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["Debts"])
def delete_debt(debt_id: UUID, user: UserDep, db: DbDep):
    debt = db.scalar(select(Debt).where(Debt.id == debt_id, Debt.user_id == user.id))
    if debt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Debt record not found.")
    db.delete(debt)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/debts/{debt_id}/payments",
    response_model=DebtResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Debts"],
)
def add_debt_payment(debt_id: UUID, payload: DebtPaymentCreate, user: UserDep, db: DbDep):
    debt = db.scalar(select(Debt).where(Debt.id == debt_id, Debt.user_id == user.id))
    if debt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Debt record not found.")

    amt = to_decimal(payload.amount)
    current = to_decimal(debt.current_balance)
    if amt > current:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Repayment amount (₹{amt}) exceeds current outstanding balance (₹{current}).",
        )

    payment = DebtPayment(
        user_id=user.id,
        debt_id=debt.id,
        amount=amt,
        payment_date=payload.payment_date,
        payment_method=payload.payment_method,
        notes=payload.notes,
    )
    debt.current_balance = current - amt
    db.add(payment)
    db.commit()
    db.refresh(debt)
    return serialize_debt(debt)


@router.delete(
    "/debts/{debt_id}/payments/{payment_id}",
    response_model=DebtResponse,
    tags=["Debts"],
)
def delete_debt_payment(debt_id: UUID, payment_id: UUID, user: UserDep, db: DbDep):
    debt = db.scalar(select(Debt).where(Debt.id == debt_id, Debt.user_id == user.id))
    if debt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Debt record not found.")

    payment = db.scalar(
        select(DebtPayment).where(
            DebtPayment.id == payment_id,
            DebtPayment.debt_id == debt.id,
            DebtPayment.user_id == user.id,
        )
    )
    if payment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Repayment not found.")

    debt.current_balance = to_decimal(debt.current_balance) + to_decimal(payment.amount)
    db.delete(payment)
    db.commit()
    db.refresh(debt)
    return serialize_debt(debt)


# ---------------------------------------------------------------------------
# Savings Goals
# ---------------------------------------------------------------------------
@router.get("/goals", response_model=list[SavingsGoalResponse], tags=["Savings Goals"])
def list_goals(user: UserDep, db: DbDep):
    rows = list(
        db.scalars(
            select(SavingsGoal)
            .where(SavingsGoal.user_id == user.id)
            .order_by(SavingsGoal.created_at.desc())
        ).all()
    )
    return [serialize_goal(g) for g in rows]


@router.post(
    "/goals",
    response_model=SavingsGoalResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Savings Goals"],
)
def create_goal(payload: SavingsGoalCreate, user: UserDep, db: DbDep):
    goal = SavingsGoal(
        user_id=user.id,
        name=payload.name.strip(),
        target_amount=to_decimal(payload.target_amount),
        current_amount=to_decimal(payload.current_amount),
        target_date=payload.target_date,
        notes=payload.notes,
    )
    db.add(goal)
    db.commit()
    db.refresh(goal)
    return serialize_goal(goal)


@router.put("/goals/{goal_id}", response_model=SavingsGoalResponse, tags=["Savings Goals"])
def update_goal(goal_id: UUID, payload: SavingsGoalUpdate, user: UserDep, db: DbDep):
    goal = db.scalar(
        select(SavingsGoal).where(SavingsGoal.id == goal_id, SavingsGoal.user_id == user.id)
    )
    if goal is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Savings goal not found.")

    data = payload.model_dump(exclude_unset=True)
    for field in ("target_amount", "current_amount"):
        if field in data and data[field] is not None:
            data[field] = to_decimal(data[field])
    if "name" in data and data["name"] is not None:
        data["name"] = data["name"].strip()

    for field, value in data.items():
        setattr(goal, field, value)
    db.commit()
    db.refresh(goal)
    return serialize_goal(goal)


@router.delete("/goals/{goal_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["Savings Goals"])
def delete_goal(goal_id: UUID, user: UserDep, db: DbDep):
    goal = db.scalar(
        select(SavingsGoal).where(SavingsGoal.id == goal_id, SavingsGoal.user_id == user.id)
    )
    if goal is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Savings goal not found.")
    db.delete(goal)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# Dashboard
# ---------------------------------------------------------------------------
@router.get("/dashboard", response_model=DashboardSummaryResponse, tags=["Dashboard"])
def get_dashboard(
    user: UserDep,
    db: DbDep,
    month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
):
    return get_dashboard_summary(db, user, month)
