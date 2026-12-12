from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from spotke_pipeline.alignment import align_lyrics_to_words
from spotke_pipeline.config import PipelineSettings
from spotke_pipeline.fingerprinting import FingerprintResult
from spotke_pipeline.loudness import (
    build_apply_gain_and_encode_cmd,
    build_loudnorm_measure_cmd,
    compute_shared_stem_gain_db,
)
from spotke_pipeline.pipeline import (
    AudioPipelineRunner,
    StorageBackend,
    TrackProcessingJob,
    VerticalKitJob,
)
from spotke_pipeline.security import sign_webhook_payload, verify_webhook_signature
from spotke_pipeline.stems import SeparatedStems
from spotke_pipeline.vertical_kit import (
    build_ass_karaoke_script,
    build_vertical_video_ffmpeg_cmd,
    select_chorus_window,
)


class FakeStorage(StorageBackend):
    def __init__(self) -> None:
        self.files: dict[str, bytes] = {
            "raw/track-1.wav": b"RIFF-raw",
            "raw/track-1-inst.wav": b"RIFF-inst",
        }

    def download_to(self, key: str, dest: Path) -> Path:
        dest.write_bytes(self.files[key])
        return dest

    def upload_from(self, src: Path, key: str) -> str:
        self.files[key] = src.read_bytes()
        return key


class FakeSeparator:
    def __init__(self) -> None:
        self.last_used_bypass = False

    def separate(
        self,
        raw_mix_path: Path,  # noqa: ARG002
        output_dir: Path,
        *,
        provided_instrumental_path: Path | None = None,
    ) -> SeparatedStems:
        output_dir.mkdir(parents=True, exist_ok=True)
        inst = output_dir / "instrumental.wav"
        voc = output_dir / "vocals.wav"
        inst.write_bytes(b"inst")
        voc.write_bytes(b"voc")
        self.last_used_bypass = provided_instrumental_path is not None
        return SeparatedStems(
            instrumental_wav=inst,
            vocals_wav=voc,
            used_bypass=self.last_used_bypass,
        )


class FakeCommercialFingerprinter:
    provider_name = "acrcloud"

    def check_audio(self, audio_path: Path) -> FingerprintResult:  # noqa: ARG002
        return FingerprintResult(
            provider="acrcloud",
            is_commercial_match=True,
            confidence=0.95,
            matched_title="Hit Comercial Protegido",
            matched_artist="Artista Famoso",
            isrc="BRABC2600001",
        )


class AudioPipelineTests(unittest.TestCase):
    def test_hmac_signature_and_anti_replay(self) -> None:
        secret = "super-secret-32-chars-spotke-key"
        body = '{"jobId":"1"}'
        sig = sign_webhook_payload(body, 1_700_000_000, secret)

        self.assertTrue(
            verify_webhook_signature(
                body, "1700000000", sig, secret, now_sec=1_700_000_120
            )
        )
        # Replay fora da janela de 300s deve ser recusado
        self.assertFalse(
            verify_webhook_signature(
                body, "1700000000", sig, secret, now_sec=1_700_000_500
            )
        )
        # Assinatura adulterada deve ser recusada
        self.assertFalse(
            verify_webhook_signature(
                body, "1700000000", sig + "0", secret, now_sec=1_700_000_010
            )
        )

    def test_shared_stem_gain_preserves_balance_and_true_peak(self) -> None:
        # Mix a -18 LUFS com pico em -6 dBTP pode subir +4.0 dB exatamente para -14 LUFS
        normal = compute_shared_stem_gain_db(-18.0, -6.0)
        self.assertAlmostEqual(normal.applied_gain_db, 4.0)
        self.assertAlmostEqual(normal.resulting_lufs, -14.0)
        self.assertLessEqual(normal.resulting_true_peak_dbtp, -1.0)

        # Mix com pico alto (-2.0 dBTP) limita ganho a +1.0 dB para nao clipar acima de -1.0 dBTP
        limited = compute_shared_stem_gain_db(-18.0, -2.0)
        self.assertAlmostEqual(limited.applied_gain_db, 1.0)
        self.assertAlmostEqual(limited.resulting_true_peak_dbtp, -1.0)

        measure_cmd = build_loudnorm_measure_cmd(Path("in.wav"))
        self.assertIn("loudnorm=I=-14.0:TP=-1.0:LRA=11:print_format=json", measure_cmd)

        encode_cmd = build_apply_gain_and_encode_cmd(Path("in.wav"), Path("out.m4a"), 2.5)
        self.assertIn("volume=2.500dB,alimiter=limit=-1.0dB", encode_cmd)

    def test_alignment_generates_valid_lyrics_v1_structure(self) -> None:
        lyrics = align_lyrics_to_words(
            "Primeira linha do boteco\nSegunda linha do refrao",
            track_id="11111111-1111-4111-8111-111111111101",
            duration_ms=20_000,
        )
        self.assertEqual(lyrics["schemaVersion"], 1)
        self.assertEqual(lyrics["language"], "pt-BR")
        self.assertEqual(len(lyrics["lines"]), 2)
        for idx, line in enumerate(lyrics["lines"]):
            self.assertEqual(line["index"], idx)
            self.assertLessEqual(line["endMs"], 20_000)
            prev_t0 = -1
            for word in line["words"]:
                self.assertGreaterEqual(word["t0"], line["startMs"])
                self.assertLessEqual(word["t1"], line["endMs"])
                self.assertGreaterEqual(word["t0"], prev_t0)
                prev_t0 = word["t0"]

    def test_runner_full_success_and_bypass_and_webhook_signature(self) -> None:
        settings = PipelineSettings(webhook_secret="segredo-teste")
        storage = FakeStorage()
        separator = FakeSeparator()
        webhooks_sent: list[tuple[dict, dict]] = []

        runner = AudioPipelineRunner(
            settings=settings,
            storage=storage,
            separator=separator,
            measure_loudness_fn=lambda _i, _v: (-17.5, -5.0, 120_000),
            encode_stem_fn=lambda _s, out, gain: out.write_bytes(f"aac:{gain}".encode()),
            send_webhook_fn=lambda p, h: webhooks_sent.append((p, h)),
        )

        result = runner.process_track_job(
            TrackProcessingJob(
                job_id="job-1",
                track_id="track-1",
                raw_audio_key="raw/track-1.wav",
                raw_lyrics_text="Linha um aqui\nLinha dois agora",
                has_separate_instrumental=True,
                provided_instrumental_key="raw/track-1-inst.wav",
            )
        )

        self.assertTrue(separator.last_used_bypass)
        self.assertFalse(result["blockedCopyright"])
        self.assertAlmostEqual(result["lufsIntegrated"], -14.0)
        self.assertIn("tracks/track-1/lyrics.json", storage.files)
        self.assertEqual(len(webhooks_sent), 1)

        sent_payload, sent_headers = webhooks_sent[0]
        raw_body = json.dumps(sent_payload, separators=(",", ":"), ensure_ascii=False)
        self.assertTrue(
            verify_webhook_signature(
                raw_body,
                sent_headers["x-spotke-timestamp"],
                sent_headers["x-spotke-signature"],
                "segredo-teste",
            )
        )

    def test_runner_blocks_commercial_copyright_match(self) -> None:
        settings = PipelineSettings(webhook_secret="segredo-teste")
        storage = FakeStorage()
        runner = AudioPipelineRunner(
            settings=settings,
            storage=storage,
            fingerprinter=FakeCommercialFingerprinter(),
        )

        result = runner.process_track_job(
            TrackProcessingJob(
                job_id="job-2",
                track_id="track-2",
                raw_audio_key="raw/track-1.wav",
                raw_lyrics_text="Letra qualquer aqui",
            )
        )

        self.assertTrue(result["blockedCopyright"])
        self.assertEqual(result["fingerprintProvider"], "acrcloud")
        self.assertNotIn("tracks/track-2/lyrics.json", storage.files)

    def test_vertical_kit_9x16_generation_and_ass_tags(self) -> None:
        lyrics_doc = align_lyrics_to_words(
            "Intro no boteco\nRefrao: Canta comigo ate o sol nascer",
            track_id="track-kit-1",
            duration_ms=40_000,
        )
        clip_start, clip_end = select_chorus_window(lyrics_doc, max_duration_ms=30_000)
        self.assertGreaterEqual(clip_end, clip_start + 1_000)

        ass_script = build_ass_karaoke_script(
            lyrics_doc,
            title="Moda do Bar",
            artist_display="Joao da Viola",
            composer_handle="@joaodaviola",
            clip_start_ms=clip_start,
            clip_end_ms=clip_end,
        )
        self.assertIn("PlayResX: 1080", ass_script)
        self.assertIn("PlayResY: 1920", ass_script)
        self.assertIn("{\\kf", ass_script)

        cmd = build_vertical_video_ffmpeg_cmd(
            Path("inst.m4a"),
            Path("karaoke.ass"),
            Path("out.mp4"),
            clip_start_ms=clip_start,
            clip_end_ms=clip_end,
        )
        self.assertIn("color=c=#09090b:s=1080x1920:r=30", " ".join(cmd))

        storage = FakeStorage()
        storage.files["tracks/track-kit-1/instrumental.m4a"] = b"inst-m4a"
        storage.files["tracks/track-kit-1/lyrics.json"] = json.dumps(lyrics_doc).encode()
        webhooks: list[tuple[dict, dict]] = []

        runner = AudioPipelineRunner(
            settings=PipelineSettings(webhook_secret="segredo-kit"),
            storage=storage,
            send_webhook_fn=lambda p, h: webhooks.append((p, h)),
        )
        res = runner.process_vertical_kit_job(
            VerticalKitJob(
                job_id="job-kit-1",
                track_id="track-kit-1",
                title="Moda do Bar",
                artist_display="Joao da Viola",
                composer_handle="@joaodaviola",
                instrumental_key="tracks/track-kit-1/instrumental.m4a",
                lyrics_key="tracks/track-kit-1/lyrics.json",
            )
        )
        self.assertEqual(res["jobType"], "vertical_video")
        self.assertEqual(res["verticalVideoKey"], "tracks/track-kit-1/kit_vertical_9x16.mp4")
        self.assertIn("tracks/track-kit-1/kit_vertical_9x16.mp4", storage.files)
        self.assertEqual(len(webhooks), 1)


if __name__ == "__main__":
    unittest.main()
