"""
Baixa áudio individual ou lista URLs de uma playlist / perfil (/playlists) do YouTube
usando yt-dlp + FFmpeg local e retorna metadados limpos em JSON no stdout.
"""

from __future__ import annotations

import argparse
import json
import os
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

SKIP_PLAYLIST_KEYWORDS = (
    "beats",
    "lo-fi beats",
    "lofi beats",
    "curiosidades",
    "fundo",
    "podcasts",
    "podcast",
    "aulas",
    "tutoriais",
    "gameplay",
    "shorts",
    "vlogs",
    "estudar",
)

NON_MUSIC_TITLE_PATTERN = re.compile(
    r"\b("
    r"type\s*beat|free\s*(?:for\s*profit\s*)?beat|freestyle\s*beat|rap\s*beat|hip\s*hop\s*beat|"
    r"instrumental\s*(?:beat|20\d\d)?|karaoke|playback|full\s*album|[áa]lbum\s*completo|"
    r"megamix|\bmix\b|1\s*hour|3\s*horas|relaxante|para\s*estudar|podcast|entrevista|"
    r"document[áa]rio|tutorial|como\s*fazer|react|reagindo|subliminal|idoser|trailer|"
    r"gameplay|compila[çc][ãa]o|status\s*whatsapp"
    r")\b",
    re.IGNORECASE,
)

MIN_SONG_DURATION_SEC = 55
MAX_SONG_DURATION_SEC = 720


class _QuietStderrLogger:
    def debug(self, msg: str) -> None:
        return None

    def info(self, msg: str) -> None:
        return None

    def warning(self, msg: str) -> None:
        return None

    def error(self, msg: str) -> None:
        if msg:
            print(msg, file=sys.stderr)


def _base_ydl_opts() -> dict[str, Any]:
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "logger": _QuietStderrLogger(),
    }
    node_bin = shutil.which("node")
    if node_bin:
        opts["js_runtimes"] = {"node": {"path": node_bin}}
        opts["remote_components"] = ["ejs:github"]
    if os.environ.get("SSL_CERT_FILE"):
        opts["compat_opts"] = ["no-certifi"]
    return opts


def is_valid_youtube_url(raw_url: str) -> bool:
    try:
        parsed = urlparse(raw_url.strip())
    except Exception:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    host = (parsed.hostname or "").lower()
    return host in ALLOWED_YOUTUBE_HOSTS


def is_non_music_playlist(playlist_title: str) -> bool:
    low = (playlist_title or "").strip().lower()
    if not low:
        return False
    for kw in SKIP_PLAYLIST_KEYWORDS:
        if kw in low:
            return True
    return False


def is_non_music_title(raw_title: str) -> bool:
    clean = (raw_title or "").strip()
    if not clean or clean.lower() in UNAVAILABLE_TITLES:
        return True
    return bool(NON_MUSIC_TITLE_PATTERN.search(clean))


def infer_playlist_genre_language(playlist_title: str) -> tuple[str, str]:
    low = (playlist_title or "").strip().lower()
    if any(k in low for k in ("louvor", "senhor", "gospel", "igreja")):
        return "Gospel", "pt-BR"
    if any(k in low for k in ("150 bpm", "funk")):
        return "Funk", "pt-BR"
    if any(k in low for k in ("amém", "amem", "kamaitachi", "viaj")):
        return "Pop / Rap BR", "pt-BR"
    if any(k in low for k in ("lowlife", "lil peep", "sadboy", "trap", "hrdtrp", "xxx", "pqp")):
        return "Emo Rap / Trap", "en-US"
    if any(k in low for k in ("ghost", "nova", "i like her")):
        return "Indie / Alternative", "en-US"
    if "empty notions" in low:
        return "Drum & Bass", "en-US"
    return "Repertório", "auto"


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


def _is_playlist_pointer(entry: dict[str, Any]) -> bool:
    url = str(entry.get("url") or entry.get("webpage_url") or "")
    entry_type = str(entry.get("_type") or "")
    return (
        "playlist?list=" in url
        or (entry_type in ("url", "playlist") and str(entry.get("ie_key") or "") == "YoutubeTab")
    )


def list_playlist_entries(
    raw_url: str,
    max_items: int = 1000,
    filter_music: bool | None = None,
) -> dict[str, Any]:
    """
    Lista entradas de um vídeo único, playlist ou perfil (/playlists) do YouTube sem baixar arquivos.
    """
    ensure_runtime_tools_on_path()
    import yt_dlp

    safe_limit = max(1, min(1000, int(max_items)))
    is_channel_playlists_url = "/playlists" in raw_url.lower()
    should_filter = is_channel_playlists_url if filter_music is None else bool(filter_music)

    ydl_opts = {
        **_base_ydl_opts(),
        "extract_flat": "in_playlist",
        "ignoreerrors": True,
        "playlistend": safe_limit,
    }

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(raw_url, download=False)

        if not isinstance(info, dict):
            raise RuntimeError("Não foi possível ler os dados deste link do YouTube.")

        top_entries = [e for e in (info.get("entries") or []) if isinstance(e, dict)]
        is_channel_playlists = is_channel_playlists_url or (
            len(top_entries) > 0 and all(_is_playlist_pointer(e) for e in top_entries[:5])
        )

        excluded_playlists: list[str] = []
        excluded_counts: dict[str, int] = {
            "unavailable": 0,
            "duplicate": 0,
            "duration_out_of_range": 0,
            "non_music_title": 0,
        }

        playlists_to_scan: list[tuple[str, list[dict[str, Any]]]] = []
        if is_channel_playlists:
            playlist_title = str(info.get("title") or info.get("channel") or "Playlists do Canal").strip()
            for pl_ptr in top_entries:
                pl_title = str(pl_ptr.get("title") or "Playlist").strip()
                if should_filter and is_non_music_playlist(pl_title):
                    excluded_playlists.append(pl_title)
                    continue
                pl_url = _normalize_entry_url(pl_ptr, raw_url)
                if "list=" not in pl_url and pl_ptr.get("id"):
                    pl_url = f"https://www.youtube.com/playlist?list={pl_ptr['id']}"
                pl_info = ydl.extract_info(pl_url, download=False)
                if isinstance(pl_info, dict):
                    sub_entries = [e for e in (pl_info.get("entries") or []) if isinstance(e, dict)]
                    playlists_to_scan.append((pl_title, sub_entries))
            is_playlist = True
        elif "entries" in info:
            playlist_title = str(info.get("title") or "Playlist do YouTube").strip()
            playlists_to_scan.append((playlist_title, top_entries))
            is_playlist = True
        else:
            playlist_title = str(info.get("title") or "Vídeo do YouTube").strip()
            playlists_to_scan.append((playlist_title, [info]))
            is_playlist = False

    normalized_entries: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for pl_title, raw_items in playlists_to_scan:
        inferred_genre, inferred_lang = infer_playlist_genre_language(pl_title)
        for entry in raw_items:
            raw_title = str(entry.get("title") or "").strip()
            video_id = str(entry.get("id") or "").strip()

            if not raw_title or raw_title.lower() in UNAVAILABLE_TITLES:
                excluded_counts["unavailable"] += 1
                continue

            if video_id and video_id in seen_ids:
                excluded_counts["duplicate"] += 1
                continue

            duration_val = entry.get("duration")
            duration_sec = (
                int(round(float(duration_val)))
                if isinstance(duration_val, (int, float)) and duration_val > 0
                else None
            )

            if should_filter:
                if duration_sec is not None and (
                    duration_sec < MIN_SONG_DURATION_SEC or duration_sec > MAX_SONG_DURATION_SEC
                ):
                    excluded_counts["duration_out_of_range"] += 1
                    continue
                if is_non_music_title(raw_title):
                    excluded_counts["non_music_title"] += 1
                    continue

            entry_url = _normalize_entry_url(entry, raw_url)
            if not is_valid_youtube_url(entry_url):
                excluded_counts["unavailable"] += 1
                continue

            title, artist_display = parse_youtube_title_artist(
                raw_title,
                uploader=entry.get("uploader") or entry.get("channel"),
                artist_meta=entry.get("artist"),
                track_meta=entry.get("track"),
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
                    "playlistTitle": pl_title,
                    "inferredGenre": inferred_genre,
                    "inferredLanguage": inferred_lang,
                }
            )
            if len(normalized_entries) >= safe_limit:
                break
        if len(normalized_entries) >= safe_limit:
            break

    if not normalized_entries:
        raise RuntimeError(
            "Nenhuma música válida foi encontrada neste link ou playlist do YouTube."
        )

    return {
        "isPlaylist": bool(is_playlist),
        "isChannelPlaylists": bool(is_channel_playlists),
        "playlistTitle": playlist_title,
        "totalFound": len(normalized_entries),
        "excludedPlaylists": excluded_playlists,
        "excludedCounts": excluded_counts,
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
        **_base_ydl_opts(),
        "format": "bestaudio/best",
        "noplaylist": True,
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
    low = msg.lower()
    if "confirm you're not a bot" in low or "confirm you’re not a bot" in low:
        return "O YouTube solicitou verificação anti-bot temporária para este vídeo."
    if (
        "age-restricted" in low
        or "confirm your age" in low
        or "sign in to confirm your age" in low
    ):
        return (
            "Este vídeo exige confirmação de idade no YouTube. "
            "Baixe o MP3 manualmente e envie na aba Upload."
        )
    if "private video" in low or "video unavailable" in low:
        return "Vídeo privado ou indisponível no YouTube."
    return msg


def main() -> int:
    parser = argparse.ArgumentParser(description="YouTube MP3 & Playlist downloader Spotke")
    parser.add_argument("--url", required=True)
    parser.add_argument("--output", required=False)
    parser.add_argument("--list-playlist", action="store_true")
    parser.add_argument("--filter-music", action="store_true")
    parser.add_argument("--no-filter-music", action="store_true")
    parser.add_argument("--max-items", type=int, default=100)
    args = parser.parse_args()

    raw_url = args.url.strip()
    if not is_valid_youtube_url(raw_url):
        print("URL inválida. Informe um link válido do YouTube.", file=sys.stderr)
        return 1

    filter_flag: bool | None = None
    if args.filter_music:
        filter_flag = True
    elif args.no_filter_music:
        filter_flag = False

    try:
        if args.list_playlist:
            payload = list_playlist_entries(
                raw_url,
                max_items=args.max_items,
                filter_music=filter_flag,
            )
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
