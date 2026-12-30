"""
Shared cross-channel advisory duplicate detection service.

Works across manual, voice, receipt, and future import entries.
NEVER silently merges or discards a transaction — always returns candidates
so the user chooses Link to Existing / Save Separate / Cancel.
"""

import hashlib
import re
from datetime import date, timedelta
from decimal import Decimal
from typing import Sequence
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.money import to_decimal
from app.models.entities import Expense, Receipt, ReceiptFile
from app.schemas.receipt import DuplicateExpenseCandidate, DuplicateReceiptFileMatch

AMOUNT_TOLERANCE = Decimal("0.50")


def _normalize_text(value: str | None) -> str:
    if not value:
        return ""
    cleaned = re.sub(r"[^a-z0-9\s]", " ", value.lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def compute_content_fingerprint(
    *,
    transaction_date: date,
    amount: Decimal,
    description: str,
) -> str:
    """
    Deterministic candidate-matching key (NOT proof of duplication).
    Shared across manual, voice, receipt, and import entry flows.
    """
    norm_amt = f"{to_decimal(amount):.2f}"
    norm_desc = _normalize_text(description)
    raw = f"{transaction_date.isoformat()}|{norm_amt}|{norm_desc}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def find_duplicate_receipt_files(
    db: Session,
    *,
    user_id: UUID,
    sha256_list: Sequence[str],
) -> list[DuplicateReceiptFileMatch]:
    clean = [h.strip().lower() for h in sha256_list if h and len(h.strip()) == 64]
    if not clean:
        return []

    rows = db.execute(
        select(ReceiptFile, Receipt)
        .join(Receipt, (Receipt.id == ReceiptFile.receipt_id) & (Receipt.user_id == ReceiptFile.user_id))
        .where(
            ReceiptFile.user_id == user_id,
            ReceiptFile.file_sha256.in_(clean),
        )
    ).all()

    return [
        DuplicateReceiptFileMatch(
            receipt_id=receipt.id,
            file_id=rfile.id,
            file_sha256=rfile.file_sha256,
            merchant_name=receipt.merchant_name,
            receipt_date=receipt.receipt_date,
            grand_total=to_decimal(receipt.grand_total) if receipt.grand_total is not None else None,
        )
        for rfile, receipt in rows
    ]


def find_duplicate_receipt_refs(
    db: Session,
    *,
    user_id: UUID,
    merchant_name: str | None = None,
    invoice_number: str | None = None,
    payment_reference_id: str | None = None,
) -> list[Receipt]:
    conds = []
    if payment_reference_id and payment_reference_id.strip():
        conds.append(func.lower(Receipt.payment_reference_id) == payment_reference_id.strip().lower())
    if merchant_name and invoice_number and merchant_name.strip() and invoice_number.strip():
        conds.append(
            (func.lower(Receipt.merchant_name) == merchant_name.strip().lower())
            & (func.lower(Receipt.invoice_number) == invoice_number.strip().lower())
        )
    if not conds:
        return []

    return list(
        db.scalars(
            select(Receipt).where(Receipt.user_id == user_id, or_(*conds))
        ).all()
    )


def find_duplicate_expense_candidates(
    db: Session,
    *,
    user_id: UUID,
    amount: Decimal | None,
    transaction_date: date | None,
    description: str | None = None,
    payment_reference_id: str | None = None,
) -> list[DuplicateExpenseCandidate]:
    """
    Search existing expenses (INCLUDING legacy Phase 1-2 rows where
    content_fingerprint IS NULL) for possible duplicates.
    """
    candidates_by_id: dict[UUID, DuplicateExpenseCandidate] = {}

    # 1. Strong match: exact payment reference ID (UTR / RRN / auth code)
    if payment_reference_id and payment_reference_id.strip():
        ref_rows = db.scalars(
            select(Expense).where(
                Expense.user_id == user_id,
                func.lower(Expense.payment_reference_id) == payment_reference_id.strip().lower(),
            )
        ).all()
        for e in ref_rows:
            candidates_by_id[e.id] = DuplicateExpenseCandidate(
                expense_id=e.id,
                description=e.description,
                amount=to_decimal(e.amount),
                transaction_date=e.transaction_date,
                payment_method=e.payment_method,  # type: ignore[arg-type]
                entry_source=e.entry_source,  # type: ignore[arg-type]
                match_strength="strong",
                match_reason="Same payment reference ID (UTR/RRN)",
            )

    # 2. Fingerprint exact match (when both date, amount, and description exist)
    if amount is not None and transaction_date is not None and description and description.strip():
        fp = compute_content_fingerprint(
            transaction_date=transaction_date,
            amount=amount,
            description=description,
        )
        fp_rows = db.scalars(
            select(Expense).where(
                Expense.user_id == user_id,
                Expense.content_fingerprint == fp,
            )
        ).all()
        for e in fp_rows:
            if e.id not in candidates_by_id:
                candidates_by_id[e.id] = DuplicateExpenseCandidate(
                    expense_id=e.id,
                    description=e.description,
                    amount=to_decimal(e.amount),
                    transaction_date=e.transaction_date,
                    payment_method=e.payment_method,  # type: ignore[arg-type]
                    entry_source=e.entry_source,  # type: ignore[arg-type]
                    match_strength="strong",
                    match_reason="Matches existing expense date, amount, and description",
                )

    # 3. Fallback scan for ALL expenses (including legacy rows with content_fingerprint IS NULL):
    #    same user, amount within ±₹0.50, transaction_date within ±1 day
    if amount is not None and transaction_date is not None:
        amt = to_decimal(amount)
        low_amt = amt - AMOUNT_TOLERANCE
        high_amt = amt + AMOUNT_TOLERANCE
        start_d = transaction_date - timedelta(days=1)
        end_d = transaction_date + timedelta(days=1)

        fallback_rows = db.scalars(
            select(Expense).where(
                Expense.user_id == user_id,
                Expense.amount >= low_amt,
                Expense.amount <= high_amt,
                Expense.transaction_date >= start_d,
                Expense.transaction_date <= end_d,
            )
        ).all()
        for e in fallback_rows:
            if e.id in candidates_by_id:
                continue
            reason = (
                "Same amount & date"
                if e.transaction_date == transaction_date and to_decimal(e.amount) == amt
                else "Similar amount (±₹0.50) within ±1 day"
            )
            candidates_by_id[e.id] = DuplicateExpenseCandidate(
                expense_id=e.id,
                description=e.description,
                amount=to_decimal(e.amount),
                transaction_date=e.transaction_date,
                payment_method=e.payment_method,  # type: ignore[arg-type]
                entry_source=e.entry_source,  # type: ignore[arg-type]
                match_strength="possible",
                match_reason=reason,
            )

    return sorted(
        candidates_by_id.values(),
        key=lambda c: (0 if c.match_strength == "strong" else 1, c.transaction_date),
    )
