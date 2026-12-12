from __future__ import annotations

import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol


@dataclass(frozen=True)
class SeparatedStems:
    instrumental_wav: Path
    vocals_wav: Path
    used_bypass: bool


class StemSeparator(Protocol):
    def separate(
        self,
        raw_mix_path: Path,
        output_dir: Path,
        *,
        provided_instrumental_path: Path | None = None,
    ) -> SeparatedStems: ...


class DemucsSeparator:
    """Separador baseado em HTDemucs/BS-RoFormer com bypass se o compositor enviar base pronta."""

    def __init__(self, model_name: str = "htdemucs_ft") -> None:
        self.model_name = model_name

    def separate(
        self,
        raw_mix_path: Path,
        output_dir: Path,
        *,
        provided_instrumental_path: Path | None = None,
    ) -> SeparatedStems:
        output_dir.mkdir(parents=True, exist_ok=True)
        instrumental_out = output_dir / "instrumental.wav"
        vocals_out = output_dir / "vocals.wav"

        if provided_instrumental_path is not None and provided_instrumental_path.exists():
            shutil.copyfile(provided_instrumental_path, instrumental_out)
            shutil.copyfile(raw_mix_path, vocals_out)
            return SeparatedStems(
                instrumental_wav=instrumental_out,
                vocals_wav=vocals_out,
                used_bypass=True,
            )

        self._run_demucs_cli(raw_mix_path, output_dir, instrumental_out, vocals_out)
        return SeparatedStems(
            instrumental_wav=instrumental_out,
            vocals_wav=vocals_out,
            used_bypass=False,
        )

    def _run_demucs_cli(  # pragma: no cover - requer demucs instalado em GPU
        self,
        raw_mix_path: Path,
        output_dir: Path,
        instrumental_out: Path,
        vocals_out: Path,
    ) -> None:
        subprocess.run(
            [
                "python3",
                "-m",
                "demucs.separate",
                "-n",
                self.model_name,
                "--two-stems=vocals",
                "-o",
                str(output_dir),
                str(raw_mix_path),
            ],
            check=True,
        )
        stem_dir = output_dir / self.model_name / raw_mix_path.stem
        shutil.move(str(stem_dir / "no_vocals.wav"), str(instrumental_out))
        shutil.move(str(stem_dir / "vocals.wav"), str(vocals_out))
