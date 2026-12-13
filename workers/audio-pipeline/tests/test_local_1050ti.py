from __future__ import annotations

import sys
import unittest
from pathlib import Path

LOCAL_KIT_ROOT = Path(__file__).resolve().parents[1] / "local-1050ti"
if str(LOCAL_KIT_ROOT) not in sys.path:
    sys.path.insert(0, str(LOCAL_KIT_ROOT))

from process_track_job import (  # noqa: E402
    align_lyrics_with_vocal_activity,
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


if __name__ == "__main__":
    unittest.main()
