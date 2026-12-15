"""
Reconciliacao de letra vs. transcricao real (ASR) e auto-reparo de alinhamento.

Resolve divergencias comuns entre letras coladas da internet e o audio cantado:
1) Detecta e remove blocos inteiros de versos nao cantados (ex.: estrofe extra no fim/inicio).
2) Registra trechos cantados sem verso correspondente na letra.
3) Revalida cada verso alinhado contra as ancoras ASR + VAD e repara versos esmagados,
   esticados ou deslocados sem perder a monotonicidade de `lyrics.json`.
"""

from __future__ import annotations

import difflib
import re
import unicodedata
from typing import Any, Callable, Sequence


def normalize_pt_text(text: str) -> str:
    """Normaliza texto para comparacao fonetica/textual leve (PT/EN/ES) sem alterar o texto original."""
    no_apostrophes = text.lower().replace("'", "").replace("’", "").replace("`", "")
    decomposed = unicodedata.normalize("NFD", no_apostrophes)
    without_marks = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    cleaned = re.sub(r"[^\w\s]", " ", without_marks, flags=re.UNICODE)
    return re.sub(r"\s+", " ", cleaned).strip()


def tokenize_pt(text: str) -> list[str]:
    norm = normalize_pt_text(text)
    return [tok for tok in norm.split(" ") if tok]


def extract_asr_words(asr_segments: Sequence[Any]) -> list[dict[str, Any]]:
    """Extrai palavras ordenadas cronologicamente de segmentos Whisper/stable-ts."""
    words_out: list[dict[str, Any]] = []
    for seg in asr_segments:
        raw_words = seg.get("words", []) if isinstance(seg, dict) else getattr(seg, "words", [])
        if raw_words:
            for w in raw_words:
                if isinstance(w, dict):
                    tok = str(w.get("word") or w.get("text") or "").strip()
                    st = w.get("start")
                    en = w.get("end")
                    prob = w.get("probability")
                else:
                    tok = str(getattr(w, "word", None) or getattr(w, "text", None) or "").strip()
                    st = getattr(w, "start", None)
                    en = getattr(w, "end", None)
                    prob = getattr(w, "probability", None)
                norm = normalize_pt_text(tok)
                if not norm or st is None or en is None:
                    continue
                st_ms = max(0, int(round(float(st) * 1000)))
                en_ms = max(st_ms + 10, int(round(float(en) * 1000)))
                words_out.append(
                    {
                        "text": tok,
                        "norm": norm,
                        "startMs": st_ms,
                        "endMs": en_ms,
                        "prob": float(prob) if prob is not None else 0.7,
                    }
                )
        else:
            text = seg.get("text") if isinstance(seg, dict) else getattr(seg, "text", "")
            st = seg.get("start") if isinstance(seg, dict) else getattr(seg, "start", None)
            en = seg.get("end") if isinstance(seg, dict) else getattr(seg, "end", None)
            toks = tokenize_pt(str(text or ""))
            if not toks or st is None or en is None:
                continue
            st_ms = max(0, int(round(float(st) * 1000)))
            en_ms = max(st_ms + 40, int(round(float(en) * 1000)))
            span = max(len(toks), en_ms - st_ms)
            for idx, tok in enumerate(toks):
                w_st = st_ms + int((idx * span) / len(toks))
                w_en = max(w_st + 10, st_ms + int(((idx + 1) * span) / len(toks)))
                words_out.append(
                    {
                        "text": tok,
                        "norm": tok,
                        "startMs": w_st,
                        "endMs": w_en,
                        "prob": 0.65,
                    }
                )

    words_out.sort(key=lambda item: (item["startMs"], item["endMs"]))
    return words_out


def _score_line_against_window(
    line_tokens: Sequence[str],
    window_words: Sequence[dict[str, Any]],
) -> float:
    if not line_tokens or not window_words:
        return 0.0

    line_str = " ".join(line_tokens)
    win_tokens = [w["norm"] for w in window_words]
    win_str = " ".join(win_tokens)

    char_sim = difflib.SequenceMatcher(None, line_str, win_str).ratio()

    # Cobertura monotônica token a token para lidar com homófonos/erros de transcrição
    w_cursor = 0
    matched_sum = 0.0
    for lt in line_tokens:
        best_tok = 0.0
        best_pos = -1
        limit = min(len(win_tokens), w_cursor + 4)
        for j in range(w_cursor, limit):
            wt = win_tokens[j]
            sim = 1.0 if lt == wt else difflib.SequenceMatcher(None, lt, wt).ratio()
            if sim > best_tok:
                best_tok = sim
                best_pos = j
        if best_tok >= 0.52 and best_pos >= 0:
            matched_sum += best_tok
            w_cursor = best_pos + 1

    token_cov = matched_sum / max(1, len(line_tokens))
    len_ratio = min(len(line_tokens), len(win_tokens)) / max(1, max(len(line_tokens), len(win_tokens)))
    return (0.55 * char_sim + 0.45 * token_cov) * (0.75 + 0.25 * len_ratio)


def _find_best_window_for_line(
    line_tokens: Sequence[str],
    asr_words: Sequence[dict[str, Any]],
    start_min: int,
    start_max: int,
) -> tuple[float, int | None, int | None]:
    total_w = len(asr_words)
    if not line_tokens or start_min >= total_w or start_min > start_max:
        return 0.0, None, None

    n_tok = len(line_tokens)
    min_win = max(1, n_tok - 2)
    max_win = max(min_win, n_tok + 3)

    upper_start = min(total_w - 1, start_max)
    best_adj_score = -1.0
    best_raw_score = 0.0
    best_s: int | None = None
    best_e: int | None = None

    for s_idx in range(max(0, start_min), upper_start + 1):
        # Penaliza saltos para frente para priorizar matches locais e impedir roubo de versos distantes
        dist_penalty = 0.015 * max(0, s_idx - start_min)
        for win_len in range(min_win, max_win + 1):
            e_idx = s_idx + win_len
            if e_idx > total_w:
                break
            raw_score = _score_line_against_window(line_tokens, asr_words[s_idx:e_idx])
            adj = raw_score - dist_penalty
            if adj > best_adj_score:
                best_adj_score = adj
                best_raw_score = raw_score
                best_s = s_idx
                best_e = e_idx

    return round(best_raw_score, 4), best_s, best_e


def reconcile_lyrics_with_asr(
    raw_lines: Sequence[str],
    asr_words: Sequence[dict[str, Any]],
    duration_ms: int,
) -> dict[str, Any]:
    """
    Compara a letra do usuario com a transcricao ASR real do vocal separado.
    Detecta versos nao cantados (apenas em blocos seguros) e trechos cantados faltantes.
    """
    clean_lines = [line.strip() for line in raw_lines if line.strip()]
    if not clean_lines:
        clean_lines = ["Instrumental"]

    if not asr_words:
        anchors = [
            {
                "originalIndex": idx,
                "text": text,
                "asrMatchScore": 0.0,
                "asrStartMs": None,
                "asrEndMs": None,
                "asrWordStartIdx": None,
                "asrWordEndIdx": None,
            }
            for idx, text in enumerate(clean_lines)
        ]
        return {
            "keptLines": clean_lines,
            "keptOriginalIndices": list(range(len(clean_lines))),
            "lineAnchors": anchors,
            "removedUnsungLines": [],
            "unmatchedAudioPhrases": [],
        }

    total_lines = len(clean_lines)
    total_asr = len(asr_words)
    tokenized_lines = [tokenize_pt(line) for line in clean_lines]

    anchors: list[dict[str, Any]] = []
    asr_cursor = 0

    for idx, line_text in enumerate(clean_lines):
        tokens = tokenized_lines[idx]
        if not tokens:
            anchors.append(
                {
                    "originalIndex": idx,
                    "text": line_text,
                    "asrMatchScore": 0.0,
                    "asrStartMs": None,
                    "asrEndMs": None,
                    "asrWordStartIdx": None,
                    "asrWordEndIdx": None,
                }
            )
            continue

        # 1. Janela imediata colada ao cursor atual (evita pular para repetições futuras do refrão)
        immediate_end = min(total_asr - 1, asr_cursor + max(2, len(tokens)))
        score, w_start, w_end = _find_best_window_for_line(
            tokens,
            asr_words,
            asr_cursor,
            immediate_end,
        )

        # 2. Se não encontrou match sólido colado ao cursor, busca em janela local maior
        if score < 0.56:
            local_end = min(total_asr - 1, asr_cursor + 28)
            l_score, ls, le = _find_best_window_for_line(tokens, asr_words, asr_cursor, local_end)
            if l_score > score + 0.08:
                score, w_start, w_end = l_score, ls, le

        # 3. Lookahead amplo caso haja repetição longa no áudio antes do próximo verso da letra
        if score < 0.45 and asr_cursor + 29 < total_asr:
            wide_end = min(total_asr - 1, asr_cursor + 110)
            w_score, ws2, we2 = _find_best_window_for_line(tokens, asr_words, asr_cursor + 15, wide_end)
            confirmed = False
            if w_score >= 0.65 and we2 is not None:
                if idx + 1 >= total_lines:
                    confirmed = True
                else:
                    next_tokens = tokenized_lines[idx + 1]
                    n_score, _, _ = _find_best_window_for_line(
                        next_tokens,
                        asr_words,
                        we2,
                        min(total_asr - 1, we2 + 24),
                    )
                    if n_score >= 0.48 or w_score >= 0.80:
                        confirmed = True
            if confirmed:
                score, w_start, w_end = w_score, ws2, we2

        # Exige match mínimo sólido (menor se colado ao cursor, maior se exigir salto de palavras)
        gap_words = (w_start - asr_cursor) if w_start is not None else 0
        min_accept = 0.36 if gap_words <= 2 else 0.48

        if score >= min_accept and w_start is not None and w_end is not None:
            asr_cursor = w_end
            anchors.append(
                {
                    "originalIndex": idx,
                    "text": line_text,
                    "asrMatchScore": score,
                    "asrStartMs": int(asr_words[w_start]["startMs"]),
                    "asrEndMs": int(asr_words[w_end - 1]["endMs"]),
                    "asrWordStartIdx": w_start,
                    "asrWordEndIdx": w_end,
                }
            )
        else:
            anchors.append(
                {
                    "originalIndex": idx,
                    "text": line_text,
                    "asrMatchScore": score,
                    "asrStartMs": None,
                    "asrEndMs": None,
                    "asrWordStartIdx": None,
                    "asrWordEndIdx": None,
                }
            )

    matched_indices = [i for i, a in enumerate(anchors) if a["asrWordStartIdx"] is not None]
    removed_flags = [False] * total_lines

    # Nunca descarta versos se menos de 20% da letra casou com o áudio (ex.: idioma diferente ou instrumental)
    if matched_indices and len(matched_indices) >= max(2, int(total_lines * 0.2)):
        first_matched = matched_indices[0]
        last_matched = matched_indices[-1]

        # 1. Cauda inteiramente não cantada após o último verso encontrado
        tail_count = total_lines - 1 - last_matched
        if tail_count >= 1:
            last_asr_end = anchors[last_matched]["asrWordEndIdx"] or total_asr
            remaining_asr_words = total_asr - last_asr_end
            # Só remove a cauda se houver pouquíssima fala não reivindicada no fim (<= 2 palavras)
            if remaining_asr_words <= max(2, tail_count):
                for j in range(last_matched + 1, total_lines):
                    removed_flags[j] = True

        # 2. Cabeçalho não cantado antes do primeiro verso encontrado (apenas se >= 2 versos)
        if first_matched >= 2:
            first_asr_start = anchors[first_matched]["asrWordStartIdx"] or 0
            if first_asr_start <= max(2, first_matched):
                for j in range(0, first_matched):
                    removed_flags[j] = True

        # 3. Blocos internos contíguos (>= 2 versos seguidos) sem match e sem áudio sobrando no intervalo
        i = first_matched
        while i < last_matched:
            if anchors[i]["asrWordStartIdx"] is None:
                run_start = i
                while i < last_matched and anchors[i]["asrWordStartIdx"] is None:
                    i += 1
                run_end = i  # exclusivo
                run_len = run_end - run_start
                if run_len >= 2:
                    prev_w_end = anchors[run_start - 1]["asrWordEndIdx"] or 0
                    next_w_start = anchors[run_end]["asrWordStartIdx"] or prev_w_end
                    unclaimed_in_gap = max(0, next_w_start - prev_w_end)
                    if unclaimed_in_gap <= run_len:
                        for j in range(run_start, run_end):
                            removed_flags[j] = True
            else:
                i += 1

    kept_lines: list[str] = []
    kept_indices: list[int] = []
    kept_anchors: list[dict[str, Any]] = []
    removed_unsung: list[dict[str, Any]] = []

    for idx, anchor in enumerate(anchors):
        if removed_flags[idx]:
            removed_unsung.append(
                {
                    "originalIndex": idx,
                    "text": anchor["text"],
                    "reason": "Verso não detectado no áudio cantado.",
                }
            )
        else:
            kept_lines.append(anchor["text"])
            kept_indices.append(idx)
            kept_anchors.append(anchor)

    if not kept_lines:
        kept_lines = list(clean_lines)
        kept_indices = list(range(total_lines))
        kept_anchors = anchors
        removed_unsung = []

    # Detecta trechos cantados no ASR não reivindicados pela letra, alinhando aos versos conhecidos da música
    claimed_word_indices: set[int] = set()
    for a in kept_anchors:
        ws = a["asrWordStartIdx"]
        we = a["asrWordEndIdx"]
        if ws is not None and we is not None:
            claimed_word_indices.update(range(ws, we))

    unique_candidates: list[tuple[str, list[str]]] = []
    seen_norm_cands: set[str] = set()
    for cand_line, cand_tok in zip(clean_lines, tokenized_lines):
        if len(cand_tok) < 2:
            continue
        key = " ".join(cand_tok)
        if key not in seen_norm_cands:
            seen_norm_cands.add(key)
            unique_candidates.append((cand_line, cand_tok))

    def emit_phrase(s_i: int, e_i: int, forced_suggestion: str | None = None) -> None:
        c_len = e_i - s_i
        p_start = int(asr_words[s_i]["startMs"])
        p_end = min(duration_ms, int(asr_words[e_i - 1]["endMs"]))
        c_dur = p_end - p_start
        if not ((c_len >= 2 and c_dur >= 900) or (c_len >= 3 and c_dur >= 600)):
            return
        heard_text = " ".join(asr_words[m]["text"] for m in range(s_i, e_i)).strip()
        suggested = forced_suggestion
        if suggested is None and len(tokenize_pt(heard_text)) >= 2:
            best_s = 0.0
            for cand_line, cand_tok in unique_candidates:
                sc = _score_line_against_window(cand_tok, asr_words[s_i:e_i])
                if sc > best_s:
                    best_s = sc
                    suggested = cand_line
            if best_s < 0.58:
                suggested = None
        entry: dict[str, Any] = {
            "startMs": p_start,
            "endMs": p_end,
            "heardText": heard_text,
        }
        if suggested:
            entry["suggestedLine"] = suggested
        unmatched_phrases.append(entry)

    def match_known_at_cursor(pos: int, limit_e: int, min_score: float) -> tuple[float, int | None, int | None, str | None]:
        """Tenta casar exatamente a partir de `pos` usando janela justa ao verso conhecido."""
        best_sc = 0.0
        best_we: int | None = None
        best_line: str | None = None
        if pos >= limit_e:
            return 0.0, None, None, None
        remaining = limit_e - pos
        for cand_line, cand_tok in unique_candidates:
            n_tok = len(cand_tok)
            if n_tok > remaining + 1:
                continue
            min_win = max(2, n_tok - 1)
            max_win = min(remaining, n_tok + 1)
            for win_len in range(min_win, max_win + 1):
                we = pos + win_len
                if we > limit_e:
                    break
                sc = _score_line_against_window(cand_tok, asr_words[pos:we])
                if sc > best_sc:
                    best_sc = sc
                    best_we = we
                    best_line = cand_line
        if best_sc >= min_score and best_we is not None:
            return best_sc, pos, best_we, best_line
        return 0.0, None, None, None

    unmatched_phrases: list[dict[str, Any]] = []
    w_idx = 0
    while w_idx < total_asr:
        if w_idx not in claimed_word_indices:
            run_s = w_idx
            while w_idx < total_asr and w_idx not in claimed_word_indices:
                w_idx += 1
            run_e = w_idx

            cursor = run_s
            while cursor < run_e:
                sc, ws, we, sug_line = match_known_at_cursor(cursor, run_e, min_score=0.60)
                if ws is not None and we is not None and sug_line is not None and sc >= 0.60:
                    emit_phrase(ws, we, forced_suggestion=sug_line)
                    cursor = we
                    continue

                # Sem verso conhecido exato em `cursor`: avança até pausa, tamanho de verso ou início de verso conhecido
                cut = run_e
                for k in range(cursor + 1, run_e):
                    gap_ms = int(asr_words[k]["startMs"]) - int(asr_words[k - 1]["endMs"])
                    chunk_span = int(asr_words[k]["endMs"]) - int(asr_words[cursor]["startMs"])
                    if gap_ms >= 550 or (k - cursor) >= 9 or chunk_span >= 5_500:
                        cut = k
                        break
                    ah_sc, ah_ws, _, _ = match_known_at_cursor(k, run_e, min_score=0.65)
                    if ah_ws == k and ah_sc >= 0.65:
                        cut = k
                        break

                emit_phrase(cursor, cut)
                cursor = cut
        else:
            w_idx += 1

    return {
        "keptLines": kept_lines,
        "keptOriginalIndices": kept_indices,
        "lineAnchors": kept_anchors,
        "removedUnsungLines": removed_unsung,
        "unmatchedAudioPhrases": unmatched_phrases,
    }


def _retime_line_words(line: dict[str, Any], new_start: int, new_end: int) -> None:
    line["startMs"] = new_start
    line["endMs"] = new_end
    words = line.get("words") or []
    if not words:
        return
    chars_total = sum(max(1, len(str(w.get("text", "")))) for w in words)
    span = max(len(words), new_end - new_start)
    cursor = new_start
    for idx, word in enumerate(words):
        w_len = max(1, int(span * (max(1, len(str(word.get("text", "")))) / max(1, chars_total))))
        t0 = min(cursor, new_end)
        t1 = new_end if idx == len(words) - 1 else min(new_end, t0 + w_len)
        word["t0"] = t0
        word["t1"] = max(t0, t1)
        cursor = min(new_end, max(t0, t1))


def _evaluate_line_issue(
    line: dict[str, Any],
    anchor: dict[str, Any],
    prob: float | None,
    *,
    ignore_low_prob: bool = False,
) -> tuple[bool, str | None]:
    start_ms = int(line["startMs"])
    end_ms = int(line["endMs"])
    dur_ms = end_ms - start_ms
    words = line.get("words") or []
    word_count = max(1, len(words))

    min_dur = 350 if word_count >= 2 else 220
    if dur_ms < min_dur:
        return True, f"Verso muito curto ({dur_ms}ms)."

    max_dur = max(7_500, word_count * 1_450)
    if dur_ms > max_dur:
        return True, f"Verso esticado ({dur_ms / 1000:.1f}s)."

    asr_score = float(anchor.get("asrMatchScore") or 0.0)
    asr_st = anchor.get("asrStartMs")
    asr_en = anchor.get("asrEndMs")

    if asr_st is not None and asr_en is not None and asr_score >= 0.45:
        if not ignore_low_prob and prob is not None and prob < 0.25:
            return True, f"Baixa confiança de alinhamento ({int(prob * 100)}%)."
        overlap = min(end_ms, int(asr_en)) - max(start_ms, int(asr_st))
        if overlap <= 0:
            return True, "Tempo desalinhado do áudio cantado (ASR)."
        if abs(start_ms - int(asr_st)) > 2_500 or abs(end_ms - int(asr_en)) > 2_500:
            return True, "Desvio > 2.5s em relação ao vocal cantado (ASR)."

    return False, None


def verify_and_repair_lyrics(
    lyrics_doc: dict[str, Any],
    line_anchors: Sequence[dict[str, Any]],
    aligned_line_probs: Sequence[float | None],
    removed_unsung_lines: Sequence[dict[str, Any]],
    unmatched_audio_phrases: Sequence[dict[str, Any]],
    total_input_lines: int,
    repair_line_fn: Callable[[str, int, int], dict[str, Any] | None] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """
    Executa ate 2 passes de verificacao + auto-reparo usando ancoras ASR para eliminar
    versos esmagados, esticados ou deslocados por pausas instrumentais.
    """
    lines: list[dict[str, Any]] = [dict(l) for l in lyrics_doc.get("lines", [])]
    duration_ms = int(lyrics_doc["durationMs"])
    n_lines = len(lines)

    repaired_flags = [False] * n_lines
    passes_run = 0

    for _pass in range(2):
        passes_run += 1
        changed_in_pass = False

        for i in range(n_lines):
            line = lines[i]
            anchor = line_anchors[i] if i < len(line_anchors) else {}
            prob = aligned_line_probs[i] if i < len(aligned_line_probs) else None

            needs_repair, _reason = _evaluate_line_issue(
                line,
                anchor,
                prob,
                ignore_low_prob=repaired_flags[i],
            )
            if not needs_repair:
                continue

            asr_st = anchor.get("asrStartMs")
            asr_en = anchor.get("asrEndMs")
            asr_score = float(anchor.get("asrMatchScore") or 0.0)
            if asr_st is None or asr_en is None or asr_score < 0.38:
                continue

            asr_st_i = int(asr_st)
            asr_en_i = int(asr_en)
            if asr_en_i <= asr_st_i:
                continue

            # Limites vizinhos estritos garantindo não-sobreposição
            # Se o vizinho seguinte já foi empurrado pelo verso atual ou está esticado,
            # usa o início ASR do vizinho seguinte como limite superior quando disponível.
            min_bound = int(lines[i - 1]["endMs"]) + 20 if i > 0 else 0
            if i + 1 < n_lines:
                next_asr_st = (
                    line_anchors[i + 1].get("asrStartMs")
                    if i + 1 < len(line_anchors)
                    else None
                )
                next_cur_st = int(lines[i + 1]["startMs"])
                # Se a linha seguinte também estava deslocada antes da nossa âncora ASR, usa a âncora ASR dela
                max_bound_candidate = (
                    max(next_cur_st, int(next_asr_st))
                    if next_asr_st is not None and next_cur_st < asr_en_i
                    else next_cur_st
                )
                max_bound = max(min_bound + 220, max_bound_candidate - 20)
            else:
                max_bound = duration_ms

            target_start = max(min_bound, min(max_bound - 200, asr_st_i))
            target_end = min(max_bound, max(target_start + 200, asr_en_i))

            repaired_span_used = False
            if repair_line_fn is not None:
                try:
                    local_res = repair_line_fn(str(line["text"]), asr_st_i, asr_en_i)
                    if local_res is not None:
                        cand_st = int(local_res["startMs"])
                        cand_en = int(local_res["endMs"])
                        cand_dur = cand_en - cand_st
                        words_count = max(1, len(line.get("words") or []))
                        if (
                            cand_st >= asr_st_i - 1_500
                            and cand_en <= asr_en_i + 1_500
                            and cand_dur >= (350 if words_count >= 2 else 220)
                            and cand_dur <= max(7_500, words_count * 1_450)
                        ):
                            c_st = max(min_bound, min(max_bound - 200, cand_st))
                            c_en = min(max_bound, max(c_st + 200, cand_en))
                            if c_en > c_st:
                                _retime_line_words(line, c_st, c_en)
                                repaired_span_used = True
                except Exception:
                    repaired_span_used = False

            if not repaired_span_used:
                _retime_line_words(line, target_start, target_end)

            repaired_flags[i] = True
            changed_in_pass = True

        # Reaplica monotonicidade estrita após cada passe
        for i in range(n_lines):
            cur = lines[i]
            st = max(0, min(duration_ms - 150, int(cur["startMs"])))
            en = min(duration_ms, max(st + 150, int(cur["endMs"])))
            if i > 0 and st < int(lines[i - 1]["endMs"]):
                st = min(duration_ms - 150, int(lines[i - 1]["endMs"]) + 20)
                en = min(duration_ms, max(st + 150, en))
            if st != int(cur["startMs"]) or en != int(cur["endMs"]):
                _retime_line_words(cur, st, en)
            cur["index"] = i

        if not changed_in_pass:
            break

    # Avalia status final por linha e confiança geral
    line_statuses: list[dict[str, Any]] = []
    verified_count = 0
    repaired_count = 0
    warning_count = 0
    confidence_sum = 0.0

    for i, line in enumerate(lines):
        anchor = line_anchors[i] if i < len(line_anchors) else {}
        prob = aligned_line_probs[i] if i < len(aligned_line_probs) else None
        still_bad, reason = _evaluate_line_issue(
            line,
            anchor,
            prob,
            ignore_low_prob=repaired_flags[i],
        )
        asr_score = float(anchor.get("asrMatchScore") or 0.0)

        if still_bad:
            status = "warning"
            warning_count += 1
            conf = max(20, min(69, int(round((asr_score * 50) + ((prob or 0.3) * 20)))))
        elif repaired_flags[i]:
            status = "repaired"
            repaired_count += 1
            conf = max(75, min(98, int(round(65 + asr_score * 33))))
            reason = "Ajustado automaticamente pela âncora vocal (ASR)."
        else:
            status = "verified"
            verified_count += 1
            base_prob = prob if prob is not None else 0.72
            conf = max(70, min(99, int(round(45 + asr_score * 32 + base_prob * 22))))

        confidence_sum += conf
        line_statuses.append(
            {
                "lineIndex": i,
                "status": status,
                "confidence": conf,
                "reason": reason,
            }
        )

    # Recalcula pausas instrumentais reais a partir das linhas verificadas/reparadas
    breaks: list[dict[str, Any]] = []
    if lines and int(lines[0]["startMs"]) >= 2_000:
        breaks.append({"startMs": 0, "endMs": int(lines[0]["startMs"]), "showCountdown": True})

    for i in range(len(lines) - 1):
        cur_end = int(lines[i]["endMs"])
        next_st = int(lines[i + 1]["startMs"])
        if next_st - cur_end >= 5_000:
            breaks.append({"startMs": cur_end, "endMs": next_st, "showCountdown": True})

    overall_confidence = int(round(confidence_sum / max(1, n_lines))) if n_lines > 0 else 0

    updated_doc = {
        **lyrics_doc,
        "instrumentalBreaks": breaks,
        "lines": lines,
    }

    sync_report = {
        "overallConfidence": overall_confidence,
        "totalInputLines": total_input_lines,
        "keptLines": n_lines,
        "verifiedLines": verified_count,
        "repairedLines": repaired_count,
        "warningLines": warning_count,
        "passes": passes_run,
        "removedUnsungLines": list(removed_unsung_lines),
        "unmatchedAudioPhrases": list(unmatched_audio_phrases),
        "lineStatuses": line_statuses,
    }
    return updated_doc, sync_report
