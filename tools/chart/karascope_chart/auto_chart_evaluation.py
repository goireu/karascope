"""Évaluation reproductible de la chaîne auto-chart (#70).

Mesure à 25 ms : précision/rappel/F1 des notes, erreurs de début et de fin sur
les notes appariées, et stabilité de hauteur à partir de la courbe F0. Le rapport
distingue explicitement les moteurs déterministes de référence, le repli simulé
de séparation et les backends réels (signalés disponibles ou non).
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import math
import platform
import statistics
import sys
import tempfile
from pathlib import Path
from typing import Any

from .audio import hz_to_cents_error, midi_to_hz
from .evaluation import (
    DEFAULT_MANIFEST,
    LIMITS as EXTRACTION_LIMITS,
    REPO_ROOT,
    classify_result,
    load_annotation,
    load_manifest,
    match_and_score,
    match_note_pairs,
)
from .f0 import extract_f0
from .quantize import load_defaults, quantize_frames
from .separation import separate_voice

DEFAULT_HOP_MS = 25.0
DEFAULT_TIMEOUT_TOLERANCE_MS = 100.0
PITCH_TOLERANCE_CENTS = 50.0

THRESHOLDS: dict[str, Any] = {
    "pitchToleranceCents": 50,
    "timeToleranceMs": 100,
    "onsetErrorTargetMs": 50,
    "endErrorTargetMs": 100,
    "pitchErrorTargetCents": 25,
    "recommended": {
        "minF1": 0.85,
        "minPrecision": 0.8,
        "minRecall": 0.8,
        "label": "Extraction automatique utilisable comme brouillon, avec relecture et écoute finale.",
    },
    "manualReview": {
        "minF1": 0.65,
        "label": "Relecture manuelle obligatoire avant usage ; ne pas diffuser sans vérification.",
    },
    "notRecommended": {
        "belowF1": 0.65,
        "label": "Extraction non recommandée en l'état : corriger la source ou saisir la partition manuellement.",
    },
}

LIMITS = list(EXTRACTION_LIMITS) + [
    "Notes répétées : les attaques séparées par un silence ou un trou non voisé suffisant sont conservées ; deux notes legato sans coupure ni changement de hauteur restent impossibles à distinguer sans énergie/onsets.",
    "Portamento/glissando : un glissement plus lent qu'une durée d'analyse peut produire des notes intermédiaires ; les transitions très courtes sous la durée minimale sont filtrées.",
    "Rapport auto-chart : les mesures ci-dessous portent sur le corpus synthétique du dépôt et des moteurs déterministes intégrés ; aucun modèle réel ni enregistrement humain sous droits n'a été exécuté ici.",
    "La séparation `simulated` est un filtrage passe-haut déterministe et non une séparation neuronale Demucs ; les résultats ne préjugent pas de la qualité de Demucs.",
]


def _available(module_name: str, *, companion: str | None = None) -> bool:
    if importlib.util.find_spec(module_name) is None:
        return False
    if companion is not None and importlib.util.find_spec(companion) is None:
        return False
    return True


def backend_availability() -> dict[str, bool]:
    """Disponibilité locale réelle des extras (aucun téléchargement effectué)."""

    return {
        "demucs": _available("demucs"),
        "torchcrepe": _available("torchcrepe", companion="torch"),
        "librosa": _available("librosa", companion="numpy"),
        "torch": _available("torch"),
    }


def _median_or_zero(values: list[float]) -> float:
    return float(statistics.median(values)) if values else 0.0


def _mean_or_zero(values: list[float]) -> float:
    return float(sum(values) / len(values)) if values else 0.0


def _finite_round(value: float, digits: int = 4) -> float:
    if not math.isfinite(value):
        return 0.0
    return round(float(value), digits)


def _pitch_stability_metrics(
    f0_frames: list[Any],
    reference: list[dict[str, Any]],
    *,
    min_voicing: float,
) -> dict[str, Any]:
    all_cents: list[float] = []
    per_note_std: list[float] = []
    for note in reference:
        start = float(note["start"])
        end = float(note["end"])
        expected_hz = midi_to_hz(float(note["midi"]))
        cents_values: list[float] = []
        for frame in f0_frames:
            if (
                start - 1e-9 <= frame.t <= end + 1e-9
                and frame.hz > 0.0
                and math.isfinite(frame.hz)
                and frame.confidence >= min_voicing
            ):
                cents_values.append(hz_to_cents_error(frame.hz, expected_hz))
        all_cents.extend(cents_values)
        if len(cents_values) >= 2:
            per_note_std.append(float(statistics.pstdev(cents_values)))
    abs_cents = [abs(value) for value in all_cents]
    return {
        "pitchFramesEvaluated": len(all_cents),
        "pitchMedianAbsErrorCents": _finite_round(_median_or_zero(abs_cents), 3),
        "pitchWithin50CentsRatio": _finite_round(
            (sum(1 for value in abs_cents if value <= 50.0) / len(abs_cents)) if abs_cents else 0.0,
            4,
        ),
        "pitchStabilityStdCents": _finite_round(_median_or_zero(per_note_std), 3),
        "pitchStabilityMaxStdCents": _finite_round(max(per_note_std) if per_note_std else 0.0, 3),
    }


def evaluate_auto_chart_excerpt(
    excerpt: dict[str, Any],
    *,
    backend: str,
    workdir: Path,
    cache_dir: Path,
    hop_ms: float = DEFAULT_HOP_MS,
    repo_root: Path = REPO_ROOT,
) -> dict[str, Any]:
    audio_path = repo_root / excerpt["audio"]
    reference = load_annotation(excerpt, repo_root=repo_root)
    separation_mode = excerpt.get("separation", "none")
    if separation_mode == "simulated":
        separated = separate_voice(
            audio_path,
            mode="simulated",
            model="htdemucs",
            device="cpu",
            stem_path=None,
            cache_dir=cache_dir,
            use_cache=True,
            segment_seconds=10.0,
            output_dir=workdir,
            gpu_probe=lambda: False,
        )
        stem_path = separated.stem_path
        separation_engine = separated.engine
        separation_fallback = True
        separation_note = "simulé déterministe (pas de séparation neuronale ; Demucs absent)"
    elif separation_mode == "none":
        stem_path = audio_path
        separation_engine = "none"
        separation_fallback = False
        separation_note = "aucune séparation (source déjà isolée)"
    else:
        raise ValueError(f"Mode de séparation de corpus non pris en charge : {separation_mode}")

    f0_result = extract_f0(
        stem_path,
        backend=backend,
        fmin=65.0,
        fmax=1200.0,
        hop_ms=hop_ms,
    )
    defaults_version, params = load_defaults()
    quantized = quantize_frames(
        f0_result.frames,
        duration=float(excerpt["duration"]),
        params=params,
        include_pitch_curve=False,
    )
    pairs = match_note_pairs(
        reference,
        quantized.notes,
        pitch_tolerance_cents=PITCH_TOLERANCE_CENTS,
        time_tolerance_seconds=DEFAULT_TIMEOUT_TOLERANCE_MS / 1000.0,
    )
    metrics = match_and_score(
        reference,
        quantized.notes,
        pitch_tolerance_cents=PITCH_TOLERANCE_CENTS,
        time_tolerance_seconds=DEFAULT_TIMEOUT_TOLERANCE_MS / 1000.0,
    )
    onset_errors = [
        abs(float(quantized.notes[est_index]["start"]) - float(reference[ref_index]["start"])) * 1000.0
        for ref_index, est_index in pairs
    ]
    end_errors = [
        abs(float(quantized.notes[est_index]["end"]) - float(reference[ref_index]["end"])) * 1000.0
        for ref_index, est_index in pairs
    ]
    pitch = _pitch_stability_metrics(
        f0_result.frames,
        reference,
        min_voicing=params.min_voicing,
    )
    classification = classify_result(metrics["f1"], metrics["precision"], metrics["recall"])
    return {
        "excerptId": excerpt["id"],
        "title": excerpt["title"],
        "duration": float(excerpt["duration"]),
        "f0Backend": backend,
        "f0Engine": f0_result.engine,
        "f0Fallback": f0_result.engine.endswith("-reference"),
        "separationRequested": separation_mode,
        "separationEngine": separation_engine,
        "separationFallback": separation_fallback,
        "separationNote": separation_note,
        "hopMs": hop_ms,
        "resolutionMs": quantized.summary["resolutionMs"],
        "matched": metrics["matched"],
        "referenceNotes": metrics["referenceNotes"],
        "estimatedNotes": metrics["estimatedNotes"],
        "precision": _finite_round(metrics["precision"]),
        "recall": _finite_round(metrics["recall"]),
        "f1": _finite_round(metrics["f1"]),
        "onsetErrorMeanMs": _finite_round(_mean_or_zero(onset_errors), 2),
        "onsetErrorMedianMs": _finite_round(_median_or_zero(onset_errors), 2),
        "endErrorMeanMs": _finite_round(_mean_or_zero(end_errors), 2),
        "endErrorMedianMs": _finite_round(_median_or_zero(end_errors), 2),
        "pitchFramesEvaluated": pitch["pitchFramesEvaluated"],
        "pitchMedianAbsErrorCents": pitch["pitchMedianAbsErrorCents"],
        "pitchWithin50CentsRatio": pitch["pitchWithin50CentsRatio"],
        "pitchStabilityStdCents": pitch["pitchStabilityStdCents"],
        "pitchStabilityMaxStdCents": pitch["pitchStabilityMaxStdCents"],
        "notesWithoutVoicedFrames": quantized.summary["notesWithoutVoicedFrames"],
        "defaultsVersion": defaults_version,
        "classification": classification,
    }


def evaluate_auto_chart_corpus(
    *,
    manifest_path: Path | None = None,
    backends: tuple[str, ...] = ("crepe", "pyin"),
    excerpt_ids: tuple[str, ...] | None = None,
    hop_ms: float = DEFAULT_HOP_MS,
    repo_root: Path = REPO_ROOT,
) -> dict[str, Any]:
    manifest = load_manifest(manifest_path)
    excerpts = manifest["excerpts"]
    if excerpt_ids:
        excerpts = [excerpt for excerpt in excerpts if excerpt["id"] in excerpt_ids]
    results: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory(prefix="karascope-auto-chart-eval-") as tmp:
        root = Path(tmp)
        cache_dir = root / "cache"
        workdir = root / "work"
        workdir.mkdir(parents=True, exist_ok=True)
        for backend in backends:
            for excerpt in excerpts:
                results.append(
                    evaluate_auto_chart_excerpt(
                        excerpt,
                        backend=backend,
                        workdir=workdir,
                        cache_dir=cache_dir,
                        hop_ms=hop_ms,
                        repo_root=repo_root,
                    )
                )
    _, defaults = load_defaults()
    aggregates: list[dict[str, Any]] = []
    for backend in backends:
        rows = [row for row in results if row["f0Backend"] == backend]
        if not rows:
            continue
        mean_precision = _mean_or_zero([row["precision"] for row in rows])
        mean_recall = _mean_or_zero([row["recall"] for row in rows])
        mean_f1 = _mean_or_zero([row["f1"] for row in rows])
        engines = sorted({row["f0Engine"] for row in rows})
        separation_engines = sorted({row["separationEngine"] for row in rows})
        aggregates.append(
            {
                "f0Backend": backend,
                "f0Engines": engines,
                "separationEngines": separation_engines,
                "excerpts": len(rows),
                "meanPrecision": _finite_round(mean_precision),
                "meanRecall": _finite_round(mean_recall),
                "meanF1": _finite_round(mean_f1),
                "meanOnsetErrorMs": _finite_round(_mean_or_zero([row["onsetErrorMeanMs"] for row in rows]), 2),
                "meanEndErrorMs": _finite_round(_mean_or_zero([row["endErrorMeanMs"] for row in rows]), 2),
                "meanPitchMedianAbsErrorCents": _finite_round(
                    _mean_or_zero([row["pitchMedianAbsErrorCents"] for row in rows]), 3
                ),
                "meanPitchStabilityStdCents": _finite_round(
                    _mean_or_zero([row["pitchStabilityStdCents"] for row in rows]), 3
                ),
                "classification": classify_result(mean_f1, mean_precision, mean_recall),
            }
        )
    availability = backend_availability()
    engines: dict[str, Any] = {
        "f0": {
            "crepe": "crepe-reference (déterministe intégré, pas de réseau de neurones) ou torchcrepe si installé",
            "pyin": "pyin-reference (déterministe intégré, pas de réseau de neurones) ou librosa.pyin si installé",
            "observed": sorted({row["f0Engine"] for row in results}),
            "realBackendAvailable": {
                "torchcrepe": availability["torchcrepe"],
                "librosa": availability["librosa"],
            },
        },
        "separation": {
            "simulated": "repli simulé déterministe (filtrage passe-haut, pas de séparation neuronale)",
            "observed": sorted({row["separationEngine"] for row in results}),
            "realBackendAvailable": {"demucs": availability["demucs"]},
        },
        "realBackendAvailable": availability,
    }
    return {
        "schemaVersion": 1,
        "tool": "karascope-chart",
        "report": "auto-chart-validation",
        "environment": {
            "system": platform.system(),
            "machine": platform.machine(),
            "python": platform.python_version(),
            "gpuUsed": False,
            "networkRequired": False,
            "realBackendAvailable": availability,
        },
        "corpus": {
            "title": manifest["title"],
            "description": manifest.get("description", ""),
            "excerptCount": len(manifest["excerpts"]),
            "evaluedExcerptCount": len(excerpts),
            "excerpts": [
                {
                    "id": excerpt["id"],
                    "title": excerpt["title"],
                    "source": excerpt["source"],
                    "rights": excerpt["rights"],
                    "particularities": excerpt["particularities"],
                    "audioSha256": excerpt["audioSha256"],
                }
                for excerpt in excerpts
            ],
        },
        "method": {
            "resolutionMs": hop_ms,
            "hopMs": hop_ms,
            "frameSize": 1024,
            "windowMs": 64.0,
            "pitchToleranceCents": PITCH_TOLERANCE_CENTS,
            "timeToleranceMs": DEFAULT_TIMEOUT_TOLERANCE_MS,
            "matching": "appariement biparti maximal ; hauteur à ±50 cents (même demi-ton MIDI) et début à ±100 ms",
            "onsetError": "écart absolu moyen et médian sur les notes appariées (ms)",
            "endError": "écart absolu moyen et médian sur les notes appariées (ms)",
            "pitchStability": "cents par rapport à la hauteur MIDI annotée sur les trames F0 voisées dans chaque note ; médiane des écarts absolus et écart-type médian par note",
            "settings": {
                "minVoicing": defaults.min_voicing,
                "minNoteMs": defaults.min_note_ms,
                "medianFilterMs": defaults.median_filter_ms,
                "bridgeGapMs": defaults.bridge_gap_ms,
                "gridMs": defaults.grid_ms,
                "hysteresisCents": defaults.hysteresis_cents,
            },
            "backends": list(backends),
            "separationPolicy": "le mode de séparation du manifeste est appliqué (simulé pour la démo mixée, aucun pour les signaux isolés)",
        },
        "engines": engines,
        "results": results,
        "aggregates": aggregates,
        "thresholds": THRESHOLDS,
        "limits": LIMITS,
    }


def _classification_label(value: str) -> str:
    return {
        "recommended": "recommandée",
        "manual_review": "relecture manuelle",
        "not_recommended": "non recommandée",
    }.get(value, value)


def render_auto_chart_markdown(report: dict[str, Any]) -> str:
    method = report["method"]
    thresholds = report["thresholds"]
    environment = report["environment"]
    engines = report["engines"]
    availability = environment.get("realBackendAvailable", {})
    lines = [
        "# Validation de la création automatique de partition (auto-chart, #70)",
        "",
        "Rapport **versionné** généré par",
        "`python3 tools/chart/evaluate_auto_chart.py --json docs/auto-chart-validation.json --markdown docs/auto-chart-validation.md`",
        "à partir du corpus [`tools/chart/corpus/manifest.json`](../tools/chart/corpus/manifest.json).",
        "",
        "## Environnement et honnêteté de mesure",
        "",
        f"- Environnement : {environment.get('system')} {environment.get('machine')}, Python {environment.get('python')}, "
        f"sans GPU utilisé, sans accès réseau nécessaire.",
        f"- Backends réels détectés : Demucs={availability.get('demucs')}, torchcrepe={availability.get('torchcrepe')}, "
        f"librosa={availability.get('librosa')}. Les résultats portent donc sur les **moteurs déterministes intégrés** "
        "(`crepe-reference`, `pyin-reference`) et le **repli simulé** de séparation lorsque le manifeste le demande.",
        "- Aucun modèle, poids, GPU ni enregistrement réel sous droits n’est utilisé ou téléchargé par cette évaluation.",
        "",
        "## Méthode et métriques",
        "",
        f"- Résolution F0 : **{method['resolutionMs']:g} ms** (fenêtre {method['frameSize']} échantillons à 16 kHz "
        f"soit {method['windowMs']:g} ms, trames centrées).",
        f"- Appariement : {method['matching']}.",
        "- Précision = notes appariées / notes estimées ; rappel = notes appariées / notes de référence ; "
        "F1 = moyenne harmonique.",
        "- Erreurs de début et de fin : écart absolu moyen et médian (ms) sur les paires appariées.",
        "- Stabilité de hauteur : écart en cents entre la courbe F0 voisée et la hauteur MIDI annotée dans chaque note ; "
        "`pitchMedianAbsErrorCents` mesure la justesse médiane et `pitchStabilityStdCents` la dispersion médiane par note.",
        f"- Seuils cibles indicatifs : erreur de début ≤ {thresholds['onsetErrorTargetMs']} ms, erreur de fin ≤ "
        f"{thresholds['endErrorTargetMs']} ms, erreur de hauteur médiane ≤ {thresholds['pitchErrorTargetCents']} cents.",
        f"- Paramètres de quantification : `{json.dumps(method['settings'], ensure_ascii=False, sort_keys=True)}`.",
        "",
        f"## Corpus ({report['corpus']['evaluedExcerptCount']} extraits évalués sur {report['corpus']['excerptCount']})",
        "",
        "| Extrait | Provenance | Droits | Particularités |",
        "| --- | --- | --- | --- |",
    ]
    for excerpt in report["corpus"]["excerpts"]:
        lines.append(
            f"| `{excerpt['id']}` | {excerpt['source']} | {excerpt['rights']} | {excerpt['particularities']} |"
        )
    lines.extend(
        [
            "",
            "## Moteurs et replis distingués",
            "",
            f"- Moteurs F0 observés : {', '.join(f'`{name}`' for name in engines['f0']['observed'])}. "
            f"Backends réels disponibles : torchcrepe={availability.get('torchcrepe')}, librosa={availability.get('librosa')}.",
            f"- Moteurs de séparation observés : {', '.join(f'`{name}`' for name in engines['separation']['observed'])}. "
            f"Demucs réel disponible : {availability.get('demucs')}.",
            "- `simulated` n’est jamais présenté comme un traitement neuronal : c’est le repli déterministe journalisé "
            "quand Demucs est absent.",
            "",
            "## Résultats par extrait et moteur",
            "",
            "| Extrait | Backend F0 | Moteur F0 | Séparation | Précision | Rappel | F1 | Début moy. (ms) | Fin moy. (ms) | Hauteur méd. (cents) | Stabilité (cents) | Réf. | Estimées | Appariées | Classe |",
            "| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
        ]
    )
    for row in report["results"]:
        lines.append(
            f"| `{row['excerptId']}` | {row['f0Backend']} | {row['f0Engine']} | {row['separationEngine']} | "
            f"{row['precision']:.3f} | {row['recall']:.3f} | {row['f1']:.3f} | {row['onsetErrorMeanMs']:.1f} | "
            f"{row['endErrorMeanMs']:.1f} | {row['pitchMedianAbsErrorCents']:.1f} | {row['pitchStabilityStdCents']:.1f} | "
            f"{row['referenceNotes']} | {row['estimatedNotes']} | {row['matched']} | {_classification_label(row['classification'])} |"
        )
    lines.extend(
        [
            "",
            "## Agrégats par backend F0",
            "",
            "| Backend F0 | Moteurs F0 | Extraits | Précision moy. | Rappel moy. | F1 moy. | Début moy. (ms) | Fin moy. (ms) | Hauteur méd. (cents) | Stabilité (cents) | Classe |",
            "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
        ]
    )
    for aggregate in report["aggregates"]:
        lines.append(
            f"| {aggregate['f0Backend']} | {', '.join(aggregate['f0Engines'])} | {aggregate['excerpts']} | "
            f"{aggregate['meanPrecision']:.3f} | {aggregate['meanRecall']:.3f} | {aggregate['meanF1']:.3f} | "
            f"{aggregate['meanOnsetErrorMs']:.1f} | {aggregate['meanEndErrorMs']:.1f} | "
            f"{aggregate['meanPitchMedianAbsErrorCents']:.1f} | {aggregate['meanPitchStabilityStdCents']:.1f} | "
            f"{_classification_label(aggregate['classification'])} |"
        )
    lines.extend(
        [
            "",
            "## Seuils proposés et interprétation",
            "",
            "Seuils **proposés** à partir de ce corpus synthétique, à recalibrer sur des enregistrements réels annotés :",
            "",
            f"- **Extraction recommandée** : F1 ≥ {thresholds['recommended']['minF1']:.2f}, précision ≥ "
            f"{thresholds['recommended']['minPrecision']:.2f} et rappel ≥ {thresholds['recommended']['minRecall']:.2f} — "
            f"{thresholds['recommended']['label']}",
            f"- **Relecture manuelle obligatoire** : F1 ≥ {thresholds['manualReview']['minF1']:.2f} mais critères de "
            f"recommandation non tous atteints — {thresholds['manualReview']['label']}",
            f"- **Extraction non recommandée** : F1 < {thresholds['notRecommended']['belowF1']:.2f} — "
            f"{thresholds['notRecommended']['label']}",
            "",
            "Lecture : un F1 élevé sur signaux synthétiques valide la chaîne (résolution 25 ms, bornes, hauteurs) mais ne "
            "garantit pas le résultat sur une voix humaine mixée ; la démo « Au clair de la lune » montre les faux positifs "
            "possibles sans séparation neuronale réelle. Les erreurs de début/fin et la stabilité de hauteur complètent le F1 : "
            "un F1 parfait avec des notes décalées ou instables doit être relu.",
            "",
            "## Limites explicites",
            "",
        ]
    )
    for limit in report["limits"]:
        lines.append(f"- {limit}")
    lines.extend(
        [
            "",
            "## Ce qui reste non vérifié",
            "",
            "- Vrais backends Demucs `htdemucs`, torchcrepe et librosa.pyin installés avec leurs poids et un GPU.",
            "- Enregistrements réels de voix humaine sous droits avec annotation manuelle (vibrato irrégulier, chœurs, souffle, consonnes, fausses notes).",
            "- Qualité perçue et temps de traitement sur des fichiers longs réels.",
            "",
            "## Relancer l’évaluation",
            "",
            "```bash",
            "python3 tools/chart/evaluate_auto_chart.py \\",
            "  --json docs/auto-chart-validation.json \\",
            "  --markdown docs/auto-chart-validation.md",
            "```",
            "",
            "Pour un sous-ensemble : ajouter `--backend crepe --excerpt chant-notes-repetees`.",
            "",
        ]
    )
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Évalue la chaîne auto-chart à 25 ms sur le corpus local et écrit les rapports."
    )
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST)
    parser.add_argument("--json", type=Path, default=None, help="rapport JSON à écrire")
    parser.add_argument("--markdown", type=Path, default=None, help="rapport Markdown à écrire")
    parser.add_argument("--backend", action="append", choices=["crepe", "pyin"], default=None)
    parser.add_argument("--excerpt", action="append", default=None, help="limiter à un ou plusieurs identifiants")
    parser.add_argument("--hop-ms", type=float, default=DEFAULT_HOP_MS, help="pas F0 en ms (défaut : 25)")
    args = parser.parse_args(argv)
    if not (10.0 <= args.hop_ms <= 100.0):
        print("Erreur : --hop-ms doit être compris entre 10 et 100 ms.", file=sys.stderr)
        return 2
    report = evaluate_auto_chart_corpus(
        manifest_path=args.manifest,
        backends=tuple(args.backend) if args.backend else ("crepe", "pyin"),
        excerpt_ids=tuple(args.excerpt) if args.excerpt else None,
        hop_ms=args.hop_ms,
    )
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(
            json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
            encoding="utf-8",
        )
    if args.markdown:
        args.markdown.parent.mkdir(parents=True, exist_ok=True)
        args.markdown.write_text(render_auto_chart_markdown(report), encoding="utf-8")
    if not args.json and not args.markdown:
        print(render_auto_chart_markdown(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
