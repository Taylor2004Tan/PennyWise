from decimal import Decimal
from unittest.mock import MagicMock, patch

import httpx
import pytest

from app.services.gemini_client import (
    GeminiProviderError,
    GeminiRateLimitError,
    call_gemini,
    extract_json_object,
)
from app.services.receipt_accounting import (
    ItemAccountingInput,
    normalize_purchase_quantity,
    reconcile_receipt,
    validate_item_consistency,
)


def _item(
    *,
    unit_price: str | None = None,
    quantity: str | None = None,
    discount: str | None = None,
    tax: str | None = None,
    line_total: str | None = None,
) -> ItemAccountingInput:
    return ItemAccountingInput(
        unit_price=Decimal(unit_price) if unit_price is not None else None,
        quantity=Decimal(quantity) if quantity is not None else None,
        discount_amount=Decimal(discount) if discount is not None else None,
        tax_amount=Decimal(tax) if tax is not None else None,
        line_total=Decimal(line_total) if line_total is not None else None,
    )


def test_item_consistency_requires_explicit_discount():
    r = validate_item_consistency(
        _item(unit_price="100.00", quantity="2", discount=None, line_total="200.00"),
        line_totals_include_tax=True,
    )
    assert r.status == "needs_review"
    assert r.expected_line_total is None

    r2 = validate_item_consistency(
        _item(unit_price="100.00", quantity="2", discount="0.00", line_total="200.00"),
        line_totals_include_tax=True,
    )
    assert r2.status == "consistent"
    assert r2.expected_line_total == Decimal("200.00")


def test_item_consistency_discount_and_tolerance():
    r = validate_item_consistency(
        _item(unit_price="100.00", quantity="2", discount="15.00", line_total="185.04", tax="9.25"),
        line_totals_include_tax=False,
    )
    assert r.status == "consistent"
    assert r.expected_line_total == Decimal("185.00")

    bad = validate_item_consistency(
        _item(unit_price="100.00", quantity="2", discount="15.00", line_total="190.00"),
        line_totals_include_tax=True,
    )
    assert bad.status == "inconsistent"


def test_reconcile_case_1_tax_inclusive():
    items = [
        _item(line_total="120.00", tax="6.00"),
        _item(line_total="80.00", tax="4.00"),
    ]
    res = reconcile_receipt(
        receipt_type="itemized",
        items=items,
        line_totals_include_tax=True,
        grand_total=Decimal("205.00"),
        bill_discount_amount=Decimal("10.00"),
        tax_amount=Decimal("10.00"),
        delivery_fee=Decimal("15.00"),
        round_off=Decimal("0.00"),
    )
    assert res.status == "matched"
    assert res.expected_grand_total == Decimal("205.00")
    assert res.reconciliation_diff == Decimal("0.00")
    assert res.needs_clarification is False


def test_reconcile_case_2_tax_exclusive_complete_item_taxes():
    items = [
        _item(line_total="100.00", tax="5.00"),
        _item(line_total="200.00", tax="10.00"),
    ]
    res = reconcile_receipt(
        receipt_type="itemized",
        items=items,
        line_totals_include_tax=False,
        grand_total=Decimal("315.00"),
        bill_discount_amount=Decimal("0.00"),
        tax_amount=Decimal("15.00"),
        delivery_fee=Decimal("0.00"),
        round_off=Decimal("0.00"),
    )
    assert res.status == "matched"
    assert res.expected_grand_total == Decimal("315.00")


def test_reconcile_case_3_tax_exclusive_receipt_tax_only():
    items = [_item(line_total="100.00", tax=None), _item(line_total="200.00", tax=None)]
    res = reconcile_receipt(
        receipt_type="itemized",
        items=items,
        line_totals_include_tax=False,
        grand_total=Decimal("315.20"),
        bill_discount_amount=Decimal("0.00"),
        tax_amount=Decimal("15.00"),
        delivery_fee=Decimal("0.00"),
        round_off=Decimal("0.20"),
    )
    assert res.status == "matched"
    assert res.expected_grand_total == Decimal("315.20")


def test_reconcile_case_4_partial_tax_incomplete():
    items = [_item(line_total="100.00", tax="5.00"), _item(line_total="200.00", tax=None)]
    res = reconcile_receipt(
        receipt_type="itemized",
        items=items,
        line_totals_include_tax=False,
        grand_total=Decimal("315.00"),
        bill_discount_amount=Decimal("0.00"),
        tax_amount=Decimal("15.00"),
        delivery_fee=Decimal("0.00"),
        round_off=Decimal("0.00"),
    )
    assert res.status == "incomplete"
    assert res.reconciliation_diff is None
    assert res.needs_clarification is True


def test_reconcile_null_adjustment_stays_incomplete():
    items = [_item(line_total="200.00")]
    res = reconcile_receipt(
        receipt_type="itemized",
        items=items,
        line_totals_include_tax=True,
        grand_total=Decimal("200.00"),
        bill_discount_amount=None,
        tax_amount=None,
        delivery_fee=Decimal("0.00"),
        round_off=Decimal("0.00"),
    )
    assert res.status == "incomplete"
    assert res.needs_clarification is True


def test_reconcile_tolerance_and_mismatch():
    items = [_item(line_total="100.00")]
    ok = reconcile_receipt(
        receipt_type="itemized",
        items=items,
        line_totals_include_tax=True,
        grand_total=Decimal("100.50"),
        bill_discount_amount=Decimal("0.00"),
        tax_amount=None,
        delivery_fee=Decimal("0.00"),
        round_off=Decimal("0.00"),
    )
    assert ok.status == "matched"

    bad = reconcile_receipt(
        receipt_type="itemized",
        items=items,
        line_totals_include_tax=True,
        grand_total=Decimal("102.00"),
        bill_discount_amount=Decimal("0.00"),
        tax_amount=None,
        delivery_fee=Decimal("0.00"),
        round_off=Decimal("0.00"),
    )
    assert bad.status == "mismatch"
    assert bad.reconciliation_diff == Decimal("2.00")
    assert bad.needs_clarification is True


def test_payment_only_receipt_skips_reconciliation():
    res = reconcile_receipt(
        receipt_type="payment_only",
        items=[],
        line_totals_include_tax=None,
        grand_total=Decimal("250.00"),
        bill_discount_amount=None,
        tax_amount=None,
        delivery_fee=None,
        round_off=None,
    )
    assert res.status == "not_applicable"
    assert res.reconciliation_diff is None
    assert res.needs_clarification is False


def test_purchase_unit_normalization():
    milk = normalize_purchase_quantity(
        quantity=Decimal("2"),
        quantity_unit="pack",
        package_size=Decimal("500"),
        package_unit="ml",
    )
    assert milk.total_qty == Decimal("1.0000")
    assert milk.unit == "l"

    onions = normalize_purchase_quantity(
        quantity=Decimal("1.5"),
        quantity_unit="kg",
        package_size=None,
        package_unit=None,
    )
    assert onions.total_qty == Decimal("1.5000")
    assert onions.unit == "kg"

    biscuits = normalize_purchase_quantity(
        quantity=Decimal("1"),
        quantity_unit="pack",
        package_size=None,
        package_unit=None,
    )
    assert biscuits.total_qty is None
    assert biscuits.unit is None


def test_gemini_client_extract_json_and_errors():
    assert extract_json_object('```json\n{"ok": true}\n```') == {"ok": True}
    with pytest.raises(GeminiProviderError):
        extract_json_object("invalid")


def test_gemini_client_retries_503_then_succeeds():
    resp_503 = MagicMock(status_code=503)
    resp_200 = MagicMock(status_code=200)
    resp_200.json.return_value = {"candidates": [{"content": {"parts": [{"text": "ok"}]}}]}

    with (
        patch("app.services.gemini_client.require_gemini_config", return_value=("k", "m")),
        patch("app.services.gemini_client.httpx.post", side_effect=[resp_503, resp_200]) as post_mock,
        patch("app.services.gemini_client.time.sleep"),
    ):
        assert call_gemini({"contents": []}, max_retries=1) == "ok"
        assert post_mock.call_count == 2


def test_gemini_client_does_not_retry_429_or_timeout():
    resp_429 = MagicMock(status_code=429)
    with (
        patch("app.services.gemini_client.require_gemini_config", return_value=("k", "m")),
        patch("app.services.gemini_client.httpx.post", return_value=resp_429) as post_mock,
    ):
        with pytest.raises(GeminiRateLimitError):
            call_gemini({"contents": []}, max_retries=2)
        assert post_mock.call_count == 1

    with (
        patch("app.services.gemini_client.require_gemini_config", return_value=("k", "m")),
        patch("app.services.gemini_client.httpx.post", side_effect=httpx.TimeoutException("slow")),
        patch("app.services.gemini_client.time.sleep"),
    ):
        with pytest.raises(GeminiProviderError):
            call_gemini({"contents": []}, max_retries=0)
