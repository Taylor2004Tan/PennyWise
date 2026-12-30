from calendar import monthrange
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")
TWO_PLACES = Decimal("0.01")
ZERO = Decimal("0.00")


def to_decimal(value: Decimal | int | str | None, default: Decimal = ZERO) -> Decimal:
    """Safely convert numeric database or input values to 2-decimal INR Decimal."""
    if value is None:
        return default
    if isinstance(value, Decimal):
        return value.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
    try:
        return Decimal(str(value)).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"Invalid monetary value: {value!r}") from exc


def calculate_percentage(part: Decimal, whole: Decimal) -> Decimal:
    """Calculate percentage to 2 decimal places, returning 0.00 when denominator <= 0."""
    if whole <= ZERO:
        return ZERO
    return ((part / whole) * Decimal("100")).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def now_utc() -> datetime:
    """Return timezone-aware UTC timestamp for storage."""
    return datetime.now(timezone.utc)


def today_ist() -> date:
    """Return current calendar date in Asia/Kolkata."""
    return datetime.now(IST).date()


def parse_month_string(month_str: str | None) -> tuple[int, int, date, date]:
    """
    Parse 'YYYY-MM' into (year, month, first_day, last_day).
    Defaults to current month in Asia/Kolkata when omitted.
    """
    if not month_str:
        today = today_ist()
        year, month = today.year, today.month
    else:
        parts = month_str.strip().split("-")
        if len(parts) != 2:
            raise ValueError("Month must be in YYYY-MM format.")
        try:
            year = int(parts[0])
            month = int(parts[1])
        except ValueError as exc:
            raise ValueError("Month must be in YYYY-MM format.") from exc
        if not (1970 <= year <= 2100 and 1 <= month <= 12):
            raise ValueError("Month out of valid range.")

    last_day = monthrange(year, month)[1]
    return year, month, date(year, month, 1), date(year, month, last_day)


def clamp_day_to_month(year: int, month: int, day: int) -> date:
    """Return a valid calendar date clamped to the last day of the given month."""
    last_day = monthrange(year, month)[1]
    return date(year, month, min(max(day, 1), last_day))
