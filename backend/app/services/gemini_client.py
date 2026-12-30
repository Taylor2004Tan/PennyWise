import json
import logging
import re
import time
from typing import Any

import httpx

from app.core.config import get_settings

logger = logging.getLogger("pennywise.gemini")

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models"
RETRYABLE_STATUS_CODES = {502, 503, 504}


class GeminiNotConfiguredError(RuntimeError):
    """Raised when GEMINI_API_KEY is missing or still a placeholder."""


class GeminiRateLimitError(RuntimeError):
    """Raised when Gemini returns HTTP 429."""


class GeminiProviderError(RuntimeError):
    """Raised when Gemini fails, times out, or returns malformed data."""


def require_gemini_config() -> tuple[str, str]:
    settings = get_settings()
    if not settings.is_gemini_configured:
        raise GeminiNotConfiguredError(
            "GEMINI_API_KEY is not configured yet. Add your Google AI Studio key in backend/.env and restart the backend."
        )
    return settings.gemini_api_key.strip(), settings.gemini_model.strip()


def extract_json_object(text: str) -> dict[str, Any]:
    """Parse a strict JSON object from model output, stripping optional code fences."""
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError as exc:
        raise GeminiProviderError(f"AI returned invalid JSON: {exc}") from exc
    if not isinstance(parsed, dict):
        raise GeminiProviderError("AI returned non-object JSON.")
    return parsed


def call_gemini(
    payload: dict[str, Any],
    *,
    timeout: float = 35.0,
    max_retries: int = 1,
    feature_tag: str = "generic",
) -> str:
    """
    Centralized Gemini REST call with timeout, safe transient retries, and
    secret-free structured logging. Never logs API keys, raw files, or PII.
    """
    api_key, model = require_gemini_config()
    url = f"{GEMINI_BASE_URL}/{model}:generateContent"

    attempts = max(0, max_retries) + 1
    last_error: Exception | None = None

    for attempt in range(1, attempts + 1):
        started = time.monotonic()
        try:
            response = httpx.post(
                url,
                params={"key": api_key},
                json=payload,
                timeout=timeout,
            )
        except httpx.TimeoutException as exc:
            last_error = GeminiProviderError("AI service timed out. Please try again.")
            logger.warning(
                "gemini_timeout feature=%s model=%s attempt=%d/%d duration_ms=%d",
                feature_tag,
                model,
                attempt,
                attempts,
                int((time.monotonic() - started) * 1000),
            )
            if attempt < attempts:
                time.sleep(0.5 * attempt)
                continue
            raise last_error from exc
        except httpx.RequestError as exc:
            raise GeminiProviderError(
                "Unable to connect to the AI service. Check internet access."
            ) from exc

        elapsed_ms = int((time.monotonic() - started) * 1000)

        if response.status_code in RETRYABLE_STATUS_CODES and attempt < attempts:
            logger.warning(
                "gemini_transient_error feature=%s model=%s status=%d attempt=%d/%d duration_ms=%d",
                feature_tag,
                model,
                response.status_code,
                attempt,
                attempts,
                elapsed_ms,
            )
            time.sleep(0.6 * attempt)
            continue

        if response.status_code == 429:
            logger.warning("gemini_rate_limited feature=%s model=%s", feature_tag, model)
            raise GeminiRateLimitError(
                "AI rate limit reached. Please wait a few seconds and retry."
            )
        if response.status_code in (401, 403):
            logger.warning(
                "gemini_auth_error feature=%s model=%s status=%d",
                feature_tag,
                model,
                response.status_code,
            )
            raise GeminiProviderError(
                "AI API key was rejected. Verify GEMINI_API_KEY in backend/.env."
            )
        if response.status_code >= 400:
            logger.warning(
                "gemini_http_error feature=%s model=%s status=%d duration_ms=%d",
                feature_tag,
                model,
                response.status_code,
                elapsed_ms,
            )
            raise GeminiProviderError(f"AI service returned error {response.status_code}.")

        try:
            data = response.json()
            candidates = data.get("candidates") or []
            parts = candidates[0]["content"]["parts"]
            text = "".join(str(p.get("text", "")) for p in parts).strip()
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            raise GeminiProviderError("AI service returned an unexpected empty response.") from exc

        if not text:
            raise GeminiProviderError("AI service returned an empty response.")

        logger.info(
            "gemini_ok feature=%s model=%s attempt=%d duration_ms=%d",
            feature_tag,
            model,
            attempt,
            elapsed_ms,
        )
        return text

    raise last_error or GeminiProviderError("AI service failed unexpectedly.")
