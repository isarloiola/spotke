from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class LoudnessAnalysis:
    integrated_lufs: float
    true_peak_dbtp: float
    applied_gain_db: float
    resulting_lufs: float
    resulting_true_peak_dbtp: float


def compute_shared_stem_gain_db(
    measured_lufs: float,
    measured_true_peak_dbtp: float,
    *,
    target_lufs: float = -14.0,
    max_true_peak_dbtp: float = -1.0,
) -> LoudnessAnalysis:
    """
    Calcula o ganho unico em dB aplicado igualmente a `instrumental` e `vocals`.
    Preserva o balanco relativo entre a guia vocal e a base, limitando pelo teto True Peak.
    """
    desired_gain_db = target_lufs - measured_lufs
    headroom_db = max_true_peak_dbtp - measured_true_peak_dbtp
    applied_gain_db = min(desired_gain_db, headroom_db)

    return LoudnessAnalysis(
        integrated_lufs=round(measured_lufs, 2),
        true_peak_dbtp=round(measured_true_peak_dbtp, 2),
        applied_gain_db=round(applied_gain_db, 3),
        resulting_lufs=round(measured_lufs + applied_gain_db, 2),
        resulting_true_peak_dbtp=round(measured_true_peak_dbtp + applied_gain_db, 2),
    )


def build_loudnorm_measure_cmd(
    input_path: Path,
    *,
    target_lufs: float = -14.0,
    target_tp: float = -1.0,
) -> list[str]:
    """Comando FFmpeg pass 1 para medir loudness real (EBU R128) sem re-encodar."""
    return [
        "ffmpeg",
        "-hide_banner",
        "-nostats",
        "-i",
        str(input_path),
        "-af",
        f"loudnorm=I={target_lufs}:TP={target_tp}:LRA=11:print_format=json",
        "-f",
        "null",
        "-",
    ]


def build_apply_gain_and_encode_cmd(
    input_path: Path,
    output_path: Path,
    gain_db: float,
    *,
    codec: str = "aac",
    bitrate: str = "160k",
) -> list[str]:
    """Comando FFmpeg pass 2 aplicando ganho linear identico ao stem e gerando AAC/Opus."""
    codec_name = "libopus" if codec == "opus" else "aac"
    return [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-i",
        str(input_path),
        "-af",
        f"volume={gain_db:.3f}dB,alimiter=limit=-1.0dB",
        "-c:a",
        codec_name,
        "-b:a",
        bitrate,
        "-ar",
        "44100",
        "-ac",
        "2",
        "-movflags",
        "+faststart",
        str(output_path),
    ]


def parse_ffmpeg_loudnorm_json(stderr_output: str) -> tuple[float, float]:
    """Extrai (input_i, input_tp) do JSON emitido pelo filtro loudnorm no stderr do FFmpeg."""
    start = stderr_output.rfind("{")
    end = stderr_output.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("Saida loudnorm do FFmpeg nao contem JSON valido.")
    data = json.loads(stderr_output[start : end + 1])
    return float(data["input_i"]), float(data["input_tp"])


def probe_audio_duration_ms(input_path: Path) -> int:  # pragma: no cover - requer ffprobe
    proc = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(input_path),
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    return int(round(float(proc.stdout.strip()) * 1000))
