"""Extraction F0 : interfaces, adaptateurs optionnels et moteurs de référence purs Python.

Les moteurs intégrés (`crepe-reference`, `pyin-reference`) sont déterministes et ne
remplacent pas les vrais réseaux CREPE (torchcrepe) ni librosa.pyin : ils permettent
de tester toute la chaîne hors ligne, sans GPU ni téléchargement de poids. Quand
torchcrepe ou librosa sont installés et que KARASCOPE_CHART_FORCE_BUILTIN n'est pas
défini, l'adaptateur réel correspondant est utilisé.
"""

from __future__ import annotations

import csv
import importlib.util
import logging
import math
import os
import time
from array import array
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from .audio import read_wav_mono, resample_mono
from .errors import BackendError
from .fft import fft, ifft

TARGET_SAMPLE_RATE = 16000
DEFAULT_FRAME_SIZE = 1024
DEFAULT_HOP_MS = 25.0


@dataclass(frozen=True)
class F0Frame:
    t: float
    hz: float
    confidence: float


@dataclass
class F0Result:
    frames: list[F0Frame]
    backend_requested: str
    backend: str
    engine: str
    elapsed_seconds: float
    frame_size: int
    hop_ms: float
    fmin: float
    fmax: float
    warnings: list[str]


def _next_power_of_two(value: int) -> int:
    power = 1
    while power < value:
        power <<= 1
    return power


def _frame_size_for(fmin: float, sample_rate: int) -> int:
    needed = int(math.ceil(3.0 * sample_rate / max(fmin, 1.0))) + 2
    return max(DEFAULT_FRAME_SIZE, _next_power_of_two(needed))


def _hann(size: int) -> list[float]:
    if size == 1:
        return [1.0]
    return [0.5 - 0.5 * math.cos(2.0 * math.pi * index / (size - 1)) for index in range(size)]


def _prepare_frame(samples: array, center: int, size: int, window: list[float]) -> list[float]:
    start = center - size // 2
    length = len(samples)
    frame = [0.0] * size
    for index in range(size):
        pos = start + index
        if 0 <= pos < length:
            frame[index] = samples[pos] * window[index]
    return frame


def _frame_rms(frame: list[float]) -> float:
    if not frame:
        return 0.0
    return math.sqrt(sum(value * value for value in frame) / len(frame))


def _spectral_pitch(
    frame: list[float],
    *,
    sample_rate: int,
    fmin: float,
    fmax: float,
    size: int,
) -> tuple[float, float]:
    if _frame_rms(frame) < 1e-4:
        return 0.0, 0.0
    spectrum = fft([complex(value, 0.0) for value in frame])
    half = size // 2
    power = [coefficient.real * coefficient.real + coefficient.imag * coefficient.imag for coefficient in spectrum[:half]]
    total_power = sum(power)
    if total_power <= 1e-12:
        return 0.0, 0.0
    kmin = max(1, int(math.floor(fmin * size / sample_rate)))
    kmax = min(half - 2, int(math.ceil(fmax * size / sample_rate)))
    if kmax <= kmin:
        return 0.0, 0.0
    peak_bin = max(range(kmin, kmax + 1), key=lambda index: power[index])
    peak_power = power[peak_bin]
    if peak_power <= 1e-12:
        return 0.0, 0.0
    a = power[peak_bin - 1]
    b = peak_power
    c = power[peak_bin + 1]
    if a > 0.0 and b > 0.0 and c > 0.0:
        la, lb, lc = math.log(a), math.log(b), math.log(c)
        denominator = la - 2.0 * lb + lc
        delta = 0.5 * (la - lc) / denominator if abs(denominator) > 1e-12 else 0.0
    else:
        delta = 0.0
    delta = max(-0.5, min(0.5, delta))
    frequency = (peak_bin + delta) * sample_rate / size
    band = sum(power[max(0, peak_bin - 2) : min(half, peak_bin + 3)])
    concentration = band / total_power
    confidence = max(0.0, min(1.0, (concentration - 0.10) / 0.45))
    if confidence < 0.15 or not math.isfinite(frequency):
        return 0.0, confidence
    return frequency, confidence


def _autocorrelation_pitch(
    frame: list[float],
    *,
    sample_rate: int,
    fmin: float,
    fmax: float,
    size: int,
) -> tuple[float, float]:
    rms_value = _frame_rms(frame)
    if rms_value < 1e-4:
        return 0.0, 0.0
    spectrum = fft([complex(value, 0.0) for value in frame])
    power_complex = [complex(value.real * value.real + value.imag * value.imag, 0.0) for value in spectrum]
    autocorr = ifft(power_complex)
    r0 = autocorr[0].real
    if r0 <= 1e-12:
        return 0.0, 0.0
    lag_min = max(1, int(math.floor(sample_rate / fmax)))
    lag_max = min(size // 2 - 1, int(math.ceil(sample_rate / fmin)))
    if lag_max <= lag_min + 1:
        return 0.0, 0.0
    differences: list[float] = []
    for tau in range(1, lag_max + 1):
        difference = 2.0 * (r0 - autocorr[tau].real)
        differences.append(max(0.0, difference))
    cmndf = [1.0] * lag_max
    running = 0.0
    for index, difference in enumerate(differences):
        running += difference
        cmndf[index] = difference * (index + 1) / running if running > 0.0 else 1.0
    best_tau = lag_min
    best_value = float("inf")
    for tau in range(lag_min, lag_max + 1):
        value = cmndf[tau - 1]
        if tau < lag_max and value < cmndf[tau - 2] and value <= cmndf[tau]:
            if value < 0.25:
                best_tau, best_value = tau, value
                break
        if value < best_value:
            best_tau, best_value = tau, value
    if 1 < best_tau < lag_max:
        a = cmndf[best_tau - 2]
        b = cmndf[best_tau - 1]
        c = cmndf[best_tau]
        denominator = a - 2.0 * b + c
        delta = 0.5 * (a - c) / denominator if abs(denominator) > 1e-12 else 0.0
        delta = max(-0.5, min(0.5, delta))
    else:
        delta = 0.0
    frequency = sample_rate / (best_tau + delta)
    confidence = max(0.0, min(1.0, 1.0 - best_value))
    if confidence < 0.20 or not math.isfinite(frequency):
        return 0.0, confidence
    return frequency, confidence


BuiltinPitchFn = Callable[..., tuple[float, float]]


def _builtin_frames(
    audio_path: Path,
    *,
    algorithm: BuiltinPitchFn,
    fmin: float,
    fmax: float,
    hop_ms: float,
) -> tuple[list[F0Frame], int]:
    source_rate, source_samples = read_wav_mono(audio_path)
    samples = resample_mono(source_samples, source_rate, TARGET_SAMPLE_RATE)
    size = _frame_size_for(fmin, TARGET_SAMPLE_RATE)
    window = _hann(size)
    hop_samples = max(1, int(round(TARGET_SAMPLE_RATE * hop_ms / 1000.0)))
    frames: list[F0Frame] = []
    if len(samples) == 0:
        return frames, size
    for center in range(0, len(samples), hop_samples):
        frame = _prepare_frame(samples, center, size, window)
        frequency, confidence = algorithm(
            frame,
            sample_rate=TARGET_SAMPLE_RATE,
            fmin=fmin,
            fmax=fmax,
            size=size,
        )
        if not math.isfinite(confidence):
            confidence = 0.0
        confidence = max(0.0, min(1.0, confidence))
        if not math.isfinite(frequency) or frequency <= 0.0:
            frequency = 0.0
        t = round(center / TARGET_SAMPLE_RATE, 6)
        frames.append(F0Frame(t=t, hz=frequency, confidence=confidence))
    return frames, size


def _real_librosa_available() -> bool:
    if os.environ.get("KARASCOPE_CHART_FORCE_BUILTIN"):
        return False
    return importlib.util.find_spec("librosa") is not None and importlib.util.find_spec("numpy") is not None


def _real_torchcrepe_available() -> bool:
    if os.environ.get("KARASCOPE_CHART_FORCE_BUILTIN"):
        return False
    return (
        importlib.util.find_spec("torch") is not None
        and importlib.util.find_spec("torchcrepe") is not None
    )


def _extract_real_librosa(
    audio_path: Path, *, fmin: float, fmax: float, hop_ms: float
) -> list[F0Frame]:
    """Adaptateur librosa.pyin (non exécuté dans l'environnement sans librosa)."""

    import librosa  # type: ignore
    import numpy as np  # type: ignore

    source_rate, source_samples = read_wav_mono(audio_path)
    samples = resample_mono(source_samples, source_rate, TARGET_SAMPLE_RATE)
    y = np.asarray(samples, dtype=np.float32)
    hop_length = max(1, int(round(TARGET_SAMPLE_RATE * hop_ms / 1000.0)))
    frame_length = 1024
    f0, voiced_flag, voiced_probs = librosa.pyin(
        y,
        fmin=fmin,
        fmax=fmax,
        sr=TARGET_SAMPLE_RATE,
        frame_length=frame_length,
        hop_length=hop_length,
    )
    times = librosa.frames_to_time(np.arange(len(f0)), sr=TARGET_SAMPLE_RATE, hop_length=hop_length)
    frames: list[F0Frame] = []
    for index in range(len(f0)):
        pitch = float(f0[index]) if f0[index] is not None else 0.0
        probability = float(voiced_probs[index]) if voiced_probs[index] is not None else 0.0
        if not math.isfinite(pitch) or pitch <= 0.0:
            pitch = 0.0
        if not math.isfinite(probability):
            probability = 0.0
        frames.append(
            F0Frame(
                t=round(float(times[index]), 6),
                hz=pitch,
                confidence=max(0.0, min(1.0, probability if voiced_flag[index] else 0.0)),
            )
        )
    return frames


def _extract_real_torchcrepe(
    audio_path: Path, *, fmin: float, fmax: float, hop_ms: float, device: str = "cpu"
) -> list[F0Frame]:
    """Adaptateur torchcrepe (non exécuté dans l'environnement sans torch/torchcrepe)."""

    import torch  # type: ignore
    import torchcrepe  # type: ignore

    source_rate, source_samples = read_wav_mono(audio_path)
    samples = resample_mono(source_samples, source_rate, TARGET_SAMPLE_RATE)
    audio = torch.tensor(list(samples), dtype=torch.float32).unsqueeze(0)
    hop_length = max(1, int(round(TARGET_SAMPLE_RATE * hop_ms / 1000.0)))
    resolved_device = device if device in ("cpu", "cuda") else "cpu"
    if resolved_device == "cuda" and not torch.cuda.is_available():
        resolved_device = "cpu"
    pitch, periodicity = torchcrepe.predict(
        audio,
        TARGET_SAMPLE_RATE,
        hop_length=hop_length,
        fmin=fmin,
        fmax=fmax,
        model="full",
        batch_size=512,
        device=resolved_device,
        return_periodicity=True,
    )
    pitch_values = pitch.squeeze(0).detach().cpu().tolist()
    confidence_values = periodicity.squeeze(0).detach().cpu().tolist()
    frames: list[F0Frame] = []
    for index, (pitch_value, confidence_value) in enumerate(zip(pitch_values, confidence_values)):
        frequency = float(pitch_value)
        confidence = float(confidence_value)
        if not math.isfinite(frequency) or frequency <= 0.0:
            frequency = 0.0
        if not math.isfinite(confidence):
            confidence = 0.0
        frames.append(
            F0Frame(
                t=round(index * hop_length / TARGET_SAMPLE_RATE, 6),
                hz=frequency,
                confidence=max(0.0, min(1.0, confidence)),
            )
        )
    return frames


def resolve_backend(backend: str, *, logger: logging.Logger | None = None) -> tuple[str, str]:
    """Retourne (backend résolu, moteur) sans jamais prétendre utiliser un vrai modèle absent."""

    if backend == "auto":
        if _real_torchcrepe_available():
            resolved = "crepe"
        elif _real_librosa_available():
            resolved = "pyin"
        else:
            resolved = "pyin"
            if logger is not None:
                logger.info(
                    "Aucun moteur F0 optionnel installé : backend pyin avec moteur déterministe intégré."
                )
    elif backend in ("crepe", "pyin"):
        resolved = backend
    else:
        raise BackendError(f"Backend F0 inconnu : {backend}")

    if resolved == "crepe":
        if _real_torchcrepe_available():
            return resolved, "torchcrepe"
        if logger is not None:
            logger.warning(
                "torchcrepe indisponible : moteur déterministe intégré crepe-reference utilisé "
                "(pas de réseau neuronal)."
            )
        return resolved, "crepe-reference"
    if _real_librosa_available():
        return resolved, "librosa.pyin"
    if logger is not None:
        logger.warning(
            "librosa indisponible : moteur déterministe intégré pyin-reference utilisé."
        )
    return resolved, "pyin-reference"


def extract_f0(
    audio_path: Path,
    *,
    backend: str,
    fmin: float,
    fmax: float,
    hop_ms: float,
    progress: Any | None = None,
    logger: logging.Logger | None = None,
) -> F0Result:
    resolved, engine = resolve_backend(backend, logger=logger)
    warnings: list[str] = []
    if engine.endswith("-reference"):
        warnings.append(f"Moteur déterministe intégré {engine} utilisé (backend réel absent).")
    if progress is not None:
        progress.detail(f"Extraction F0 : backend={resolved} moteur={engine} ({fmin:.0f}-{fmax:.0f} Hz, pas {hop_ms:g} ms)")
    start = time.perf_counter()
    if engine == "crepe-reference":
        frames, size = _builtin_frames(
            audio_path, algorithm=_spectral_pitch, fmin=fmin, fmax=fmax, hop_ms=hop_ms
        )
    elif engine == "pyin-reference":
        frames, size = _builtin_frames(
            audio_path, algorithm=_autocorrelation_pitch, fmin=fmin, fmax=fmax, hop_ms=hop_ms
        )
    elif engine == "librosa.pyin":
        frames = _extract_real_librosa(audio_path, fmin=fmin, fmax=fmax, hop_ms=hop_ms)
        size = 1024
    elif engine == "torchcrepe":
        frames = _extract_real_torchcrepe(audio_path, fmin=fmin, fmax=fmax, hop_ms=hop_ms)
        size = 1024
    else:  # pragma: no cover - défensif
        raise BackendError(f"Moteur F0 inconnu : {engine}")
    elapsed = time.perf_counter() - start
    frames.sort(key=lambda frame: frame.t)
    voiced = sum(1 for frame in frames if frame.hz > 0.0 and frame.confidence >= 0.5)
    if logger is not None:
        logger.info(
            "F0 : %d trames (%d voisées à confiance >= 0,5) en %.3f s avec %s",
            len(frames),
            voiced,
            elapsed,
            engine,
        )
    return F0Result(
        frames=frames,
        backend_requested=backend,
        backend=resolved,
        engine=engine,
        elapsed_seconds=elapsed,
        frame_size=size,
        hop_ms=hop_ms,
        fmin=fmin,
        fmax=fmax,
        warnings=warnings,
    )


def write_f0_csv(path: Path, frames: list[F0Frame]) -> None:
    """Écrit t,hz,confiance trié par temps, borné et sans NaN."""

    ordered = sorted(frames, key=lambda frame: frame.t)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    with temp.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["t", "hz", "confiance"])
        for frame in ordered:
            if not all(math.isfinite(value) for value in (frame.t, frame.hz, frame.confidence)):
                raise BackendError("Valeur F0 non finie détectée ; écriture refusée.")
            writer.writerow(
                [
                    f"{frame.t:.6f}",
                    f"{max(0.0, frame.hz):.3f}",
                    f"{max(0.0, min(1.0, frame.confidence)):.4f}",
                ]
            )
    temp.replace(path)


def read_f0_csv(path: Path) -> list[F0Frame]:
    frames: list[F0Frame] = []
    with path.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames != ["t", "hz", "confiance"]:
            raise BackendError(f"En-tête f0.csv inattendu : {reader.fieldnames}")
        for row in reader:
            frames.append(
                F0Frame(
                    t=float(row["t"]),
                    hz=float(row["hz"]),
                    confidence=float(row["confiance"]),
                )
            )
    return frames


def frame_dict(frame: F0Frame) -> dict[str, float]:
    return {"t": frame.t, "hz": frame.hz, "confidence": frame.confidence}
