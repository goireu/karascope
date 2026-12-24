"""Lecture/écriture WAV PCM et utilitaires audio en Python standard uniquement."""

from __future__ import annotations

import hashlib
import math
import struct
import wave
from array import array
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator

from .errors import AudioInputError


@dataclass(frozen=True)
class WavInfo:
    sample_rate: int
    channels: int
    sample_width: int
    frames: int
    duration: float


def inspect_wav(path: Path) -> WavInfo:
    try:
        with wave.open(str(path), "rb") as reader:
            channels = reader.getnchannels()
            sample_rate = reader.getframerate()
            sample_width = reader.getsampwidth()
            frames = reader.getnframes()
            compression = reader.getcomptype()
    except (wave.Error, EOFError, OSError) as exc:
        raise AudioInputError(
            f"Audio illisible ou non WAV PCM : {path} ({exc}). En mode hors-ligne, fournissez un WAV PCM."
        ) from exc
    if compression != "NONE":
        raise AudioInputError(f"Compression WAV non prise en charge ({compression}) : {path}.")
    if channels < 1 or sample_rate < 1 or frames < 1:
        raise AudioInputError(f"WAV vide ou invalide : {path}.")
    if sample_width not in (1, 2, 3, 4):
        raise AudioInputError(f"Largeur d'échantillon WAV non prise en charge ({sample_width} octets) : {path}.")
    return WavInfo(
        sample_rate=sample_rate,
        channels=channels,
        sample_width=sample_width,
        frames=frames,
        duration=frames / float(sample_rate),
    )


def _decode_samples(raw: bytes, sample_width: int) -> array:
    """Décode un bloc PCM little-endian en flottants mono ? Non : entrelacé -1..1."""

    if sample_width == 1:
        values = array("f", ((b - 128) / 128.0 for b in raw))
    elif sample_width == 2:
        ints = array("h")
        ints.frombytes(raw)
        if struct.unpack("=H", b"\x01\x00")[0] != 1:  # pragma: no cover - plateforme big-endian
            ints.byteswap()
        values = array("f", (v / 32768.0 for v in ints))
    elif sample_width == 3:
        out = array("f")
        for offset in range(0, len(raw), 3):
            chunk = raw[offset : offset + 3]
            if len(chunk) < 3:
                break
            value = chunk[0] | (chunk[1] << 8) | (chunk[2] << 16)
            if value & 0x800000:
                value -= 0x1000000
            out.append(value / 8388608.0)
        values = out
    else:
        ints = array("i")
        ints.frombytes(raw)
        if struct.unpack("=H", b"\x01\x00")[0] != 1:  # pragma: no cover
            ints.byteswap()
        values = array("f", (v / 2147483648.0 for v in ints))
    return values


def _downmix(values: array, channels: int) -> array:
    if channels == 1:
        return values
    mono = array("f")
    total = len(values) - (len(values) % channels)
    scale = 1.0 / channels
    for index in range(0, total, channels):
        acc = 0.0
        for c in range(channels):
            acc += values[index + c]
        mono.append(acc * scale)
    return mono


def iter_wav_chunks(
    path: Path, chunk_seconds: float, *, info: WavInfo | None = None
) -> Iterator[tuple[int, int, array]]:
    """Lit un WAV par blocs mono sans charger tout l'audio en mémoire.

    Retourne (index_segment, total_segments, échantillons mono -1..1).
    """

    wav_info = info or inspect_wav(path)
    frames_per_chunk = max(1, int(round(chunk_seconds * wav_info.sample_rate)))
    total_segments = max(1, math.ceil(wav_info.frames / frames_per_chunk))
    try:
        with wave.open(str(path), "rb") as reader:
            for index in range(total_segments):
                raw = reader.readframes(frames_per_chunk)
                if not raw:
                    break
                decoded = _decode_samples(raw, wav_info.sample_width)
                yield index, total_segments, _downmix(decoded, wav_info.channels)
    except (wave.Error, OSError) as exc:
        raise AudioInputError(f"Lecture audio impossible : {path} ({exc}).") from exc


def read_wav_mono(path: Path) -> tuple[int, array]:
    info = inspect_wav(path)
    mono = array("f")
    for _, _, chunk in iter_wav_chunks(path, max(1.0, info.duration), info=info):
        mono.extend(chunk)
    return info.sample_rate, mono


def resample_mono(samples: array, source_rate: int, target_rate: int) -> array:
    """Rééchantillonne en mono ; moyenne par blocs pour les ratios entiers, sinon linéaire."""

    if source_rate == target_rate:
        return array("f", samples)
    if target_rate <= 0 or source_rate <= 0:
        raise ValueError("Fréquences d'échantillonnage invalides.")
    if source_rate % target_rate == 0:
        factor = source_rate // target_rate
        if factor <= 16:
            out = array("f")
            limit = len(samples) - (len(samples) % factor)
            inv = 1.0 / factor
            for index in range(0, limit, factor):
                acc = 0.0
                for j in range(factor):
                    acc += samples[index + j]
                out.append(acc * inv)
            return out
    ratio = source_rate / target_rate
    out_count = max(1, int(round(len(samples) * target_rate / source_rate)))
    out = array("f")
    last = len(samples) - 1
    for i in range(out_count):
        position = i * ratio
        left = int(position)
        frac = position - left
        if left >= last:
            out.append(samples[last] if samples else 0.0)
        else:
            a = samples[left]
            b = samples[left + 1]
            out.append(a + (b - a) * frac)
    return out


def write_wav_mono(path: Path, samples: array, sample_rate: int) -> None:
    """Écrit un WAV PCM 16 bits mono, sans charger de copie intermédiaire inutile."""

    path.parent.mkdir(parents=True, exist_ok=True)
    ints = array("h", (max(-32768, min(32767, int(round(value * 32767.0)))) for value in samples))
    if struct.unpack("=H", b"\x01\x00")[0] != 1:  # pragma: no cover
        ints.byteswap()
    with wave.open(str(path), "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(sample_rate)
        writer.writeframes(ints.tobytes())


def samples_to_pcm16(samples: array) -> bytes:
    ints = array("h", (max(-32768, min(32767, int(round(value * 32767.0)))) for value in samples))
    if struct.unpack("=H", b"\x01\x00")[0] != 1:  # pragma: no cover
        ints.byteswap()
    return ints.tobytes()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def rms(samples: array) -> float:
    if not samples:
        return 0.0
    return math.sqrt(sum(value * value for value in samples) / len(samples))


def midi_to_hz(midi: float) -> float:
    return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))


def hz_to_midi(hz: float) -> float:
    return 69.0 + 12.0 * math.log2(hz / 440.0)


def hz_to_cents_error(hz: float, reference_hz: float) -> float:
    return 1200.0 * math.log2(hz / reference_hz)
