"""
Baixa áudio de uma URL do YouTube como MP3 usando yt-dlp + FFmpeg local
e retorna os metadados limpos em JSON no stdout.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

KIT_DIR = Path(__file__).resolve().parent
if str(KIT_DIR) not in sys.path:
    sys.path.insert(0, str(KIT_DIR))

from process_track_job import (  # noqa: E402
    ensure_runtime_tools_on_path,
    probe_audio_duration_ms,
)

ALLOWED_YOUTUBE_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtu.be",
}

NOISE_SUFFIX_PATTERN = re.compile(
    r"\s*(?:\(|\[)\s*(?:"
    r"official\s+(?:music\s+)?video|official\s+audio|official\s+lyric\s+video|lyric\s+video|lyrics|"
    r"clipe\s+oficial|v[íi]deo\s+oficial|[áa]udio\s+oficial|ao\s+vivo|live(?:\s+at.*?)?|"
    r"hd|4k|hq|remastered(?:\s+\d+)?|legendado|tradu[çc][ãa]o|feat\.?.*?|ft\.?.*?"
    r")\s*(?:\)|\])\s*",
    re.IGNORECASE,
)


def is_valid_youtube_url(raw_url: str) -> bool:
    try:
        parsed = urlparse(raw_url.strip())
    except Exception:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    host = (parsed.hostname or "").lower()
    return host in ALLOWED_YOUTUBE_HOSTS


def _clean_uploader_name(uploader: str | None) -> str:
    if not uploader:
        return ""
    cleaned = re.sub(r"\s*-\s*Topic$", "", uploader, flags=re.IGNORECASE).strip()
    cleaned = re.sub(r"VEVO$", "", cleaned, flags=re.IGNORECASE).strip()
    return cleaned


def parse_youtube_title_artist(
    raw_title: str,
    uploader: str | None = None,
    artist_meta: str | None = None,
    track_meta: str | None = None,
) -> tuple[str, str]:
    """Extrai (title, artistDisplay) limpos a partir dos metadados do YouTube."""
    clean_raw = NOISE_SUFFIX_PATTERN.sub(" ", raw_title or "").strip()
    clean_raw = re.sub(r"\s*\|.*$", "", clean_raw).strip()
    clean_raw = re.sub(r"\s{2,}", " ", clean_raw).strip(" -–—")

    clean_artist_meta = (artist_meta or "").split(",")[0].strip()
    clean_track_meta = NOISE_SUFFIX_PATTERN.sub(" ", track_meta or "").strip()
    if clean_artist_meta and clean_track_meta:
        return clean_track_meta, clean_artist_meta

    for sep in (" - ", " – ", " — "):
        if sep in clean_raw:
            left, right = clean_raw.split(sep, 1)
            artist_part = left.strip()
            title_part = right.strip()
            if artist_part and title_part:
                return title_part, artist_part

    fallback_artist = clean_artist_meta or _clean_uploader_name(uploader) or "Artista Desconhecido"
    fallback_title = clean_raw or "Música Importada"
    return fallback_title, fallback_artist


def main() -> int:
    parser = argparse.ArgumentParser(description="YouTube MP3 downloader Spotke")
    parser.add_argument("--url", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()

    raw_url = args.url.strip()
    if not is_valid_youtube_url(raw_url):
        print("URL inválida. Informe um link válido do YouTube.", file=sys.stderr)
        return 1

    output_path = Path(args.output).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    stem_target = output_path.with_suffix("")

    try:
        ensure_runtime_tools_on_path()
        import yt_dlp

        ydl_opts = {
            "format": "bestaudio/best",
            "noplaylist": True,
            "quiet": True,
            "no_warnings": True,
            "outtmpl": f"{stem_target}.%(ext)s",
            "postprocessors": [
                {
                    "key": "FFmpegExtractAudio",
                    "preferredcodec": "mp3",
                    "preferredquality": "192",
                }
            ],
        }

        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(raw_url, download=True)
            if isinstance(info, dict) and "entries" in info:
                entries = [e for e in (info.get("entries") or []) if e]
                info = entries[0] if entries else {}

        final_mp3 = Path(f"{stem_target}.mp3")
        if not final_mp3.exists() or final_mp3.stat().st_size <= 0:
            raise RuntimeError("O arquivo MP3 não foi gerado após a extração.")

        if final_mp3 != output_path:
            final_mp3.replace(output_path)

        duration_ms = probe_audio_duration_ms(output_path)
        title, artist_display = parse_youtube_title_artist(
            str(info.get("title") or ""),
            uploader=info.get("uploader") or info.get("channel"),
            artist_meta=info.get("artist"),
            track_meta=info.get("track"),
        )

        payload = {
            "title": title,
            "artistDisplay": artist_display,
            "durationMs": duration_ms,
            "fileSizeBytes": output_path.stat().st_size,
            "sourceUrl": info.get("webpage_url") or raw_url,
            "videoId": info.get("id") or "",
        }
        print(json.dumps(payload, ensure_ascii=False))
        return 0
    except Exception as exc:
        msg = str(exc).strip() or "Falha ao baixar áudio do YouTube."
        if "Sign in to confirm" in msg or "age" in msg.lower():
            msg = "Este vídeo exige login ou confirmação de idade no YouTube. Baixe o MP3 manualmente e envie na aba Upload."
        elif "Private video" in msg or "Video unavailable" in msg:
            msg = "Vídeo privado ou indisponível no YouTube."
        print(msg, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
