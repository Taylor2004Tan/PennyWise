import base64
import json
import logging
import re
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any
from uuid import uuid4

import httpx

from app.core.config import get_settings
from app.core.money import ZERO, to_decimal, today_ist
from app.models.entities import Category
from app.schemas.domain import Classification, PaymentMethod
from app.schemas.voice import (
    ExtractedTransactionDraft,
    VoiceCorrectResponse,
    VoiceExtractResponse,
)

logger = logging.getLogger("pennywise.voice")

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models"

ALLOWED_AUDIO_MIME_TYPES = {
    "audio/webm",
    "audio/mp4",
    "audio/m4a",
    "audio/x-m4a",
    "audio/ogg",
    "audio/wav",
    "audio/wave",
    "audio/x-wav",
    "audio/mpeg",
    "audio/mp3",
    "audio/aac",
}

CATEGORY_SYNONYMS: dict[str, str] = {
    "food": "Food & Dining",
    "dining": "Food & Dining",
    "restaurant": "Food & Dining",
    "cafe": "Food & Dining",
    "lunch": "Food & Dining",
    "dinner": "Food & Dining",
    "breakfast": "Food & Dining",
    "coffee": "Food & Dining",
    "snacks": "Food & Dining",
    "grocery": "Groceries",
    "groceries": "Groceries",
    "vegetables": "Groceries",
    "veggies": "Groceries",
    "milk": "Groceries",
    "transport": "Transportation",
    "transportation": "Transportation",
    "auto": "Transportation",
    "cab": "Transportation",
    "uber": "Transportation",
    "ola": "Transportation",
    "rapido": "Transportation",
    "metro": "Transportation",
    "fuel": "Transportation",
    "petrol": "Transportation",
    "clothes": "Clothing",
    "clothing": "Clothing",
    "apparel": "Clothing",
    "fashion": "Clothing",
    "shopping": "Shopping",
    "amazon": "Shopping",
    "flipkart": "Shopping",
    "shoes": "Clothing",
    "entertainment": "Entertainment",
    "movie": "Entertainment",
    "movies": "Entertainment",
    "games": "Entertainment",
    "bills": "Bills & Utilities",
    "utilities": "Bills & Utilities",
    "electricity": "Bills & Utilities",
    "wifi": "Bills & Utilities",
    "internet": "Bills & Utilities",
    "recharge": "Bills & Utilities",
    "mobile": "Bills & Utilities",
    "education": "Education",
    "course": "Education",
    "books": "Education",
    "fees": "Education",
    "healthcare": "Healthcare",
    "health": "Healthcare",
    "medical": "Healthcare",
    "medicine": "Healthcare",
    "medicines": "Healthcare",
    "doctor": "Healthcare",
    "pharmacy": "Healthcare",
    "personal care": "Personal Care",
    "salon": "Personal Care",
    "haircut": "Personal Care",
    "gym": "Personal Care",
    "skincare": "Personal Care",
    "travel": "Travel",
    "flight": "Travel",
    "hotel": "Travel",
    "trip": "Travel",
    "housing": "Housing & Rent",
    "rent": "Housing & Rent",
    "maintenance": "Housing & Rent",
    "subscription": "Subscriptions",
    "subscriptions": "Subscriptions",
    "netflix": "Subscriptions",
    "spotify": "Subscriptions",
    "misc": "Miscellaneous",
    "miscellaneous": "Miscellaneous",
    "other": "Miscellaneous",
}


class VoiceProviderNotConfiguredError(RuntimeError):
    """Raised when GEMINI_API_KEY is missing or still a placeholder."""


class VoiceRateLimitError(RuntimeError):
    """Raised when upstream AI provider rate-limits the request."""


class VoiceProviderError(RuntimeError):
    """Raised when upstream AI provider fails or returns invalid data."""


def normalize_payment_method(raw: Any) -> PaymentMethod | None:
    """Map spoken/AI payment phrases strictly to supported enum values, else None."""
    if raw is None:
        return None
    val = str(raw).strip().lower()
    if not val or val in {"null", "none", "unknown", "unspecified", "n/a"}:
        return None

    if "credit" in val:
        return "credit_card"
    if "debit" in val:
        return "debit_card"
    if any(k in val for k in ("gpay", "google pay", "phonepe", "phone pe", "paytm", "bhim", "upi")):
        return "upi"
    if re.search(r"\b(cred|qr)\b", val):
        return "upi"
    if any(k in val for k in ("net bank", "netbank", "neft", "rtgs", "imps", "bank transfer")):
        return "net_banking"
    if re.search(r"\b(cash|cod|notes|coins)\b", val):
        return "cash"
    if val == "other":
        return "other"
    return None


def normalize_classification(raw: Any, fallback: str | None = None) -> tuple[Classification, bool]:
    """Normalize AI spending classification; returns (value, was_uncertain)."""
    val = str(raw or "").strip().lower().replace("-", " ").replace("_", " ")
    val = re.sub(r"\s+", " ", val)
    if val in {"essential need", "essential", "need"}:
        return "essential_need", False
    if val in {"non essential need", "nonessential need", "non essential"}:
        return "non_essential_need", False
    if val in {"want", "wants", "discretionary", "luxury"}:
        return "want", False

    fb = (fallback or "non_essential_need").lower()
    if fb in {"essential_need", "non_essential_need", "want"}:
        return fb, True  # type: ignore[return-value]
    return "non_essential_need", True


def parse_safe_amount(raw: Any) -> Decimal | None:
    """Parse monetary value strictly as positive 2-decimal Decimal; never invent one."""
    if raw is None or isinstance(raw, bool):
        return None
    cleaned = str(raw).strip()
    if not cleaned or cleaned.lower() in {"null", "none", "unknown", "?", "n/a"}:
        return None
    cleaned = cleaned.replace(",", "").replace("₹", "").replace("Rs.", "").replace("Rs", "").strip()
    try:
        dec = Decimal(cleaned)
    except (InvalidOperation, ValueError):
        return None
    if not dec.is_finite() or dec <= ZERO:
        return None
    if dec > Decimal("99999999.99"):
        return None
    return dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def parse_safe_date(raw: Any, fallback_date: date) -> tuple[date, bool]:
    """Validate YYYY-MM-DD date string; returns (date, needs_clarification)."""
    if raw is None or str(raw).strip().lower() in {"", "null", "none"}:
        return fallback_date, False
    val = str(raw).strip()
    try:
        parsed = date.fromisoformat(val)
    except ValueError:
        return fallback_date, True
    if not (date(2000, 1, 1) <= parsed <= fallback_date + timedelta(days=366)):
        return fallback_date, True
    return parsed, False


def clamp_confidence(raw: Any, default: Decimal = Decimal("0.75")) -> Decimal:
    try:
        val = Decimal(str(raw))
    except (InvalidOperation, ValueError, TypeError):
        return default
    if not val.is_finite():
        return default
    val = max(Decimal("0.00"), min(Decimal("1.00"), val))
    return val.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def match_category(
    raw_name: Any, categories: list[Category]
) -> tuple[Category, bool]:
    """Map an extracted category string to an accessible DB Category row."""
    by_lower = {c.name.strip().lower(): c for c in categories}
    raw = str(raw_name or "").strip().lower()

    if raw in by_lower:
        return by_lower[raw], False

    if raw in CATEGORY_SYNONYMS:
        mapped = CATEGORY_SYNONYMS[raw].lower()
        if mapped in by_lower:
            return by_lower[mapped], False

    for token, target_name in CATEGORY_SYNONYMS.items():
        if token in raw and target_name.lower() in by_lower:
            return by_lower[target_name.lower()], True

    if "miscellaneous" in by_lower:
        return by_lower["miscellaneous"], True
    return categories[0], True


def sanitize_ai_transactions(
    raw_payload: dict[str, Any],
    categories: list[Category],
    reference_date: date,
) -> tuple[list[ExtractedTransactionDraft], Decimal, Decimal, bool]:
    """Validate and normalize untrusted LLM JSON into safe Pydantic drafts."""
    if not isinstance(raw_payload, dict):
        raise VoiceProviderError("AI returned malformed JSON structure.")

    raw_items = raw_payload.get("transactions")
    if not isinstance(raw_items, list):
        raise VoiceProviderError("AI response is missing a 'transactions' list.")

    drafts: list[ExtractedTransactionDraft] = []
    seen_fingerprints: set[tuple[str, str, str]] = set()

    for item in raw_items:
        if not isinstance(item, dict):
            continue

        description = str(item.get("description") or "").strip()[:160]
        if not description:
            description = "Unspecified expense"

        amount = parse_safe_amount(item.get("amount"))
        category, cat_uncertain = match_category(item.get("category"), categories)
        classification, cls_uncertain = normalize_classification(
            item.get("spending_type") or item.get("classification"),
            fallback=category.default_classification,
        )
        tx_date, date_uncertain = parse_safe_date(item.get("transaction_date"), reference_date)
        payment_method = normalize_payment_method(item.get("payment_method"))
        confidence = clamp_confidence(item.get("confidence"), default=Decimal("0.75"))

        low_fields: list[str] = []
        reasons: list[str] = []

        if amount is None:
            low_fields.append("amount")
            reasons.append("Amount is missing or unclear")
            confidence = min(confidence, Decimal("0.45"))

        if cat_uncertain:
            low_fields.append("category")
            reasons.append("Category needs confirmation")
            confidence = min(confidence, Decimal("0.70"))

        if cls_uncertain:
            low_fields.append("classification")
            reasons.append("Need/Want classification is uncertain")

        if date_uncertain:
            low_fields.append("transaction_date")
            reasons.append("Date was ambiguous")

        if description == "Unspecified expense":
            low_fields.append("description")
            reasons.append("Description is unclear")

        ai_clarify = bool(item.get("needs_clarification", False))
        ai_reason = str(item.get("clarification_reason") or "").strip() or None
        if ai_reason and ai_reason not in reasons:
            reasons.append(ai_reason)

        if confidence < Decimal("0.70") and not reasons:
            reasons.append("Low extraction confidence — please double-check")

        needs_clarification = bool(ai_clarify or amount is None or date_uncertain or reasons)

        # Deduplicate exact LLM hallucinations inside the same response
        fp = (description.lower(), str(amount or "none"), tx_date.isoformat())
        if fp in seen_fingerprints:
            continue
        seen_fingerprints.add(fp)

        subcategory = str(item.get("subcategory") or "").strip()[:80] or None
        notes = str(item.get("notes") or "").strip()[:1000] or None
        temp_id = str(item.get("temp_id") or "").strip() or str(uuid4())

        drafts.append(
            ExtractedTransactionDraft(
                temp_id=temp_id,
                description=description,
                amount=amount,
                currency="INR",
                category_id=category.id,
                category=category.name,
                subcategory=subcategory,
                classification=classification,
                transaction_date=tx_date,
                payment_method=payment_method,
                notes=notes,
                confidence=confidence,
                needs_clarification=needs_clarification,
                clarification_reason="; ".join(reasons) if reasons else None,
                low_confidence_fields=low_fields,
            )
        )

    total_amount = sum(
        (d.amount for d in drafts if d.amount is not None),
        ZERO,
    ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    overall_conf = (
        (
            sum((d.confidence for d in drafts), ZERO) / Decimal(len(drafts))
        ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        if drafts
        else ZERO
    )
    clarification_required = any(d.needs_clarification for d in drafts)
    return drafts, total_amount, overall_conf, clarification_required


def build_summary_message(
    drafts: list[ExtractedTransactionDraft], total_amount: Decimal, clarification_required: bool
) -> str:
    count = len(drafts)
    if count == 0:
        return "No expenses could be identified. Try mentioning what you spent and the amount."
    missing_amounts = sum(1 for d in drafts if d.amount is None)
    noun = "expense" if count == 1 else "expenses"
    base = f"{count} {noun} identified. Total spending: ₹{total_amount:,.2f}."
    if missing_amounts > 0:
        return (
            f"{count} {noun} identified, but {missing_amounts} "
            f"{'is' if missing_amounts == 1 else 'are'} missing an amount. Please clarify before saving."
        )
    if clarification_required:
        return f"{base} Please review highlighted fields before confirming."
    return base


def _require_gemini_key() -> tuple[str, str]:
    settings = get_settings()
    if not settings.is_gemini_configured:
        raise VoiceProviderNotConfiguredError(
            "GEMINI_API_KEY is not configured yet. Add your free Google AI Studio key in backend/.env and restart the backend."
        )
    return settings.gemini_api_key.strip(), settings.gemini_model.strip()


def _extract_json_object(text: str) -> dict[str, Any]:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError as exc:
        raise VoiceProviderError(f"AI returned invalid JSON: {exc}") from exc
    if not isinstance(parsed, dict):
        raise VoiceProviderError("AI returned non-object JSON.")
    return parsed


def _call_gemini(payload: dict[str, Any], timeout: float = 35.0) -> str:
    api_key, model = _require_gemini_key()
    url = f"{GEMINI_BASE_URL}/{model}:generateContent"
    try:
        response = httpx.post(
            url,
            params={"key": api_key},
            json=payload,
            timeout=timeout,
        )
    except httpx.TimeoutException as exc:
        raise VoiceProviderError("AI service timed out. Please try again.") from exc
    except httpx.RequestError as exc:
        raise VoiceProviderError("Unable to connect to the AI service. Check internet access.") from exc

    if response.status_code == 429:
        raise VoiceRateLimitError("AI rate limit reached. Please wait a few seconds and retry.")
    if response.status_code in (401, 403):
        raise VoiceProviderError("AI API key was rejected. Verify GEMINI_API_KEY in backend/.env.")
    if response.status_code >= 400:
        logger.warning("Gemini API error status=%s", response.status_code)
        raise VoiceProviderError(f"AI service returned error {response.status_code}.")

    try:
        data = response.json()
        candidates = data.get("candidates") or []
        parts = candidates[0]["content"]["parts"]
        text = "".join(str(p.get("text", "")) for p in parts).strip()
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise VoiceProviderError("AI service returned an unexpected empty response.") from exc

    if not text:
        raise VoiceProviderError("AI service returned an empty response.")
    return text


def _extraction_response_schema() -> dict[str, Any]:
    return {
        "type": "OBJECT",
        "properties": {
            "transactions": {
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "temp_id": {"type": "STRING"},
                        "description": {"type": "STRING"},
                        "amount": {"type": "STRING", "nullable": True},
                        "currency": {"type": "STRING"},
                        "category": {"type": "STRING"},
                        "subcategory": {"type": "STRING", "nullable": True},
                        "spending_type": {
                            "type": "STRING",
                            "enum": ["Essential Need", "Non-essential Need", "Want"],
                        },
                        "transaction_date": {"type": "STRING"},
                        "payment_method": {"type": "STRING", "nullable": True},
                        "notes": {"type": "STRING", "nullable": True},
                        "confidence": {"type": "NUMBER"},
                        "needs_clarification": {"type": "BOOLEAN"},
                        "clarification_reason": {"type": "STRING", "nullable": True},
                    },
                    "required": [
                        "description",
                        "amount",
                        "category",
                        "spending_type",
                        "transaction_date",
                        "confidence",
                        "needs_clarification",
                    ],
                },
            },
            "summary_message": {"type": "STRING"},
        },
        "required": ["transactions"],
    }


def _category_guide(categories: list[Category]) -> str:
    lines = []
    for c in categories:
        subs = ", ".join(c.subcategories) if c.subcategories else "none"
        lines.append(f"- {c.name} (subcategories: {subs})")
    return "\n".join(lines)


def transcribe_audio_with_gemini(
    audio_bytes: bytes, mime_type: str, language_hint: str = "en-IN"
) -> str:
    """Transcribe short voice expense audio using Gemini Flash multimodal input."""
    clean_mime = mime_type.split(";")[0].strip().lower()
    if clean_mime not in ALLOWED_AUDIO_MIME_TYPES:
        clean_mime = "audio/webm"

    b64 = base64.b64encode(audio_bytes).decode("ascii")
    prompt = (
        "Transcribe the spoken audio accurately for an Indian personal finance expense app. "
        f"Language context: {language_hint} (may include Indian English and Hindi-English / Hinglish). "
        "Write Hindi words in clean Roman script (Hinglish) or English so downstream parsing works cleanly. "
        "Preserve all monetary amounts, rupee mentions, payment methods (GPay, PhonePe, Paytm, UPI, cash, card), "
        "and relative dates (yesterday, today, last Monday, kal, parso). "
        "Output ONLY the transcribed text — no explanations or quotes."
    )
    payload = {
        "contents": [
            {
                "parts": [
                    {"text": prompt},
                    {"inline_data": {"mime_type": clean_mime, "data": b64}},
                ]
            }
        ],
        "generationConfig": {"temperature": 0.1},
    }
    return _call_gemini(payload, timeout=45.0)


def extract_expenses_from_transcript(
    transcript: str,
    categories: list[Category],
    reference_date: date | None = None,
) -> VoiceExtractResponse:
    """Extract multiple structured, validated expenses from natural-language speech text."""
    ref = reference_date or today_ist()
    weekday = ref.strftime("%A")

    system_prompt = (
        "You are PennyWise's financial expense extraction engine for India (currency: INR, timezone: Asia/Kolkata).\n"
        f"TODAY'S REFERENCE DATE: {ref.isoformat()} ({weekday}).\n"
        "Convert natural language (Indian English or Hinglish) into separate expense JSON objects.\n\n"
        "RULES:\n"
        "1. Extract EVERY distinct expense as its own transaction object.\n"
        "2. Understand amounts in digits, Indian grouping (1,500), English words ('five hundred'), "
        "and Hinglish ('paanch sau'=500, 'dedh sau'=150, 'dhai sau'=250, 'ek hazaar'=1000, 'saade teen sau'=350).\n"
        "3. Format amount as a 2-decimal string like '250.00'. If an amount is MISSING or ambiguous, "
        "set amount to null and needs_clarification=true. NEVER invent an amount.\n"
        "4. Choose category strictly from this exact list:\n"
        f"{_category_guide(categories)}\n"
        "5. Classify spending_type based on context, NOT just category:\n"
        "   - 'Essential Need': basic groceries, rent, utilities, medicines, necessary commute/auto, core meals.\n"
        "   - 'Non-essential Need': convenience purchases, optional services, haircuts, upgrades, non-essential subscriptions.\n"
        "   - 'Want': impulse shopping, luxury/extra clothing, entertainment, cafes, unplanned delivery, gourmet snacks.\n"
        "   When uncertain, lower confidence (<0.70) and set needs_clarification=true.\n"
        "6. Resolve dates relative to TODAY ({today}): 'today'/'aaj'={today}, 'yesterday'/'kal'={yesterday}, "
        "'day before yesterday'/'parso'={day_before}, weekday names ('last Monday')=most recent past occurrence. "
        "If no date is mentioned, use {today}.\n"
        "7. Extract payment_method ONLY if explicitly stated. Map GPay/Google Pay/PhonePe/Paytm/BHIM -> 'upi'. "
        "Otherwise set payment_method to null. NEVER guess a payment method.\n"
        "8. Output strict JSON matching the schema."
    ).format(
        today=ref.isoformat(),
        yesterday=(ref - timedelta(days=1)).isoformat(),
        day_before=(ref - timedelta(days=2)).isoformat(),
    )

    payload = {
        "contents": [{"parts": [{"text": f"{system_prompt}\n\nTRANSCRIPT:\n{transcript}"}]}],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json",
            "responseSchema": _extraction_response_schema(),
        },
    }
    raw_text = _call_gemini(payload)
    parsed = _extract_json_object(raw_text)
    drafts, total_amount, overall_conf, clarification_required = sanitize_ai_transactions(
        parsed, categories, ref
    )
    summary = build_summary_message(drafts, total_amount, clarification_required)

    return VoiceExtractResponse(
        transcript=transcript,
        transactions=drafts,
        total_amount=total_amount,
        overall_confidence=overall_conf,
        clarification_required=clarification_required,
        summary_message=summary,
        reference_date=ref,
        provider="gemini",
    )


def apply_voice_correction(
    instruction: str,
    pending_transactions: list[ExtractedTransactionDraft],
    categories: list[Category],
    reference_date: date | None = None,
) -> VoiceCorrectResponse:
    """Apply a natural-language edit ONLY to pending (unsaved) review transactions."""
    ref = reference_date or today_ist()
    pending_json = json.dumps(
        [
            {
                "temp_id": t.temp_id,
                "description": t.description,
                "amount": str(t.amount) if t.amount is not None else None,
                "category": t.category,
                "subcategory": t.subcategory,
                "spending_type": (
                    "Essential Need"
                    if t.classification == "essential_need"
                    else "Non-essential Need"
                    if t.classification == "non_essential_need"
                    else "Want"
                ),
                "transaction_date": t.transaction_date.isoformat(),
                "payment_method": t.payment_method,
                "notes": t.notes,
                "confidence": float(t.confidence),
                "needs_clarification": t.needs_clarification,
            }
            for t in pending_transactions
        ],
        ensure_ascii=False,
    )

    prompt = (
        "You are updating a PENDING list of unsaved expense drafts based on the user's correction instruction.\n"
        f"TODAY'S REFERENCE DATE (Asia/Kolkata): {ref.isoformat()} ({ref.strftime('%A')}).\n"
        f"ALLOWED CATEGORIES:\n{_category_guide(categories)}\n\n"
        "RULES:\n"
        "- Preserve temp_id for existing items that are kept or modified.\n"
        "- Only modify what the user asked to change (amount, description, category, spending_type, date, payment_method, delete item, or add item).\n"
        "- Map GPay/PhonePe/Paytm -> 'upi'. Never invent fields not requested.\n"
        "- Return the FULL updated list of pending transactions as strict JSON.\n\n"
        f"CURRENT PENDING TRANSACTIONS:\n{pending_json}\n\n"
        f"USER CORRECTION INSTRUCTION:\n{instruction}"
    )

    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json",
            "responseSchema": _extraction_response_schema(),
        },
    }
    raw_text = _call_gemini(payload)
    parsed = _extract_json_object(raw_text)
    drafts, total_amount, overall_conf, clarification_required = sanitize_ai_transactions(
        parsed, categories, ref
    )
    summary = str(parsed.get("summary_message") or "").strip() or build_summary_message(
        drafts, total_amount, clarification_required
    )

    return VoiceCorrectResponse(
        instruction=instruction,
        transactions=drafts,
        total_amount=total_amount,
        overall_confidence=overall_conf,
        clarification_required=clarification_required,
        summary_message=summary,
    )
