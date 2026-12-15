"""
Worker local GPU (GTX 1050 Ti / CUDA 12.1) para processamento real de uma faixa do Spotke:
1) Medicao de duracao real (ffprobe)
2) Separacao de voz x instrumental com UVR-MDX-NET-Inst_HQ_3.onnx (fallback segment 256 -> 128)
3) Normalizacao compartilhada para -14 LUFS / -1.0 dBTP (FFmpeg -> instrumental.m4a e vocals.m4a)
4) Deteccao automatica de Tom + BPM + Waveform RMS + pre-alinhamento por atividade vocal (librosa)
"""

from __future__ import annotations

import argparse
import gc
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import traceback
from pathlib import Path
from typing import Any, Sequence

PIPELINE_SRC = Path(__file__).resolve().parents[1] / "src"
if str(PIPELINE_SRC) not in sys.path:
    sys.path.insert(0, str(PIPELINE_SRC))

KIT_DIR = Path(__file__).resolve().parent
if str(KIT_DIR) not in sys.path:
    sys.path.insert(0, str(KIT_DIR))

from lyrics_verifier import (  # noqa: E402
    extract_asr_words,
    reconcile_lyrics_with_asr,
    verify_and_repair_lyrics,
)
from spotke_pipeline.loudness import (  # noqa: E402
    build_apply_gain_and_encode_cmd,
    build_loudnorm_measure_cmd,
    compute_shared_stem_gain_db,
    parse_ffmpeg_loudnorm_json,
    probe_audio_duration_ms,
)

# Perfis tonais de Krumhansl-Schmuckler (C..B)
KRUMHANSL_MAJOR = (6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88)
KRUMHANSL_MINOR = (6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17)

MAJOR_KEY_NAMES_PT = (
    "Do Maior (C)",
    "Do# Maior (C#)",
    "Re Maior (D)",
    "Mib Maior (Eb)",
    "Mi Maior (E)",
    "Fa Maior (F)",
    "Fa# Maior (F#)",
    "Sol Maior (G)",
    "Lab Maior (Ab)",
    "La Maior (A)",
    "Sib Maior (Bb)",
    "Si Maior (B)",
)

MINOR_KEY_NAMES_PT = (
    "Do Menor (Cm)",
    "Do# Menor (C#m)",
    "Re Menor (Dm)",
    "Mib Menor (Ebm)",
    "Mi Menor (Em)",
    "Fa Menor (Fm)",
    "Fa# Menor (F#m)",
    "Sol Menor (Gm)",
    "Lab Menor (Abm)",
    "La Menor (Am)",
    "Sib Menor (Bbm)",
    "Si Menor (Bm)",
)


def _pearson_corr(xs: Sequence[float], ys: Sequence[float]) -> float:
    n = len(xs)
    if n == 0 or len(ys) != n:
        return -1.0
    mean_x = sum(xs) / n
    mean_y = sum(ys) / n
    num = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys))
    den_x = math.sqrt(sum((x - mean_x) ** 2 for x in xs))
    den_y = math.sqrt(sum((y - mean_y) ** 2 for y in ys))
    if den_x <= 1e-12 or den_y <= 1e-12:
        return -1.0
    return num / (den_x * den_y)


def detect_musical_key_from_chroma(chroma_means: Sequence[float]) -> str:
    """Identifica o tom musical mais provavel a partir de um vetor de 12 classes de altura."""
    if len(chroma_means) != 12:
        raise ValueError("chroma_means deve possuir 12 valores (C..B).")

    best_score = -2.0
    best_label = "Original"

    for shift in range(12):
        rotated = [float(chroma_means[(i + shift) % 12]) for i in range(12)]
        maj_score = _pearson_corr(rotated, KRUMHANSL_MAJOR)
        if maj_score > best_score:
            best_score = maj_score
            best_label = MAJOR_KEY_NAMES_PT[shift]

        min_score = _pearson_corr(rotated, KRUMHANSL_MINOR)
        if min_score > best_score:
            best_score = min_score
            best_label = MINOR_KEY_NAMES_PT[shift]

    return best_label


def compute_waveform_peaks_from_samples(
    samples: Sequence[float],
    num_bins: int = 400,
) -> list[float]:
    """Calcula `num_bins` picos RMS normalizados (0..1) a partir de amostras mono."""
    if num_bins <= 0:
        raise ValueError("num_bins deve ser positivo.")
    total = len(samples)
    if total == 0:
        return [0.0] * num_bins

    raw_rms: list[float] = []
    for b in range(num_bins):
        start = int((b * total) / num_bins)
        end = max(start + 1, int(((b + 1) * total) / num_bins))
        end = min(end, total)
        count = max(1, end - start)
        sq_sum = 0.0
        for idx in range(start, end):
            val = float(samples[idx])
            sq_sum += val * val
        raw_rms.append(math.sqrt(sq_sum / count))

    peak_max = max(raw_rms) if raw_rms else 0.0
    if peak_max <= 1e-9:
        return [0.0] * num_bins

    return [round(min(1.0, max(0.0, val / peak_max)), 3) for val in raw_rms]


def align_lyrics_with_vocal_activity(
    raw_lyrics_text: str,
    track_id: str,
    duration_ms: int,
    waveform_peaks: Sequence[float],
    *,
    language: str = "pt-BR",
) -> dict[str, Any]:
    """
    Pre-alinha a letra usando a energia do stem vocal separado para respeitar
    a introducao real e pausas instrumentais longas (> 5s).
    """
    if duration_ms <= 0:
        raise ValueError("duration_ms deve ser positivo.")

    raw_lines = [line.strip() for line in raw_lyrics_text.splitlines() if line.strip()]
    if not raw_lines:
        raw_lines = ["Instrumental"]

    bins_count = len(waveform_peaks)
    bin_ms = duration_ms / bins_count if bins_count > 0 else duration_ms
    threshold = 0.12

    # 1. Detecta blocos continuos de atividade vocal
    active_segments: list[tuple[int, int]] = []
    if bins_count > 0 and max(waveform_peaks) >= threshold:
        in_seg = False
        seg_start_bin = 0
        for idx, val in enumerate(waveform_peaks):
            if val >= threshold and not in_seg:
                in_seg = True
                seg_start_bin = idx
            elif val < threshold and in_seg:
                in_seg = False
                active_segments.append(
                    (int(seg_start_bin * bin_ms), int(idx * bin_ms)),
                )
        if in_seg:
            active_segments.append((int(seg_start_bin * bin_ms), duration_ms))

    # Mescla segmentos separados por silêncio curto (< 5000ms)
    merged_segments: list[tuple[int, int]] = []
    for seg_start, seg_end in active_segments:
        if not merged_segments:
            merged_segments.append((seg_start, seg_end))
        else:
            prev_start, prev_end = merged_segments[-1]
            if seg_start - prev_end < 5_000:
                merged_segments[-1] = (prev_start, max(prev_end, seg_end))
            else:
                merged_segments.append((seg_start, seg_end))

    # Filtra segmentos minusculos (< 1200ms) e garante cobertura valida
    vocal_windows = [
        (max(0, s), min(duration_ms, e))
        for s, e in merged_segments
        if e - s >= 1_200
    ]

    if not vocal_windows:
        intro_fallback = min(2_500, duration_ms // 8)
        vocal_windows = [(intro_fallback, duration_ms)]

    # Garante tempo minimo por linha no total de janelas
    total_window_ms = sum(e - s for s, e in vocal_windows)
    min_needed = len(raw_lines) * 350
    if total_window_ms < min_needed:
        vocal_windows = [(0, duration_ms)]
        total_window_ms = duration_ms

    # Constrói pausas instrumentais reais nas lacunas >= 2000ms (intro) ou >= 5000ms (entre janelas)
    breaks: list[dict[str, Any]] = []
    first_start = vocal_windows[0][0]
    if first_start >= 2_000:
        breaks.append({"startMs": 0, "endMs": first_start, "showCountdown": True})

    for idx in range(len(vocal_windows) - 1):
        gap_start = vocal_windows[idx][1]
        gap_end = vocal_windows[idx + 1][0]
        if gap_end - gap_start >= 5_000:
            breaks.append({"startMs": gap_start, "endMs": gap_end, "showCountdown": True})

    # Distribui os versos pelas janelas vocais proporcionalmente ao peso de cada verso
    total_chars = sum(max(1, len(l)) for l in raw_lines)
    window_shares: list[int] = []
    assigned = 0
    for w_idx, (ws, we) in enumerate(vocal_windows):
        if w_idx == len(vocal_windows) - 1:
            count = max(0, len(raw_lines) - assigned)
        else:
            ratio = (we - ws) / max(1, total_window_ms)
            count = max(1, round(len(raw_lines) * ratio))
            remaining_windows = len(vocal_windows) - w_idx - 1
            count = min(count, max(0, len(raw_lines) - assigned - remaining_windows))
        window_shares.append(count)
        assigned += count

    lines_out: list[dict[str, Any]] = []
    line_cursor = 0

    for w_idx, (ws, we) in enumerate(vocal_windows):
        count = window_shares[w_idx]
        if count <= 0:
            continue
        subset = raw_lines[line_cursor : line_cursor + count]
        line_cursor += count

        subset_chars = sum(max(1, len(l)) for l in subset)
        span_ms = max(count * 350, we - ws)
        t_cursor = ws

        for local_i, line_text in enumerate(subset):
            global_idx = len(lines_out)
            share = max(1, len(line_text)) / max(1, subset_chars)
            line_len = max(300, int(span_ms * share))
            start_ms = min(t_cursor, max(0, duration_ms - 150))
            if local_i == len(subset) - 1:
                end_ms = min(duration_ms, max(start_ms + 200, we))
            else:
                end_ms = min(we, max(start_ms + 200, start_ms + line_len - 40))

            if end_ms <= start_ms:
                end_ms = min(duration_ms, start_ms + 150)

            tokens = [tok for tok in re.split(r"\s+", line_text) if tok] or [line_text]
            words_span = max(len(tokens), end_ms - start_ms)
            word_chars = sum(max(1, len(t)) for t in tokens)
            w_cursor = start_ms
            words_out: list[dict[str, Any]] = []

            for tok_i, token in enumerate(tokens):
                w_share = max(1, len(token)) / max(1, word_chars)
                w_len = max(1, int(words_span * w_share))
                t0 = min(w_cursor, max(start_ms, end_ms - 1))
                t1 = end_ms if tok_i == len(tokens) - 1 else min(end_ms, t0 + w_len)
                if t1 < t0:
                    t1 = t0
                words_out.append({"text": token, "t0": t0, "t1": t1})
                w_cursor = min(end_ms, t1 + 1)

            section = "refrao" if "refr" in line_text.lower() else f"verso-{(global_idx // 4) + 1}"
            lines_out.append(
                {
                    "index": global_idx,
                    "section": section,
                    "startMs": start_ms,
                    "endMs": end_ms,
                    "text": line_text,
                    "words": words_out,
                }
            )
            t_cursor = min(we, end_ms + 40)

    # Garantia final estrita contra sobreposicao / limites
    for i, line in enumerate(lines_out):
        if i > 0 and line["startMs"] < lines_out[i - 1]["endMs"]:
            line["startMs"] = min(duration_ms - 100, lines_out[i - 1]["endMs"] + 20)
            if line["endMs"] <= line["startMs"]:
                line["endMs"] = min(duration_ms, line["startMs"] + 100)

    return {
        "schemaVersion": 1,
        "trackId": track_id,
        "language": language,
        "durationMs": duration_ms,
        "instrumentalBreaks": breaks,
        "lines": lines_out,
    }


def build_lyrics_from_asr_segments(
    asr_segments: Sequence[Any],
    track_id: str,
    duration_ms: int,
    *,
    language: str = "pt-BR",
) -> tuple[dict[str, Any], str]:
    """
    Constrói `lyrics.json` e o texto bruto da letra diretamente a partir dos segmentos
    transcritos pelo Whisper quando nenhuma letra prévia foi encontrada.
    """
    non_empty_segs: list[Any] = []
    line_texts: list[str] = []

    for seg in asr_segments or []:
        raw_text = seg.get("text", "") if isinstance(seg, dict) else getattr(seg, "text", "")
        clean_text = " ".join(str(raw_text or "").split()).strip()
        if not clean_text:
            continue
        non_empty_segs.append(seg)
        line_texts.append(clean_text)

    if not line_texts:
        doc = build_lyrics_from_aligned_segments(
            ["Instrumental"],
            [],
            track_id,
            duration_ms,
            language=language,
        )
        return doc, "Instrumental"

    doc = build_lyrics_from_aligned_segments(
        line_texts,
        non_empty_segs,
        track_id,
        duration_ms,
        language=language,
    )
    return doc, "\n".join(line_texts)


def _release_torch_memory() -> None:
    gc.collect()
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass


def build_lyrics_from_aligned_segments(
    raw_lines: Sequence[str],
    aligned_segments: Sequence[Any],
    track_id: str,
    duration_ms: int,
    *,
    language: str = "pt-BR",
) -> dict[str, Any]:
    """
    Converte segmentos/palavras retornados pelo `stable-ts` para `lyrics.json` v1,
    preservando os versos originais do compositor e garantindo tempos crescentes sem sobreposicao.
    """
    if duration_ms <= 0:
        raise ValueError("duration_ms deve ser positivo")

    clean_lines = [line.strip() for line in raw_lines if line.strip()]
    if not clean_lines:
        clean_lines = ["Instrumental"]

    def extract_word_dicts(seg: Any) -> list[dict[str, Any]]:
        raw_words = seg.get("words", []) if isinstance(seg, dict) else getattr(seg, "words", [])
        out: list[dict[str, Any]] = []
        for w in raw_words or []:
            if isinstance(w, dict):
                tok = str(w.get("word") or w.get("text") or "").strip()
                st = w.get("start")
                en = w.get("end")
            else:
                tok = str(getattr(w, "word", None) or getattr(w, "text", None) or "").strip()
                st = getattr(w, "start", None)
                en = getattr(w, "end", None)
            if not tok:
                continue
            st_ms = int(round(float(st) * 1000)) if st is not None else None
            en_ms = int(round(float(en) * 1000)) if en is not None else None
            out.append({"text": tok, "startMs": st_ms, "endMs": en_ms})
        return out

    def extract_seg_bounds(seg: Any) -> tuple[int | None, int | None]:
        st = seg.get("start") if isinstance(seg, dict) else getattr(seg, "start", None)
        en = seg.get("end") if isinstance(seg, dict) else getattr(seg, "end", None)
        st_ms = int(round(float(st) * 1000)) if st is not None else None
        en_ms = int(round(float(en) * 1000)) if en is not None else None
        return st_ms, en_ms

    per_seg_words = [extract_word_dicts(seg) for seg in aligned_segments]
    same_line_count = len(aligned_segments) == len(clean_lines)

    flat_words: list[dict[str, Any]] = [w for seg_w in per_seg_words for w in seg_w]
    flat_cursor = 0

    lines_out: list[dict[str, Any]] = []
    prev_end_ms = 0

    for idx, line_text in enumerate(clean_lines):
        tokens = [tok for tok in re.split(r"\s+", line_text) if tok] or [line_text]

        if same_line_count:
            seg = aligned_segments[idx]
            seg_st, seg_en = extract_seg_bounds(seg)
            raw_matched = per_seg_words[idx]
        else:
            seg_st, seg_en = (None, None)
            raw_matched = flat_words[flat_cursor : flat_cursor + len(tokens)]
            flat_cursor += len(tokens)

        timed_starts = [w["startMs"] for w in raw_matched if w["startMs"] is not None]
        timed_ends = [w["endMs"] for w in raw_matched if w["endMs"] is not None]

        line_start = (
            min(timed_starts)
            if timed_starts
            else (seg_st if seg_st is not None else prev_end_ms + 40)
        )
        line_end = (
            max(timed_ends)
            if timed_ends
            else (seg_en if seg_en is not None else line_start + max(400, len(tokens) * 320))
        )

        # Limites e monotonicidade estrita
        line_start = max(prev_end_ms, min(duration_ms - 150, line_start))
        line_end = min(duration_ms, max(line_start + 150, line_end))

        words_out: list[dict[str, Any]] = []
        word_cursor = line_start
        chars_total = sum(max(1, len(t)) for t in tokens)

        for tok_i, token in enumerate(tokens):
            aligned_w = raw_matched[tok_i] if tok_i < len(raw_matched) else None
            w_t0 = aligned_w["startMs"] if aligned_w and aligned_w["startMs"] is not None else None
            w_t1 = aligned_w["endMs"] if aligned_w and aligned_w["endMs"] is not None else None

            if w_t0 is None or w_t1 is None:
                prop_span = max(len(tokens), line_end - line_start)
                w_len = max(1, int(prop_span * (max(1, len(token)) / max(1, chars_total))))
                t0 = min(word_cursor, line_end)
                t1 = line_end if tok_i == len(tokens) - 1 else min(line_end, t0 + w_len)
            else:
                t0 = max(line_start, min(line_end, w_t0))
                t0 = max(word_cursor, min(line_end, t0))
                t1 = max(t0, min(line_end, w_t1))
                if tok_i == len(tokens) - 1:
                    t1 = max(t1, line_end)

            words_out.append({"text": token, "t0": t0, "t1": max(t0, t1)})
            word_cursor = min(line_end, max(t0, t1))

        section = "refrao" if "refr" in line_text.lower() else f"verso-{(idx // 4) + 1}"
        lines_out.append(
            {
                "index": idx,
                "section": section,
                "startMs": line_start,
                "endMs": line_end,
                "text": line_text,
                "words": words_out,
            }
        )
        prev_end_ms = line_end

    breaks: list[dict[str, Any]] = []
    if lines_out and lines_out[0]["startMs"] >= 2_000:
        breaks.append({"startMs": 0, "endMs": lines_out[0]["startMs"], "showCountdown": True})

    for i in range(len(lines_out) - 1):
        cur_end = lines_out[i]["endMs"]
        next_start = lines_out[i + 1]["startMs"]
        if next_start - cur_end >= 5_000:
            breaks.append({"startMs": cur_end, "endMs": next_start, "showCountdown": True})

    return {
        "schemaVersion": 1,
        "trackId": track_id,
        "language": language,
        "durationMs": duration_ms,
        "instrumentalBreaks": breaks,
        "lines": lines_out,
    }


def build_lyrics_from_asr_segments(
    asr_segments: Sequence[Any],
    track_id: str,
    duration_ms: int,
    *,
    language: str = "pt-BR",
) -> tuple[dict[str, Any], str]:
    """
    Constrói `lyrics.json` e o texto bruto da letra diretamente a partir dos segmentos
    transcritos pelo Whisper quando nenhuma letra prévia foi encontrada.
    """
    non_empty_segs: list[Any] = []
    line_texts: list[str] = []

    for seg in asr_segments or []:
        raw_text = seg.get("text", "") if isinstance(seg, dict) else getattr(seg, "text", "")
        clean_text = " ".join(str(raw_text or "").split()).strip()
        if not clean_text:
            continue
        non_empty_segs.append(seg)
        line_texts.append(clean_text)

    if not line_texts:
        doc = build_lyrics_from_aligned_segments(
            ["Instrumental"],
            [],
            track_id,
            duration_ms,
            language=language,
        )
        return doc, "Instrumental"

    doc = build_lyrics_from_aligned_segments(
        line_texts,
        non_empty_segs,
        track_id,
        duration_ms,
        language=language,
    )
    return doc, "\n".join(line_texts)


def _extract_segment_mean_probs(aligned_segments: Sequence[Any]) -> list[float | None]:
    probs: list[float | None] = []
    for seg in aligned_segments:
        raw_words = seg.get("words", []) if isinstance(seg, dict) else getattr(seg, "words", [])
        vals: list[float] = []
        for w in raw_words or []:
            p = w.get("probability") if isinstance(w, dict) else getattr(w, "probability", None)
            if p is not None:
                vals.append(float(p))
        probs.append((sum(vals) / len(vals)) if vals else None)
    return probs


def _resolve_whisper_languages(raw_lang: str | None) -> tuple[list[str], str]:
    """Mapeia idioma selecionado ('auto', 'pt-BR', 'en-US', 'es-ES', 'en+es', 'pt+en', 'pt+es', 'multi') para ([codigos_whisper], label_doc)."""
    clean = (raw_lang or "").strip().lower()
    if clean in ("en", "en-us", "en-gb", "english", "ingles", "inglês"):
        return ["en"], "en-US"
    if clean in ("pt", "pt-br", "pt-pt", "portuguese", "portugues", "português"):
        return ["pt"], "pt-BR"
    if clean in ("es", "es-es", "es-419", "spanish", "espanhol"):
        return ["es"], "es-ES"
    if clean in ("en+es", "es+en", "en-es", "spanglish"):
        return ["en", "es"], "en+es"
    if clean in ("pt+en", "en+pt", "pt-en"):
        return ["pt", "en"], "pt+en"
    if clean in ("pt+es", "es+pt", "pt-es", "portunhol"):
        return ["pt", "es"], "pt+es"
    if clean in ("multi", "multilingue", "multilíngue", "bilingue", "bilíngue"):
        return ["pt", "en", "es"], "multi"
    return [], "pt-BR"


def _resolve_whisper_language(raw_lang: str | None) -> tuple[str | None, str]:
    """Compatibilidade legada: retorna (codigo_unico_ou_None, bcp47_padrao)."""
    allowed, bcp47 = _resolve_whisper_languages(raw_lang)
    return (allowed[0] if len(allowed) == 1 else None), bcp47


_ES_STOPWORDS = frozenset({
    "que", "quiero", "quieres", "quiere", "dime", "noche", "conmigo", "contigo",
    "esta", "este", "esto", "esa", "ese", "por", "para", "como", "cuando", "donde",
    "siempre", "nunca", "pero", "porque", "solo", "sin", "soy", "eres", "estoy",
    "estas", "vamos", "mas", "yo", "tu", "mi", "mis", "tus", "sus", "los", "las",
    "una", "uno", "unos", "unas", "el", "la", "y", "corazon", "todo", "nada", "bien",
})

_PT_STOPWORDS = frozenset({
    "nao", "voce", "voces", "eu", "meu", "minha", "meus", "minhas", "seu", "sua",
    "seus", "suas", "com", "pra", "pro", "mais", "muito", "agora", "hoje", "nosso",
    "nossa", "tudo", "nada", "isso", "esse", "essa", "este", "esta", "sou", "vou",
    "vai", "vem", "quero", "coracao", "aqui", "onde", "quando", "como", "porque",
    "mas", "tambem", "sempre", "nunca", "entao", "depois", "antes", "eles", "elas",
    "nos", "uma", "um", "os", "as", "da", "do", "das", "dos", "na", "no", "e",
})

_EN_STOPWORDS = frozenset({
    "i", "you", "we", "they", "he", "she", "it", "my", "your", "our", "their",
    "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of",
    "with", "from", "is", "are", "am", "was", "were", "be", "been", "do", "dont",
    "did", "can", "cant", "will", "wont", "have", "has", "had", "want", "know",
    "love", "night", "tonight", "time", "back", "here", "there", "now", "all",
    "me", "im", "youre", "its", "thats", "what", "when", "where", "why", "how",
    "just", "like", "baby", "yeah", "oh", "got", "get", "go", "going", "need",
})


def _detect_line_language(line_text: str, candidate_langs: Sequence[str] = ("en", "es", "pt")) -> str:
    """Identifica o idioma provável de um verso individual entre `candidate_langs`."""
    candidates = list(candidate_langs) or ["en", "es", "pt"]
    if len(candidates) == 1:
        return candidates[0]

    lowered = line_text.lower()
    scores: dict[str, int] = {lang: 0 for lang in candidates}

    if "es" in scores:
        if any(ch in lowered for ch in ("ñ", "¿", "¡")):
            scores["es"] += 5
        if any(ch in lowered for ch in ("á", "é", "í", "ó", "ú")):
            scores["es"] += 1
    if "pt" in scores:
        if any(ch in lowered for ch in ("ç", "ã", "õ", "ê", "ô", "â")):
            scores["pt"] += 5

    ascii_tokens = re.findall(r"[a-z]+", lowered.replace("'", "").replace("’", ""))
    import unicodedata
    norm_tokens = [
        "".join(
            ch for ch in unicodedata.normalize("NFD", tok)
            if unicodedata.category(ch) != "Mn"
        )
        for tok in re.findall(r"[^\W\d_]+", lowered.replace("'", "").replace("’", ""), flags=re.UNICODE)
    ]
    tokens = norm_tokens or ascii_tokens

    for tok in tokens:
        if "en" in scores and tok in _EN_STOPWORDS:
            scores["en"] += 2
        if "es" in scores and tok in _ES_STOPWORDS:
            scores["es"] += 2
        if "pt" in scores and tok in _PT_STOPWORDS:
            scores["pt"] += 2

    best_lang = candidates[0]
    best_score = scores.get(best_lang, -1)
    for lang in candidates[1:]:
        if scores.get(lang, 0) > best_score:
            best_score = scores[lang]
            best_lang = lang
    return best_lang


def _detect_dominant_language(lines: Sequence[str], candidate_langs: Sequence[str]) -> str:
    candidates = list(candidate_langs) or ["pt"]
    if len(candidates) == 1:
        return candidates[0]
    counts: dict[str, int] = {lang: 0 for lang in candidates}
    for line in lines:
        detected = _detect_line_language(line, candidates)
        counts[detected] = counts.get(detected, 0) + 1
    return max(candidates, key=lambda lang: counts.get(lang, 0))


def _build_bilingual_prompt(lines: Sequence[str], candidate_langs: Sequence[str]) -> str | None:
    candidates = list(candidate_langs)
    if len(candidates) < 2:
        return None
    samples_by_lang: dict[str, list[str]] = {lang: [] for lang in candidates}
    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            continue
        lang = _detect_line_language(line, candidates)
        bucket = samples_by_lang.get(lang)
        if bucket is not None and len(bucket) < 2:
            bucket.append(line)
    parts: list[str] = []
    for lang in candidates:
        parts.extend(samples_by_lang.get(lang, []))
    joined = " / ".join(parts).strip()
    return joined[:180] if joined else None


def _whisper_code_to_bcp47(code: str | None, fallback: str) -> str:
    clean = (code or "").strip().lower()
    if clean.startswith("en"):
        return "en-US"
    if clean.startswith("pt"):
        return "pt-BR"
    if clean.startswith("es"):
        return "es-ES"
    return clean or fallback


def _run_forced_alignment_whisper(
    vocals_path: Path,
    raw_lyrics: str,
    track_id: str,
    duration_ms: int,
    models_dir: Path,
    status_file: Path,
    waveform_peaks: Sequence[float],
    *,
    used_gpu: bool,
    language: str = "auto",
) -> tuple[dict[str, Any], str, dict[str, Any] | None]:
    raw_lines = [line.strip() for line in raw_lyrics.splitlines() if line.strip()]
    auto_transcribe_mode = len(raw_lines) == 0

    allowed_langs, default_bcp47 = _resolve_whisper_languages(language)
    is_multilingual_mix = len(allowed_langs) >= 2
    dominant_lang = (
        _detect_dominant_language(raw_lines, allowed_langs)
        if allowed_langs and raw_lines
        else (allowed_langs[0] if len(allowed_langs) == 1 else None)
    )
    bilingual_prompt = (
        _build_bilingual_prompt(raw_lines, allowed_langs)
        if is_multilingual_mix and raw_lines
        else None
    )
    whisper_lang = dominant_lang if len(allowed_langs) >= 1 else None

    _write_status(
        status_file,
        "aligning",
        88,
        (
            "Letra não encontrada online — transcrevendo voz automaticamente (Whisper ASR + VAD)..."
            if auto_transcribe_mode
            else (
                f"Ouvindo vocal bilíngue ({default_bcp47}) para alinhar letra (Whisper ASR + VAD)..."
                if is_multilingual_mix
                else "Ouvindo vocal separado para verificar aderencia da letra (Whisper ASR + VAD)..."
            )
        ),
        used_gpu=used_gpu,
    )

    try:
        import stable_whisper
        import torch

        device = "cuda" if torch.cuda.is_available() else "cpu"
        model = None
        asr_result = None
        align_result = None
        reconciled: dict[str, Any] | None = None
        detected_whisper_lang = whisper_lang or "pt"
        doc_language = default_bcp47

        def run_with_model(loaded_model: Any) -> tuple[Any, dict[str, Any] | None, Any, str, str]:
            transcribe_kwargs: dict[str, Any] = {
                "language": whisper_lang,
                "vad": True,
                "word_timestamps": True,
                "regroup": True if auto_transcribe_mode else False,
            }
            if is_multilingual_mix:
                transcribe_kwargs["condition_on_previous_text"] = False
                if bilingual_prompt:
                    transcribe_kwargs["initial_prompt"] = bilingual_prompt

            asr_res = loaded_model.transcribe(
                str(vocals_path),
                **transcribe_kwargs,
            )
            resolved_lang = (
                whisper_lang
                or (getattr(asr_res, "language", None) or "").strip().lower()
                or "pt"
            )
            resolved_bcp47 = (
                default_bcp47
                if is_multilingual_mix
                else _whisper_code_to_bcp47(resolved_lang, default_bcp47)
            )
            if auto_transcribe_mode:
                return asr_res, None, None, resolved_lang, resolved_bcp47

            asr_words = extract_asr_words(getattr(asr_res, "segments", []) or [])
            rec = reconcile_lyrics_with_asr(raw_lines, asr_words, duration_ms)

            _write_status(
                status_file,
                "aligning",
                93,
                f"Alinhando versos verificados ({resolved_bcp47}) com Whisper + VAD...",
                used_gpu=used_gpu,
            )

            kept_text = "\n".join(rec["keptLines"])
            al_res = loaded_model.align(
                str(vocals_path),
                kept_text,
                language=resolved_lang,
                original_split=True,
                vad=True,
            )
            return asr_res, rec, al_res, resolved_lang, resolved_bcp47

        def make_repair_fn(
            loaded_model: Any,
            align_lang: str,
            candidate_langs: Sequence[str] = (),
        ):
            try:
                import librosa

                voc_16k, sr = librosa.load(str(vocals_path), sr=16000, mono=True)
            except Exception:
                return None

            if len(voc_16k) == 0:
                return None

            def repair_line(line_text: str, asr_start_ms: int, asr_end_ms: int) -> dict[str, Any] | None:
                pad_ms = 800
                offset_ms = max(0, asr_start_ms - pad_ms)
                end_slice_ms = min(duration_ms, asr_end_ms + pad_ms)
                s_idx = int((offset_ms / 1000.0) * sr)
                e_idx = min(len(voc_16k), int((end_slice_ms / 1000.0) * sr))
                if e_idx - s_idx < int(0.4 * sr):
                    return None
                clip = voc_16k[s_idx:e_idx]
                line_lang = (
                    _detect_line_language(line_text, candidate_langs)
                    if len(candidate_langs) >= 2
                    else align_lang
                )
                local_res = loaded_model.align(
                    clip,
                    line_text,
                    language=line_lang,
                    original_split=True,
                    vad=False,
                )
                segs = getattr(local_res, "segments", None) or []
                if not segs:
                    return None
                st_s = getattr(segs[0], "start", None)
                en_s = getattr(segs[-1], "end", None)
                if st_s is None or en_s is None:
                    return None
                return {
                    "startMs": offset_ms + int(round(float(st_s) * 1000)),
                    "endMs": offset_ms + int(round(float(en_s) * 1000)),
                }

            return repair_line

        try:
            model = stable_whisper.load_model(
                "small",
                device=device,
                download_root=str(models_dir),
            )
            try:
                asr_result, reconciled, align_result, detected_whisper_lang, doc_language = (
                    run_with_model(model)
                )
            except RuntimeError:
                if device == "cuda":
                    del model
                    model = None
                    _release_torch_memory()
                    model = stable_whisper.load_model(
                        "small",
                        device="cpu",
                        download_root=str(models_dir),
                    )
                    asr_result, reconciled, align_result, detected_whisper_lang, doc_language = (
                        run_with_model(model)
                    )
                else:
                    raise

            if auto_transcribe_mode and asr_result is not None:
                auto_doc, _ = build_lyrics_from_asr_segments(
                    getattr(asr_result, "segments", []) or [],
                    track_id,
                    duration_ms,
                    language=doc_language,
                )
                return auto_doc, "whisper-auto-transcribe", None

            if align_result is not None and getattr(align_result, "segments", None) and reconciled:
                kept_lines = reconciled["keptLines"]
                initial_doc = build_lyrics_from_aligned_segments(
                    kept_lines,
                    align_result.segments,
                    track_id,
                    duration_ms,
                    language=doc_language,
                )
                aligned_probs = (
                    _extract_segment_mean_probs(align_result.segments)
                    if len(align_result.segments) == len(kept_lines)
                    else [None] * len(kept_lines)
                )

                _write_status(
                    status_file,
                    "verifying",
                    97,
                    "Verificando e auto-corrigindo versos divergentes...",
                    used_gpu=used_gpu,
                )
                repair_fn = make_repair_fn(model, detected_whisper_lang, allowed_langs)
                verified_doc, sync_report = verify_and_repair_lyrics(
                    initial_doc,
                    reconciled["lineAnchors"],
                    aligned_probs,
                    reconciled["removedUnsungLines"],
                    reconciled["unmatchedAudioPhrases"],
                    len(raw_lines),
                    repair_line_fn=repair_fn,
                )
                return verified_doc, "whisper-verified-align", sync_report
        finally:
            if model is not None:
                del model
            _release_torch_memory()
    except Exception as exc:
        print(f"[whisper-align] fallback acionado: {exc}", file=sys.stderr)
        traceback.print_exc(file=sys.stderr)
        _release_torch_memory()

    fallback_doc = align_lyrics_with_vocal_activity(
        raw_lyrics,
        track_id,
        duration_ms,
        waveform_peaks,
        language=default_bcp47,
    )
    return fallback_doc, "vocal-activity-fallback", None


def _write_status(
    status_file: Path,
    stage: str,
    percent: int,
    message: str,
    *,
    used_gpu: bool = False,
    error: str | None = None,
) -> None:
    payload = {
        "stage": stage,
        "percent": percent,
        "message": message,
        "usedGpu": used_gpu,
        "error": error,
    }
    tmp = status_file.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, status_file)


def _locate_separated_stems(sep_dir: Path) -> tuple[Path, Path]:
    wavs = sorted(sep_dir.glob("*.wav"))
    inst_path: Path | None = None
    voc_path: Path | None = None

    for candidate in wavs:
        lower = candidate.name.lower()
        if "instrumental" in lower or "no_vocals" in lower:
            inst_path = candidate
        elif "vocal" in lower:
            voc_path = candidate

    if inst_path is None or voc_path is None:
        raise RuntimeError(
            f"Nao foi possivel localizar os dois stems separados em {sep_dir}. Encontrados: {[w.name for w in wavs]}"
        )
    return inst_path, voc_path


def _run_audio_separator_gpu(
    input_path: Path,
    sep_dir: Path,
    models_dir: Path,
    status_file: Path,
) -> tuple[Path, Path, int, bool]:
    import torch
    from audio_separator.separator import Separator

    used_gpu = bool(torch.cuda.is_available())
    last_err: Exception | None = None

    for segment_size in (256, 128):
        if sep_dir.exists():
            shutil.rmtree(sep_dir, ignore_errors=True)
        sep_dir.mkdir(parents=True, exist_ok=True)

        if segment_size == 128:
            _write_status(
                status_file,
                "separating",
                35,
                "Ajustando memoria da GTX 1050 Ti (segment_size=128)...",
                used_gpu=used_gpu,
            )

        try:
            separator = Separator(
                model_file_dir=str(models_dir),
                output_dir=str(sep_dir),
                output_format="WAV",
                mdx_params={
                    "hop_length": 1024,
                    "segment_size": segment_size,
                    "overlap": 0.25,
                    "batch_size": 1,
                    "enable_denoise": False,
                },
            )
            separator.load_model(model_filename="UVR-MDX-NET-Inst_HQ_3.onnx")
            separator.separate(str(input_path))
            inst_wav, voc_wav = _locate_separated_stems(sep_dir)
            del separator
            _release_torch_memory()
            return inst_wav, voc_wav, segment_size, used_gpu
        except Exception as exc:  # pragma: no cover - depende da GPU local
            last_err = exc
            if torch.cuda.is_available():
                torch.cuda.empty_cache()

    raise RuntimeError(f"Falha ao separar voz e instrumental: {last_err}") from last_err


def _analyze_audio_features(
    instrumental_path: Path,
    vocals_path: Path,
) -> tuple[str, int, list[float]]:
    import librosa
    import numpy as np

    # Carrega apenas ate 120s do instrumental para detectar tom e BPM rapidamente
    y_inst, sr_inst = librosa.load(str(instrumental_path), sr=22050, mono=True, duration=120.0)
    if len(y_inst) == 0:
        detected_key = "Original"
        detected_bpm = 100
    else:
        chroma = librosa.feature.chroma_cqt(y=y_inst, sr=sr_inst)
        chroma_means = np.mean(chroma, axis=1).tolist()
        detected_key = detect_musical_key_from_chroma(chroma_means)

        tempo, _ = librosa.beat.beat_track(y=y_inst, sr=sr_inst)
        tempo_val = float(np.atleast_1d(tempo)[0])
        detected_bpm = max(40, min(220, int(round(tempo_val)))) if tempo_val > 0 else 100

    # Carrega o vocal completo em 8 kHz mono (leve mesmo para musicas de 10 minutos)
    y_voc, _ = librosa.load(str(vocals_path), sr=8000, mono=True)
    waveform_peaks = compute_waveform_peaks_from_samples(y_voc.tolist(), num_bins=400)

    return detected_key, detected_bpm, waveform_peaks


def ensure_runtime_tools_on_path() -> dict[str, str | None]:
    """
    Garante que DLLs do PyTorch (.venv/Lib/site-packages/torch/lib) e os binarios
    `ffmpeg` / `ffprobe` estejam visiveis no PATH mesmo quando o servidor Node foi
    iniciado antes da instalacao ou com variacao de caixa (`Path` vs `PATH`) no Windows.
    """
    extra_dirs: list[str] = []

    torch_lib = Path(sys.executable).resolve().parents[1] / "Lib" / "site-packages" / "torch" / "lib"
    if torch_lib.is_dir():
        extra_dirs.append(str(torch_lib))

    if os.name == "nt" and (shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None):
        try:
            import winreg

            for root_hive, subkey in (
                (winreg.HKEY_CURRENT_USER, r"Environment"),
                (
                    winreg.HKEY_LOCAL_MACHINE,
                    r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
                ),
            ):
                try:
                    with winreg.OpenKey(root_hive, subkey) as key:
                        raw_path, _ = winreg.QueryValueEx(key, "Path")
                        if isinstance(raw_path, str):
                            expanded = os.path.expandvars(raw_path)
                            for entry in expanded.split(os.pathsep):
                                clean = entry.strip()
                                if clean and os.path.isdir(clean):
                                    extra_dirs.append(clean)
                except OSError:
                    continue
        except ImportError:
            pass

        local_app_data = os.environ.get("LOCALAPPDATA")
        if local_app_data:
            winget_links = Path(local_app_data) / "Microsoft" / "WinGet" / "Links"
            if winget_links.is_dir():
                extra_dirs.insert(0, str(winget_links))

            winget_pkgs = Path(local_app_data) / "Microsoft" / "WinGet" / "Packages"
            if winget_pkgs.is_dir():
                for pkg in sorted(winget_pkgs.glob("Gyan.FFmpeg*")):
                    for exe_path in pkg.rglob("ffprobe.exe"):
                        extra_dirs.insert(0, str(exe_path.parent))
                        break

    current_parts = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p]
    seen_lower = {os.path.normcase(p) for p in current_parts}
    prepend: list[str] = []
    for cand in extra_dirs:
        norm = os.path.normcase(cand)
        if cand and norm not in seen_lower and os.path.isdir(cand):
            seen_lower.add(norm)
            prepend.append(cand)

    if prepend:
        os.environ["PATH"] = os.pathsep.join(prepend + current_parts)

    tools = {
        "ffmpeg": shutil.which("ffmpeg"),
        "ffprobe": shutil.which("ffprobe"),
    }
    missing = [name for name, resolved in tools.items() if not resolved]
    if missing:
        raise RuntimeError(
            f"Binario(s) obrigatorio(s) nao encontrado(s) no PATH: {', '.join(missing)}. "
            "Instale o FFmpeg (winget install Gyan.FFmpeg) e confira se ffmpeg.exe e ffprobe.exe existem."
        )
    return tools


def main() -> int:
    parser = argparse.ArgumentParser(description="Worker local GTX 1050 Ti Spotke")
    parser.add_argument("--input", required=True)
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--track-id", required=True)
    parser.add_argument("--lyrics-file", required=True)
    parser.add_argument("--status-file", required=True)
    parser.add_argument("--models-dir", required=True)
    parser.add_argument("--provided-instrumental", required=False)
    parser.add_argument("--align-only", action="store_true")
    parser.add_argument("--language", default="auto")
    args = parser.parse_args()

    input_path = Path(args.input).resolve()
    output_dir = Path(args.output_dir).resolve()
    lyrics_file = Path(args.lyrics_file).resolve()
    status_file = Path(args.status_file).resolve()
    models_dir = Path(args.models_dir).resolve()
    provided_inst = Path(args.provided_instrumental).resolve() if args.provided_instrumental else None

    output_dir.mkdir(parents=True, exist_ok=True)
    models_dir.mkdir(parents=True, exist_ok=True)
    status_file.parent.mkdir(parents=True, exist_ok=True)

    try:
        raw_lyrics = lyrics_file.read_text(encoding="utf-8")
        ensure_runtime_tools_on_path()

        if args.align_only:
            voc_out = output_dir / "vocals.m4a"
            if not voc_out.exists():
                raise RuntimeError(
                    f"Vocal separado nao encontrado em {voc_out} para re-sincronizacao."
                )

            analysis_path = output_dir / "analysis.json"
            existing: dict[str, Any] = {}
            if analysis_path.exists():
                try:
                    existing = json.loads(analysis_path.read_text(encoding="utf-8"))
                except Exception:
                    existing = {}

            prev_dur = existing.get("durationMs")
            duration_ms = probe_audio_duration_ms(voc_out)
            lufs_integrated = (
                float(existing["lufsIntegrated"])
                if isinstance(existing.get("lufsIntegrated"), (int, float))
                else -14.0
            )
            true_peak_dbtp = (
                float(existing["truePeakDbtp"])
                if isinstance(existing.get("truePeakDbtp"), (int, float))
                else -1.0
            )
            detected_key = (
                str(existing["detectedMusicalKey"])
                if isinstance(existing.get("detectedMusicalKey"), str)
                and existing["detectedMusicalKey"]
                else "Original"
            )
            detected_bpm = (
                int(existing["detectedBpm"])
                if isinstance(existing.get("detectedBpm"), (int, float))
                else 100
            )
            waveform_peaks = (
                list(existing["waveformPeaks"])
                if isinstance(existing.get("waveformPeaks"), list)
                else []
            )
            if not waveform_peaks or prev_dur != duration_ms:
                try:
                    import librosa

                    y_voc_re, _ = librosa.load(str(voc_out), sr=8000, mono=True)
                    waveform_peaks = compute_waveform_peaks_from_samples(y_voc_re.tolist(), num_bins=400)
                except Exception:
                    pass
            used_gpu = bool(existing.get("usedGpu", True))
            segment_size = (
                int(existing["segmentSize"])
                if isinstance(existing.get("segmentSize"), (int, float))
                else 0
            )
            effective_language = (
                args.language
                if args.language and args.language.strip().lower() != "auto"
                else (
                    str(existing.get("language") or existing.get("lyrics", {}).get("language") or "auto")
                )
            )

            lyrics_doc, alignment_method, sync_report = _run_forced_alignment_whisper(
                voc_out,
                raw_lyrics,
                args.track_id,
                duration_ms,
                models_dir,
                status_file,
                waveform_peaks,
                used_gpu=used_gpu,
                language=effective_language,
            )

            transcribed_raw_lyrics = (
                "\n".join(
                    str(line.get("text") or "").strip()
                    for line in lyrics_doc.get("lines", [])
                    if str(line.get("text") or "").strip()
                )
                if alignment_method == "whisper-auto-transcribe"
                else None
            )

            analysis_payload = {
                "trackId": args.track_id,
                "durationMs": duration_ms,
                "language": lyrics_doc.get("language", "pt-BR"),
                "lufsIntegrated": lufs_integrated,
                "truePeakDbtp": true_peak_dbtp,
                "detectedMusicalKey": detected_key,
                "detectedBpm": detected_bpm,
                "waveformPeaks": waveform_peaks,
                "alignmentMethod": alignment_method,
                "transcribedRawLyrics": transcribed_raw_lyrics,
                "syncReport": sync_report,
                "lyrics": lyrics_doc,
                "usedGpu": used_gpu,
                "segmentSize": segment_size,
            }
            analysis_path.write_text(
                json.dumps(analysis_payload, ensure_ascii=False),
                encoding="utf-8",
            )
            _write_status(
                status_file,
                "completed",
                100,
                "Sincronizacao automatica por IA (Whisper) concluida!",
                used_gpu=used_gpu,
            )
            return 0

        _write_status(status_file, "probing", 8, "Lendo duracao real do audio (ffprobe)...")
        duration_ms = probe_audio_duration_ms(input_path)

        with tempfile.TemporaryDirectory(prefix="spotke-sep-") as tmp:
            sep_dir = Path(tmp) / "separated"
            used_gpu = False
            segment_size = 0

            if provided_inst is not None and provided_inst.exists():
                _write_status(
                    status_file,
                    "separating",
                    45,
                    "Usando playback instrumental enviado pelo compositor...",
                )
                inst_src = provided_inst
                voc_src = input_path
            else:
                _write_status(
                    status_file,
                    "separating",
                    20,
                    "Separando voz x instrumental na GTX 1050 Ti (MDX-Net Inst HQ 3)...",
                )
                inst_src, voc_src, segment_size, used_gpu = _run_audio_separator_gpu(
                    input_path,
                    sep_dir,
                    models_dir,
                    status_file,
                )

            _write_status(
                status_file,
                "normalizing",
                72,
                "Normalizando base e guia vocal para -14 LUFS...",
                used_gpu=used_gpu,
            )

            measure_proc = subprocess.run(
                build_loudnorm_measure_cmd(input_path),
                check=True,
                capture_output=True,
                text=True,
            )
            measured_i, measured_tp = parse_ffmpeg_loudnorm_json(measure_proc.stderr)
            loudness = compute_shared_stem_gain_db(measured_i, measured_tp)

            inst_out = output_dir / "instrumental.m4a"
            voc_out = output_dir / "vocals.m4a"

            subprocess.run(
                build_apply_gain_and_encode_cmd(inst_src, inst_out, loudness.applied_gain_db),
                check=True,
                capture_output=True,
                text=True,
            )
            subprocess.run(
                build_apply_gain_and_encode_cmd(voc_src, voc_out, loudness.applied_gain_db),
                check=True,
                capture_output=True,
                text=True,
            )

            # Usa a duracao real dos stems decodificados/codificados para evitar cabecalhos MP3 VBR imprecisos
            try:
                duration_ms = probe_audio_duration_ms(inst_out)
            except Exception:
                try:
                    duration_ms = probe_audio_duration_ms(voc_out)
                except Exception:
                    pass

            _write_status(
                status_file,
                "analyzing",
                84,
                "Detectando tom, BPM, forma de onda e verificando letra...",
                used_gpu=used_gpu,
            )

            # Analisa os WAVs originais antes de sair do TemporaryDirectory (evita depender de decoder m4a)
            detected_key, detected_bpm, waveform_peaks = _analyze_audio_features(inst_src, voc_src)

            lyrics_doc, alignment_method, sync_report = _run_forced_alignment_whisper(
                voc_src,
                raw_lyrics,
                args.track_id,
                duration_ms,
                models_dir,
                status_file,
                waveform_peaks,
                used_gpu=used_gpu,
                language=args.language,
            )

        transcribed_raw_lyrics = (
            "\n".join(
                str(line.get("text") or "").strip()
                for line in lyrics_doc.get("lines", [])
                if str(line.get("text") or "").strip()
            )
            if alignment_method == "whisper-auto-transcribe"
            else None
        )

        analysis_payload = {
            "trackId": args.track_id,
            "durationMs": duration_ms,
            "language": lyrics_doc.get("language", "pt-BR"),
            "lufsIntegrated": loudness.resulting_lufs,
            "truePeakDbtp": loudness.resulting_true_peak_dbtp,
            "detectedMusicalKey": detected_key,
            "detectedBpm": detected_bpm,
            "waveformPeaks": waveform_peaks,
            "alignmentMethod": alignment_method,
            "transcribedRawLyrics": transcribed_raw_lyrics,
            "syncReport": sync_report,
            "lyrics": lyrics_doc,
            "usedGpu": used_gpu,
            "segmentSize": segment_size,
        }
        (output_dir / "analysis.json").write_text(
            json.dumps(analysis_payload, ensure_ascii=False),
            encoding="utf-8",
        )

        _write_status(
            status_file,
            "completed",
            100,
            "Separacao na GPU e analise concluidas!",
            used_gpu=used_gpu,
        )
        return 0
    except Exception as exc:
        _write_status(
            status_file,
            "failed",
            0,
            f"Erro no processamento local: {exc}",
            error=traceback.format_exc(),
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
