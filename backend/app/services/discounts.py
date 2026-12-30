"""
Phase 4B Discount Accounting & Proportional Bill-Discount Allocation Engine.

Mandatory financial rules (exact Decimal arithmetic — zero floats):
1. Scenario 1 (original + discount): net_paid = original - discount.
2. Scenario 2 (discount only): original = None, net_paid = None (unlinked, NO expense created).
3. Scenario 3 (net_paid + discount): original = net_paid + discount.
4. Scenario 4 (net_paid only): no discount invented.
5. Scenario 5 (multi-item bill discount): proportional allocation with final-item
   rounding adjustment so SUM(allocated_discounts) == bill_discount_amount EXACTLY.
6. Discounts are NOT income and NEVER double-subtracted from expenses.
"""

from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from typing import Sequence

from app.core.money import ZERO, to_decimal

TWO_PLACES = Decimal("0.01")


def _q2(v: Decimal) -> Decimal:
    return v.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class DiscountResolution:
    original_amount: Decimal | None
    discount_amount: Decimal
    discount_percentage: Decimal | None
    net_paid_amount: Decimal | None


@dataclass(frozen=True)
class AllocationInputItem:
    label: str
    eligible_amount: Decimal


@dataclass(frozen=True)
class AllocationResultItem:
    label: str
    original_amount: Decimal
    allocated_discount: Decimal
    net_amount: Decimal


def resolve_discount_amounts(
    *,
    original_amount: Decimal | None = None,
    discount_amount: Decimal | None = None,
    discount_percentage: Decimal | None = None,
    net_paid_amount: Decimal | None = None,
) -> DiscountResolution:
    """
    Resolve all 5 discount accounting scenarios deterministically without
    fabricating unknown amounts.
    """
    orig = to_decimal(original_amount) if original_amount is not None else None
    disc = to_decimal(discount_amount) if discount_amount is not None else None
    pct = to_decimal(discount_percentage) if discount_percentage is not None else None
    net = to_decimal(net_paid_amount) if net_paid_amount is not None else None

    # Derive discount_amount from percentage when original is known
    if disc is None and orig is not None and pct is not None:
        disc = _q2((orig * pct) / Decimal("100"))

    if disc is None or disc <= ZERO:
        raise ValueError("A positive discount_amount (or original_amount + discount_percentage) is required.")

    # Scenario 1: original + discount -> compute net_paid
    if orig is not None and net is None:
        if disc > orig:
            raise ValueError("Discount amount cannot exceed the original purchase amount.")
        net = _q2(orig - disc)
    # Scenario 3: net_paid + discount -> compute original
    elif net is not None and orig is None:
        orig = _q2(net + disc)
    # Scenario 1 & 3 both supplied -> check consistency
    elif orig is not None and net is not None:
        if abs((orig - disc) - net) > Decimal("0.50"):
            raise ValueError(
                f"Inconsistent amounts: original (₹{orig}) - discount (₹{disc}) != net paid (₹{net})."
            )
    # Scenario 2: only discount known -> keep original & net strictly None!

    if pct is None and orig is not None and orig > ZERO:
        pct = _q2((disc / orig) * Decimal("100"))

    return DiscountResolution(
        original_amount=orig,
        discount_amount=disc,
        discount_percentage=pct,
        net_paid_amount=net,
    )


def allocate_bill_discount(
    items: Sequence[AllocationInputItem],
    bill_discount_amount: Decimal,
) -> list[AllocationResultItem]:
    """
    Proportionally allocate a bill-level discount across eligible items using
    exact Decimal math. The final item absorbs any sub-paisa rounding residual
    so SUM(allocated_discount) == bill_discount_amount EXACTLY.
    """
    if not items:
        raise ValueError("At least one eligible item is required to allocate a discount.")

    total_disc = _q2(to_decimal(bill_discount_amount))
    if total_disc <= ZERO:
        raise ValueError("bill_discount_amount must be greater than zero.")

    clean_items = [(it.label, _q2(to_decimal(it.eligible_amount))) for it in items]
    eligible_total = sum((amt for _lbl, amt in clean_items), ZERO)
    if eligible_total <= ZERO:
        raise ValueError("Total eligible item amount must be greater than zero.")
    if total_disc > eligible_total:
        raise ValueError("Bill discount cannot exceed total eligible purchase amount.")

    results: list[AllocationResultItem] = []
    allocated_so_far = ZERO

    for idx, (label, orig_amt) in enumerate(clean_items):
        if idx < len(clean_items) - 1:
            share = _q2((orig_amt / eligible_total) * total_disc)
            allocated_so_far += share
        else:
            # Final item receives exact rounding residual so sum matches bill discount 100%
            share = _q2(total_disc - allocated_so_far)

        if share < ZERO:
            share = ZERO
        results.append(
            AllocationResultItem(
                label=label,
                original_amount=orig_amt,
                allocated_discount=share,
                net_amount=_q2(orig_amt - share),
            )
        )
    return results
