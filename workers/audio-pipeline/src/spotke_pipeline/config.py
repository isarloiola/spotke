from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class PipelineSettings:
    """Configuracoes do worker lidas exclusivamente de variaveis de ambiente."""

    r2_account_id: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""
    r2_bucket_raw: str = "spotke-raw-uploads"
    r2_bucket_media: str = "spotke-media"
    webhook_url: str = "http://localhost:3000/api/v1/webhooks/audio-pipeline"
    webhook_secret: str = "change-me-hmac-secret-32-chars"
    max_concurrency: int = 4
    fingerprint_provider: str = "acrcloud"
    acrcloud_host: str = ""
    acrcloud_access_key: str = ""
    acrcloud_access_secret: str = ""
    audd_api_token: str = ""
    target_lufs: float = -14.0
    target_true_peak_dbtp: float = -1.0

    @classmethod
    def from_env(cls) -> "PipelineSettings":
        return cls(
            r2_account_id=os.getenv("R2_ACCOUNT_ID", ""),
            r2_access_key_id=os.getenv("R2_ACCESS_KEY_ID", ""),
            r2_secret_access_key=os.getenv("R2_SECRET_ACCESS_KEY", ""),
            r2_bucket_raw=os.getenv("R2_BUCKET_RAW", "spotke-raw-uploads"),
            r2_bucket_media=os.getenv("R2_BUCKET_MEDIA", "spotke-media"),
            webhook_url=os.getenv(
                "AUDIO_PIPELINE_CALLBACK_URL",
                "http://localhost:3000/api/v1/webhooks/audio-pipeline",
            ),
            webhook_secret=os.getenv(
                "AUDIO_PIPELINE_WEBHOOK_SECRET",
                "change-me-hmac-secret-32-chars",
            ),
            max_concurrency=max(1, int(os.getenv("AUDIO_PIPELINE_MAX_CONCURRENCY", "4"))),
            fingerprint_provider=os.getenv("FINGERPRINT_PROVIDER", "acrcloud"),
            acrcloud_host=os.getenv("ACRCLOUD_HOST", ""),
            acrcloud_access_key=os.getenv("ACRCLOUD_ACCESS_KEY", ""),
            acrcloud_access_secret=os.getenv("ACRCLOUD_ACCESS_SECRET", ""),
            audd_api_token=os.getenv("AUDD_API_TOKEN", ""),
        )
