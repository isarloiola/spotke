"""Definicao serverless Modal para execucao sob demanda em GPU (Sprint 3)."""

from __future__ import annotations

import os
from typing import Any

try:
    import modal
except ImportError:  # pragma: no cover - opcional fora do ambiente Modal
    modal = None


if modal is not None:  # pragma: no cover
    image = (
        modal.Image.debian_slim(python_version="3.11")
        .apt_install("ffmpeg", "libsndfile1")
        .pip_install("boto3>=1.35.0", "httpx>=0.28.0", "demucs>=4.0.1", "whisperx>=3.3.0")
    )

    app = modal.App("spotke-audio-pipeline", image=image)

    @app.function(
        gpu="T4",
        timeout=600,
        max_containers=int(os.getenv("AUDIO_PIPELINE_MAX_CONCURRENCY", "4")),
    )
    def process_track_remote(job_payload: dict[str, Any]) -> dict[str, Any]:
        from spotke_pipeline.config import PipelineSettings
        from spotke_pipeline.pipeline import AudioPipelineRunner, TrackProcessingJob

        settings = PipelineSettings.from_env()
        runner = AudioPipelineRunner(settings=settings)
        job = TrackProcessingJob.from_dict(job_payload)
        return runner.process_track_job(job)
