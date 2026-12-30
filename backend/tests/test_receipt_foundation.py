from datetime import date
from decimal import Decimal
from unittest.mock import MagicMock, patch
from uuid import UUID, uuid4

import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base
from app.models.entities import (
    Category,
    Expense,
    IdempotencyKey,
    Product,
    Receipt,
    ReceiptFile,
    ReceiptItem,
    User,
)
from app.services.idempotency import claim_idempotency_key, finalize_idempotency_claim
from app.services.receipt_storage import (
    ReceiptFileValidationError,
    build_storage_path,
    delete_receipt_resilient,
    validate_receipt_file,
)


@pytest.fixture()
def db_session():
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

    u1 = User(id=UUID("11111111-1111-1111-1111-111111111111"), email="u1@example.com")
    u2 = User(id=UUID("22222222-2222-2222-2222-222222222222"), email="u2@example.com")
    cat = Category(
        id=uuid4(),
        name="Groceries",
        type="expense",
        default_classification="essential_need",
        is_system=True,
    )
    db.add_all([u1, u2, cat])
    db.commit()

    yield db, u1, u2, cat

    db.close()
    Base.metadata.drop_all(bind=engine)


def test_multiple_receipts_and_files_per_expense(db_session):
    db, u1, _u2, cat = db_session
    exp = Expense(
        user_id=u1.id,
        category_id=cat.id,
        amount=Decimal("450.00"),
        description="DMart Grocery",
        classification="essential_need",
        transaction_date=date(2026, 12, 30),
        payment_method="upi",
        entry_source="receipt",
    )
    db.add(exp)
    db.flush()

    r_itemized = Receipt(
        user_id=u1.id,
        expense_id=exp.id,
        idempotency_key="rcpt-key-0001",
        receipt_type="itemized",
        merchant_name="DMart",
        grand_total=Decimal("450.00"),
        bill_discount_amount=None,  # NULL preserved!
        reconciliation_status="incomplete",
    )
    r_upi = Receipt(
        user_id=u1.id,
        expense_id=exp.id,
        idempotency_key="rcpt-key-0002",
        receipt_type="payment_only",
        payment_reference_id="UTR123456",
        grand_total=Decimal("450.00"),
        reconciliation_status="not_applicable",
    )
    db.add_all([r_itemized, r_upi])
    db.flush()

    f1 = ReceiptFile(
        user_id=u1.id,
        receipt_id=r_itemized.id,
        page_order=1,
        file_sha256="a" * 64,
        mime_type="image/jpeg",
        file_size_bytes=2048,
        file_retained=False,  # opt-in default FALSE
    )
    f2 = ReceiptFile(
        user_id=u1.id,
        receipt_id=r_itemized.id,
        page_order=2,
        file_sha256="b" * 64,
        mime_type="application/pdf",
        file_size_bytes=4096,
        file_retained=True,
        storage_path=f"{u1.id}/{r_itemized.id}/page2.pdf",
    )
    db.add_all([f1, f2])
    db.commit()

    db.refresh(r_itemized)
    assert len(r_itemized.files) == 2
    assert r_itemized.bill_discount_amount is None
    assert r_upi.reconciliation_status == "not_applicable"


def test_cross_user_composite_fk_rejected(db_session):
    db, u1, u2, cat = db_session
    u1_exp = Expense(
        user_id=u1.id,
        category_id=cat.id,
        amount=Decimal("100.00"),
        description="U1 private",
        classification="want",
        transaction_date=date(2026, 12, 30),
        payment_method="cash",
        entry_source="manual",
    )
    db.add(u1_exp)
    db.commit()

    # User 2 attempts to link a receipt to User 1's expense -> MUST FAIL at DB level!
    bad = Receipt(
        user_id=u2.id,
        expense_id=u1_exp.id,
        idempotency_key="rcpt-cross-user-01",
        receipt_type="payment_only",
        reconciliation_status="not_applicable",
    )
    db.add(bad)
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()


def test_payment_only_check_constraint_enforced(db_session):
    db, u1, _u2, _cat = db_session
    bad = Receipt(
        user_id=u1.id,
        idempotency_key="rcpt-bad-status-01",
        receipt_type="payment_only",
        reconciliation_status="incomplete",  # invalid for payment_only!
    )
    db.add(bad)
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()


def test_idempotency_retry_and_rollback_leaves_no_orphan(db_session):
    db, u1, _u2, cat = db_session

    # 1. Failing transaction rolls back claim completely (no orphan!)
    c_fail = claim_idempotency_key(
        db,
        user_id=u1.id,
        entry_source="receipt",
        idempotency_key="idem-rollback-001",
        resource_type="receipt",
    )
    assert c_fail.won is True
    db.rollback()
    assert db.query(IdempotencyKey).count() == 0

    # 2. Winning commit stores original resource IDs
    c_win = claim_idempotency_key(
        db,
        user_id=u1.id,
        entry_source="receipt",
        idempotency_key="idem-rollback-001",
        resource_type="receipt",
    )
    assert c_win.won is True
    exp = Expense(
        user_id=u1.id,
        category_id=cat.id,
        amount=Decimal("222.00"),
        description="Idempotent expense",
        classification="essential_need",
        transaction_date=date(2026, 12, 30),
        payment_method="upi",
        entry_source="receipt",
    )
    db.add(exp)
    db.flush()
    finalize_idempotency_claim(db, c_win.record_id, [exp.id])
    db.commit()

    # 3. Retry sees committed winner and returns original IDs without creating new rows
    c_retry = claim_idempotency_key(
        db,
        user_id=u1.id,
        entry_source="receipt",
        idempotency_key="idem-rollback-001",
        resource_type="receipt",
    )
    assert c_retry.won is False
    assert c_retry.existing_resource_ids == [str(exp.id)]
    assert c_retry.existing_status == "completed"


def test_magic_byte_validation_rejects_spoofed_files():
    # Spoofed SVG/HTML pretending to be an image
    with pytest.raises(ReceiptFileValidationError):
        validate_receipt_file(b"<svg onload=alert(1)></svg>")
    with pytest.raises(ReceiptFileValidationError):
        validate_receipt_file(b"")

    valid_pdf = validate_receipt_file(b"%PDF-1.4 sample")
    assert valid_pdf.mime_type == "application/pdf"
    assert valid_pdf.extension == "pdf"
    assert len(valid_pdf.sha256) == 64

    valid_png = validate_receipt_file(b"\x89PNG\r\n\x1a\n" + b"x" * 20)
    assert valid_png.mime_type == "image/png"

    valid_jpg = validate_receipt_file(b"\xff\xd8\xff\xe0" + b"x" * 20)
    assert valid_jpg.mime_type == "image/jpeg"

    valid_webp = validate_receipt_file(b"RIFF\x00\x00\x00\x00WEBP" + b"x" * 10)
    assert valid_webp.mime_type == "image/webp"

    path = build_storage_path(uuid4(), uuid4(), "jpg")
    assert ".." not in path and path.endswith(".jpg")


def test_resilient_storage_deletion_handles_failure_and_404(db_session):
    db, u1, _u2, _cat = db_session
    r = Receipt(
        user_id=u1.id,
        idempotency_key="rcpt-del-test-001",
        receipt_type="payment_only",
        reconciliation_status="not_applicable",
    )
    db.add(r)
    db.flush()
    rf = ReceiptFile(
        user_id=u1.id,
        receipt_id=r.id,
        storage_path=f"{u1.id}/{r.id}/abc.jpg",
        file_sha256="c" * 64,
        mime_type="image/jpeg",
        file_size_bytes=512,
        file_retained=True,
    )
    db.add(rf)
    db.commit()

    # Transient storage failure (500) -> keeps DB row flagged storage_delete_pending=True!
    resp_500 = MagicMock(status_code=500)
    with patch("app.services.receipt_storage.httpx.delete", return_value=resp_500):
        res1 = delete_receipt_resilient(db=db, receipt=r, user_jwt="tok")
    assert res1.receipt_deleted is False
    assert res1.pending_storage_deletes == 1
    db.refresh(rf)
    assert rf.storage_delete_pending is True

    # Retry receives 404 (already deleted) -> counts as success and removes DB row cleanly!
    resp_404 = MagicMock(status_code=404)
    with patch("app.services.receipt_storage.httpx.delete", return_value=resp_404):
        res2 = delete_receipt_resilient(db=db, receipt=r, user_jwt="tok")
    assert res2.receipt_deleted is True
    assert res2.files_deleted == 1
    assert db.query(Receipt).count() == 0
    assert db.query(ReceiptFile).count() == 0
