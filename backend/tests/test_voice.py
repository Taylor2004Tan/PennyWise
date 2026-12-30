import json
from datetime import date
from decimal import Decimal
from unittest.mock import patch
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
from app.services.voice_ai import (
    _extract_json_object,
    normalize_payment_method,
    parse_safe_amount,
    sanitize_ai_transactions,
    VoiceProviderError,
)

USER_A = UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")


@pytest.fixture()
def voice_env():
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

    db = TestingSessionLocal()
    cats = [
        Category(id=uuid4(), name="Food & Dining", type="expense", default_classification="want", icon="utensils", color="#f97316", subcategories=["Restaurant", "Coffee"], is_system=True),
        Category(id=uuid4(), name="Groceries", type="expense", default_classification="essential_need", icon="shopping-basket", color="#22c55e", subcategories=["Vegetables & Fruits"], is_system=True),
        Category(id=uuid4(), name="Transportation", type="expense", default_classification="essential_need", icon="car", color="#3b82f6", subcategories=["Auto / Cab"], is_system=True),
        Category(id=uuid4(), name="Clothing", type="expense", default_classification="want", icon="shirt", color="#a855f7", subcategories=["Daily Wear"], is_system=True),
        Category(id=uuid4(), name="Shopping", type="expense", default_classification="want", icon="shopping-bag", color="#ec4899", subcategories=["Electronics"], is_system=True),
        Category(id=uuid4(), name="Subscriptions", type="expense", default_classification="non_essential_need", icon="repeat", color="#f59e0b", subcategories=["Streaming"], is_system=True),
        Category(id=uuid4(), name="Miscellaneous", type="expense", default_classification="non_essential_need", icon="more-horizontal", color="#64748b", subcategories=["Uncategorized"], is_system=True),
    ]
    db.add_all(cats)
    db.commit()
    cat_map = {c.name: c for c in cats}
    db.close()

    def override_get_db():
        s = TestingSessionLocal()
        try:
            yield s
        finally:
            s.close()

    def override_identity():
        return AuthenticatedIdentity(user_id=USER_A, email="voice@example.com", full_name="Voice Tester")

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_identity] = override_identity

    client = TestClient(app)
    yield {"client": client, "cats": cats, "cat_map": cat_map}

    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)


def test_voice_auth_required(voice_env):
    app.dependency_overrides.pop(get_current_identity, None)
    assert voice_env["client"].get("/api/v1/voice/status").status_code == 401
    assert voice_env["client"].post("/api/v1/voice/extract", json={"transcript": "250 lunch"}).status_code == 401


def test_payment_method_normalization_indian_apps():
    assert normalize_payment_method("GPay") == "upi"
    assert normalize_payment_method("Google Pay") == "upi"
    assert normalize_payment_method("PhonePe") == "upi"
    assert normalize_payment_method("Paytm") == "upi"
    assert normalize_payment_method("cash") == "cash"
    assert normalize_payment_method("Credit Card") == "credit_card"
    assert normalize_payment_method("debit card") == "debit_card"
    assert normalize_payment_method("net banking") == "net_banking"
    assert normalize_payment_method(None) is None
    assert normalize_payment_method("unknown") is None


def test_safe_amount_parser_rejects_bad_values():
    assert parse_safe_amount("250") == Decimal("250.00")
    assert parse_safe_amount("₹1,500.5") == Decimal("1500.50")
    assert parse_safe_amount("-100") is None
    assert parse_safe_amount("0") is None
    assert parse_safe_amount(True) is None
    assert parse_safe_amount("unclear") is None
    assert parse_safe_amount(None) is None


def test_invalid_ai_json_rejected():
    with pytest.raises(VoiceProviderError):
        _extract_json_object("not valid json at all")
    with pytest.raises(VoiceProviderError):
        _extract_json_object("[1, 2, 3]")


def test_multiple_expenses_extraction_and_validation(voice_env):
    mock_ai_json = json.dumps(
        {
            "transactions": [
                {
                    "description": "Lunch",
                    "amount": "250.00",
                    "category": "Food & Dining",
                    "subcategory": "Restaurant",
                    "spending_type": "Essential Need",
                    "transaction_date": "2026-12-30",
                    "payment_method": "GPay",
                    "confidence": 0.96,
                    "needs_clarification": False,
                },
                {
                    "description": "Auto rickshaw",
                    "amount": "80.00",
                    "category": "Transportation",
                    "subcategory": "Auto / Cab",
                    "spending_type": "Essential Need",
                    "transaction_date": "2026-12-30",
                    "payment_method": None,
                    "confidence": 0.94,
                    "needs_clarification": False,
                },
                {
                    "description": "New top",
                    "amount": "450.00",
                    "category": "Clothing",
                    "spending_type": "Want",
                    "transaction_date": "2026-12-29",
                    "payment_method": "credit card",
                    "confidence": 0.91,
                    "needs_clarification": False,
                },
                {
                    "description": "Groceries",
                    "amount": "120",
                    "category": "Groceries",
                    "spending_type": "Essential Need",
                    "transaction_date": "2026-12-30",
                    "payment_method": "cash",
                    "confidence": 0.95,
                    "needs_clarification": False,
                },
            ]
        }
    )

    with patch("app.services.voice_ai._call_gemini", return_value=mock_ai_json):
        res = voice_env["client"].post(
            "/api/v1/voice/extract",
            json={
                "transcript": "I spent 250 on lunch via GPay, 80 on auto, 450 on a new top yesterday by credit card and 120 on groceries in cash.",
                "reference_date": "2026-12-30",
            },
        )
    assert res.status_code == 200
    body = res.json()
    assert len(body["transactions"]) == 4
    assert Decimal(body["total_amount"]) == Decimal("900.00")
    assert body["transactions"][0]["payment_method"] == "upi"  # GPay mapped to upi
    assert body["transactions"][1]["payment_method"] is None  # never invented
    assert body["transactions"][2]["transaction_date"] == "2026-12-29"  # yesterday preserved
    assert body["clarification_required"] is False


def test_missing_amount_and_low_confidence_flagged(voice_env):
    drafts, total, _conf, clarify = sanitize_ai_transactions(
        {
            "transactions": [
                {
                    "description": "Coffee at cafe",
                    "amount": None,
                    "category": "Food & Dining",
                    "spending_type": "Want",
                    "transaction_date": "not-a-date",
                    "confidence": 0.90,
                    "needs_clarification": False,
                },
                {
                    "description": "Mystery purchase",
                    "amount": "199.00",
                    "category": "UnknownWeirdCategory",
                    "spending_type": "InvalidType",
                    "transaction_date": "2026-12-30",
                    "confidence": 0.80,
                    "needs_clarification": False,
                },
            ]
        },
        voice_env["cats"],
        date(2026, 12, 30),
    )
    assert len(drafts) == 2
    assert drafts[0].amount is None
    assert "amount" in drafts[0].low_confidence_fields
    assert "transaction_date" in drafts[0].low_confidence_fields
    assert drafts[0].needs_clarification is True
    assert drafts[1].category == "Miscellaneous"
    assert "category" in drafts[1].low_confidence_fields
    assert total == Decimal("199.00")
    assert clarify is True


def test_natural_language_correction_updates_pending_only(voice_env):
    cats = voice_env["cat_map"]
    pending = [
        {
            "temp_id": "t1",
            "description": "Lunch",
            "amount": "250.00",
            "category_id": str(cats["Food & Dining"].id),
            "category": "Food & Dining",
            "classification": "essential_need",
            "transaction_date": "2026-12-30",
            "payment_method": None,
            "confidence": "0.90",
            "needs_clarification": False,
            "low_confidence_fields": [],
        }
    ]
    corrected_json = json.dumps(
        {
            "transactions": [
                {
                    "temp_id": "t1",
                    "description": "Lunch",
                    "amount": "200.00",
                    "category": "Food & Dining",
                    "spending_type": "Essential Need",
                    "transaction_date": "2026-12-29",
                    "payment_method": "cash",
                    "confidence": 0.98,
                    "needs_clarification": False,
                }
            ],
            "summary_message": "Updated lunch to ₹200.00 in cash for yesterday.",
        }
    )

    with patch("app.services.voice_ai._call_gemini", return_value=corrected_json):
        res = voice_env["client"].post(
            "/api/v1/voice/correct",
            json={
                "instruction": "Actually lunch was 200 in cash yesterday",
                "transactions": pending,
                "reference_date": "2026-12-30",
            },
        )
    assert res.status_code == 200
    data = res.json()
    assert Decimal(data["transactions"][0]["amount"]) == Decimal("200.00")
    assert data["transactions"][0]["payment_method"] == "cash"
    assert data["transactions"][0]["transaction_date"] == "2026-12-29"
    # Verify nothing was persisted to DB before explicit confirmation!
    assert voice_env["client"].get("/api/v1/expenses").json() == []


def test_confirm_batch_atomic_idempotency_and_manual_compat(voice_env):
    client = voice_env["client"]
    cats = voice_env["cat_map"]
    idem_key = "voice-batch-unique-001"

    payload = {
        "idempotency_key": idem_key,
        "transactions": [
            {
                "description": "Lunch",
                "amount": "250.00",
                "category_id": str(cats["Food & Dining"].id),
                "classification": "essential_need",
                "transaction_date": "2026-12-30",
                "payment_method": "upi",
            },
            {
                "description": "Auto",
                "amount": "80.00",
                "category_id": str(cats["Transportation"].id),
                "classification": "essential_need",
                "transaction_date": "2026-12-30",
                "payment_method": "cash",
            },
        ],
    }

    first = client.post("/api/v1/voice/confirm", json=payload)
    assert first.status_code == 201
    assert first.json()["created_count"] == 2
    assert first.json()["duplicate_prevented"] is False
    assert Decimal(first.json()["total_amount"]) == Decimal("330.00")
    assert all(e["entry_source"] == "voice" for e in first.json()["expenses"])

    # Duplicate retry with same idempotency_key -> ZERO new rows!
    second = client.post("/api/v1/voice/confirm", json=payload)
    assert second.status_code == 201
    assert second.json()["duplicate_prevented"] is True
    assert second.json()["created_count"] == 0

    # Manual expense entry still works seamlessly alongside voice entries
    manual = client.post(
        "/api/v1/expenses",
        json={
            "category_id": str(cats["Groceries"].id),
            "amount": "500.00",
            "description": "Manual vegetables",
            "classification": "essential_need",
            "transaction_date": "2026-12-30",
            "payment_method": "upi",
        },
    )
    assert manual.status_code == 201
    assert manual.json()["entry_source"] == "manual"

    all_expenses = client.get("/api/v1/expenses").json()
    assert len(all_expenses) == 3  # 2 voice + 1 manual


def test_cancel_batch_blocks_later_confirm(voice_env):
    client = voice_env["client"]
    cats = voice_env["cat_map"]
    key = "voice-batch-cancel-001"
    c = client.post("/api/v1/voice/cancel", json={"idempotency_key": key})
    assert c.status_code == 200
    assert c.json()["status"] == "cancelled"

    retry = client.post(
        "/api/v1/voice/confirm",
        json={
            "idempotency_key": key,
            "transactions": [
                {
                    "description": "Ghost item",
                    "amount": "100.00",
                    "category_id": str(cats["Food & Dining"].id),
                    "classification": "want",
                    "transaction_date": "2026-12-30",
                    "payment_method": "cash",
                }
            ],
        },
    )
    assert retry.status_code == 409
    assert client.get("/api/v1/expenses").json() == []


def test_transcribe_endpoint_audio_upload(voice_env):
    with patch(
        "app.services.voice_ai._call_gemini",
        return_value="Kal maine 500 rupees groceries kharide GPay se",
    ):
        res = voice_env["client"].post(
            "/api/v1/voice/transcribe",
            files={"audio": ("recording.webm", b"fake-audio-bytes", "audio/webm")},
            data={"language_hint": "hi-IN"},
        )
    assert res.status_code == 200
    assert "groceries" in res.json()["transcript"]
    assert res.json()["provider"] == "gemini"
