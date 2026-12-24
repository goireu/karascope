"""Séparation du stem voix : adaptateur Demucs et backend simulé déterministe.

Le backend simulé ne fait pas de séparation neuronale : il applique un filtrage
passe-haut déterministe en flux, principalement pour tester la chaîne hors ligne.
Le vrai backend Demucs reste optionnel et n'est jamais embarqué dans le web.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import logging
import math
import shutil
import subprocess
import sys
import tempfile
import wave
from array import array
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Callable

from .audio import inspect_wav, iter_wav_chunks, samples_to_pcm16, sha256_file
from .errors import AudioInputError, BackendError, VoiceStemError

SIMULATED_ALGORITHM = "highpass-voice-sim-v1"
VOICE_RMS_MIN = 0.004
HIGHPASS_CUTOFF_HZ = 110.0


@dataclass
class SeparationResult:
    stem_path: Path
    engine: str
    requested_mode: str
    device_requested: str
    device_used: str | None
    cache_hit: bool = False
    cache_key: str | None = None
    segments: int = 0
    duration: float = 0.0
    voice_rms: float = 0.0
    total_rms: float = 0.0
    voice_ratio: float = 0.0
    warnings: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)


def probe_gpu_available() -> bool:
    """Détecte un GPU utilisable par PyTorch ; retourne False hors ligne sans torch."""

    try:
        import torch  # type: ignore
    except Exception:
        return False
    try:
        if bool(torch.cuda.is_available()):
            return True
        mps = getattr(getattr(torch, "backends", None), "mps", None)
        return bool(mps is not None and mps.is_available())
    except Exception:
        return False


def demucs_available() -> bool:
    return importlib.util.find_spec("demucs") is not None


def select_device(
    requested: str,
    *,
    gpu_probe: Callable[[], bool] | None = None,
    logger: logging.Logger | None = None,
) -> tuple[str, list[str], str | None]:
    """Résout auto/cpu/gpu avec repli CPU expliqué, sans jamais planter."""

    probe = gpu_probe or probe_gpu_available
    warnings: list[str] = []
    if requested == "cpu":
        return "cpu", warnings, None
    available = False
    try:
        available = bool(probe())
    except Exception:
        available = False
    if requested == "gpu":
        if available:
            return "gpu", warnings, None
        message = "GPU demandé mais indisponible : repli sur le CPU."
        warnings.append(message)
        if logger is not None:
            logger.warning(message)
        return "cpu", warnings, message
    if requested == "auto":
        if available:
            return "gpu", warnings, None
        message = "Aucun GPU détecté : utilisation du CPU."
        if logger is not None:
            logger.info(message)
        return "cpu", warnings, message
    raise BackendError(f"Périphérique inconnu : {requested}")


def cache_key_for(
    audio_sha256: str,
    *,
    engine: str,
    model: str,
    device_requested: str,
    segment_seconds: float,
) -> str:
    options = {
        "algorithm": SIMULATED_ALGORITHM if engine == "simulated" else "demucs-htdemucs-v1",
        "engine": engine,
        "model": model,
        "device_requested": device_requested,
        "segmentSeconds": round(segment_seconds, 6),
    }
    payload = json.dumps({"audioSha256": audio_sha256, "options": options}, sort_keys=True)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _load_cached(cache_path: Path, meta_path: Path, key: str) -> dict[str, Any] | None:
    if not cache_path.is_file() or cache_path.stat().st_size <= 44:
        return None
    if not meta_path.is_file():
        return None
    try:
        metadata = json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if metadata.get("cacheKey") != key:
        return None
    if not isinstance(metadata.get("duration"), (int, float)):
        return None
    return metadata


def _write_metadata(path: Path, payload: dict[str, Any]) -> None:
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    temp.replace(path)


def _simulate_voice_stream(
    audio_path: Path,
    *,
    segment_seconds: float,
    output_path: Path,
    progress: Any | None = None,
) -> dict[str, Any]:
    info = inspect_wav(audio_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    temp_output = output_path.with_name(output_path.name + ".tmp")
    alpha = 1.0 / (1.0 + 2.0 * math.pi * HIGHPASS_CUTOFF_HZ / info.sample_rate)
    prev_x = 0.0
    prev_y = 0.0
    voice_energy = 0.0
    total_energy = 0.0
    total_samples = 0
    segments_seen = 0
    max_segment_samples = 0
    frames_per_chunk = max(1, int(round(segment_seconds * info.sample_rate)))
    total_segments = max(1, math.ceil(info.frames / frames_per_chunk))

    with wave.open(str(temp_output), "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(info.sample_rate)
        for index, total, chunk in iter_wav_chunks(audio_path, segment_seconds, info=info):
            segments_seen += 1
            max_segment_samples = max(max_segment_samples, len(chunk))
            filtered = array("f")
            for sample in chunk:
                total_energy += sample * sample
                y = alpha * (prev_y + sample - prev_x)
                prev_x = sample
                prev_y = y
                filtered.append(y)
                voice_energy += y * y
            total_samples += len(chunk)
            writer.writeframes(samples_to_pcm16(filtered))
            if progress is not None:
                start = index * segment_seconds
                end = min(info.duration, (index + 1) * segment_seconds)
                progress.detail(
                    f"Séparation segment {index + 1}/{total} ({start:.1f}-{end:.1f} s, {len(chunk)} échantillons)"
                )
    temp_output.replace(output_path)
    total_rms = math.sqrt(total_energy / total_samples) if total_samples else 0.0
    voice_rms = math.sqrt(voice_energy / total_samples) if total_samples else 0.0
    voice_ratio = voice_rms / total_rms if total_rms > 0 else 0.0
    return {
        "duration": info.duration,
        "sampleRate": info.sample_rate,
        "segments": segments_seen,
        "expectedSegments": total_segments,
        "maxSegmentSamples": max_segment_samples,
        "totalRms": total_rms,
        "voiceRms": voice_rms,
        "voiceRatio": voice_ratio,
        "algorithm": SIMULATED_ALGORITHM,
    }


def _analyze_stem_level(path: Path) -> tuple[float, float, float]:
    info = inspect_wav(path)
    energy = 0.0
    count = 0
    for _, _, chunk in iter_wav_chunks(path, max(1.0, info.duration), info=info):
        for sample in chunk:
            energy += sample * sample
        count += len(chunk)
    rms = math.sqrt(energy / count) if count else 0.0
    ratio = 1.0 if rms > 0 else 0.0
    return rms, rms, ratio


def _ensure_voice_present(voice_rms: float, total_rms: float, source_label: str) -> None:
    if voice_rms < VOICE_RMS_MIN:
        raise VoiceStemError(
            "Stem voix absent ou négligeable "
            f"(RMS voix {voice_rms:.5f}, seuil {VOICE_RMS_MIN:.3f}) pour {source_label}. "
            "Vérifiez que l'enregistrement contient bien une voix chantée et essayez un autre "
            "enregistrement, plus fort ou avec une voix isolée."
        )


def _run_real_demucs(
    audio_path: Path,
    *,
    model: str,
    device_used: str,
    output_path: Path,
    progress: Any | None = None,
) -> dict[str, Any]:
    info = inspect_wav(audio_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="karascope-demucs-") as tmp:
        command = [
            sys.executable,
            "-m",
            "demucs",
            "--two-stems=vocals",
            "-n",
            model,
            "-d",
            device_used,
            "-o",
            tmp,
            str(audio_path),
        ]
        if progress is not None:
            progress.detail(f"Demucs {model} sur {device_used} (démarrage)")
        completed = subprocess.run(command, capture_output=True, text=True, check=False)
        if completed.returncode != 0:
            tail = (completed.stderr or completed.stdout or "").strip().splitlines()[-5:]
            raise BackendError(
                "Échec de Demucs (code "
                f"{completed.returncode}) : {' | '.join(tail) if tail else 'aucun détail'}"
            )
        candidates = list(Path(tmp).rglob("vocals.wav"))
        if not candidates:
            raise BackendError("Demucs n'a produit aucun fichier vocals.wav exploitable.")
        temp_output = output_path.with_name(output_path.name + ".tmp")
        shutil.copyfile(candidates[0], temp_output)
        temp_output.replace(output_path)
    voice_rms, total_rms, ratio = _analyze_stem_level(output_path)
    return {
        "duration": info.duration,
        "sampleRate": info.sample_rate,
        "segments": 1,
        "totalRms": total_rms,
        "voiceRms": voice_rms,
        "voiceRatio": ratio,
        "algorithm": "demucs",
    }


def _build_result_from_metadata(
    *,
    metadata: dict[str, Any],
    stem_path: Path,
    cache_hit: bool,
    engine: str,
    requested_mode: str,
    device_requested: str,
    device_used: str | None,
    cache_key: str | None,
    warnings: list[str],
) -> SeparationResult:
    return SeparationResult(
        stem_path=stem_path,
        engine=engine,
        requested_mode=requested_mode,
        device_requested=device_requested,
        device_used=device_used,
        cache_hit=cache_hit,
        cache_key=cache_key,
        segments=int(metadata.get("segments", 0)),
        duration=float(metadata.get("duration", 0.0)),
        voice_rms=float(metadata.get("voiceRms", 0.0)),
        total_rms=float(metadata.get("totalRms", 0.0)),
        voice_ratio=float(metadata.get("voiceRatio", 0.0)),
        warnings=warnings,
        metadata=metadata,
    )


def separate_voice(
    audio_path: Path,
    *,
    mode: str,
    model: str,
    device: str,
    stem_path: Path | None,
    cache_dir: Path,
    use_cache: bool,
    segment_seconds: float,
    output_dir: Path,
    progress: Any | None = None,
    logger: logging.Logger | None = None,
    gpu_probe: Callable[[], bool] | None = None,
) -> SeparationResult:
    """Isole le stem voix selon le mode demandé, avec cache et repli CPU."""

    if mode == "none":
        info = inspect_wav(audio_path)
        return SeparationResult(
            stem_path=audio_path,
            engine="none",
            requested_mode=mode,
            device_requested=device,
            device_used=None,
            duration=info.duration,
        )

    if mode == "provided":
        if stem_path is None or not stem_path.is_file():
            raise BackendError("Mode provided : fournissez un stem voix existant avec --stem.")
        info = inspect_wav(stem_path)
        voice_rms, total_rms, ratio = _analyze_stem_level(stem_path)
        _ensure_voice_present(voice_rms, total_rms, str(stem_path))
        return SeparationResult(
            stem_path=stem_path,
            engine="provided",
            requested_mode=mode,
            device_requested=device,
            device_used=None,
            duration=info.duration,
            voice_rms=voice_rms,
            total_rms=total_rms,
            voice_ratio=ratio,
            metadata={"sampleRate": info.sample_rate, "segments": 1},
        )

    if mode == "demucs":
        if not demucs_available():
            raise BackendError(
                "Demucs n'est pas installé dans cet environnement Python. Installez les "
                "dépendances optionnelles (uv sync --extra demucs) ou utilisez "
                "--separation simulated / --separation provided."
            )
        engine = "demucs"
    elif mode == "simulated":
        engine = "simulated"
    elif mode == "auto":
        engine = "demucs" if demucs_available() else "simulated"
    else:
        raise BackendError(f"Mode de séparation inconnu : {mode}")

    warnings: list[str] = []
    device_used, device_warnings, device_message = select_device(device, gpu_probe=gpu_probe, logger=logger)
    warnings.extend(device_warnings)
    if engine == "simulated" and mode == "auto":
        message = (
            "Demucs indisponible : utilisation du backend simulé déterministe "
            "(filtrage passe-haut, pas de séparation neuronale)."
        )
        warnings.append(message)
        if logger is not None:
            logger.warning(message)
        if progress is not None:
            progress.warn(message)

    audio_sha256 = sha256_file(audio_path)
    key = cache_key_for(
        audio_sha256,
        engine=engine,
        model=model,
        device_requested=device,
        segment_seconds=segment_seconds,
    )
    voice_dir = cache_dir / "voice"
    if use_cache:
        cache_path = voice_dir / f"{key}.wav"
        meta_path = voice_dir / f"{key}.json"
        cached = _load_cached(cache_path, meta_path, key)
        if cached is not None:
            if progress is not None:
                progress.detail(f"Cache voix réutilisé : {cache_path.name}")
            if logger is not None:
                logger.info("Cache voix réutilisé (%s)", cache_path)
            return _build_result_from_metadata(
                metadata=cached,
                stem_path=cache_path,
                cache_hit=True,
                engine=engine,
                requested_mode=mode,
                device_requested=device,
                device_used=device_used,
                cache_key=key,
                warnings=warnings,
            )
        target = cache_path
        meta_target = meta_path
    else:
        voice_dir.mkdir(parents=True, exist_ok=True)
        target = output_dir / "voice_stem.wav"
        meta_target = output_dir / "voice_stem.json"

    if engine == "simulated":
        metadata = _simulate_voice_stream(
            audio_path,
            segment_seconds=segment_seconds,
            output_path=target,
            progress=progress,
        )
    else:
        metadata = _run_real_demucs(
            audio_path,
            model=model,
            device_used=device_used or "cpu",
            output_path=target,
            progress=progress,
        )
    _ensure_voice_present(metadata["voiceRms"], metadata["totalRms"], str(audio_path))
    metadata.update(
        {
            "cacheKey": key,
            "audioSha256": audio_sha256,
            "engine": engine,
            "model": model,
            "deviceRequested": device,
            "deviceUsed": device_used,
            "segmentSeconds": segment_seconds,
        }
    )
    _write_metadata(meta_target, metadata)
    if progress is not None:
        progress.detail(f"Stem voix produit : {target} (RMS {metadata['voiceRms']:.4f})")
    return _build_result_from_metadata(
        metadata=metadata,
        stem_path=target,
        cache_hit=False,
        engine=engine,
        requested_mode=mode,
        device_requested=device,
        device_used=device_used,
        cache_key=key,
        warnings=warnings,
    )


def purge_cache(cache_dir: Path, *, logger: logging.Logger | None = None) -> dict[str, int]:
    """Supprime le cache des stems voix et retourne le nombre d'entrées/octets libérés."""

    voice_dir = cache_dir / "voice"
    if not voice_dir.exists():
        if logger is not None:
            logger.info("Cache voix déjà vide : %s", voice_dir)
        return {"files": 0, "bytes": 0}
    files = 0
    total_bytes = 0
    for entry in voice_dir.rglob("*"):
        if entry.is_file():
            files += 1
            total_bytes += entry.stat().st_size
    shutil.rmtree(voice_dir)
    if logger is not None:
        logger.info("Cache voix purgé : %d fichier(s), %d octet(s) libérés (%s)", files, total_bytes, voice_dir)
    return {"files": files, "bytes": total_bytes}


def result_to_dict(result: SeparationResult) -> dict[str, Any]:
    payload = asdict(result)
    payload["stem_path"] = str(result.stem_path)
    return payload
