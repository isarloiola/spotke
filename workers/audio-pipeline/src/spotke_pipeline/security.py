from __future__ import annotations

import hashlib
import hmac
import time

DEFAULT_REPLAY_WINDOW_SEC = 300


def sign_webhook_payload(raw_body: str, timestamp_sec: int, secret: str) -> str:
    """Gera assinatura HMAC-SHA256 no formato `sha256=<hex>` sobre `<ts>.<raw_body>`."""
    message = f"{timestamp_sec}.{raw_body}".encode("utf-8")
    digest = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return f"sha256={digest}"


def verify_webhook_signature(
    raw_body: str,
    timestamp_header: str | int | None,
    signature_header: str | None,
    secret: str,
    *,
    now_sec: int | None = None,
    tolerance_sec: int = DEFAULT_REPLAY_WINDOW_SEC,
) -> bool:
    """Valida assinatura HMAC-SHA256 e protege contra replay fora da janela de 300s."""
    if not timestamp_header or not signature_header or not secret:
        return False

    try:
        ts = int(timestamp_header)
    except (TypeError, ValueError):
        return False

    current_ts = int(time.time()) if now_sec is None else now_sec
    if abs(current_ts - ts) > tolerance_sec:
        return False

    expected = sign_webhook_payload(raw_body, ts, secret)
    return hmac.compare_digest(expected, signature_header.strip())
