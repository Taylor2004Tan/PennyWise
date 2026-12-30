from datetime import date, time
from decimal import Decimal
from unittest.mock import patch
from uuid import UUID, uuid4

import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base
from app.models.entities import Category, Expense, Receipt, ReceiptFile, User
from app.services.duplicate_detection import (
    compute_content_fingerprint,
    find_duplicate_expense_candidates,
    find_duplicate_receipt_files,
)
from app.services.receipt_ocr import (
    OCRProviderNotConfiguredError,
    derive_ist_timestamp,
    get_ocr_provider,
    parse_optional_decimal,
    parse_optional_time,
    sanitize_ocr_payload,
)


@pytest.fixture()
def ocr_env():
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

    u1 = User(id=UUID("11111111-1111-1111-1111-111111111111"), email="ocr@example.com")
    cats = [
        Category(id=uuid4(), name="Groceries", type="expense", default_classification="essential_need", is_system=True),
        Category(id=uuid4(), name="Food & Dining", type="expense", default_classification="want", is_system=True),
        Category(id=uuid4(), name="Miscellaneous", type="expense", default_classification="non_essential_need", is_system=True),
    ]
    db.add(u1)
    db.add_all(cats)
    db.commit()
    yield db, u1, cats
    db.close()
    Base.metadata.drop_all(bind=engine)


def test_parse_optional_decimal_preserves_zero_vs_null():
    assert parse_optional_decimal(None) is None
    assert parse_optional_decimal("") is None
    assert parse_optional_decimal("null") is None
    assert parse_optional_decimal("0") == Decimal("0.00")
    assert parse_optional_decimal("0.00") == Decimal("0.00")
    assert parse_optional_decimal("₹1,250.5") == Decimal("1250.50")
    assert parse_optional_decimal("-10.00", allow_negative=False) is None
    assert parse_optional_decimal("-0.40", allow_negative=True) == Decimal("-0.40")


def test_optional_time_and_ist_timestamp_derivation():
    assert parse_optional_time(None) is None
    assert parse_optional_time("18:45") == time(18, 45, 0)
    assert parse_optional_time("25:00") is None
    assert derive_ist_timestamp(date(2026, 12, 30), None) is None
    ts = derive_ist_timestamp(date(2026, 12, 30), time(18, 30, 0))
    assert ts is not None
    # 18:30 IST == 13:00 UTC
    assert ts.hour == 13 and ts.minute == 0


def test_sanitize_payment_only_strips_hallucinated_items(ocr_env):
    _db, _u1, cats = ocr_env
    draft = sanitize_ocr_payload(
        {
            "receipt_type": "payment_only",
            "merchant_name": "Swiggy",
            "payment_reference_id": "UTR999888",
            "receipt_date": "2026-12-30",
            "receipt_time": "20:15",
            "grand_total": "420.00",
            "payment_method": "GPay",
            "confidence": 0.96,
            "items": [{"raw_name": "Hallucinated Biryani", "is_grocery": False, "line_total": "420.00"}],
        },
        categories=cats,
        provider_name="gemini",
    )
    assert draft.receipt_type == "payment_only"
    assert draft.items == []
    assert draft.payment_method == "upi"
    assert draft.reconciliation_status == "not_applicable"
    assert draft.reconciliation_diff is None
    assert draft.receipt_timestamp is not None


def test_sanitize_itemized_reconciles_and_normalizes_pack_units(ocr_env):
    _db, _u1, cats = ocr_env
    draft = sanitize_ocr_payload(
        {
            "receipt_type": "itemized",
            "merchant_name": "DMart",
            "receipt_date": "2026-12-30",
            "line_totals_include_tax": True,
            "bill_discount_amount": "0.00",
            "delivery_fee": "0.00",
            "round_off": "0.00",
            "grand_total": "116.00",
            "confidence": 0.95,
            "items": [
                {
                    "raw_name": "AMUL TAAZA 500ML",
                    "normalized_name": "Toned Milk",
                    "brand": "Amul",
                    "variant": "Taaza",
                    "package_size": "500",
                    "package_unit": "ml",
                    "quantity": "2",
                    "quantity_unit": "pack",
                    "unit_price": "28.00",
                    "discount_amount": "0.00",
                    "line_total": "56.00",
                    "category": "Groceries",
                    "is_grocery": True,
                    "confidence": 0.95,
                },
                {
                    "raw_name": "ONION LOOSE",
                    "quantity": "1.5",
                    "quantity_unit": "kg",
                    "unit_price": "40.00",
                    "discount_amount": "0.00",
                    "line_total": "60.00",
                    "category": "Groceries",
                    "is_grocery": True,
                    "confidence": 0.93,
                },
            ],
        },
        categories=cats,
        provider_name="gemini",
    )
    assert draft.reconciliation_status == "matched"
    assert draft.reconciliation_diff == Decimal("0.00")
    assert draft.items[0].normalized_total_qty == Decimal("1.0000")
    assert draft.items[0].normalized_unit == "l"
    assert draft.items[0].consistency_status == "consistent"
    assert draft.items[1].normalized_total_qty == Decimal("1.5000")
    assert draft.items[1].normalized_unit == "kg"


def test_duplicate_detection_includes_legacy_null_fingerprint_expenses(ocr_env):
    db, u1, cats = ocr_env
    # Legacy Phase 1-2 expense with content_fingerprint = NULL
    legacy_exp = Expense(
        user_id=u1.id,
        category_id=cats[0].id,
        amount=Decimal("250.00"),
        description="Lunch via voice",
        classification="essential_need",
        transaction_date=date(2026, 12, 30),
        payment_method="upi",
        entry_source="voice",
        content_fingerprint=None,
    )
    fp_exp = Expense(
        user_id=u1.id,
        category_id=cats[0].id,
        amount=Decimal("500.00"),
        description="DMart",
        classification="essential_need",
        transaction_date=date(2026, 12, 29),
        payment_method="upi",
        entry_source="receipt",
        payment_reference_id="UTR12345",
        content_fingerprint=compute_content_fingerprint(
            transaction_date=date(2026, 12, 29), amount=Decimal("500.00"), description="DMart"
        ),
    )
    db.add_all([legacy_exp, fp_exp])
    db.flush()

    # Fallback matches legacy NULL-fingerprint row on ±₹0.50 & ±1 day
    cands = find_duplicate_expense_candidates(
        db,
        user_id=u1.id,
        amount=Decimal("250.25"),
        transaction_date=date(2026, 12, 30),
        description="Swiggy Lunch",
    )
    assert any(c.expense_id == legacy_exp.id and c.match_strength == "possible" for c in cands)

    # Strong match via UTR payment_reference_id
    cands_ref = find_duplicate_expense_candidates(
        db,
        user_id=u1.id,
        amount=Decimal("500.00"),
        transaction_date=date(2026, 12, 29),
        payment_reference_id="utr12345",
    )
    assert cands_ref[0].expense_id == fp_exp.id
    assert cands_ref[0].match_strength == "strong"

    # File SHA-256 duplicate check even when file_retained=False
    r = Receipt(
        user_id=u1.id,
        idempotency_key="sha-dup-0001",
        receipt_type="payment_only",
        reconciliation_status="not_applicable",
    )
    db.add(r)
    db.flush()
    db.add(
        ReceiptFile(
            user_id=u1.id,
            receipt_id=r.id,
            file_sha256="f" * 64,
            mime_type="image/jpeg",
            file_size_bytes=100,
            file_retained=False,
        )
    )
    db.commit()
    matches = find_duplicate_receipt_files(db, user_id=u1.id, sha256_list=["f" * 64])
    assert len(matches) == 1 and matches[0].receipt_id == r.id


def test_unsupported_ocr_provider_raises():
    with patch("app.services.receipt_ocr.get_settings") as ms:
        ms.return_value.ocr_provider = "unknown_engine"
        with pytest.raises(OCRProviderNotConfiguredError):
            get_ocr_provider()


def test_pk_alias_normalizes_pack_quantity():
    from app.services.receipt_ocr import normalize_unit
    assert normalize_unit("pk") == "pack"
    assert normalize_unit("PKT.") == "pack"
    assert normalize_unit("btl") == "pack"
