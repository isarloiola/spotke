"""Worker Python de processamento de audio e IA do Spotke."""

from .alignment import align_lyrics_to_words
from .config import PipelineSettings
from .loudness import compute_shared_stem_gain_db
from .pipeline import AudioPipelineRunner, TrackProcessingJob
from .security import sign_webhook_payload, verify_webhook_signature

__all__ = [
    "AudioPipelineRunner",
    "PipelineSettings",
    "TrackProcessingJob",
    "align_lyrics_to_words",
    "compute_shared_stem_gain_db",
    "sign_webhook_payload",
    "verify_webhook_signature",
]
