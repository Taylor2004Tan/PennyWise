from datetime import date
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.security import AuthenticatedIdentity, get_current_identity
from app.database.session import Base, get_db
from app.main import app
from app.models.entities import Category, Expense, Income, Product, Receipt, ReceiptItem
from app.services.discounts import (
    AllocationInputItem,
    allocate_bill_discount,
    resolve_discount_amounts,
)

USER_A = UUID("11111111-1111-1111-1111-111111111111")
USER_B = UUID("22222222-2222-2222-2222-222222222222")


@pytest.fixture()
def p4b_env():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _fk_on(conn, _rec):
        conn.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    db = Session()
    groc = Category(id=uuid4(), name="Groceries", type="expense", default_classification="essential_need", is_system=True)
    cloth = Category(id=uuid4(), name="Clothing", type="expense", default_classification="want", is_system=True)
    sal = Category(id=uuid4(), name="Salary", type="income", is_system=True)
    db.add_all([groc, cloth, sal])
    db.commit()
    db.close()

    current = {"id": USER_A, "email": "a@example.com"}

    def override_db():
        s = Session()
        try:
            yield s
        finally:
            s.close()

    def override_id():
        return AuthenticatedIdentity(user_id=current["id"], email=current["email"])

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_identity] = override_id
    client = TestClient(app)

    yield {
        "client": client,
        "set_user": lambda uid, email: current.update({"id": uid, "email": email}),
        "groceries_id": str(groc.id),
        "clothing_id": str(cloth.id),
        "salary_id": str(sal.id),
        "Session": Session,
    }
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)


def test_discount_accounting_all_scenarios():
    # Scenario 1: original 1500 + discount 500 -> net 1000
    s1 = resolve_discount_amounts(original_amount=Decimal("1500"), discount_amount=Decimal("500"))
    assert s1.net_paid_amount == Decimal("1000.00")
    assert s1.discount_percentage == Decimal("33.33")

    # Scenario 2: discount only -> original & net stay None!
    s2 = resolve_discount_amounts(discount_amount=Decimal("500"))
    assert s2.original_amount is None
    assert s2.net_paid_amount is None

    # Scenario 3: final paid 1000 + discount 500 -> original 1500
    s3 = resolve_discount_amounts(net_paid_amount=Decimal("1000"), discount_amount=Decimal("500"))
    assert s3.original_amount == Decimal("1500.00")

    # Percentage discount: 20% off 2000 -> discount 400, net 1600
    pct = resolve_discount_amounts(original_amount=Decimal("2000"), discount_percentage=Decimal("20"))
    assert pct.discount_amount == Decimal("400.00")
    assert pct.net_paid_amount == Decimal("1600.00")

    # Discount > original rejected
    with pytest.raises(ValueError):
        resolve_discount_amounts(original_amount=Decimal("100"), discount_amount=Decimal("150"))


def test_proportional_bill_discount_allocation_exact_sum():
    # Scenario 5: ₹500 discount across 5 items totaling ₹2,300
    items = [
        AllocationInputItem("A", Decimal("300")),
        AllocationInputItem("B", Decimal("500")),
        AllocationInputItem("C", Decimal("400")),
        AllocationInputItem("D", Decimal("600")),
        AllocationInputItem("E", Decimal("500")),
    ]
    res = allocate_bill_discount(items, Decimal("500.00"))
    assert sum(r.allocated_discount for r in res) == Decimal("500.00")
    assert sum(r.net_amount for r in res) == Decimal("1800.00")


def test_discounts_crud_cashback_separation_and_isolation(p4b_env):
    client = p4b_env["client"]
    gid = p4b_env["groceries_id"]

    # Scenario 2: unlinked discount ONLY -> MUST NOT create an expense or income!
    d1 = client.post(
        "/api/v1/discounts",
        json={
            "benefit_type": "discount",
            "discount_type": "fixed",
            "discount_amount": "500.00",
            "category_id": gid,
            "merchant_name": "DMart",
            "discount_date": "2026-12-10",
        },
    )
    assert d1.status_code == 201
    assert d1.json()["association_status"] == "unlinked"
    assert d1.json()["original_amount"] is None
    assert client.get("/api/v1/expenses").json() == []
    assert client.get("/api/v1/income").json() == []

    # Cashback tracked separately from purchase discounts
    cb = client.post(
        "/api/v1/discounts",
        json={
            "benefit_type": "cashback",
            "discount_amount": "100.00",
            "merchant_name": "GPay",
            "discount_date": "2026-12-12",
        },
    )
    assert cb.status_code == 201
    assert cb.json()["benefit_type"] == "cashback"

    analytics = client.get("/api/v1/analytics/discounts?month=2026-12").json()
    assert Decimal(analytics["month_discounts"]) == Decimal("500.00")
    assert Decimal(analytics["month_cashback"]) == Decimal("100.00")
    assert analytics["unlinked_count"] == 2

    # User B isolated
    p4b_env["set_user"](USER_B, "b@example.com")
    assert client.get("/api/v1/discounts").json() == []
    assert client.delete(f"/api/v1/discounts/{d1.json()['id']}").status_code == 404


def test_extended_analytics_and_grocery_price_history_and_exports(p4b_env):
    client = p4b_env["client"]
    gid = p4b_env["groceries_id"]
    sid = p4b_env["salary_id"]

    client.post(
        "/api/v1/income",
        json={"category_id": sid, "source": "Salary", "amount": "50000.00", "received_date": "2026-12-01"},
    )
    client.post(
        "/api/v1/expenses",
        json={
            "category_id": gid,
            "amount": "1000.00",
            "description": "DMart",
            "classification": "essential_need",
            "transaction_date": "2026-12-05",
            "payment_method": "upi",
        },
    )

    # Seed SKU + 2 price history points (₹60/L then ₹64/L)
    with p4b_env["Session"]() as db:
        prod = Product(
            user_id=USER_A,
            normalized_name="Toned Milk",
            brand="Amul",
            variant="Taaza",
            package_size=Decimal("1.000"),
            package_unit="l",
            is_grocery=True,
        )
        db.add(prod)
        db.flush()
        r1 = Receipt(user_id=USER_A, idempotency_key="ph-r1-0001", receipt_type="itemized", merchant_name="DMart", receipt_date=date(2026, 12, 1), line_totals_include_tax=True, reconciliation_status="incomplete")
        r2 = Receipt(user_id=USER_A, idempotency_key="ph-r2-0002", receipt_type="itemized", merchant_name="Blinkit", receipt_date=date(2026, 12, 15), line_totals_include_tax=True, reconciliation_status="incomplete")
        db.add_all([r1, r2])
        db.flush()
        db.add_all([
            ReceiptItem(user_id=USER_A, receipt_id=r1.id, product_id=prod.id, raw_name="Amul Milk 1L", normalized_name="Toned Milk", normalized_total_qty=Decimal("1.0000"), normalized_unit="l", line_total=Decimal("60.00"), is_grocery=True),
            ReceiptItem(user_id=USER_A, receipt_id=r2.id, product_id=prod.id, raw_name="Amul Milk 1L", normalized_name="Toned Milk", normalized_total_qty=Decimal("2.0000"), normalized_unit="l", line_total=Decimal("128.00"), is_grocery=True),
        ])
        db.commit()
        pid = str(prod.id)

    ov = client.get("/api/v1/analytics/overview?month=2026-12").json()
    assert Decimal(ov["month_income"]) == Decimal("50000.00")
    assert Decimal(ov["month_expenses"]) == Decimal("1000.00")
    assert Decimal(ov["savings_rate_pct"]) == Decimal("98.00")

    groc = client.get("/api/v1/analytics/groceries?month=2026-12").json()
    assert Decimal(groc["month_grocery_spend"]) == Decimal("188.00")

    ph = client.get(f"/api/v1/analytics/products/{pid}/price-history").json()
    assert ph["comparable_unit"] == "l"
    assert Decimal(ph["points"][0]["unit_price_per_normalized_unit"]) == Decimal("60.00")
    assert Decimal(ph["points"][1]["unit_price_per_normalized_unit"]) == Decimal("64.00")
    assert Decimal(ph["avg_normalized_unit_price"]) == Decimal("62.00")

    # Exports: CSV, XLSX, PDF all return valid non-empty binary payloads!
    for fmt in ("csv", "xlsx", "pdf"):
        resp = client.get(f"/api/v1/reports/export?report=summary&format={fmt}&month=2026-12")
        assert resp.status_code == 200
        assert len(resp.content) > 100
        if fmt == "pdf":
            assert resp.content.startswith(b"%PDF-")
        if fmt == "xlsx":
            assert resp.content.startswith(b"PK")
