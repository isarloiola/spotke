from __future__ import annotations

from pathlib import Path
from typing import Any


def select_chorus_window(
    lyrics_doc: dict[str, Any],
    *,
    max_duration_ms: int = 45_000,
) -> tuple[int, int]:
    """
    Seleciona a melhor janela (preferindo o refrao) para o video vertical 9:16
    de Reels/TikTok dentro do limite de `max_duration_ms`.
    """
    duration_ms = int(lyrics_doc.get("durationMs", 45_000))
    lines: list[dict[str, Any]] = lyrics_doc.get("lines", [])
    if not lines:
        return (0, min(duration_ms, max_duration_ms))

    chorus_lines = [
        line for line in lines if "refrao" in str(line.get("section", "")).lower()
    ]
    anchor_lines = chorus_lines if chorus_lines else lines

    start_ms = max(0, int(anchor_lines[0]["startMs"]) - 800)
    end_ms = min(duration_ms, int(anchor_lines[-1]["endMs"]) + 1_000)

    if end_ms - start_ms > max_duration_ms:
        end_ms = min(duration_ms, start_ms + max_duration_ms)
    elif end_ms - start_ms < 15_000 and duration_ms > 15_000:
        # Expande ate ~30s se o refrao for curto, mantendo o contexto da musica
        end_ms = min(duration_ms, start_ms + min(max_duration_ms, 30_000))

    if end_ms <= start_ms:
        return (0, min(duration_ms, max_duration_ms))

    return (start_ms, end_ms)


def format_ass_timestamp(ms: int) -> str:
    """Formata milissegundos no padrao ASS (`H:MM:SS.cc`)."""
    safe_ms = max(0, ms)
    total_cs = round(safe_ms / 10)
    cs = total_cs % 100
    total_sec = total_cs // 100
    sec = total_sec % 60
    total_min = total_sec // 60
    mins = total_min % 60
    hours = total_min // 60
    return f"{hours}:{mins:02d}:{sec:02d}.{cs:02d}"


def build_ass_karaoke_script(
    lyrics_doc: dict[str, Any],
    *,
    title: str,
    artist_display: str,
    composer_handle: str,
    clip_start_ms: int,
    clip_end_ms: int,
) -> str:
    """
    Gera roteiro ASS (`1080x1920`) com legenda karaoke palavra por palavra (`\\kf`)
    sincronizada relativa ao recorte [clip_start_ms, clip_end_ms].
    """
    clip_span_ms = max(1_000, clip_end_ms - clip_start_ms)
    end_ts = format_ass_timestamp(clip_span_ms)

    header = "\n".join(
        [
            "[Script Info]",
            "Title: Spotke Kit Vertical 9:16",
            "ScriptType: v4.00+",
            "PlayResX: 1080",
            "PlayResY: 1920",
            "ScaledBorderAndShadow: yes",
            "",
            "[V4+ Styles]",
            "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
            "Style: Header,Arial,44,&H00FFFFFF,&H00FFFFFF,&H0009090B,&H80000000,1,0,0,0,100,100,0,0,1,3,0,8,60,60,140,1",
            "Style: Karaoke,Arial,68,&H000BB9F5,&H00F4F4F5,&H0009090B,&H80000000,1,0,0,0,100,100,0,0,1,4,2,5,70,70,0,1",
            "Style: Footer,Arial,34,&H00D4D4D8,&H00D4D4D8,&H0009090B,&H80000000,0,0,0,0,100,100,0,0,1,2,0,2,60,60,120,1",
            "",
            "[Events]",
            "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
            f"Dialogue: 0,0:00:00.00,{end_ts},Header,,0,0,0,,{title} — {artist_display} ({composer_handle})",
            f"Dialogue: 0,0:00:00.00,{end_ts},Footer,,0,0,0,,Cante minha musica nos bares parceiros Spotke",
        ]
    )

    events: list[str] = []
    for line in lyrics_doc.get("lines", []):
        l_start = int(line["startMs"])
        l_end = int(line["endMs"])
        if l_end <= clip_start_ms or l_start >= clip_end_ms:
            continue

        rel_start = max(0, l_start - clip_start_ms)
        rel_end = min(clip_span_ms, l_end - clip_start_ms)
        if rel_end <= rel_start:
            continue

        karaoke_parts: list[str] = []
        for word in line.get("words", []):
            w_span_ms = max(50, int(word["t1"]) - int(word["t0"]))
            cs = max(1, round(w_span_ms / 10))
            karaoke_parts.append(f"{{\\kf{cs}}}{word['text']}")

        text_payload = " ".join(karaoke_parts) if karaoke_parts else str(line.get("text", ""))
        events.append(
            f"Dialogue: 1,{format_ass_timestamp(rel_start)},{format_ass_timestamp(rel_end)},Karaoke,,0,0,0,,{text_payload}"
        )

    return header + ("\n" + "\n".join(events) if events else "") + "\n"


def build_vertical_video_ffmpeg_cmd(
    instrumental_path: Path,
    ass_path: Path,
    output_mp4_path: Path,
    *,
    clip_start_ms: int,
    clip_end_ms: int,
) -> list[str]:
    """Comando FFmpeg para renderizar MP4 1080x1920 (9:16) com base -14 LUFS e legenda ASS."""
    start_sec = max(0.0, clip_start_ms / 1000.0)
    duration_sec = max(1.0, (clip_end_ms - clip_start_ms) / 1000.0)
    escaped_ass = str(ass_path).replace("\\", "/")

    return [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-f",
        "lavfi",
        "-i",
        f"color=c=#09090b:s=1080x1920:r=30:d={duration_sec:.2f}",
        "-ss",
        f"{start_sec:.3f}",
        "-t",
        f"{duration_sec:.3f}",
        "-i",
        str(instrumental_path),
        "-vf",
        f"ass={escaped_ass}",
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-movflags",
        "+faststart",
        str(output_mp4_path),
    ]
