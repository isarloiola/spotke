"""
Baixa áudio individual ou lista URLs de uma playlist do YouTube usando yt-dlp + FFmpeg local
e retorna metadados limpos em JSON no stdout.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from pathlib import Path
from typing import Any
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

UNAVAILABLE_TITLES = {
    "[private video]",
    "[deleted video]",
    "private video",
    "deleted video",
}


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

    fallback_artist = (
        clean_artist_meta or _clean_uploader_name(uploader) or "Artista Desconhecido"
    )
    fallback_title = clean_raw or "Música Importada"
    return fallback_title, fallback_artist


def _normalize_entry_url(entry: dict[str, Any], fallback_url: str) -> str:
    video_id = str(entry.get("id") or "").strip()
    candidate = str(entry.get("webpage_url") or entry.get("url") or "").strip()
    if candidate.startswith(("http://", "https://")) and is_valid_youtube_url(candidate):
        return candidate
    if video_id:
        return f"https://www.youtube.com/watch?v={video_id}"
    return fallback_url


def list_playlist_entries(raw_url: str, max_items: int = 100) -> dict[str, Any]:
    """Lista entradas de um vídeo único ou playlist do YouTube sem baixar os arquivos."""
    ensure_runtime_tools_on_path()
    import yt_dlp

    safe_limit = max(1, min(200, int(max_items)))
    ydl_opts = {
        "extract_flat": "in_playlist",
        "ignoreerrors": True,
        "quiet": True,
        "no_warnings": True,
        "playlistend": safe_limit,
    }

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(raw_url, download=False)

    if not isinstance(info, dict):
        raise RuntimeError("Não foi possível ler os dados deste link do YouTube.")

    raw_entries = info.get("entries")
    is_playlist = isinstance(raw_entries, list) or "entries" in info

    items_to_parse: list[dict[str, Any]]
    if "entries" in info:
        items_to_parse = [e for e in (info.get("entries") or []) if isinstance(e, dict)]
        playlist_title = str(info.get("title") or "Playlist do YouTube").strip()
    else:
        items_to_parse = [info]
        is_playlist = False
        playlist_title = str(info.get("title") or "Vídeo do YouTube").strip()

    normalized_entries: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for entry in items_to_parse:
        raw_title = str(entry.get("title") or "").strip()
        if raw_title.lower() in UNAVAILABLE_TITLES:
            continue

        video_id = str(entry.get("id") or "").strip()
        if video_id and video_id in seen_ids:
            continue

        entry_url = _normalize_entry_url(entry, raw_url)
        if not is_valid_youtube_url(entry_url):
            continue

        title, artist_display = parse_youtube_title_artist(
            raw_title,
            uploader=entry.get("uploader") or entry.get("channel"),
            artist_meta=entry.get("artist"),
            track_meta=entry.get("track"),
        )

        duration_val = entry.get("duration")
        duration_sec = (
            int(round(float(duration_val)))
            if isinstance(duration_val, (int, float)) and duration_val > 0
            else None
        )

        if video_id:
            seen_ids.add(video_id)

        normalized_entries.append(
            {
                "videoId": video_id,
                "url": entry_url,
                "rawTitle": raw_title or title,
                "title": title,
                "artistDisplay": artist_display,
                "durationSec": duration_sec,
            }
        )
        if len(normalized_entries) >= safe_limit:
            break

    if not normalized_entries:
        raise RuntimeError(
            "Nenhum vídeo disponível foi encontrado neste link ou playlist do YouTube."
        )

    return {
        "isPlaylist": bool(is_playlist),
        "playlistTitle": playlist_title,
        "totalFound": len(normalized_entries),
        "entries": normalized_entries,
    }


def download_single_audio(raw_url: str, output_path: Path) -> dict[str, Any]:
    """Baixa o áudio de um único vídeo do YouTube em MP3 (192 kbps)."""
    tools = ensure_runtime_tools_on_path()
    ffmpeg_bin = tools.get("ffmpeg") or shutil.which("ffmpeg")
    import yt_dlp

    output_path.parent.mkdir(parents=True, exist_ok=True)
    stem_target = output_path.with_suffix("")

    ydl_opts: dict[str, Any] = {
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
    if ffmpeg_bin:
        ydl_opts["ffmpeg_location"] = str(Path(ffmpeg_bin).parent)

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

    return {
        "title": title,
        "artistDisplay": artist_display,
        "durationMs": duration_ms,
        "fileSizeBytes": output_path.stat().st_size,
        "sourceUrl": info.get("webpage_url") or raw_url,
        "videoId": info.get("id") or "",
    }


def _format_friendly_error(exc: Exception) -> str:
    msg = str(exc).strip() or "Falha ao processar link do YouTube."
    if "Sign in to confirm" in msg or "age" in msg.lower():
        return (
            "Este vídeo exige login ou confirmação de idade no YouTube. "
            "Baixe o MP3 manualmente e envie na aba Upload."
        )
    if "Private video" in msg or "Video unavailable" in msg:
        return "Vídeo privado ou indisponível no YouTube."
    return msg


def main() -> int:
    parser = argparse.ArgumentParser(description="YouTube MP3 & Playlist downloader Spotke")
    parser.add_argument("--url", required=True)
    parser.add_argument("--output", required=False)
    parser.add_argument("--list-playlist", action="store_true")
    parser.add_argument("--max-items", type=int, default=100)
    args = parser.parse_args()

    raw_url = args.url.strip()
    if not is_valid_youtube_url(raw_url):
        print("URL inválida. Informe um link válido do YouTube.", file=sys.stderr)
        return 1

    try:
        if args.list_playlist:
            payload = list_playlist_entries(raw_url, max_items=args.max_items)
            print(json.dumps(payload, ensure_ascii=False))
            return 0

        if not args.output:
            print("Informe --output para baixar o áudio MP3.", file=sys.stderr)
            return 1

        payload = download_single_audio(raw_url, Path(args.output).resolve())
        print(json.dumps(payload, ensure_ascii=False))
        return 0
    except Exception as exc:
        print(_format_friendly_error(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
