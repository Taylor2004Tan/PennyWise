"""
Pure Decimal receipt accounting, reconciliation, and package/purchase unit
normalization engine (Phase 4A, Step 3).

Strict zero-vs-unknown semantics:
- Decimal("0.00") means EXPLICITLY known to be zero.
- None means UNKNOWN or not reliably extracted.
- NEVER coerce None to Decimal("0.00") (zero COALESCE(..., 0) anywhere).
"""

from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from typing import Literal, Sequence

TWO_PLACES = Decimal("0.01")
FOUR_PLACES = Decimal("0.0001")
ITEM_TOLERANCE = Decimal("0.05")
RECEIPT_TOLERANCE = Decimal("0.50")

ReceiptType = Literal["itemized", "payment_only"]
ReconciliationStatus = Literal["matched", "mismatch", "incomplete", "not_applicable"]
ItemConsistencyStatus = Literal["consistent", "inconsistent", "needs_review"]
UnitName = Literal["kg", "g", "l", "ml", "pcs", "pack", "dozen", "box", "other"]
NormalizedUnit = Literal["kg", "l", "pcs"]

WEIGHT_TO_KG = {"kg": Decimal("1"), "g": Decimal("0.001")}
VOLUME_TO_L = {"l": Decimal("1"), "ml": Decimal("0.001")}
COUNT_TO_PCS = {"pcs": Decimal("1"), "dozen": Decimal("12")}


def _q2(val: Decimal) -> Decimal:
    return val.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def _q4(val: Decimal) -> Decimal:
    return val.quantize(FOUR_PLACES, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class ItemAccountingInput:
    unit_price: Decimal | None
    quantity: Decimal | None
    discount_amount: Decimal | None
    tax_amount: Decimal | None
    line_total: Decimal | None


@dataclass(frozen=True)
class ItemConsistencyResult:
    status: ItemConsistencyStatus
    expected_line_total: Decimal | None
    diff: Decimal | None
    reason: str | None = None


@dataclass(frozen=True)
class ReceiptReconciliationResult:
    status: ReconciliationStatus
    expected_grand_total: Decimal | None
    reconciliation_diff: Decimal | None
    needs_clarification: bool
    reason: str | None = None


@dataclass(frozen=True)
class NormalizedQuantity:
    total_qty: Decimal | None
    unit: NormalizedUnit | None


def validate_item_consistency(
    item: ItemAccountingInput,
    line_totals_include_tax: bool | None,
) -> ItemConsistencyResult:
    """
    Validate expected_line_total = (unit_price * quantity) - discount_amount.
    Runs ONLY when unit_price, quantity, discount_amount (incl. explicit 0.00),
    line_total, AND line_totals_include_tax are all non-null.
    """
    missing: list[str] = []
    if item.unit_price is None:
        missing.append("unit_price")
    if item.quantity is None:
        missing.append("quantity")
    if item.discount_amount is None:
        missing.append("discount_amount")
    if item.line_total is None:
        missing.append("line_total")
    if line_totals_include_tax is None:
        missing.append("line_totals_include_tax")

    if missing:
        return ItemConsistencyResult(
            status="needs_review",
            expected_line_total=None,
            diff=None,
            reason=f"Missing required fields: {', '.join(missing)}",
        )

    assert item.unit_price is not None
    assert item.quantity is not None
    assert item.discount_amount is not None
    assert item.line_total is not None

    expected = _q2((item.unit_price * item.quantity) - item.discount_amount)
    diff = _q2(item.line_total - expected)
    if abs(diff) <= ITEM_TOLERANCE:
        return ItemConsistencyResult(
            status="consistent", expected_line_total=expected, diff=diff
        )
    return ItemConsistencyResult(
        status="inconsistent",
        expected_line_total=expected,
        diff=diff,
        reason=f"Item line total differs from expected by ₹{diff}",
    )


def reconcile_receipt(
    *,
    receipt_type: ReceiptType,
    items: Sequence[ItemAccountingInput],
    line_totals_include_tax: bool | None,
    grand_total: Decimal | None,
    bill_discount_amount: Decimal | None,
    tax_amount: Decimal | None,
    delivery_fee: Decimal | None,
    round_off: Decimal | None,
) -> ReceiptReconciliationResult:
    """
    Implement finalized 4-case receipt-level reconciliation with ZERO coercion
    of NULL values to 0.00.
    """
    if receipt_type == "payment_only":
        return ReceiptReconciliationResult(
            status="not_applicable",
            expected_grand_total=None,
            reconciliation_diff=None,
            needs_clarification=(grand_total is None),
            reason="Payment-only receipt has no itemized reconciliation."
            if grand_total is not None
            else "Final paid amount is missing on payment-only receipt.",
        )

    missing: list[str] = []
    if line_totals_include_tax is None:
        missing.append("line_totals_include_tax")
    if grand_total is None:
        missing.append("grand_total")
    if not items:
        missing.append("items")
    elif any(it.line_total is None for it in items):
        missing.append("item.line_total")
    if bill_discount_amount is None:
        missing.append("bill_discount_amount")
    if delivery_fee is None:
        missing.append("delivery_fee")
    if round_off is None:
        missing.append("round_off")

    if missing:
        return ReceiptReconciliationResult(
            status="incomplete",
            expected_grand_total=None,
            reconciliation_diff=None,
            needs_clarification=True,
            reason=f"Incomplete reconciliation data (unknown): {', '.join(missing)}",
        )

    assert grand_total is not None
    assert bill_discount_amount is not None
    assert delivery_fee is not None
    assert round_off is not None

    items_sum = sum((it.line_total for it in items if it.line_total is not None), Decimal("0.00"))

    if line_totals_include_tax is True:
        expected = _q2(items_sum - bill_discount_amount + delivery_fee + round_off)
    else:
        known_taxes = [it.tax_amount for it in items if it.tax_amount is not None]
        if len(known_taxes) == len(items):
            expected = _q2(
                items_sum + sum(known_taxes, Decimal("0.00")) - bill_discount_amount + delivery_fee + round_off
            )
        elif len(known_taxes) == 0:
            if tax_amount is None:
                return ReceiptReconciliationResult(
                    status="incomplete",
                    expected_grand_total=None,
                    reconciliation_diff=None,
                    needs_clarification=True,
                    reason="Tax-exclusive receipt is missing both item-level and receipt-level tax.",
                )
            expected = _q2(items_sum + tax_amount - bill_discount_amount + delivery_fee + round_off)
        else:
            return ReceiptReconciliationResult(
                status="incomplete",
                expected_grand_total=None,
                reconciliation_diff=None,
                needs_clarification=True,
                reason="Partial item-level tax info: cannot reconcile without missing item taxes.",
            )

    diff = _q2(grand_total - expected)
    if abs(diff) <= RECEIPT_TOLERANCE:
        return ReceiptReconciliationResult(
            status="matched",
            expected_grand_total=expected,
            reconciliation_diff=diff,
            needs_clarification=False,
        )
    return ReceiptReconciliationResult(
        status="mismatch",
        expected_grand_total=expected,
        reconciliation_diff=diff,
        needs_clarification=True,
        reason=f"Receipt grand total differs from expected by ₹{diff}.",
    )


def _to_canonical_single(amount: Decimal, unit: str | None) -> tuple[Decimal, NormalizedUnit] | None:
    if not unit:
        return None
    u = unit.strip().lower()
    if u in WEIGHT_TO_KG:
        return amount * WEIGHT_TO_KG[u], "kg"
    if u in VOLUME_TO_L:
        return amount * VOLUME_TO_L[u], "l"
    if u in COUNT_TO_PCS:
        return amount * COUNT_TO_PCS[u], "pcs"
    return None


def normalize_purchase_quantity(
    *,
    quantity: Decimal | None,
    quantity_unit: str | None,
    package_size: Decimal | None,
    package_unit: str | None,
) -> NormalizedQuantity:
    """
    Deterministically convert package + purchase units to canonical unit (kg/l/pcs).
    """
    if quantity is None or quantity <= 0:
        return NormalizedQuantity(None, None)

    q_unit = (quantity_unit or "").strip().lower()
    p_unit = (package_unit or "").strip().lower()

    direct = _to_canonical_single(quantity, q_unit)
    if direct is not None and not (
        q_unit == "pcs"
        and package_size is not None
        and p_unit in {**WEIGHT_TO_KG, **VOLUME_TO_L}
    ):
        return NormalizedQuantity(_q4(direct[0]), direct[1])

    if package_size is not None and package_size > 0 and p_unit:
        per_pack = _to_canonical_single(package_size, p_unit)
        if per_pack is not None and q_unit in {"", "pack", "pcs", "box"}:
            return NormalizedQuantity(_q4(quantity * per_pack[0]), per_pack[1])

    return NormalizedQuantity(None, None)
