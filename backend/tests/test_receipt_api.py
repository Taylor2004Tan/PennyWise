from datetime import date
from decimal import Decimal
from unittest.mock import MagicMock, patch
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.security import AuthenticatedIdentity, get_current_identity
from app.database.session import Base, get_db
from app.main import app
from app.models.entities import Category, Expense

USER_A = UUID("11111111-1111-1111-1111-111111111111")
USER_B = UUID("22222222-2222-2222-2222-222222222222")


@pytest.fixture()
def rcpt_env():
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
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    seed = TestingSession()
    groceries = Category(id=uuid4(), name="Groceries", type="expense", default_classification="essential_need", is_system=True)
    dining = Category(id=uuid4(), name="Food & Dining", type="expense", default_classification="want", is_system=True)
    seed.add_all([groceries, dining])
    seed.commit()
    seed.close()

    current = {"id": USER_A, "email": "a@example.com"}

    def override_db():
        s = TestingSession()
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
        "groceries_id": str(groceries.id),
        "dining_id": str(dining.id),
        "Session": TestingSession,
    }
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)


def test_receipt_endpoints_require_auth(rcpt_env):
    app.dependency_overrides.pop(get_current_identity, None)
    assert rcpt_env["client"].get("/api/v1/receipts/status").status_code == 401
    assert rcpt_env["client"].get("/api/v1/receipts").status_code == 401


def test_extract_rejects_spoofed_file(rcpt_env):
    res = rcpt_env["client"].post(
        "/api/v1/receipts/extract",
        files=[("files", ("fake.jpg", b"<script>alert(1)</script>", "image/jpeg"))],
    )
    assert res.status_code == 400
    assert "Unsupported" in res.json()["detail"]


def test_extract_returns_draft_and_never_auto_saves(rcpt_env):
    mock_json = (
        '{"receipt_type":"itemized","merchant_name":"DMart","receipt_date":"2026-12-30",'
        '"line_totals_include_tax":true,"bill_discount_amount":"0.00","delivery_fee":"0.00",'
        '"round_off":"0.00","grand_total":"116.00","payment_method":"upi","confidence":0.95,"items":['
        '{"raw_name":"Amul Milk 500ml","normalized_name":"Toned Milk","brand":"Amul",'
        '"package_size":"500","package_unit":"ml","quantity":"2","quantity_unit":"pack",'
        '"unit_price":"28.00","discount_amount":"0.00","line_total":"56.00","category":"Groceries","is_grocery":true},'
        '{"raw_name":"Onions","quantity":"1.5","quantity_unit":"kg","unit_price":"40.00",'
        '"discount_amount":"0.00","line_total":"60.00","category":"Groceries","is_grocery":true}]}'
    )
    with patch("app.services.receipt_ocr.call_gemini", return_value=mock_json):
        res = rcpt_env["client"].post(
            "/api/v1/receipts/extract",
            files=[("files", ("bill.pdf", b"%PDF-1.4 sample", "application/pdf"))],
        )
    assert res.status_code == 200
    body = res.json()
    assert body["draft"]["reconciliation_status"] == "matched"
    assert len(body["files_meta"]) == 1
    assert len(body["draft"]["items"]) == 2
    # Must NEVER auto-save an expense or receipt!
    assert rcpt_env["client"].get("/api/v1/expenses").json() == []
    assert rcpt_env["client"].get("/api/v1/receipts").json()["total"] == 0


def test_confirm_create_new_expense_and_idempotency_and_dashboard_no_double_count(rcpt_env):
    client = rcpt_env["client"]
    gid = rcpt_env["groceries_id"]

    payload = {
        "idempotency_key": "rcpt-confirm-idem-001",
        "receipt_type": "itemized",
        "expense_action": "create_new",
        "expense_category_id": gid,
        "expense_classification": "essential_need",
        "merchant_name": "DMart",
        "receipt_date": "2026-12-30",
        "line_totals_include_tax": True,
        "bill_discount_amount": "0.00",
        "delivery_fee": "0.00",
        "round_off": "0.00",
        "grand_total": "116.00",
        "payment_method": "upi",
        "files_meta": [
            {
                "page_order": 1,
                "file_sha256": "a" * 64,
                "mime_type": "application/pdf",
                "file_size_bytes": 1024,
            }
        ],
        "items": [
            {
                "raw_name": "Amul Milk 500ml",
                "normalized_name": "Toned Milk",
                "brand": "Amul",
                "package_size": "500",
                "package_unit": "ml",
                "quantity": "2",
                "quantity_unit": "pack",
                "unit_price": "28.00",
                "discount_amount": "0.00",
                "line_total": "56.00",
                "category_id": gid,
                "is_grocery": True,
            },
            {
                "raw_name": "Onions",
                "normalized_name": "Onion",
                "quantity": "1.5",
                "quantity_unit": "kg",
                "unit_price": "40.00",
                "discount_amount": "0.00",
                "line_total": "60.00",
                "category_id": gid,
                "is_grocery": True,
            },
        ],
    }

    r1 = client.post("/api/v1/receipts/confirm", json=payload)
    assert r1.status_code == 201
    b1 = r1.json()
    assert b1["expense_created"] is True
    assert b1["duplicate_prevented"] is False
    assert b1["receipt"]["reconciliation_status"] == "matched"
    assert len(b1["receipt"]["items"]) == 2
    assert b1["receipt"]["files"][0]["file_retained"] is False

    # Retry with same idempotency key -> ZERO duplicates!
    r2 = client.post("/api/v1/receipts/confirm", json=payload)
    assert r2.status_code == 201
    assert r2.json()["duplicate_prevented"] is True
    assert r2.json()["expense_created"] is False

    # Dashboard counts EXACTLY ₹116.00 (receipt items NOT double-counted!)
    dash = client.get("/api/v1/dashboard?month=2026-12").json()
    assert Decimal(dash["month_expenses"]) == Decimal("116.00")

    # Products & purchase history endpoints populated!
    prods = client.get("/api/v1/products?is_grocery=true").json()
    assert len(prods) == 2
    hist = client.get("/api/v1/purchases/items?is_grocery=true").json()
    assert hist["total"] == 2

    # User B cannot access User A's receipt or products
    rcpt_env["set_user"](USER_B, "b@example.com")
    assert client.get(f"/api/v1/receipts/{b1['receipt']['id']}").status_code == 404
    assert client.get("/api/v1/products").json() == []


def test_confirm_link_existing_expense_creates_zero_new_expenses(rcpt_env):
    client = rcpt_env["client"]
    gid = rcpt_env["groceries_id"]
    exp = client.post(
        "/api/v1/expenses",
        json={
            "category_id": gid,
            "amount": "180.00",
            "description": "Chai Point",
            "classification": "want",
            "transaction_date": "2026-12-30",
            "payment_method": "upi",
        },
    ).json()

    # Check-duplicates surfaces the existing expense!
    dup = client.post(
        "/api/v1/transactions/check-duplicates",
        json={"amount": "180.00", "transaction_date": "2026-12-30", "description": "Chai Point"},
    ).json()
    assert len(dup["expense_candidates"]) == 1

    # Link payment_only UPI slip to existing expense -> 0 new expenses created!
    r = client.post(
        "/api/v1/receipts/confirm",
        json={
            "idempotency_key": "rcpt-link-existing-001",
            "receipt_type": "payment_only",
            "expense_action": "link_existing",
            "linked_expense_id": exp["id"],
            "merchant_name": "Chai Point",
            "receipt_date": "2026-12-30",
            "grand_total": "180.00",
            "payment_method": "upi",
            "payment_reference_id": "UTR887766",
        },
    )
    assert r.status_code == 201
    assert r.json()["expense_created"] is False
    assert r.json()["expense_id"] == exp["id"]
    assert r.json()["receipt"]["reconciliation_status"] == "not_applicable"
    assert len(client.get("/api/v1/expenses").json()) == 1


def test_payment_only_rejects_items_on_confirm(rcpt_env):
    res = rcpt_env["client"].post(
        "/api/v1/receipts/confirm",
        json={
            "idempotency_key": "rcpt-reject-items-001",
            "receipt_type": "payment_only",
            "expense_action": "none",
            "items": [{"raw_name": "Fake item"}],
        },
    )
    assert res.status_code == 400


def test_delete_receipt_resilient_returns_202_on_storage_failure(rcpt_env):
    client = rcpt_env["client"]
    r = client.post(
        "/api/v1/receipts/confirm",
        json={
            "idempotency_key": "rcpt-del-api-001",
            "receipt_type": "payment_only",
            "expense_action": "none",
            "grand_total": "99.00",
        },
    ).json()["receipt"]
    rid = r["id"]

    # Attach fake retained file via mocked Supabase Storage upload
    with patch("app.api.receipt_routes.upload_private_receipt_file"):
        up = client.post(
            f"/api/v1/receipts/{rid}/files",
            headers={"Authorization": "Bearer fake-jwt"},
            files={"file": ("slip.png", b"\x89PNG\r\n\x1a\n" + b"x" * 20, "image/png")},
        )
    assert up.status_code == 201
    assert up.json()["file_retained"] is True

    # Storage delete fails (500) -> 202 Accepted & row retained for retry
    with patch("app.services.receipt_storage.httpx.delete", return_value=MagicMock(status_code=500)):
        d1 = client.delete(f"/api/v1/receipts/{rid}", headers={"Authorization": "Bearer fake-jwt"})
    assert d1.status_code == 202
    assert d1.json()["pending_storage_deletes"] == 1

    # Retry succeeds -> 200 & receipt deleted
    with patch("app.services.receipt_storage.httpx.delete", return_value=MagicMock(status_code=404)):
        d2 = client.delete(f"/api/v1/receipts/{rid}", headers={"Authorization": "Bearer fake-jwt"})
    assert d2.status_code == 200
    assert d2.json()["deleted"] is True
