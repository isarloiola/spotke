"""Worker Python de processamento de audio e IA do Spotke."""

from .alignment import align_lyrics_to_words
from .config import PipelineSettings
from .loudness import compute_shared_stem_gain_db
from .pipeline import AudioPipelineRunner, TrackProcessingJob, VerticalKitJob
from .security import sign_webhook_payload, verify_webhook_signature
from .vertical_kit import build_ass_karaoke_script, select_chorus_window

__all__ = [
    "AudioPipelineRunner",
    "PipelineSettings",
    "TrackProcessingJob",
    "VerticalKitJob",
    "align_lyrics_to_words",
    "build_ass_karaoke_script",
    "compute_shared_stem_gain_db",
    "select_chorus_window",
    "sign_webhook_payload",
    "verify_webhook_signature",
]
