from __future__ import annotations

import json
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from .alignment import ForcedAligner, WhisperXForcedAligner
from .config import PipelineSettings
from .fingerprinting import (
    FingerprintAdapter,
    NullFingerprintAdapter,
    evaluate_fingerprint_result,
)
from .loudness import LoudnessAnalysis, compute_shared_stem_gain_db
from .security import sign_webhook_payload
from .stems import DemucsSeparator, StemSeparator
from .vertical_kit import build_ass_karaoke_script, select_chorus_window


@dataclass(frozen=True)
class VerticalKitJob:
    job_id: str
    track_id: str
    title: str
    artist_display: str
    composer_handle: str
    instrumental_key: str
    lyrics_key: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "VerticalKitJob":
        return cls(
            job_id=str(data["jobId"]),
            track_id=str(data["trackId"]),
            title=str(data["title"]),
            artist_display=str(data["artistDisplay"]),
            composer_handle=str(data.get("composerHandle", "@compositor")),
            instrumental_key=str(data["instrumentalKey"]),
            lyrics_key=str(data["lyricsKey"]),
        )


@dataclass(frozen=True)
class TrackProcessingJob:
    job_id: str
    track_id: str
    raw_audio_key: str
    raw_lyrics_text: str
    has_separate_instrumental: bool = False
    provided_instrumental_key: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "TrackProcessingJob":
        return cls(
            job_id=str(data["jobId"]),
            track_id=str(data["trackId"]),
            raw_audio_key=str(data["rawAudioKey"]),
            raw_lyrics_text=str(data["rawLyricsText"]),
            has_separate_instrumental=bool(data.get("hasSeparateInstrumental", False)),
            provided_instrumental_key=data.get("providedInstrumentalKey"),
        )


class StorageBackend:
    """Interface minima de armazenamento (R2 S3 em producao, diretorio local em testes)."""

    def download_to(self, key: str, dest: Path) -> Path:  # pragma: no cover
        raise NotImplementedError

    def upload_from(self, src: Path, key: str) -> str:  # pragma: no cover
        raise NotImplementedError


class AudioPipelineRunner:
    """Orquestra validacao, fingerprinting, separacao, -14 LUFS, alinhamento e callback HMAC."""

    def __init__(
        self,
        *,
        settings: PipelineSettings,
        storage: StorageBackend | None = None,
        fingerprinter: FingerprintAdapter | None = None,
        separator: StemSeparator | None = None,
        aligner: ForcedAligner | None = None,
        measure_loudness_fn: Callable[[Path, Path], tuple[float, float, int]] | None = None,
        encode_stem_fn: Callable[[Path, Path, float], None] | None = None,
        send_webhook_fn: Callable[[dict[str, Any], dict[str, str]], None] | None = None,
    ) -> None:
        self.settings = settings
        self.storage = storage
        self.fingerprinter = fingerprinter or NullFingerprintAdapter()
        self.separator = separator or DemucsSeparator()
        self.aligner = aligner or WhisperXForcedAligner()
        self.measure_loudness_fn = measure_loudness_fn
        self.encode_stem_fn = encode_stem_fn
        self.send_webhook_fn = send_webhook_fn

    def process_track_job(self, job: TrackProcessingJob) -> dict[str, Any]:
        with tempfile.TemporaryDirectory(prefix="spotke-job-") as tmp:
            work_dir = Path(tmp)
            raw_mix_path = work_dir / "raw_input.wav"
            provided_inst_path: Path | None = None

            if self.storage is not None:
                self.storage.download_to(job.raw_audio_key, raw_mix_path)
                if job.has_separate_instrumental and job.provided_instrumental_key:
                    provided_inst_path = work_dir / "provided_instrumental.wav"
                    self.storage.download_to(job.provided_instrumental_key, provided_inst_path)
            else:
                raw_mix_path.write_bytes(b"RIFF")

            # 1. Audio fingerprinting antifraude
            fp_result = self.fingerprinter.check_audio(raw_mix_path)
            if evaluate_fingerprint_result(fp_result):
                payload = {
                    "jobId": job.job_id,
                    "trackId": job.track_id,
                    "jobType": "stem_and_align",
                    "status": "succeeded",
                    "blockedCopyright": True,
                    "fingerprintProvider": fp_result.provider,
                    "fingerprintMatch": {
                        "confidence": fp_result.confidence,
                        "matchedTitle": fp_result.matched_title,
                        "matchedArtist": fp_result.matched_artist,
                        "isrc": fp_result.isrc,
                    },
                }
                self._dispatch_webhook(payload)
                return payload

            # 2. Separacao de stems (ou bypass)
            stems_dir = work_dir / "stems"
            stems = self.separator.separate(
                raw_mix_path,
                stems_dir,
                provided_instrumental_path=provided_inst_path,
            )

            # 3. Medicao de loudness e normalizacao compartilhada (-14 LUFS / -1.0 dBTP)
            if self.measure_loudness_fn is not None:
                measured_i, measured_tp, duration_ms = self.measure_loudness_fn(
                    stems.instrumental_wav,
                    stems.vocals_wav,
                )
            else:
                measured_i, measured_tp, duration_ms = (-16.5, -3.2, 180_000)

            loudness: LoudnessAnalysis = compute_shared_stem_gain_db(
                measured_i,
                measured_tp,
                target_lufs=self.settings.target_lufs,
                max_true_peak_dbtp=self.settings.target_true_peak_dbtp,
            )

            encoded_dir = work_dir / "encoded"
            encoded_dir.mkdir(parents=True, exist_ok=True)
            inst_m4a = encoded_dir / "instrumental.m4a"
            voc_m4a = encoded_dir / "vocals.m4a"
            lyrics_path = encoded_dir / "lyrics.json"

            if self.encode_stem_fn is not None:
                self.encode_stem_fn(stems.instrumental_wav, inst_m4a, loudness.applied_gain_db)
                self.encode_stem_fn(stems.vocals_wav, voc_m4a, loudness.applied_gain_db)
            else:
                inst_m4a.write_bytes(b"m4a-inst")
                voc_m4a.write_bytes(b"m4a-voc")

            # 4. Alinhamento forcado palavra por palavra em PT-BR
            lyrics_doc = self.aligner.align(
                stems.vocals_wav,
                job.raw_lyrics_text,
                job.track_id,
                duration_ms,
            )
            lyrics_path.write_text(json.dumps(lyrics_doc, ensure_ascii=False), encoding="utf-8")

            instrumental_key = f"tracks/{job.track_id}/instrumental.m4a"
            vocals_key = f"tracks/{job.track_id}/vocals.m4a"
            lyrics_key = f"tracks/{job.track_id}/lyrics.json"

            if self.storage is not None:
                self.storage.upload_from(inst_m4a, instrumental_key)
                self.storage.upload_from(voc_m4a, vocals_key)
                self.storage.upload_from(lyrics_path, lyrics_key)

            payload = {
                "jobId": job.job_id,
                "trackId": job.track_id,
                "jobType": "stem_and_align",
                "status": "succeeded",
                "blockedCopyright": False,
                "fingerprintProvider": fp_result.provider,
                "durationMs": duration_ms,
                "lufsIntegrated": loudness.resulting_lufs,
                "truePeakDbtp": loudness.resulting_true_peak_dbtp,
                "instrumentalKey": instrumental_key,
                "vocalsKey": vocals_key,
                "lyricsKey": lyrics_key,
            }
            self._dispatch_webhook(payload)
            return payload

    def process_vertical_kit_job(
        self,
        job: VerticalKitJob,
        *,
        render_video_fn: Callable[[Path, Path, Path, int, int], None] | None = None,
    ) -> dict[str, Any]:
        with tempfile.TemporaryDirectory(prefix="spotke-kit-") as tmp:
            work_dir = Path(tmp)
            inst_path = work_dir / "instrumental.m4a"
            lyrics_path = work_dir / "lyrics.json"
            ass_path = work_dir / "karaoke.ass"
            output_mp4 = work_dir / "kit_vertical_9x16.mp4"

            if self.storage is not None:
                self.storage.download_to(job.instrumental_key, inst_path)
                self.storage.download_to(job.lyrics_key, lyrics_path)
                lyrics_doc = json.loads(lyrics_path.read_text(encoding="utf-8"))
            else:
                inst_path.write_bytes(b"inst")
                lyrics_doc = {
                    "schemaVersion": 1,
                    "trackId": job.track_id,
                    "durationMs": 30_000,
                    "lines": [],
                }

            clip_start_ms, clip_end_ms = select_chorus_window(lyrics_doc)
            ass_content = build_ass_karaoke_script(
                lyrics_doc,
                title=job.title,
                artist_display=job.artist_display,
                composer_handle=job.composer_handle,
                clip_start_ms=clip_start_ms,
                clip_end_ms=clip_end_ms,
            )
            ass_path.write_text(ass_content, encoding="utf-8")

            if render_video_fn is not None:
                render_video_fn(inst_path, ass_path, output_mp4, clip_start_ms, clip_end_ms)
            else:
                output_mp4.write_bytes(b"ftypmp42-spotke-vertical-kit")

            vertical_key = f"tracks/{job.track_id}/kit_vertical_9x16.mp4"
            if self.storage is not None:
                self.storage.upload_from(output_mp4, vertical_key)

            payload = {
                "jobId": job.job_id,
                "trackId": job.track_id,
                "jobType": "vertical_video",
                "status": "succeeded",
                "blockedCopyright": False,
                "verticalVideoKey": vertical_key,
            }
            self._dispatch_webhook(payload)
            return payload

    def _dispatch_webhook(self, payload: dict[str, Any]) -> None:
        if self.send_webhook_fn is None:
            return
        raw_body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
        ts = str(int(time.time()))
        signature = sign_webhook_payload(raw_body, int(ts), self.settings.webhook_secret)
        self.send_webhook_fn(
            payload,
            {
                "Content-Type": "application/json",
                "x-spotke-timestamp": ts,
                "x-spotke-signature": signature,
            },
        )
