from datetime import date
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.security import AuthenticatedIdentity, get_current_identity
from app.database.session import Base, get_db
from app.main import app
from app.models.entities import Category

USER_A = UUID("11111111-1111-1111-1111-111111111111")
USER_B = UUID("22222222-2222-2222-2222-222222222222")


@pytest.fixture()
def test_env():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    TestingSessionLocal = sessionmaker(
        bind=engine, autoflush=False, autocommit=False, expire_on_commit=False
    )
    Base.metadata.create_all(bind=engine)

    # Seed minimal system categories matching database/seed.sql
    seed_db = TestingSessionLocal()
    groceries = Category(
        id=uuid4(),
        name="Groceries",
        type="expense",
        default_classification="essential_need",
        icon="shopping-basket",
        color="#22c55e",
        subcategories=["Vegetables & Fruits", "Dairy & Bread"],
        is_system=True,
    )
    dining = Category(
        id=uuid4(),
        name="Food & Dining",
        type="expense",
        default_classification="want",
        icon="utensils",
        color="#f97316",
        subcategories=["Restaurant", "Food Delivery"],
        is_system=True,
    )
    salary = Category(
        id=uuid4(),
        name="Salary",
        type="income",
        default_classification=None,
        icon="briefcase",
        color="#10b981",
        subcategories=["Monthly Salary"],
        is_system=True,
    )
    seed_db.add_all([groceries, dining, salary])
    seed_db.commit()
    seed_db.close()

    current_user_state = {"id": USER_A, "email": "alice@example.com"}

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_identity():
        return AuthenticatedIdentity(
            user_id=current_user_state["id"],
            email=current_user_state["email"],
            full_name="Test User",
        )

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_identity] = override_identity

    client = TestClient(app)
    yield {
        "client": client,
        "set_user": lambda uid, email: current_user_state.update({"id": uid, "email": email}),
        "groceries_id": str(groceries.id),
        "dining_id": str(dining.id),
        "salary_id": str(salary.id),
    }

    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)


def test_health_endpoint():
    client = TestClient(app)
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["currency"] == "INR"


def test_auth_required_without_override(test_env):
    app.dependency_overrides.pop(get_current_identity, None)
    client = test_env["client"]
    res = client.get("/api/v1/dashboard")
    assert res.status_code == 401


def test_empty_dashboard_defaults(test_env):
    client = test_env["client"]
    res = client.get("/api/v1/dashboard?month=2026-12")
    assert res.status_code == 200
    data = res.json()
    assert Decimal(data["available_balance"]) == Decimal("0.00")
    assert Decimal(data["month_income"]) == Decimal("0.00")
    assert Decimal(data["month_expenses"]) == Decimal("0.00")
    assert data["monthly_budget"] is None
    assert data["remaining_budget"] is None
    assert data["total_transactions"] == 0
    assert data["recent_transactions"] == []


def test_income_expense_crud_and_recurring_dedup(test_env):
    client = test_env["client"]

    # Set opening balance
    prof = client.put("/api/v1/profile", json={"opening_balance": "10000.00"})
    assert prof.status_code == 200

    # Add recurring salary
    inc_res = client.post(
        "/api/v1/income",
        json={
            "category_id": test_env["salary_id"],
            "source": "Company Salary",
            "amount": "50000.00",
            "received_date": "2026-11-01",
            "is_recurring": True,
            "recurrence_day": 1,
        },
    )
    assert inc_res.status_code == 201
    inc_id = inc_res.json()["id"]

    # Generate recurring for 2026-12 twice -> must only create once!
    gen1 = client.post("/api/v1/income/generate-recurring", json={"month": "2026-12"})
    assert gen1.status_code == 200
    assert gen1.json()["created_count"] == 1

    gen2 = client.post("/api/v1/income/generate-recurring", json={"month": "2026-12"})
    assert gen2.status_code == 200
    assert gen2.json()["created_count"] == 0
    assert gen2.json()["skipped_count"] == 1

    # Add expense (override classification: groceries marked as want!)
    exp_res = client.post(
        "/api/v1/expenses",
        json={
            "category_id": test_env["groceries_id"],
            "amount": "2500.50",
            "description": "Imported gourmet snacks",
            "subcategory": "Vegetables & Fruits",
            "classification": "want",
            "transaction_date": "2026-12-05",
            "payment_method": "upi",
            "entry_source": "manual",
        },
    )
    assert exp_res.status_code == 201
    exp_id = exp_res.json()["id"]
    assert exp_res.json()["classification"] == "want"

    # Edit expense
    upd = client.put(
        f"/api/v1/expenses/{exp_id}",
        json={"amount": "3000.00", "classification": "essential_need"},
    )
    assert upd.status_code == 200
    assert Decimal(upd.json()["amount"]) == Decimal("3000.00")

    # Add essential & want expenses across months to verify month boundaries
    client.post(
        "/api/v1/expenses",
        json={
            "category_id": test_env["dining_id"],
            "amount": "5000.00",
            "description": "December dinner",
            "classification": "want",
            "transaction_date": "2026-12-10",
            "payment_method": "credit_card",
        },
    )
    client.post(
        "/api/v1/expenses",
        json={
            "category_id": test_env["dining_id"],
            "amount": "1000.00",
            "description": "November lunch",
            "classification": "want",
            "transaction_date": "2026-11-15",
            "payment_method": "cash",
        },
    )

    # Set overall monthly budget: 15,000 for 2026-12 -> spent 8,000 -> remaining 7,000 -> 53.33%
    bud = client.post(
        "/api/v1/budgets",
        json={"month": "2026-12", "category_id": None, "amount": "15000.00"},
    )
    assert bud.status_code == 200
    overall = bud.json()["overall"]
    assert Decimal(overall["spent_amount"]) == Decimal("8000.00")
    assert Decimal(overall["remaining_amount"]) == Decimal("7000.00")
    assert Decimal(overall["utilization_pct"]) == Decimal("53.33")
    assert overall["is_exceeded"] is False

    # Dashboard accuracy check
    dash = client.get("/api/v1/dashboard?month=2026-12").json()
    assert Decimal(dash["month_income"]) == Decimal("50000.00")
    assert Decimal(dash["month_expenses"]) == Decimal("8000.00")
    assert Decimal(dash["monthly_surplus"]) == Decimal("42000.00")
    # Available balance = 10000 opening + 50000 (Nov) + 50000 (Dec) - 9000 total expenses = 101000
    assert Decimal(dash["available_balance"]) == Decimal("101000.00")
    assert Decimal(dash["remaining_budget"]) == Decimal("7000.00")
    assert Decimal(dash["budget_utilization_pct"]) == Decimal("53.33")

    # Delete original income and verify balance updates immediately
    del_inc = client.delete(f"/api/v1/income/{inc_id}")
    assert del_inc.status_code == 204
    dash2 = client.get("/api/v1/dashboard?month=2026-12").json()
    assert Decimal(dash2["available_balance"]) == Decimal("51000.00")


def test_zero_budget_and_exceeded_state(test_env):
    client = test_env["client"]
    client.post(
        "/api/v1/budgets",
        json={"month": "2026-12", "category_id": None, "amount": "0.00"},
    )
    client.post(
        "/api/v1/expenses",
        json={
            "category_id": test_env["dining_id"],
            "amount": "250.00",
            "description": "Coffee",
            "classification": "want",
            "transaction_date": "2026-12-03",
            "payment_method": "upi",
        },
    )
    dash = client.get("/api/v1/dashboard?month=2026-12").json()
    assert Decimal(dash["budget_utilization_pct"]) == Decimal("0.00")
    assert Decimal(dash["remaining_budget"]) == Decimal("-250.00")
    assert dash["is_budget_exceeded"] is True


def test_invalid_inputs_rejected(test_env):
    client = test_env["client"]
    # Negative amount
    r1 = client.post(
        "/api/v1/expenses",
        json={
            "category_id": test_env["groceries_id"],
            "amount": "-100.00",
            "description": "Invalid",
            "classification": "essential_need",
            "payment_method": "cash",
        },
    )
    assert r1.status_code == 422

    # Invalid calendar date
    r2 = client.post(
        "/api/v1/expenses",
        json={
            "category_id": test_env["groceries_id"],
            "amount": "100.00",
            "description": "Bad date",
            "classification": "essential_need",
            "transaction_date": "2026-02-30",
            "payment_method": "cash",
        },
    )
    assert r2.status_code == 422

    # Empty description
    r3 = client.post(
        "/api/v1/expenses",
        json={
            "category_id": test_env["groceries_id"],
            "amount": "50.00",
            "description": "   ",
            "classification": "want",
            "payment_method": "upi",
        },
    )
    assert r3.status_code == 422


def test_debt_repayment_accounting_and_no_double_count(test_env):
    client = test_env["client"]
    client.put("/api/v1/profile", json={"opening_balance": "10000.00"})

    debt = client.post(
        "/api/v1/debts",
        json={
            "name": "Friend Loan",
            "initial_balance": "7000.00",
            "current_balance": "7000.00",
        },
    )
    assert debt.status_code == 201
    debt_id = debt.json()["id"]

    # Overpayment rejected
    over = client.post(
        f"/api/v1/debts/{debt_id}/payments",
        json={"amount": "8000.00", "payment_date": "2026-12-10", "payment_method": "upi"},
    )
    assert over.status_code == 400

    # Valid repayment of 2000
    pay = client.post(
        f"/api/v1/debts/{debt_id}/payments",
        json={"amount": "2000.00", "payment_date": "2026-12-10", "payment_method": "upi"},
    )
    assert pay.status_code == 201
    assert Decimal(pay.json()["current_balance"]) == Decimal("5000.00")
    payment_id = pay.json()["payments"][0]["id"]

    # Set budget and verify repayment is NOT counted as a regular expense!
    client.post(
        "/api/v1/budgets",
        json={"month": "2026-12", "category_id": None, "amount": "5000.00"},
    )
    dash = client.get("/api/v1/dashboard?month=2026-12").json()
    assert Decimal(dash["month_expenses"]) == Decimal("0.00")
    assert Decimal(dash["month_debt_payments"]) == Decimal("2000.00")
    assert Decimal(dash["remaining_budget"]) == Decimal("5000.00")
    # Available balance reflects cash outflow: 10000 - 2000 = 8000
    assert Decimal(dash["available_balance"]) == Decimal("8000.00")

    # Deleting repayment restores debt balance & cash balance
    undone = client.delete(f"/api/v1/debts/{debt_id}/payments/{payment_id}")
    assert undone.status_code == 200
    assert Decimal(undone.json()["current_balance"]) == Decimal("7000.00")
    assert Decimal(
        client.get("/api/v1/dashboard?month=2026-12").json()["available_balance"]
    ) == Decimal("10000.00")


def test_transaction_filters_and_sorting(test_env):
    client = test_env["client"]
    client.post(
        "/api/v1/income",
        json={
            "category_id": test_env["salary_id"],
            "source": "Freelance Site",
            "amount": "12000.00",
            "received_date": "2026-12-01",
        },
    )
    client.post(
        "/api/v1/expenses",
        json={
            "category_id": test_env["groceries_id"],
            "amount": "450.00",
            "description": "Weekly veggies",
            "classification": "essential_need",
            "transaction_date": "2026-12-02",
            "payment_method": "upi",
        },
    )
    client.post(
        "/api/v1/expenses",
        json={
            "category_id": test_env["dining_id"],
            "amount": "900.00",
            "description": "Pizza night",
            "classification": "want",
            "transaction_date": "2026-12-04",
            "payment_method": "credit_card",
        },
    )

    assert client.get("/api/v1/transactions?search=pizza").json()["total"] == 1
    assert client.get("/api/v1/transactions?type=income").json()["total"] == 1
    assert client.get("/api/v1/transactions?classification=essential_need").json()["total"] == 1
    assert client.get("/api/v1/transactions?payment_method=credit_card").json()["total"] == 1
    assert (
        client.get("/api/v1/transactions?date_from=2026-12-02&date_to=2026-12-03").json()["total"]
        == 1
    )
    desc = client.get("/api/v1/transactions?sort=amount_desc").json()["items"]
    assert Decimal(desc[0]["amount"]) == Decimal("12000.00")


def test_user_data_isolation(test_env):
    client = test_env["client"]
    # User A creates an expense and a debt
    exp = client.post(
        "/api/v1/expenses",
        json={
            "category_id": test_env["groceries_id"],
            "amount": "1234.00",
            "description": "Alice private expense",
            "classification": "essential_need",
            "transaction_date": str(date(2026, 12, 1)),
            "payment_method": "upi",
        },
    )
    exp_id = exp.json()["id"]

    # Switch to User B
    test_env["set_user"](USER_B, "bob@example.com")
    assert client.get("/api/v1/expenses").json() == []
    assert client.put(f"/api/v1/expenses/{exp_id}", json={"amount": "1.00"}).status_code == 404
    assert client.delete(f"/api/v1/expenses/{exp_id}").status_code == 404
