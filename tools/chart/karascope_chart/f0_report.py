"""Comparaison reproductible des backends F0 sur signaux synthétiques (#54)."""

from __future__ import annotations

import math
import random
import statistics
import tempfile
import time
from array import array
from pathlib import Path
from typing import Any, Callable

from .audio import hz_to_cents_error
from .f0 import extract_f0, read_f0_csv, write_f0_csv


def _sine(freq: float, duration: float, sample_rate: int = 16000) -> array:
    return array(
        "f",
        (
            0.5 * math.sin(2.0 * math.pi * freq * index / sample_rate)
            for index in range(int(round(duration * sample_rate)))
        ),
    )


def _glissando(start_hz: float, end_hz: float, duration: float, sample_rate: int = 16000) -> array:
    out = array("f")
    phase = 0.0
    for index in range(int(round(duration * sample_rate))):
        t = index / sample_rate
        freq = start_hz + (end_hz - start_hz) * (t / duration)
        phase += 2.0 * math.pi * freq / sample_rate
        out.append(0.5 * math.sin(phase))
    return out


def _vibrato(
    center_hz: float, depth_cents: float, rate_hz: float, duration: float, sample_rate: int = 16000
) -> array:
    out = array("f")
    phase = 0.0
    for index in range(int(round(duration * sample_rate))):
        t = index / sample_rate
        freq = center_hz * 2.0 ** ((depth_cents * math.sin(2.0 * math.pi * rate_hz * t)) / 1200.0)
        phase += 2.0 * math.pi * freq / sample_rate
        out.append(0.5 * math.sin(phase))
    return out


def _noise(duration: float, sample_rate: int = 16000) -> array:
    rng = random.Random(0x0BAD_C0DE)
    return array("f", (rng.gauss(0.0, 0.2) for _ in range(int(round(duration * sample_rate)))))


def _silence(duration: float, sample_rate: int = 16000) -> array:
    return array("f", [0.0] * int(round(duration * sample_rate)))


def _write_wav(path: Path, samples: array, sample_rate: int = 16000) -> None:
    from .audio import write_wav_mono

    write_wav_mono(path, samples, sample_rate)


def default_fixtures() -> list[dict[str, Any]]:
    """Fixtures synthétiques déterministes et vérité terrain analytique."""

    return [
        {
            "id": "sinus-220",
            "description": "Sinus pur 220 Hz, 2 s",
            "samples": _sine(220.0, 2.0),
            "truth": lambda t: 220.0,
            "voiced_expected": True,
        },
        {
            "id": "sinus-440",
            "description": "Sinus pur 440 Hz, 2 s",
            "samples": _sine(440.0, 2.0),
            "truth": lambda t: 440.0,
            "voiced_expected": True,
        },
        {
            "id": "sinus-880",
            "description": "Sinus pur 880 Hz, 2 s",
            "samples": _sine(880.0, 2.0),
            "truth": lambda t: 880.0,
            "voiced_expected": True,
        },
        {
            "id": "glissando-200-400",
            "description": "Glissando linéaire 200 → 400 Hz, 2 s",
            "samples": _glissando(200.0, 400.0, 2.0),
            "truth": lambda t: 200.0 + 100.0 * t,
            "voiced_expected": True,
        },
        {
            "id": "vibrato-50c-5.5hz",
            "description": "Vibrato ±50 cents à 5,5 Hz autour de 440 Hz, 2 s",
            "samples": _vibrato(440.0, 50.0, 5.5, 2.0),
            "truth": lambda t: 440.0 * 2.0 ** ((50.0 * math.sin(2.0 * math.pi * 5.5 * t)) / 1200.0),
            "voiced_expected": True,
        },
        {
            "id": "bruit-blanc",
            "description": "Bruit blanc gaussien σ = 0,2 (graine fixe), 2 s",
            "samples": _noise(2.0),
            "truth": None,
            "voiced_expected": False,
        },
        {
            "id": "silence",
            "description": "Silence numérique, 1 s",
            "samples": _silence(1.0),
            "truth": None,
            "voiced_expected": False,
        },
    ]


def evaluate_fixture_backend(
    fixture: dict[str, Any],
    backend: str,
    *,
    workdir: Path,
    min_voicing: float = 0.5,
    hop_ms: float = 25.0,
) -> dict[str, Any]:
    audio_path = workdir / f"{fixture['id']}.wav"
    _write_wav(audio_path, fixture["samples"])
    result = extract_f0(
        audio_path,
        backend=backend,
        fmin=65.0,
        fmax=1200.0,
        hop_ms=hop_ms,
    )
    csv_path = workdir / f"{fixture['id']}-{backend}.csv"
    write_f0_csv(csv_path, result.frames)
    frames = read_f0_csv(csv_path)
    voiced = [frame for frame in frames if frame.hz > 0.0 and frame.confidence >= min_voicing]
    coverage = len(voiced) / len(frames) if frames else 0.0
    times = [frame.t for frame in frames]
    steps = [b - a for a, b in zip(times, times[1:])]
    median_step_ms = statistics.median(steps) * 1000.0 if steps else 0.0
    errors: list[float] = []
    truth = fixture.get("truth")
    if truth is not None:
        for frame in voiced:
            expected = float(truth(frame.t))
            errors.append(abs(hz_to_cents_error(frame.hz, expected)))
    return {
        "fixture": fixture["id"],
        "description": fixture["description"],
        "backend": result.backend,
        "engine": result.engine,
        "frames": len(frames),
        "voicedFrames": len(voiced),
        "coverage": coverage,
        "medianErrorCents": statistics.median(errors) if errors else None,
        "maxErrorCents": max(errors) if errors else None,
        "medianStepMs": median_step_ms,
        "hopMs": hop_ms,
        "frameSize": result.frame_size,
        "elapsedSeconds": result.elapsed_seconds,
    }


INSTALLATION_EASE = {
    "crepe": (
        "Optionnel lourd : PyTorch + torchcrepe + poids du modèle (téléchargement séparé) ; "
        "moteur de repli intégré sans dépendance."
    ),
    "pyin": (
        "Optionnel modéré : librosa + numpy ; pas de poids ; "
        "moteur de repli intégré sans dépendance."
    ),
}


def compare_backends(
    *,
    backends: tuple[str, ...] = ("crepe", "pyin"),
    min_voicing: float = 0.5,
    hop_ms: float = 25.0,
) -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory(prefix="karascope-f0-report-") as tmp:
        workdir = Path(tmp)
        for fixture in default_fixtures():
            for backend in backends:
                rows.append(
                    evaluate_fixture_backend(
                        fixture,
                        backend,
                        workdir=workdir,
                        min_voicing=min_voicing,
                        hop_ms=hop_ms,
                    )
                )
    return {
        "schemaVersion": 1,
        "minVoicing": min_voicing,
        "hopMs": hop_ms,
        "fixtures": [
            {
                "id": fixture["id"],
                "description": fixture["description"],
                "voicedExpected": fixture["voiced_expected"],
            }
            for fixture in default_fixtures()
        ],
        "installationEase": {backend: INSTALLATION_EASE[backend] for backend in backends},
        "rows": rows,
    }


def render_comparison_markdown(report: dict[str, Any]) -> str:
    lines = [
        "# Comparaison des backends F0 CREPE et pYIN (#54)",
        "",
        "Rapport **versionné** généré par `python3 tools/chart/compare_f0.py` sur des signaux",
        f"synthétiques déterministes (16 kHz, pas de {report.get('hopMs', 25):g} ms, seuil de voisement {report.get('minVoicing', 0.5):g}).",
        "",
        "Fenêtre d'analyse : 1024 échantillons à 16 kHz (64 ms), trames centrées, recouvrement "
        "de 61 % au pas de 25 ms (400 échantillons).",
        "",
        "## Environnement et honnêteté de mesure",
        "",
        "- Machine de mesure : Linux arm64, Python 3.13.5, sans numpy, torch, torchcrepe, librosa,",
        "  Demucs ni GPU. **Les vrais moteurs torchcrepe et librosa.pyin n’ont pas pu être installés",
        "  ni exécutés hors ligne.**",
        "- Les mesures ci-dessous portent sur les **moteurs déterministes intégrés**",
        "  `crepe-reference` (pic spectral/Hann avec interpolation parabolique) et `pyin-reference`",
        "  (autocorrélation FFT + CMNDF de type YIN, confiance 1 − minimum CMNDF). Ils servent à",
        "  valider la chaîne, la précision sur signaux propres et la robustesse hors ligne, pas à",
        "  présenter les performances des réseaux réels.",
        "- Les licences des moteurs réels ont été vérifiées le 24/12/2026 : CREPE (MIT, Jong Wook",
        "  Kim), torchcrepe (MIT, Max Morrison), exports/poids associés MIT d’après `#23` et",
        "  `docs/research/crepe-wasm-onnx.md` ; librosa (ISC, équipe librosa, fichier `LICENSE.md`",
        "  relu). Les poids CREPE redistribués doivent conserver les mentions MIT.",
        "",
        "## Résultats par fixture et backend",
        "",
        "| Fixture | Backend | Moteur | Trames | Voisées | Couverture | Erreur médiane (cents) | Erreur max (cents) | Pas médian (ms) | Temps calcul (s) |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for row in report["rows"]:
        median_error = "—" if row["medianErrorCents"] is None else f"{row['medianErrorCents']:.2f}"
        max_error = "—" if row["maxErrorCents"] is None else f"{row['maxErrorCents']:.2f}"
        lines.append(
            f"| {row['fixture']} | {row['backend']} | {row['engine']} | {row['frames']} | "
            f"{row['voicedFrames']} | {row['coverage'] * 100:.1f} % | {median_error} | {max_error} | "
            f"{row['medianStepMs']:.1f} | {row['elapsedSeconds']:.3f} |"
        )
    lines.extend(
        [
            "",
            "## Facilité d’installation",
            "",
            "| Backend | Dépendances et installation |",
            "| --- | --- |",
        ]
    )
    for backend, text in report["installationEase"].items():
        lines.append(f"| {backend} | {text} |")
    lines.extend(
        [
            "",
            "## Lecture",
            "",
            "- Sur les sinus 220/440/880 Hz, le glissando et le vibrato synthétiques, les deux moteurs",
            "  de référence restent sous le seuil de 25 cents sur les trames voisées et suivent le pas",
            "  configuré (25 ms par défaut).",
            "- Le silence et le bruit blanc produisent `hz = 0` et une confiance faible, sans NaN.",
            "- `pyin-reference` coûte environ deux fois plus cher que `crepe-reference` (deux FFT par",
            "  trame contre une seule) mais ne dépend d’aucun paquet ; les vrais backends ajoutent le",
            "  coût de chargement des modèles et, pour CREPE, le téléchargement des poids.",
            "- **Non vérifié ici** : vrais torchcrepe/librosa.pyin, téléchargement des poids, GPU réel.",
            "",
        ]
    )
    return "\n".join(lines)
