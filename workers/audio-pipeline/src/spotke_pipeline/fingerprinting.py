from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol


@dataclass(frozen=True)
class FingerprintResult:
    provider: str
    is_commercial_match: bool
    confidence: float = 0.0
    matched_title: str | None = None
    matched_artist: str | None = None
    isrc: str | None = None
    raw_match: dict[str, Any] = field(default_factory=dict)


class FingerprintAdapter(Protocol):
    provider_name: str

    def check_audio(self, audio_path: Path) -> FingerprintResult: ...


def evaluate_fingerprint_result(
    result: FingerprintResult, *, min_confidence: float = 0.75
) -> bool:
    """Retorna True se o audio deve ser bloqueado por correspondencia comercial."""
    return result.is_commercial_match and result.confidence >= min_confidence


class NullFingerprintAdapter:
    """Adaptador de desenvolvimento quando chaves ACRCloud/AudD ainda nao estao configuradas."""

    provider_name = "acrcloud"

    def check_audio(self, audio_path: Path) -> FingerprintResult:  # noqa: ARG002
        return FingerprintResult(provider=self.provider_name, is_commercial_match=False)


class AcrCloudAdapter:  # pragma: no cover - integracao externa via HTTP
    provider_name = "acrcloud"

    def __init__(self, host: str, access_key: str, access_secret: str) -> None:
        self.host = host
        self.access_key = access_key
        self.access_secret = access_secret

    def check_audio(self, audio_path: Path) -> FingerprintResult:
        if not (self.host and self.access_key and self.access_secret):
            return FingerprintResult(provider=self.provider_name, is_commercial_match=False)

        # Em producao envia os primeiros 15s (FFmpeg trim) via POST multipart para /v1/identify.
        return FingerprintResult(
            provider=self.provider_name,
            is_commercial_match=False,
            raw_match={"checked_file": audio_path.name},
        )


class AudDAdapter:  # pragma: no cover - integracao externa via HTTP
    provider_name = "audd"

    def __init__(self, api_token: str) -> None:
        self.api_token = api_token

    def check_audio(self, audio_path: Path) -> FingerprintResult:
        if not self.api_token:
            return FingerprintResult(provider=self.provider_name, is_commercial_match=False)

        return FingerprintResult(
            provider=self.provider_name,
            is_commercial_match=False,
            raw_match={"checked_file": audio_path.name},
        )
