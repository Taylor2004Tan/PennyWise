"""
Configurable Receipt OCR & Multimodal Extraction Service (Phase 4A, Step 4).

Design guarantees:
- Reuses shared `gemini_client.py` (configurable via OCR_PROVIDER env var).
- Supports multi-file receipts (multiple photos and/or multi-page PDFs).
- Distinguishes `itemized` vs `payment_only` receipts strictly.
- Preserves explicit Decimal("0.00") separately from unknown None (NULL).
- Never fabricates missing merchant, date, time, tax, discount, or line items.
- Never automatically saves expenses.
"""

import base64
import logging
import re
from dataclasses import dataclass
from datetime import date, datetime, time, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Protocol, Sequence
from uuid import uuid4

from app.core.config import get_settings
from app.core.money import IST, today_ist
from app.models.entities import Category
from app.schemas.receipt import (
    ExtractedReceiptDraft,
    ExtractedReceiptItemDraft,
    ReceiptType,
    UnitName,
)
from app.services.gemini_client import (
    GeminiNotConfiguredError,
    GeminiProviderError,
    call_gemini,
    extract_json_object,
)
from app.services.receipt_accounting import (
    ItemAccountingInput,
    normalize_purchase_quantity,
    reconcile_receipt,
    validate_item_consistency,
)
from app.services.voice_ai import (
    clamp_confidence,
    match_category,
    normalize_classification,
    normalize_payment_method,
)

logger = logging.getLogger("pennywise.receipt.ocr")

VALID_UNITS = {"kg", "g", "l", "ml", "pcs", "pack", "dozen", "box", "other"}
UNIT_ALIASES: dict[str, UnitName] = {
    "kg": "kg", "kgs": "kg", "kilogram": "kg", "kilograms": "kg",
    "g": "g", "gm": "g", "gms": "g", "gram": "g", "grams": "g",
    "l": "l", "ltr": "l", "ltrs": "l", "litre": "l", "liter": "l", "litres": "l", "liters": "l",
    "ml": "ml", "millilitre": "ml", "milliliter": "ml",
    "pc": "pcs", "pcs": "pcs", "piece": "pcs", "pieces": "pcs", "nos": "pcs", "no": "pcs", "unit": "pcs", "ea": "pcs",
    "pack": "pack", "packs": "pack", "pk": "pack", "pks": "pack", "pkt": "pack", "pkts": "pack",
    "packet": "pack", "packets": "pack", "pouch": "pack", "pouches": "pack", "bag": "pack", "bags": "pack",
    "bottle": "pack", "bottles": "pack", "btl": "pack", "tin": "pack", "can": "pack", "jar": "pack",
    "sachet": "pack", "strip": "pack", "strips": "pack",
    "dozen": "dozen", "doz": "dozen", "dz": "dozen",
    "box": "box", "boxes": "box", "carton": "box",
}


class OCRProviderNotConfiguredError(RuntimeError):
    """Raised when OCR_PROVIDER is unsupported or missing credentials."""


@dataclass(frozen=True)
class ReceiptFilePayload:
    data: bytes
    mime_type: str
    page_order: int = 1


class OCRProvider(Protocol):
    name: str

    def extract(
        self,
        files: Sequence[ReceiptFilePayload],
        categories: list[Category],
        reference_date: date,
    ) -> ExtractedReceiptDraft: ...


def parse_optional_decimal(
    raw: Any,
    *,
    allow_zero: bool = True,
    allow_negative: bool = False,
    places: str = "0.01",
) -> Decimal | None:
    """
    Strictly distinguish explicit 0.00 from unknown NULL.
    Returns None for missing/blank/illegible values; NEVER coerces None to 0.00.
    """
    if raw is None or isinstance(raw, bool):
        return None
    s = str(raw).strip()
    if not s or s.lower() in {"null", "none", "n/a", "na", "unknown", "?", "-", "--"}:
        return None
    s = s.replace(",", "").replace("₹", "").replace("Rs.", "").replace("Rs", "").strip()
    if not s:
        return None
    try:
        dec = Decimal(s)
    except (InvalidOperation, ValueError):
        return None
    if not dec.is_finite():
        return None
    if not allow_negative and dec < Decimal("0"):
        return None
    if not allow_zero and dec == Decimal("0"):
        return None
    if abs(dec) > Decimal("99999999.99"):
        return None
    return dec.quantize(Decimal(places), rounding=ROUND_HALF_UP)


def parse_optional_date(raw: Any) -> date | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s or s.lower() in {"null", "none", "unknown"}:
        return None
    try:
        return date.fromisoformat(s)
    except ValueError:
        return None


def parse_optional_time(raw: Any) -> time | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s or s.lower() in {"null", "none", "unknown"}:
        return None
    m = re.match(r"^(\d{1,2}):(\d{2})(?::(\d{2}))?$", s)
    if not m:
        return None
    hh, mm, ss = int(m.group(1)), int(m.group(2)), int(m.group(3) or "0")
    if not (0 <= hh <= 23 and 0 <= mm <= 59 and 0 <= ss <= 59):
        return None
    return time(hh, mm, ss)


def normalize_unit(raw: Any) -> UnitName | None:
    if raw is None:
        return None
    s = str(raw).strip().lower().rstrip(".")
    if not s or s in {"null", "none", "unknown"}:
        return None
    return UNIT_ALIASES.get(s, "other")


def derive_ist_timestamp(r_date: date | None, r_time: time | None) -> datetime | None:
    """Derive UTC TIMESTAMPTZ from Asia/Kolkata ONLY when both date & time exist."""
    if r_date is None or r_time is None:
        return None
    local_dt = datetime.combine(r_date, r_time, tzinfo=IST)
    return local_dt.astimezone(timezone.utc)


def _category_list_prompt(categories: list[Category]) -> str:
    return "\n".join(f"- {c.name}" for c in categories)


def _receipt_response_schema() -> dict[str, Any]:
    return {
        "type": "OBJECT",
        "properties": {
            "receipt_type": {"type": "STRING", "enum": ["itemized", "payment_only"]},
            "merchant_name": {"type": "STRING", "nullable": True},
            "invoice_number": {"type": "STRING", "nullable": True},
            "payment_reference_id": {"type": "STRING", "nullable": True},
            "receipt_date": {"type": "STRING", "nullable": True},
            "receipt_time": {"type": "STRING", "nullable": True},
            "subtotal": {"type": "STRING", "nullable": True},
            "tax_amount": {"type": "STRING", "nullable": True},
            "bill_discount_amount": {"type": "STRING", "nullable": True},
            "delivery_fee": {"type": "STRING", "nullable": True},
            "round_off": {"type": "STRING", "nullable": True},
            "grand_total": {"type": "STRING", "nullable": True},
            "line_totals_include_tax": {"type": "BOOLEAN", "nullable": True},
            "payment_method": {"type": "STRING", "nullable": True},
            "confidence": {"type": "NUMBER", "nullable": True},
            "notes": {"type": "STRING", "nullable": True},
            "low_confidence_fields": {"type": "ARRAY", "items": {"type": "STRING"}},
            "items": {
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "raw_name": {"type": "STRING"},
                        "normalized_name": {"type": "STRING", "nullable": True},
                        "brand": {"type": "STRING", "nullable": True},
                        "variant": {"type": "STRING", "nullable": True},
                        "package_size": {"type": "STRING", "nullable": True},
                        "package_unit": {"type": "STRING", "nullable": True},
                        "quantity": {"type": "STRING", "nullable": True},
                        "quantity_unit": {"type": "STRING", "nullable": True},
                        "unit_price": {"type": "STRING", "nullable": True},
                        "discount_amount": {"type": "STRING", "nullable": True},
                        "tax_amount": {"type": "STRING", "nullable": True},
                        "line_total": {"type": "STRING", "nullable": True},
                        "category": {"type": "STRING", "nullable": True},
                        "spending_type": {"type": "STRING", "nullable": True},
                        "is_grocery": {"type": "BOOLEAN"},
                        "confidence": {"type": "NUMBER", "nullable": True},
                        "low_confidence_fields": {"type": "ARRAY", "items": {"type": "STRING"}},
                    },
                    "required": ["raw_name", "is_grocery"],
                },
            },
        },
        "required": ["receipt_type", "items"],
    }


def sanitize_ocr_payload(
    raw: dict[str, Any],
    *,
    categories: list[Category],
    provider_name: str,
) -> ExtractedReceiptDraft:
    """
    Deterministically validate, normalize, and reconcile untrusted OCR output.
    Enforces:
    - Zero-vs-NULL semantics (never coerces NULL to 0.00).
    - Zero fabricated items on `payment_only` receipts.
    - 4-case receipt-level reconciliation + item-level consistency checks.
    """
    if not isinstance(raw, dict):
        raise GeminiProviderError("OCR provider returned malformed JSON.")

    raw_type = str(raw.get("receipt_type") or "").strip().lower()
    receipt_type: ReceiptType = "payment_only" if raw_type == "payment_only" else "itemized"

    merchant = str(raw.get("merchant_name") or "").strip()[:180] or None
    invoice_no = str(raw.get("invoice_number") or "").strip()[:120] or None
    pay_ref = str(raw.get("payment_reference_id") or "").strip()[:120] or None
    r_date = parse_optional_date(raw.get("receipt_date"))
    r_time = parse_optional_time(raw.get("receipt_time"))
    r_ts = derive_ist_timestamp(r_date, r_time)

    subtotal = parse_optional_decimal(raw.get("subtotal"), allow_zero=True)
    tax_amount = parse_optional_decimal(raw.get("tax_amount"), allow_zero=True)
    bill_discount = parse_optional_decimal(raw.get("bill_discount_amount"), allow_zero=True)
    delivery_fee = parse_optional_decimal(raw.get("delivery_fee"), allow_zero=True)
    round_off = parse_optional_decimal(raw.get("round_off"), allow_zero=True, allow_negative=True)
    grand_total = parse_optional_decimal(raw.get("grand_total"), allow_zero=False)

    tax_basis_raw = raw.get("line_totals_include_tax")
    tax_basis: bool | None = tax_basis_raw if isinstance(tax_basis_raw, bool) else None

    payment_method = normalize_payment_method(raw.get("payment_method"))
    confidence = (
        clamp_confidence(raw.get("confidence"))
        if raw.get("confidence") is not None
        else None
    )

    low_fields = [
        str(f).strip() for f in (raw.get("low_confidence_fields") or []) if str(f).strip()
    ]
    for fname, val in (
        ("merchant_name", merchant),
        ("receipt_date", r_date),
        ("grand_total", grand_total),
    ):
        if val is None and fname not in low_fields:
            low_fields.append(fname)

    draft_items: list[ExtractedReceiptItemDraft] = []
    acc_inputs: list[ItemAccountingInput] = []

    if receipt_type == "itemized":
        for item in (raw.get("items") or []):
            if not isinstance(item, dict):
                continue
            raw_name = str(item.get("raw_name") or "").strip()[:200]
            if not raw_name:
                continue

            pkg_size = parse_optional_decimal(item.get("package_size"), allow_zero=False, places="0.001")
            pkg_unit = normalize_unit(item.get("package_unit"))
            qty = parse_optional_decimal(item.get("quantity"), allow_zero=False, places="0.001")
            qty_unit = normalize_unit(item.get("quantity_unit"))
            norm_q = normalize_purchase_quantity(
                quantity=qty,
                quantity_unit=qty_unit,
                package_size=pkg_size,
                package_unit=pkg_unit,
            )

            u_price = parse_optional_decimal(item.get("unit_price"), allow_zero=True)
            i_disc = parse_optional_decimal(item.get("discount_amount"), allow_zero=True)
            i_tax = parse_optional_decimal(item.get("tax_amount"), allow_zero=True)
            l_total = parse_optional_decimal(item.get("line_total"), allow_zero=True)

            acc_in = ItemAccountingInput(
                unit_price=u_price,
                quantity=qty,
                discount_amount=i_disc,
                tax_amount=i_tax,
                line_total=l_total,
            )
            acc_inputs.append(acc_in)
            cons = validate_item_consistency(acc_in, tax_basis)

            cat_obj = None
            cat_name = None
            cat_uncertain = False
            if item.get("category") and categories:
                cat_obj, cat_uncertain = match_category(item.get("category"), categories)
                cat_name = cat_obj.name

            cls_val = None
            if item.get("spending_type"):
                cls_val, _ = normalize_classification(
                    item.get("spending_type"),
                    fallback=cat_obj.default_classification if cat_obj else None,
                )

            item_low = [
                str(f).strip() for f in (item.get("low_confidence_fields") or []) if str(f).strip()
            ]
            if cat_uncertain and "category" not in item_low:
                item_low.append("category")
            if l_total is None and "line_total" not in item_low:
                item_low.append("line_total")
            if cons.status == "inconsistent" and "line_total" not in item_low:
                item_low.append("line_total")

            item_conf = (
                clamp_confidence(item.get("confidence"))
                if item.get("confidence") is not None
                else None
            )

            draft_items.append(
                ExtractedReceiptItemDraft(
                    temp_id=str(uuid4()),
                    raw_name=raw_name,
                    normalized_name=str(item.get("normalized_name") or "").strip()[:160] or None,
                    brand=str(item.get("brand") or "").strip()[:120] or None,
                    variant=str(item.get("variant") or "").strip()[:120] or None,
                    package_size=pkg_size,
                    package_unit=pkg_unit,
                    quantity=qty,
                    quantity_unit=qty_unit,
                    normalized_total_qty=norm_q.total_qty,
                    normalized_unit=norm_q.unit,
                    unit_price=u_price,
                    discount_amount=i_disc,
                    tax_amount=i_tax,
                    line_total=l_total,
                    category_id=cat_obj.id if cat_obj else None,
                    category=cat_name,
                    classification=cls_val,
                    is_grocery=bool(item.get("is_grocery", False)),
                    confidence=item_conf,
                    consistency_status=cons.status,
                    consistency_reason=cons.reason,
                    needs_clarification=bool(item_low or cons.status != "consistent"),
                    low_confidence_fields=item_low,
                )
            )
    else:
        # Strict safeguard: payment_only receipts must NEVER contain fabricated items
        tax_basis = None
        subtotal = None
        bill_discount = None
        delivery_fee = None
        round_off = None

    recon = reconcile_receipt(
        receipt_type=receipt_type,
        items=acc_inputs,
        line_totals_include_tax=tax_basis,
        grand_total=grand_total,
        bill_discount_amount=bill_discount,
        tax_amount=tax_amount,
        delivery_fee=delivery_fee,
        round_off=round_off,
    )

    needs_clarify = bool(
        recon.needs_clarification
        or grand_total is None
        or r_date is None
        or (confidence is not None and confidence < Decimal("0.70"))
        or any(it.needs_clarification for it in draft_items)
    )

    return ExtractedReceiptDraft(
        receipt_type=receipt_type,
        merchant_name=merchant,
        invoice_number=invoice_no,
        payment_reference_id=pay_ref,
        receipt_date=r_date,
        receipt_time=r_time,
        receipt_timestamp=r_ts,
        currency="INR",
        subtotal=subtotal,
        tax_amount=tax_amount,
        bill_discount_amount=bill_discount,
        delivery_fee=delivery_fee,
        round_off=round_off,
        grand_total=grand_total,
        line_totals_include_tax=tax_basis,
        payment_method=payment_method,
        reconciliation_status=recon.status,
        expected_grand_total=recon.expected_grand_total,
        reconciliation_diff=recon.reconciliation_diff,
        reconciliation_reason=recon.reason,
        ocr_provider=provider_name,
        confidence=confidence,
        needs_clarification=needs_clarify,
        low_confidence_fields=low_fields,
        items=draft_items,
        notes=str(raw.get("notes") or "").strip()[:1000] or None,
    )


class GeminiReceiptOCRProvider:
    name = "gemini"

    def extract(
        self,
        files: Sequence[ReceiptFilePayload],
        categories: list[Category],
        reference_date: date | None = None,
    ) -> ExtractedReceiptDraft:
        if not files:
            raise ValueError("At least one receipt image or PDF is required.")

        ref = reference_date or today_ist()
        ordered = sorted(files, key=lambda f: f.page_order)

        prompt = (
            "You are PennyWise's strict Indian receipt OCR and extraction engine (currency INR, timezone Asia/Kolkata).\n"
            f"Reference date (for context only — NEVER fabricate if missing): {ref.isoformat()}.\n"
            "You may receive multiple pages/photos belonging to ONE single purchase. Combine them into ONE receipt JSON object.\n\n"
            "CRITICAL RULES — ZERO FABRICATION & ZERO-VS-NULL:\n"
            "1. Classify `receipt_type`:\n"
            "   - 'payment_only': UPI screenshots (GPay, PhonePe, Paytm), card slips, bank payment confirmations without item lines. Set `items: []` and bill fields to null.\n"
            "   - 'itemized': bills/invoices showing purchased items.\n"
            "2. NEVER fabricate or guess missing values. If a field is illegible, cut off, or not printed, return `null` and add its name to `low_confidence_fields`.\n"
            "3. Zero-vs-NULL rule for `bill_discount_amount`, `delivery_fee`, `round_off`, `tax_amount`, and item `discount_amount`:\n"
            "   - Return `'0.00'` ONLY when the receipt explicitly prints 0 / 0.00 / FREE / Nil for that line.\n"
            "   - Return `null` if that line is simply absent or illegible.\n"
            "4. `receipt_date` in YYYY-MM-DD, `receipt_time` in 24-hour HH:MM or HH:MM:SS (null if not printed).\n"
            "5. `line_totals_include_tax`: `true` if MRP/item line totals already include GST/tax (common on Indian grocery bills like DMart/Blinkit), "
            "`false` if tax is added after the items subtotal (common on restaurant bills), `null` if unclear.\n"
            "6. For tax-exclusive bills, `item.line_total` must be AFTER item discount and EXCLUDING tax.\n"
            "7. For `payment_method`, extract ONLY if explicitly shown (map GPay/Google Pay/PhonePe/Paytm/BHIM -> 'upi'). Otherwise null.\n"
            "8. Extract `payment_reference_id` (UTR / RRN / UPI Ref No / Transaction ID) when visible.\n"
            "9. For itemized products, distinguish:\n"
            "   - `package_size` + `package_unit` (size of ONE pack, e.g. 500 + 'ml')\n"
            "   - `quantity` + `quantity_unit` (how many packs or loose weight bought, e.g. 2 + 'pack', or 1.5 + 'kg').\n"
            "   Use only these unit values: kg, g, l, ml, pcs, pack, dozen, box, other.\n"
            "10. Choose `item.category` strictly from:\n"
            f"{_category_list_prompt(categories)}\n"
            "11. Output strict JSON matching the schema."
        )

        parts: list[dict[str, Any]] = [{"text": prompt}]
        for f in ordered:
            parts.append(
                {
                    "inline_data": {
                        "mime_type": f.mime_type,
                        "data": base64.b64encode(f.data).decode("ascii"),
                    }
                }
            )

        payload = {
            "contents": [{"parts": parts}],
            "generationConfig": {
                "temperature": 0.0,
                "responseMimeType": "application/json",
                "responseSchema": _receipt_response_schema(),
            },
        }
        try:
            raw_text = call_gemini(
                payload,
                timeout=60.0,
                max_retries=1,
                feature_tag="receipt_ocr",
            )
        except GeminiNotConfiguredError as exc:
            raise OCRProviderNotConfiguredError(str(exc)) from exc

        parsed = extract_json_object(raw_text)
        draft = sanitize_ocr_payload(parsed, categories=categories, provider_name=self.name)
        logger.info(
            "receipt_ocr_done provider=%s type=%s pages=%d items=%d recon=%s clarify=%s",
            self.name,
            draft.receipt_type,
            len(ordered),
            len(draft.items),
            draft.reconciliation_status,
            draft.needs_clarification,
        )
        return draft


def get_ocr_provider() -> OCRProvider:
    provider_name = get_settings().ocr_provider.strip().lower()
    if provider_name == "gemini":
        return GeminiReceiptOCRProvider()
    raise OCRProviderNotConfiguredError(
        f"Unsupported OCR_PROVIDER '{provider_name}'. Supported values: gemini."
    )
