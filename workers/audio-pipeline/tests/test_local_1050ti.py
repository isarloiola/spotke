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

from lyrics_verifier import (  # noqa: E402
    extract_asr_words,
    reconcile_lyrics_with_asr,
    verify_and_repair_lyrics,
)
from download_youtube_audio import (  # noqa: E402
    infer_playlist_genre_language,
    is_non_music_playlist,
    is_non_music_title,
    is_valid_youtube_url,
    parse_youtube_title_artist,
)
from process_track_job import (  # noqa: E402
    _build_bilingual_prompt,
    _detect_dominant_language,
    _detect_line_language,
    _resolve_whisper_language,
    _resolve_whisper_languages,
    _run_forced_alignment_whisper,
    align_lyrics_with_vocal_activity,
    build_lyrics_from_aligned_segments,
    build_lyrics_from_asr_segments,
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
        transcribe_calls: list[dict[str, object]] = []

        class FakeModel:
            def transcribe(self, audio_path: str, **kwargs: object) -> object:
                transcribe_calls.append({"audio_path": audio_path, **kwargs})
                return types.SimpleNamespace(
                    segments=[
                        {
                            "start": 2.0,
                            "end": 5.0,
                            "words": [
                                {"word": "Primeira", "start": 2.0, "end": 3.4, "probability": 0.9},
                                {"word": "linha", "start": 3.5, "end": 5.0, "probability": 0.92},
                            ],
                        }
                    ]
                )

            def align(self, audio_path: object, text: str, **kwargs: object) -> object:
                if "fp16" in kwargs:
                    raise TypeError("got unexpected keyword argument(s): fp16")
                captured_calls.append({"audio_path": audio_path, "text": text, **kwargs})
                return types.SimpleNamespace(
                    segments=[
                        {
                            "start": 2.0,
                            "end": 5.0,
                            "words": [
                                {"word": "Primeira", "start": 2.0, "end": 3.4, "probability": 0.9},
                                {"word": "linha", "start": 3.5, "end": 5.0, "probability": 0.92},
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
                doc, method, sync_report = _run_forced_alignment_whisper(
                    voc_path,
                    "Primeira linha",
                    "11111111-1111-4111-8111-111111111101",
                    10_000,
                    models_dir,
                    status_path,
                    [0.0] * 20,
                    used_gpu=True,
                )

        self.assertEqual(method, "whisper-verified-align")
        self.assertEqual(len(transcribe_calls), 1)
        self.assertIs(transcribe_calls[0].get("vad"), True)
        self.assertEqual(len(captured_calls), 1)
        self.assertEqual(captured_calls[0].get("language"), "pt")
        self.assertIs(captured_calls[0].get("original_split"), True)
        self.assertIs(captured_calls[0].get("vad"), True)
        self.assertNotIn("fp16", captured_calls[0])
        self.assertEqual(doc["lines"][0]["startMs"], 2_000)
        self.assertEqual(doc["lines"][0]["endMs"], 5_000)
        assert sync_report is not None
        self.assertEqual(sync_report["verifiedLines"], 1)

    def test_reconcile_lyrics_removes_unsung_tail_keeps_phonetic_and_detects_missing(self) -> None:
        raw_lines = [
            "Chuva forte é Você",
            "Vento forte é Você",
            "Moisés, suba em meu lugar",
            "Eu vou subir",
            "A nuvem que aponta o destino",
            "É Você",
        ]
        # ASR com homófonos reais do Whisper ("Juro a forte", "bozais") + uma repetição extra antes do final
        asr_segments = [
            {"start": 10.0, "end": 13.0, "text": "Juro a forte é você"},
            {"start": 14.0, "end": 16.5, "text": "Vento forte é você"},
            {"start": 18.0, "end": 21.0, "text": "bozais sopar em meu lugar"},
            {"start": 23.0, "end": 26.5, "text": "Chuva forte é você"},
            {"start": 27.0, "end": 29.0, "text": "Eu vou subir"},
        ]
        asr_words = extract_asr_words(asr_segments)
        rec = reconcile_lyrics_with_asr(raw_lines, asr_words, 60_000)

        self.assertEqual(rec["keptLines"], raw_lines[:4])
        self.assertEqual(len(rec["removedUnsungLines"]), 2)
        self.assertEqual(rec["removedUnsungLines"][0]["text"], "A nuvem que aponta o destino")
        self.assertEqual(len(rec["unmatchedAudioPhrases"]), 1)
        self.assertEqual(rec["unmatchedAudioPhrases"][0]["suggestedLine"], "Chuva forte é Você")

    def test_reconcile_does_not_drop_isolated_single_misheard_line_in_middle(self) -> None:
        raw_lines = [
            "Primeira frase normal",
            "Palavra muito rara Xyzzy",
            "Terceira frase cantada",
            "Quarta frase final",
        ]
        asr_segments = [
            {"start": 2.0, "end": 5.0, "text": "Primeira frase normal"},
            {"start": 6.0, "end": 8.0, "text": "hmm lalala"},
            {"start": 9.0, "end": 12.0, "text": "Terceira frase cantada"},
            {"start": 13.0, "end": 16.0, "text": "Quarta frase final"},
        ]
        rec = reconcile_lyrics_with_asr(raw_lines, extract_asr_words(asr_segments), 20_000)
        self.assertEqual(rec["keptLines"], raw_lines)
        self.assertEqual(rec["removedUnsungLines"], [])

    def test_verify_and_repair_fixes_crushed_and_stretched_lines_from_asr_anchors(self) -> None:
        raw_lines = [
            "O vento que abre o caminho é Você",
            "É Você",
            "A nuvem que aponta o destino",
            "É Você",
            "Mais perto do monte",
        ]
        # Simula os 3 bugs reais encontrados: #1 esmagado (0.28s), #2 esticado (10.99s), #3 esticado (11.52s)
        bad_doc = {
            "schemaVersion": 1,
            "trackId": "11111111-1111-4111-8111-111111111101",
            "language": "pt-BR",
            "durationMs": 90_000,
            "instrumentalBreaks": [],
            "lines": [
                {
                    "index": 0,
                    "section": "verso-1",
                    "startMs": 27_440,
                    "endMs": 31_550,
                    "text": raw_lines[0],
                    "words": [{"text": w, "t0": 27_440, "t1": 31_550} for w in raw_lines[0].split()],
                },
                {
                    "index": 1,
                    "section": "verso-1",
                    "startMs": 37_030,
                    "endMs": 37_310,
                    "text": raw_lines[1],
                    "words": [{"text": "É", "t0": 37_030, "t1": 37_150}, {"text": "Você", "t0": 37_160, "t1": 37_310}],
                },
                {
                    "index": 2,
                    "section": "verso-1",
                    "startMs": 37_310,
                    "endMs": 48_300,
                    "text": raw_lines[2],
                    "words": [{"text": w, "t0": 37_310, "t1": 48_300} for w in raw_lines[2].split()],
                },
                {
                    "index": 3,
                    "section": "verso-1",
                    "startMs": 62_000,
                    "endMs": 73_520,
                    "text": raw_lines[3],
                    "words": [{"text": "É", "t0": 62_000, "t1": 62_200}, {"text": "Você", "t0": 62_200, "t1": 73_520}],
                },
                {
                    "index": 4,
                    "section": "verso-2",
                    "startMs": 73_520,
                    "endMs": 76_160,
                    "text": raw_lines[4],
                    "words": [{"text": w, "t0": 73_520, "t1": 76_160} for w in raw_lines[4].split()],
                },
            ],
        }
        anchors = [
            {"originalIndex": 0, "text": raw_lines[0], "asrMatchScore": 0.90, "asrStartMs": 27_400, "asrEndMs": 31_500},
            {"originalIndex": 1, "text": raw_lines[1], "asrMatchScore": 1.00, "asrStartMs": 36_770, "asrEndMs": 37_820},
            {"originalIndex": 2, "text": raw_lines[2], "asrMatchScore": 0.78, "asrStartMs": 45_440, "asrEndMs": 47_900},
            {"originalIndex": 3, "text": raw_lines[3], "asrMatchScore": 1.00, "asrStartMs": 61_380, "asrEndMs": 65_500},
            {"originalIndex": 4, "text": raw_lines[4], "asrMatchScore": 0.95, "asrStartMs": 73_500, "asrEndMs": 76_160},
        ]
        probs = [0.78, 0.01, 0.07, 0.40, 0.85]

        fixed_doc, report = verify_and_repair_lyrics(
            bad_doc,
            anchors,
            probs,
            [],
            [],
            len(raw_lines),
        )

        self.assertEqual(report["repairedLines"], 3)
        self.assertEqual(report["warningLines"], 0)
        self.assertGreaterEqual(report["overallConfidence"], 80)

        l1 = fixed_doc["lines"][1]
        l2 = fixed_doc["lines"][2]
        l3 = fixed_doc["lines"][3]
        self.assertEqual((l1["startMs"], l1["endMs"]), (36_770, 37_820))
        self.assertEqual((l2["startMs"], l2["endMs"]), (45_440, 47_900))
        self.assertEqual((l3["startMs"], l3["endMs"]), (61_380, 65_500))
        # Pausas instrumentais restauradas entre 37.82..45.44 e 65.50..73.52
        self.assertGreaterEqual(len(fixed_doc["instrumentalBreaks"]), 3)

    def test_reconcile_splits_long_unmatched_audio_into_verse_sized_phrases(self) -> None:
        raw_lines = [
            "Primeira linha certa",
            "Última linha certa",
        ]
        asr_segments = [
            {"start": 1.0, "end": 4.0, "text": "Primeira linha certa"},
            {"start": 5.0, "end": 8.0, "text": "Refrao extra repetido no meio"},
            {"start": 9.2, "end": 12.2, "text": "Mais uma frase cantada aqui"},
            {"start": 13.5, "end": 16.5, "text": "Outra frase fora do papel"},
            {"start": 18.0, "end": 21.0, "text": "Última linha certa"},
        ]
        rec = reconcile_lyrics_with_asr(raw_lines, extract_asr_words(asr_segments), 30_000)
        self.assertEqual(len(rec["unmatchedAudioPhrases"]), 3)
        self.assertEqual(rec["unmatchedAudioPhrases"][0]["heardText"], "refrao extra repetido no meio")
        self.assertEqual(rec["unmatchedAudioPhrases"][1]["heardText"], "mais uma frase cantada aqui")
        self.assertEqual(rec["unmatchedAudioPhrases"][2]["heardText"], "outra frase fora do papel")

    def test_reconcile_snaps_continuous_repeated_stanza_to_known_verses(self) -> None:
        # Primeira estrofe tem "Mais perto do monte" e "Mais perto da face"; depois vem "É tudo sobre Você";
        # no meio o áudio repete "E eu também vou subir Mais perto do monte Mais perto da face" (omitido da letra) antes de "Me tira o medo".
        raw_lines = [
            "Mais perto do monte",
            "Mais perto da face",
            "É tudo sobre Você",
            "Me tira o medo",
        ]
        asr_words = [
            {"text": "Mais", "norm": "mais", "startMs": 73_000, "endMs": 73_500, "prob": 0.9},
            {"text": "perto", "norm": "perto", "startMs": 73_520, "endMs": 74_200, "prob": 0.9},
            {"text": "do", "norm": "do", "startMs": 74_220, "endMs": 74_600, "prob": 0.9},
            {"text": "monte", "norm": "monte", "startMs": 74_620, "endMs": 76_100, "prob": 0.9},
            {"text": "Mais", "norm": "mais", "startMs": 76_900, "endMs": 77_300, "prob": 0.9},
            {"text": "perto", "norm": "perto", "startMs": 77_320, "endMs": 78_000, "prob": 0.9},
            {"text": "da", "norm": "da", "startMs": 78_020, "endMs": 78_400, "prob": 0.9},
            {"text": "face", "norm": "face", "startMs": 78_420, "endMs": 79_600, "prob": 0.9},
            {"text": "É", "norm": "e", "startMs": 136_000, "endMs": 136_300, "prob": 0.9},
            {"text": "tudo", "norm": "tudo", "startMs": 136_320, "endMs": 136_900, "prob": 0.9},
            {"text": "sobre", "norm": "sobre", "startMs": 136_920, "endMs": 137_700, "prob": 0.9},
            {"text": "você", "norm": "voce", "startMs": 137_720, "endMs": 138_600, "prob": 0.9},
            # Repetição sem pausa omitida da letra colada:
            {"text": "E", "norm": "e", "startMs": 138_660, "endMs": 138_800, "prob": 0.9},
            {"text": "eu", "norm": "eu", "startMs": 138_820, "endMs": 139_100, "prob": 0.9},
            {"text": "também", "norm": "tambem", "startMs": 139_120, "endMs": 139_700, "prob": 0.9},
            {"text": "vou", "norm": "vou", "startMs": 139_720, "endMs": 140_100, "prob": 0.9},
            {"text": "subir", "norm": "subir", "startMs": 140_120, "endMs": 140_800, "prob": 0.9},
            {"text": "Mais", "norm": "mais", "startMs": 140_910, "endMs": 141_500, "prob": 0.9},
            {"text": "perto", "norm": "perto", "startMs": 141_520, "endMs": 142_200, "prob": 0.9},
            {"text": "do", "norm": "do", "startMs": 142_220, "endMs": 142_600, "prob": 0.9},
            {"text": "monte", "norm": "monte", "startMs": 142_620, "endMs": 143_900, "prob": 0.9},
            {"text": "Mais", "norm": "mais", "startMs": 143_920, "endMs": 144_500, "prob": 0.9},
            {"text": "perto", "norm": "perto", "startMs": 144_520, "endMs": 145_200, "prob": 0.9},
            {"text": "da", "norm": "da", "startMs": 145_220, "endMs": 145_600, "prob": 0.9},
            {"text": "face", "norm": "face", "startMs": 145_620, "endMs": 149_140, "prob": 0.9},
            # Retoma letra alinhada:
            {"text": "Me", "norm": "me", "startMs": 167_200, "endMs": 167_600, "prob": 0.9},
            {"text": "tira", "norm": "tira", "startMs": 167_620, "endMs": 168_400, "prob": 0.9},
            {"text": "o", "norm": "o", "startMs": 168_420, "endMs": 168_700, "prob": 0.9},
            {"text": "medo", "norm": "medo", "startMs": 168_720, "endMs": 170_100, "prob": 0.9},
        ]
        rec = reconcile_lyrics_with_asr(raw_lines, asr_words, 200_000)
        phrases = rec["unmatchedAudioPhrases"]
        self.assertGreaterEqual(len(phrases), 3)
        suggestions = [p.get("suggestedLine") for p in phrases]
        self.assertIn("Mais perto do monte", suggestions)
        self.assertIn("Mais perto da face", suggestions)

    def test_multilingual_language_support(self) -> None:
        self.assertEqual(_resolve_whisper_language("en-US"), ("en", "en-US"))
        self.assertEqual(_resolve_whisper_language("pt-BR"), ("pt", "pt-BR"))
        self.assertEqual(_resolve_whisper_language("es-ES"), ("es", "es-ES"))
        self.assertEqual(_resolve_whisper_language("auto"), (None, "pt-BR"))

        # Contrações em inglês (don't, I'm, you're) devem reconciliar sem perder versos
        en_lines = [
            "Just a small town girl",
            "Don't stop believin'",
            "Hold on to that feelin'",
            "I'm ready now",
        ]
        en_asr = [
            {"start": 2.0, "end": 5.0, "text": "Just a small town girl"},
            {"start": 6.0, "end": 9.0, "text": "dont stop believing"},
            {"start": 10.0, "end": 13.0, "text": "Hold on to that feeling"},
            {"start": 14.0, "end": 16.5, "text": "Im ready now"},
        ]
        rec_en = reconcile_lyrics_with_asr(en_lines, extract_asr_words(en_asr), 20_000)
        self.assertEqual(rec_en["keptLines"], en_lines)
        self.assertEqual(rec_en["removedUnsungLines"], [])

        # Suporte bilíngue (Inglês + Espanhol, Português + Inglês, Multi)
        self.assertEqual(_resolve_whisper_languages("en+es"), (["en", "es"], "en+es"))
        self.assertEqual(_resolve_whisper_languages("pt+en"), (["pt", "en"], "pt+en"))
        self.assertEqual(_resolve_whisper_languages("multi"), (["pt", "en", "es"], "multi"))
        self.assertEqual(
            _detect_line_language("I know you want me tonight", ["en", "es"]),
            "en",
        )
        self.assertEqual(
            _detect_line_language("Dime qué quieres esta noche conmigo", ["en", "es"]),
            "es",
        )
        self.assertEqual(
            _detect_line_language("Não sei se você vai voltar hoje", ["pt", "en"]),
            "pt",
        )
        mixed = [
            "Dime qué quieres esta noche conmigo",
            "Yo quiero bailar contigo hasta el amanecer",
            "I know you want me tonight",
        ]
        self.assertEqual(_detect_dominant_language(mixed, ["en", "es"]), "es")
        prompt = _build_bilingual_prompt(mixed, ["en", "es"])
        self.assertIsNotNone(prompt)
        self.assertIn("Dime qué quieres", prompt or "")
        self.assertIn("I know you want me tonight", prompt or "")

    def test_youtube_url_title_parser_and_asr_fallback_lyrics(self) -> None:
        self.assertTrue(is_valid_youtube_url("https://www.youtube.com/playlist?list=PL123"))
        self.assertTrue(is_valid_youtube_url("https://music.youtube.com/watch?v=abc123"))
        self.assertFalse(is_valid_youtube_url("https://notyoutube.example.com/watch?v=1"))

        title, artist = parse_youtube_title_artist(
            "MORADA - É Tudo Sobre Você [Clipe Oficial]",
            uploader="MORADAVEVO",
        )
        self.assertEqual(title, "É Tudo Sobre Você")
        self.assertEqual(artist, "MORADA")

        title_topic, artist_topic = parse_youtube_title_artist(
            "Estrelas no Ceu (Official Audio)",
            uploader="Banda Teste - Topic",
        )
        self.assertEqual(title_topic, "Estrelas no Ceu")
        self.assertEqual(artist_topic, "Banda Teste")

        asr_segs = [
            {
                "text": "Primeiro verso cantado",
                "start": 2.5,
                "end": 5.5,
                "words": [
                    {"word": "Primeiro", "start": 2.5, "end": 3.4},
                    {"word": "verso", "start": 3.5, "end": 4.2},
                    {"word": "cantado", "start": 4.3, "end": 5.5},
                ],
            },
            {
                "text": "Segundo verso automatico",
                "start": 6.0,
                "end": 9.2,
                "words": [
                    {"word": "Segundo", "start": 6.0, "end": 7.0},
                    {"word": "verso", "start": 7.1, "end": 8.0},
                    {"word": "automatico", "start": 8.1, "end": 9.2},
                ],
            },
        ]
        doc, raw_text = build_lyrics_from_asr_segments(
            asr_segs,
            "11111111-1111-4111-8111-111111111199",
            15_000,
            language="pt-BR",
        )
        self.assertEqual(raw_text, "Primeiro verso cantado\nSegundo verso automatico")
        self.assertEqual(len(doc["lines"]), 2)
        self.assertEqual(doc["lines"][0]["startMs"], 2500)
        self.assertEqual(doc["lines"][1]["words"][-1]["endMs"] if "endMs" in doc["lines"][1]["words"][-1] else doc["lines"][1]["words"][-1]["t1"], 9200)

        # Filtro de playlists e titulos nao-musicais
        self.assertTrue(is_non_music_playlist("Lo-Fi Beats"))
        self.assertTrue(is_non_music_playlist("Curiosidades"))
        self.assertTrue(is_non_music_playlist("Fundo"))
        self.assertTrue(is_non_music_playlist("Beats"))
        self.assertFalse(is_non_music_playlist("Louvor mano"))
        self.assertFalse(is_non_music_playlist("lowlife"))

        self.assertTrue(is_non_music_title("[FREE] Lil Peep Type Beat - Purple"))
        self.assertTrue(is_non_music_title("Musica Relaxante para Estudar 3 Horas"))
        self.assertTrue(is_non_music_title("Lil peep mix"))
        self.assertFalse(is_non_music_title("Lil Peep - praying to the sky"))

        self.assertEqual(infer_playlist_genre_language("Louvor mano"), ("Gospel", "pt-BR"))
        self.assertEqual(infer_playlist_genre_language("lowlife"), ("Emo Rap / Trap", "en-US"))
        self.assertEqual(infer_playlist_genre_language("150 bpm"), ("Funk", "pt-BR"))


if __name__ == "__main__":
    unittest.main()
