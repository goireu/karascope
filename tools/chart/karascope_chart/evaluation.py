"""Évaluation du corpus : appariement, précision, rappel et F1 (#56)."""

from __future__ import annotations

import json
import math
import time
from pathlib import Path
from typing import Any

from .f0 import extract_f0
from .quantize import QuantizeParams, quantize_frames
from .separation import separate_voice

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_MANIFEST = REPO_ROOT / "tools" / "chart" / "corpus" / "manifest.json"

SETTINGS: dict[str, dict[str, float]] = {
    "default": {"min_voicing": 0.5, "min_note_ms": 80.0, "median_filter_ms": 50.0},
    "strict": {"min_voicing": 0.65, "min_note_ms": 120.0, "median_filter_ms": 50.0},
}

THRESHOLDS = {
    "pitchToleranceCents": 50,
    "timeToleranceMs": 100,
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

LIMITS = [
    "Voix mixée : le backend simulé ne sépare pas réellement la voix ; avec Demucs réel, batterie et instruments peuvent encore masquer ou décaler la mélodie.",
    "Chœurs et voix multiples : l'extraction mono-hauteur peut sauter entre les voix ou produire une hauteur moyenne sans signification.",
    "Fausses notes et ornements : les notes tenues ou intentionnellement fausses sont conservées comme hauteur dominante ; les glissades rapides sont approximées.",
    "Instruments graves : basse, contrebasse ou accords sous 150 Hz peuvent être pris pour la voix si la séparation est absente ou de mauvaise qualité.",
    "Corpus majoritairement synthétique : les résultats ne remplacent pas une validation sur des enregistrements réels sous droits, avec annotations manuelles.",
    "Vrais backends Demucs, torchcrepe et librosa.pyin non installés ici : le rapport mesure les moteurs déterministes de référence.",
]


def load_manifest(path: Path | None = None) -> dict[str, Any]:
    manifest_path = path or DEFAULT_MANIFEST
    return json.loads(manifest_path.read_text(encoding="utf-8"))


def merge_contiguous_notes(notes: list[dict[str, Any]], max_gap: float = 0.005) -> list[dict[str, Any]]:
    ordered = sorted(notes, key=lambda note: (float(note["start"]), int(note["midi"])))
    merged: list[dict[str, Any]] = []
    for note in ordered:
        start = float(note["start"])
        end = float(note["end"])
        midi = int(note["midi"])
        if merged and merged[-1]["midi"] == midi and start <= merged[-1]["end"] + max_gap:
            merged[-1]["end"] = max(merged[-1]["end"], end)
        else:
            merged.append({"start": start, "end": end, "midi": midi})
    return merged


def load_annotation(excerpt: dict[str, Any], repo_root: Path = REPO_ROOT) -> list[dict[str, Any]]:
    annotation = excerpt["annotation"]
    if annotation["type"] == "chart":
        chart = json.loads((repo_root / annotation["path"]).read_text(encoding="utf-8"))
        notes = [
            {"start": float(note["start"]), "end": float(note["end"]), "midi": int(note["midi"])}
            for note in chart["notes"]
        ]
    elif annotation["type"] == "inline":
        notes = [
            {"start": float(note["start"]), "end": float(note["end"]), "midi": int(note["midi"])}
            for note in annotation["notes"]
        ]
    else:
        raise ValueError(f"Type d'annotation inconnu : {annotation['type']}")
    if annotation.get("mergeContiguousSamePitch"):
        notes = merge_contiguous_notes(notes)
    return notes


def _maximum_matching_pairs(
    adjacency: list[list[int]], right_size: int
) -> list[tuple[int, int]]:
    match_right = [-1] * right_size

    def augment(left: int, seen: set[int]) -> bool:
        for right in adjacency[left]:
            if right in seen:
                continue
            seen.add(right)
            if match_right[right] == -1 or augment(match_right[right], seen):
                match_right[right] = left
                return True
        return False

    for left in range(len(adjacency)):
        augment(left, set())
    return sorted((left, right) for right, left in enumerate(match_right) if left != -1)


def _maximum_matching(adjacency: list[list[int]], right_size: int) -> int:
    return len(_maximum_matching_pairs(adjacency, right_size))


def match_note_pairs(
    reference: list[dict[str, Any]],
    estimated: list[dict[str, Any]],
    *,
    pitch_tolerance_cents: float = 50.0,
    time_tolerance_seconds: float = 0.1,
) -> list[tuple[int, int]]:
    """Retourne les paires (index référence, index estimé) de l'appariement biparti maximal."""

    adjacency: list[list[int]] = []
    for ref_note in reference:
        candidates: list[int] = []
        for index, est_note in enumerate(estimated):
            pitch_delta_cents = abs(float(est_note["midi"]) - float(ref_note["midi"])) * 100.0
            onset_delta = abs(float(est_note["start"]) - float(ref_note["start"]))
            if pitch_delta_cents <= pitch_tolerance_cents + 1e-9 and onset_delta <= time_tolerance_seconds + 1e-9:
                candidates.append(index)
        adjacency.append(candidates)
    return _maximum_matching_pairs(adjacency, len(estimated))


def match_and_score(
    reference: list[dict[str, Any]],
    estimated: list[dict[str, Any]],
    *,
    pitch_tolerance_cents: float = 50.0,
    time_tolerance_seconds: float = 0.1,
) -> dict[str, Any]:
    """Apparie notes de référence et estimées : ±50 cents de hauteur, ±100 ms de début."""

    matched = len(
        match_note_pairs(
            reference,
            estimated,
            pitch_tolerance_cents=pitch_tolerance_cents,
            time_tolerance_seconds=time_tolerance_seconds,
        )
    )
    ref_count = len(reference)
    est_count = len(estimated)
    if ref_count == 0 and est_count == 0:
        precision = recall = f1 = 1.0
    else:
        precision = matched / est_count if est_count > 0 else (1.0 if ref_count == 0 else 0.0)
        recall = matched / ref_count if ref_count > 0 else (1.0 if est_count == 0 else 0.0)
        f1 = (2.0 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
    return {
        "matched": matched,
        "referenceNotes": ref_count,
        "estimatedNotes": est_count,
        "precision": precision,
        "recall": recall,
        "f1": f1,
    }


def classify_result(f1: float, precision: float, recall: float) -> str:
    if (
        f1 >= THRESHOLDS["recommended"]["minF1"]
        and precision >= THRESHOLDS["recommended"]["minPrecision"]
        and recall >= THRESHOLDS["recommended"]["minRecall"]
    ):
        return "recommended"
    if f1 >= THRESHOLDS["manualReview"]["minF1"]:
        return "manual_review"
    return "not_recommended"


def evaluate_excerpt(
    excerpt: dict[str, Any],
    *,
    backend: str,
    setting_name: str,
    setting: dict[str, float],
    workdir: Path,
    cache_dir: Path,
    repo_root: Path = REPO_ROOT,
) -> dict[str, Any]:
    audio_path = repo_root / excerpt["audio"]
    reference = load_annotation(excerpt, repo_root=repo_root)
    start_time = time.perf_counter()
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
    elif separation_mode == "none":
        stem_path = audio_path
    else:
        raise ValueError(f"Mode de séparation de corpus non pris en charge : {separation_mode}")
    f0_result = extract_f0(
        stem_path,
        backend=backend,
        fmin=65.0,
        fmax=1200.0,
        hop_ms=10.0,
    )
    params = QuantizeParams(
        min_voicing=setting["min_voicing"],
        min_note_ms=setting["min_note_ms"],
        median_filter_ms=setting["median_filter_ms"],
        bridge_gap_ms=80.0,
    )
    quantized = quantize_frames(
        f0_result.frames,
        duration=float(excerpt["duration"]),
        params=params,
        include_pitch_curve=False,
    )
    metrics = match_and_score(reference, quantized.notes)
    elapsed = time.perf_counter() - start_time
    return {
        "excerptId": excerpt["id"],
        "backend": backend,
        "engine": f0_result.engine,
        "setting": setting_name,
        "separation": separation_mode,
        "matched": metrics["matched"],
        "referenceNotes": metrics["referenceNotes"],
        "estimatedNotes": metrics["estimatedNotes"],
        "precision": round(metrics["precision"], 4),
        "recall": round(metrics["recall"], 4),
        "f1": round(metrics["f1"], 4),
        "elapsedSeconds": round(elapsed, 4),
        "classification": classify_result(metrics["f1"], metrics["precision"], metrics["recall"]),
    }


def evaluate_corpus(
    *,
    manifest_path: Path | None = None,
    backends: tuple[str, ...] = ("crepe", "pyin"),
    setting_names: tuple[str, ...] = ("default", "strict"),
    excerpt_ids: tuple[str, ...] | None = None,
    repo_root: Path = REPO_ROOT,
) -> dict[str, Any]:
    manifest = load_manifest(manifest_path)
    excerpts = manifest["excerpts"]
    if excerpt_ids:
        excerpts = [excerpt for excerpt in excerpts if excerpt["id"] in excerpt_ids]
    results: list[dict[str, Any]] = []
    import tempfile

    with tempfile.TemporaryDirectory(prefix="karascope-corpus-eval-") as tmp:
        root = Path(tmp)
        cache_dir = root / "cache"
        workdir = root / "work"
        workdir.mkdir(parents=True, exist_ok=True)
        for setting_name in setting_names:
            setting = SETTINGS[setting_name]
            for backend in backends:
                for excerpt in excerpts:
                    results.append(
                        evaluate_excerpt(
                            excerpt,
                            backend=backend,
                            setting_name=setting_name,
                            setting=setting,
                            workdir=workdir,
                            cache_dir=cache_dir,
                            repo_root=repo_root,
                        )
                    )
    aggregates: list[dict[str, Any]] = []
    for setting_name in setting_names:
        for backend in backends:
            rows = [
                row
                for row in results
                if row["setting"] == setting_name and row["backend"] == backend
            ]
            if not rows:
                continue
            mean_precision = sum(row["precision"] for row in rows) / len(rows)
            mean_recall = sum(row["recall"] for row in rows) / len(rows)
            mean_f1 = sum(row["f1"] for row in rows) / len(rows)
            aggregates.append(
                {
                    "backend": backend,
                    "setting": setting_name,
                    "excerpts": len(rows),
                    "meanPrecision": round(mean_precision, 4),
                    "meanRecall": round(mean_recall, 4),
                    "meanF1": round(mean_f1, 4),
                    "classification": classify_result(mean_f1, mean_precision, mean_recall),
                }
            )
    return {
        "schemaVersion": 1,
        "corpus": {
            "title": manifest["title"],
            "excerptCount": len(manifest["excerpts"]),
            "excerpts": [
                {
                    "id": excerpt["id"],
                    "title": excerpt["title"],
                    "source": excerpt["source"],
                    "rights": excerpt["rights"],
                    "particularities": excerpt["particularities"],
                }
                for excerpt in manifest["excerpts"]
            ],
        },
        "method": {
            "pitchToleranceCents": THRESHOLDS["pitchToleranceCents"],
            "timeToleranceMs": THRESHOLDS["timeToleranceMs"],
            "matching": "appariement biparti maximal ; hauteur à ±50 cents et début à ±100 ms",
            "referenceNormalization": "notes contiguës de même hauteur fusionnées pour la démo",
            "settings": SETTINGS,
            "backends": list(backends),
            "engines": "moteurs déterministes intégrés crepe-reference et pyin-reference (backends réels non installés)",
        },
        "results": results,
        "aggregates": aggregates,
        "thresholds": THRESHOLDS,
        "limits": LIMITS,
    }


def render_report_markdown(report: dict[str, Any]) -> str:
    lines = [
        "# Rapport de validation de l'extraction de mélodie (#56)",
        "",
        "Rapport **versionné** généré par `python3 tools/chart/evaluate_corpus.py` à partir du corpus",
        "[`tools/chart/corpus/manifest.json`](../tools/chart/corpus/manifest.json).",
        "",
        "## Environnement et honnêteté",
        "",
        "- Environnement : Linux arm64, Python 3.13.5, sans GPU, sans Demucs, torchcrepe, librosa ni",
        "  accès réseau nécessaire. Les résultats portent sur les **moteurs déterministes intégrés**",
        "  (`crepe-reference`, `pyin-reference`) et le backend de séparation simulé pour la démo ;",
        "  les vrais backends Demucs/CREPE/pYIN n’ont pas été exécutés ici.",
        "- Métrique : appariement biparti maximal entre notes estimées et notes de référence, avec",
        "  **hauteur à ±50 cents** (donc même demi-ton MIDI pour des notes entières) et **début à",
        "  ±100 ms**. Précision = appariées / estimées, rappel = appariées / référence, F1 = moyenne",
        "  harmonique. Pour la démo, les notes contiguës de même hauteur sont fusionnées dans la",
        "  vérité terrain, car l’extraction sans paroles alignées ne peut pas deviner les syllabes",
        "  répétées sur la même hauteur.",
        "- Les silences et le bruit ne doivent produire aucune note (contrôle négatif).",
        "",
        "## Corpus (7 extraits)",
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
            "## Résultats par extrait, backend et réglage",
            "",
            "| Extrait | Backend | Moteur | Réglage | Précision | Rappel | F1 | Réf. | Estimées | Appariées | Classe |",
            "| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
        ]
    )
    labels = {
        "recommended": "recommandée",
        "manual_review": "relecture manuelle",
        "not_recommended": "non recommandée",
    }
    for row in report["results"]:
        lines.append(
            f"| `{row['excerptId']}` | {row['backend']} | {row['engine']} | {row['setting']} | "
            f"{row['precision']:.3f} | {row['recall']:.3f} | {row['f1']:.3f} | {row['referenceNotes']} | "
            f"{row['estimatedNotes']} | {row['matched']} | {labels[row['classification']]} |"
        )
    lines.extend(
        [
            "",
            "## Agrégats par backend et réglage",
            "",
            "| Backend | Réglage | Extraits | Précision moyenne | Rappel moyen | F1 moyen | Classe |",
            "| --- | --- | ---: | ---: | ---: | ---: | --- |",
        ]
    )
    for aggregate in report["aggregates"]:
        lines.append(
            f"| {aggregate['backend']} | {aggregate['setting']} | {aggregate['excerpts']} | "
            f"{aggregate['meanPrecision']:.3f} | {aggregate['meanRecall']:.3f} | "
            f"{aggregate['meanF1']:.3f} | {labels[aggregate['classification']]} |"
        )
    thresholds = report["thresholds"]
    lines.extend(
        [
            "",
            "## Seuils de recommandation",
            "",
            "Seuils **proposés** à partir de ce corpus synthétique, à recalibrer sur des enregistrements",
            "réels annotés manuellement :",
            "",
            f"- **Extraction recommandée** : F1 ≥ {thresholds['recommended']['minF1']:.2f}, précision ≥ "
            f"{thresholds['recommended']['minPrecision']:.2f} et rappel ≥ "
            f"{thresholds['recommended']['minRecall']:.2f} — {thresholds['recommended']['label']}",
            f"- **Relecture manuelle obligatoire** : F1 ≥ {thresholds['manualReview']['minF1']:.2f} mais "
            "critères de recommandation non tous atteints — " + thresholds["manualReview"]["label"],
            f"- **Extraction non recommandée** : F1 < {thresholds['notRecommended']['belowF1']:.2f} — "
            + thresholds["notRecommended"]["label"],
            "",
            "La démo « Au clair de la lune » constitue le **cas de référence** : elle contient un",
            "accompagnement, une basse, des clics et une intro instrumentale ; ses métriques montrent",
            "les faux positifs possibles sur une voix mixée.",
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
            "- Vrais backends Demucs `htdemucs`, torchcrepe et librosa.pyin installés avec poids et GPU.",
            "- Enregistrements réels sous droits avec vérité terrain manuelle (voix humaine, chœurs,",
            "  fausses notes, instruments graves) : le corpus est majoritairement synthétique.",
            "- Mesures sur appareils mobiles ou navigateur.",
            "",
        ]
    )
    return "\n".join(lines)
