from __future__ import annotations

import math
import struct
import subprocess
import sys
import tempfile
import wave
from array import array
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parents[1]
EXTRACT_SCRIPT = TOOLS_DIR / "extract.py"
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))


def write_wav(path: Path, samples: list[float] | array, sample_rate: int = 16000) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = array("h", (max(-32768, min(32767, int(round(v * 32767)))) for v in samples))
    with wave.open(str(path), "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(sample_rate)
        writer.writeframes(pcm.tobytes())


def sine_samples(
    frequency: float,
    duration: float,
    sample_rate: int = 16000,
    amplitude: float = 0.5,
    phase: float = 0.0,
) -> array:
    count = int(round(duration * sample_rate))
    return array(
        "f",
        (
            amplitude * math.sin(2.0 * math.pi * frequency * i / sample_rate + phase)
            for i in range(count)
        ),
    )


def run_cli(args: list[str], *, timeout: float = 60.0) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(EXTRACT_SCRIPT), *args],
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )


def temp_dir() -> tempfile.TemporaryDirectory[str]:
    return tempfile.TemporaryDirectory(prefix="karascope-chart-test-")
