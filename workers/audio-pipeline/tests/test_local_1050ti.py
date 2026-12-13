from __future__ import annotations

import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

LOCAL_KIT_ROOT = Path(__file__).resolve().parents[1] / "local-1050ti"
if str(LOCAL_KIT_ROOT) not in sys.path:
    sys.path.insert(0, str(LOCAL_KIT_ROOT))

from process_track_job import (  # noqa: E402
    _run_forced_alignment_whisper,
    align_lyrics_with_vocal_activity,
    build_lyrics_from_aligned_segments,
    compute_waveform_peaks_from_samples,
    detect_musical_key_from_chroma,
)


class Local1050TiWorkerTests(unittest.TestCase):
    def test_detect_musical_key_identifies_c_major_and_a_minor(self) -> None:
        # Chroma fortemente concentrado na triade de Do Maior (C=0, E=4, G=7)
        c_major_chroma = [1.0, 0.05, 0.2, 0.05, 0.85, 0.3, 0.05, 0.9, 0.05, 0.2, 0.05, 0.25]
        self.assertEqual(detect_musical_key_from_chroma(c_major_chroma), "Do Maior (C)")

        # Chroma fortemente concentrado na triade de La Menor (A=9, C=0, E=4)
        a_minor_chroma = [0.85, 0.05, 0.2, 0.05, 0.8, 0.2, 0.05, 0.25, 0.1, 1.0, 0.05, 0.3]
        self.assertEqual(detect_musical_key_from_chroma(a_minor_chroma), "La Menor (Am)")

    def test_waveform_peaks_and_vocal_activity_alignment_with_breaks(self) -> None:
        # 200 amostras: 0..29 silencio (intro), 30..79 voz, 80..139 pausa, 140..199 voz
        samples = (
            [0.0] * 30
            + [0.9 if i % 2 == 0 else -0.9 for i in range(50)]
            + [0.01] * 60
            + [0.7 if i % 2 == 0 else -0.7 for i in range(60)]
        )
        peaks = compute_waveform_peaks_from_samples(samples, num_bins=20)
        self.assertEqual(len(peaks), 20)
        self.assertLess(peaks[0], 0.05)
        self.assertGreater(peaks[4], 0.8)

        lyrics = (
            "Primeiro verso com voz\n"
            "Segundo verso da abertura\n"
            "Refrao depois da pausa instrumental\n"
            "Ultimo verso fechando a musica"
        )
        doc = align_lyrics_with_vocal_activity(
            lyrics,
            "11111111-1111-4111-8111-111111111101",
            20_000,
            peaks,
        )
        self.assertEqual(doc["durationMs"], 20_000)
        self.assertEqual(len(doc["lines"]), 4)
        # Deve detectar intro (>= 2s) e pausa longa intermediaria (>= 5s)
        self.assertGreaterEqual(len(doc["instrumentalBreaks"]), 2)
        self.assertGreaterEqual(doc["lines"][0]["startMs"], 2_000)

        # Garante ordem estrita sem sobreposicao
        for i in range(1, len(doc["lines"])):
            self.assertGreaterEqual(
                doc["lines"][i]["startMs"],
                doc["lines"][i - 1]["endMs"],
            )

    def test_build_lyrics_from_aligned_segments_preserves_words_and_fixes_overlaps(self) -> None:
        raw_lines = ["Santo es o Senhor", "Refrao: Toda terra canta"]
        # Simula segmentos vindos do stable-ts com pequena sobreposicao e palavra de duracao zero
        aligned_segments = [
            {
                "start": 3.0,
                "end": 6.5,
                "words": [
                    {"word": "Santo", "start": 3.0, "end": 3.8},
                    {"word": "es", "start": 3.8, "end": 3.8},
                    {"word": "o", "start": 4.0, "end": 4.5},
                    {"word": "Senhor", "start": 4.6, "end": 6.5},
                ],
            },
            {
                "start": 6.2,
                "end": 14.0,
                "words": [
                    {"word": "Refrao:", "start": 12.0, "end": 12.6},
                    {"word": "Toda", "start": 12.7, "end": 13.1},
                    {"word": "terra", "start": 13.2, "end": 13.6},
                    {"word": "canta", "start": 13.6, "end": 14.0},
                ],
            },
        ]
        doc = build_lyrics_from_aligned_segments(
            raw_lines,
            aligned_segments,
            "11111111-1111-4111-8111-111111111101",
            20_000,
        )
        self.assertEqual(len(doc["lines"]), 2)
        self.assertEqual(doc["lines"][0]["startMs"], 3_000)
        self.assertEqual(doc["lines"][0]["endMs"], 6_500)
        # Segundo verso comeca em 12s -> gera intro (0..3s) e pausa longa (6.5s..12s)
        self.assertEqual(doc["lines"][1]["startMs"], 12_000)
        self.assertGreaterEqual(len(doc["instrumentalBreaks"]), 2)
        for line in doc["lines"]:
            prev_t0 = line["startMs"]
            for w in line["words"]:
                self.assertGreaterEqual(w["t0"], prev_t0)
                self.assertGreaterEqual(w["t1"], w["t0"])
                prev_t0 = w["t0"]

    def test_whisper_forced_alignment_does_not_pass_unsupported_fp16(self) -> None:
        captured_calls: list[dict[str, object]] = []

        class FakeModel:
            def align(self, audio_path: str, text: str, **kwargs: object) -> object:
                self.assert_kwargs = kwargs
                if "fp16" in kwargs:
                    raise TypeError("got unexpected keyword argument(s): fp16")
                captured_calls.append({"audio_path": audio_path, "text": text, **kwargs})
                return types.SimpleNamespace(
                    segments=[
                        {
                            "start": 2.0,
                            "end": 5.0,
                            "words": [
                                {"word": "Primeira", "start": 2.0, "end": 3.4},
                                {"word": "linha", "start": 3.5, "end": 5.0},
                            ],
                        }
                    ]
                )

        fake_stable = types.ModuleType("stable_whisper")
        fake_stable.load_model = lambda *args, **kwargs: FakeModel()  # type: ignore[attr-defined]

        fake_torch = types.ModuleType("torch")
        fake_torch.cuda = types.SimpleNamespace(  # type: ignore[attr-defined]
            is_available=lambda: True,
            empty_cache=lambda: None,
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            voc_path = Path(tmpdir) / "vocals.m4a"
            status_path = Path(tmpdir) / "status.json"
            models_dir = Path(tmpdir) / "models"
            voc_path.write_bytes(b"fake")

            with mock.patch.dict(
                sys.modules,
                {"stable_whisper": fake_stable, "torch": fake_torch},
            ):
                doc, method = _run_forced_alignment_whisper(
                    voc_path,
                    "Primeira linha",
                    "11111111-1111-4111-8111-111111111101",
                    10_000,
                    models_dir,
                    status_path,
                    [0.0] * 20,
                    used_gpu=True,
                )

        self.assertEqual(method, "whisper-forced-align")
        self.assertEqual(len(captured_calls), 1)
        self.assertEqual(captured_calls[0].get("language"), "pt")
        self.assertIs(captured_calls[0].get("original_split"), True)
        self.assertNotIn("fp16", captured_calls[0])
        self.assertEqual(doc["lines"][0]["startMs"], 2_000)
        self.assertEqual(doc["lines"][0]["endMs"], 5_000)


if __name__ == "__main__":
    unittest.main()
