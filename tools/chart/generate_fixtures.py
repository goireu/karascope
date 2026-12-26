#!/usr/bin/env python3
"""Génère les WAV synthétiques déterministes du corpus (dossier corpus/audio)."""

from __future__ import annotations

import argparse
import hashlib
import sys
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from karascope_chart.audio import write_wav_mono  # noqa: E402
from karascope_chart.synthesis import SAMPLE_RATE, SYNTHETIC_GENERATORS  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Génère les fixtures WAV synthétiques déterministes du corpus (#56, #70).")
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=TOOLS_DIR / "corpus" / "audio",
        help="dossier de sortie (défaut : tools/chart/corpus/audio)",
    )
    args = parser.parse_args(argv)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    for excerpt_id, generator in SYNTHETIC_GENERATORS.items():
        path = args.out_dir / f"{excerpt_id}.wav"
        write_wav_mono(path, generator(), SAMPLE_RATE)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        print(f"{excerpt_id}.wav {path.stat().st_size} octets sha256={digest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
