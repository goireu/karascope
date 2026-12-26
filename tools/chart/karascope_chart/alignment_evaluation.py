"""Évaluation reproductible de l'alignement paroles/syllabes/notes (#78).

Le corpus synthétique local ``tools/chart/corpus/alignment`` contient des cas
LRC/SRT annotés (notes, syllabes attendues, mélismes, bornes) avec provenance,
droits et empreintes SHA-256. Ce module exécute l'aligneur déterministe sur
chaque cas et calcule :

- la précision, le rappel et le F1 d'affectation des paires (syllabe, note) ;
- le taux de syllabes exactement affectées (texte + liste ordonnée de notes) ;
- l'exactitude des mélismes (syllabes attendues en mélisme avec notes exactes) ;
- les erreurs absolues de bornes début/fin des syllabes alignées (ms) ;
- le traitement des syllabes sans note (aucune note inventée).

Aucun réseau, aucun GPU, aucun modèle ni aucun audio réel sous droits n'est
utilisé. Le rapport JSON est déterministe (pas d'horodatage ni de temps mesuré)
et le Markdown en est dérivé.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import statistics
import sys
from pathlib import Path
from typing import Any

from .alignment_export import ALIGNMENT_EXPORT_FORMAT
from .align import AlignmentOptions, align_lyrics
from .chart import validate_chart_dict
from .evaluation import REPO_ROOT
from .lyrics import parse_lyrics_file
from .syllabify import SYLLABIFIER_VERSION

DEFAULT_ALIGNMENT_MANIFEST = (
    REPO_ROOT / "tools" / "chart" / "corpus" / "alignment" / "manifest.json"
)
ALIGNMENT_ENGINE = "deterministic-dp-v1"
REPORT_NAME = "lyrics-alignment-validation"
REPORT_SCHEMA_VERSION = 1
BOUNDARY_TARGET_MS = 5.0

THRESHOLDS: dict[str, Any] = {
    "assignmentF1": {
        "min": 1.0,
        "description": "F1 des paires (syllabe, note) : aucune note manquante ou en trop.",
    },
    "assignmentExactRate": {
        "min": 1.0,
        "description": "Syllabes dont le texte et la liste ordonnée noteIndices sont exacts.",
    },
    "melismaAccuracy": {
        "min": 1.0,
        "description": "Mélismes attendus couverts par exactement les mêmes notes consécutives.",
    },
    "boundaryMaxAbsErrorMs": {
        "max": BOUNDARY_TARGET_MS,
        "description": "Erreur absolue maximale de début/fin de syllabe (ms) sur les cas annotés.",
    },
}

LIMITS = [
    "Alignement déterministe sans reconnaissance phonétique : l'ordre et le temps décident de l'affectation ; deux syllabes pour trois notes sont réparties par équilibre déterministe et peuvent demander une relecture humaine.",
    "Mélismes non détectés : sans modèle optionnel, un mélisme n'est reconnu qu'à partir du nombre de notes consécutives dans la fenêtre de ligne ; changements de voyelle, ornements ou notes parasites de quantification ne sont pas distingués.",
    "Note très courte partagée : seuil heuristique de 0,25 s par défaut ; le partage découpe la note en parts égales et abaisse la confiance.",
    "Corpus synthétique : les 11 cas sont créés par le dépôt avec des paroles courtes inventées, des notes MIDI explicites et aucune œuvre protégée ; les résultats valident le contrat et les cas limites, pas la qualité sur une voix chantée réelle.",
    "Langues : la syllabisation repose sur des règles orthographiques et un repli par caractères pour les alphabets non latins ; la prononciation chantée réelle (liaisons, élisions non écrites, dialectes) n'est pas vérifiée.",
    "Audio réel sous droits, modèle IA local réel, poids, GPU/MPS et navigateurs ou matériels physiques restent hors de cette évaluation hors ligne.",
]

UNVERIFIED = [
    "Exécution d'un vrai modèle IA local (poids et runtime installés séparément) : aucun modèle ni runtime neuronal n'est présent dans l'environnement.",
    "GPU CUDA/MPS réel : seuls le CPU et des adaptateurs/sondes injectés sont testés.",
    "Enregistrements chantés réels sous droits avec annotation manuelle de syllabes et mélismes : non disponibles ; le corpus est entièrement synthétique.",
    "Qualité perçue des frontières de syllabes, des mélismes et des ornements sur voix humaine réelle.",
    "Navigateurs autres que Chromium headless/Playwright et appareils physiques (Android/iOS/Safari/Firefox/Edge).",
]


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def _round(value: float, digits: int = 4) -> float:
    if not math.isfinite(float(value)):
        return 0.0
    return round(float(value), digits)


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _stats(values: list[float]) -> dict[str, Any]:
    if not values:
        return {"count": 0, "mean": 0.0, "median": 0.0, "max": 0.0}
    return {
        "count": len(values),
        "mean": _round(sum(values) / len(values), 4),
        "median": _round(float(statistics.median(values)), 4),
        "max": _round(max(values), 4),
    }


def load_alignment_manifest(path: Path | None = None) -> dict[str, Any]:
    manifest_path = path or DEFAULT_ALIGNMENT_MANIFEST
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    validate_alignment_manifest(manifest)
    return manifest


def validate_alignment_manifest(manifest: dict[str, Any]) -> None:
    if not isinstance(manifest, dict):
        raise ValueError("Le manifeste d'alignement doit être un objet JSON.")
    if manifest.get("schemaVersion") != 1:
        raise ValueError("Le manifeste d'alignement doit porter schemaVersion 1.")
    for field in ("title", "description"):
        value = manifest.get(field)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"Le manifeste d'alignement doit renseigner {field}.")
    cases = manifest.get("cases")
    if not isinstance(cases, list) or not cases:
        raise ValueError("Le manifeste d'alignement doit contenir une liste de cas non vide.")
    seen: set[str] = set()
    required = (
        "id",
        "title",
        "language",
        "lyricsFormat",
        "lyrics",
        "lyricsSha256",
        "annotation",
        "annotationSha256",
        "source",
        "rights",
        "particularities",
    )
    for index, entry in enumerate(cases):
        if not isinstance(entry, dict):
            raise ValueError(f"Cas d'alignement invalide à l'index {index}.")
        for field in required:
            value = entry.get(field)
            if not isinstance(value, str) or not value.strip():
                raise ValueError(
                    f"Champ {field} manquant ou vide pour le cas d'alignement à l'index {index}."
                )
        if entry["id"] in seen:
            raise ValueError(f"Identifiant de cas d'alignement dupliqué : {entry['id']}.")
        seen.add(entry["id"])
        if entry["lyricsFormat"] not in ("lrc", "srt"):
            raise ValueError(
                f"Format de paroles invalide pour {entry['id']} : {entry['lyricsFormat']}."
            )
        for digest_field in ("lyricsSha256", "annotationSha256"):
            digest = entry[digest_field]
            if len(digest) != 64 or any(char not in "0123456789abcdef" for char in digest):
                raise ValueError(
                    f"Empreinte SHA-256 invalide pour {entry['id']} ({digest_field})."
                )


def _options_from_annotation(annotation: dict[str, Any], options: AlignmentOptions | None) -> AlignmentOptions:
    if options is not None:
        return options.validated()
    raw = annotation.get("options") or {}
    if not isinstance(raw, dict):
        raw = {}
    allowed = {
        "line_tolerance_seconds",
        "max_melisma_gap_seconds",
        "short_note_share_seconds",
        "min_note_confidence",
    }
    unknown = sorted(set(raw) - allowed)
    if unknown:
        raise ValueError(f"Option d'annotation inconnue : {', '.join(unknown)}.")
    return AlignmentOptions(
        language=str(annotation.get("language", "auto")),
        **{key: float(value) for key, value in raw.items()},
    ).validated()


def _flat_syllables(
    lines: list[dict[str, Any]],
) -> dict[tuple[int, int], dict[str, Any]]:
    flattened: dict[tuple[int, int], dict[str, Any]] = {}
    for line in lines:
        if not isinstance(line, dict):
            continue
        lyric_index = line.get("lyricIndex")
        syllables = line.get("syllables")
        if not isinstance(lyric_index, int) or not isinstance(syllables, list):
            continue
        for position, syllable in enumerate(syllables):
            if isinstance(syllable, dict):
                flattened[(lyric_index, position)] = syllable
    return flattened


def _note_indices(syllable: dict[str, Any] | None) -> list[int]:
    if not isinstance(syllable, dict):
        return []
    value = syllable.get("noteIndices")
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, int) and not isinstance(item, bool)]


def _compare_case(annotation: dict[str, Any], alignment: dict[str, Any]) -> dict[str, Any]:
    expected_lines = annotation["expected"]["lines"]
    expected = _flat_syllables(expected_lines)
    actual = _flat_syllables(alignment.get("lines", []))
    expected_keys = sorted(expected)
    actual_keys = sorted(actual)

    expected_pairs: set[tuple[int, int, int]] = set()
    actual_pairs: set[tuple[int, int, int]] = set()
    for key in expected_keys:
        for note_index in _note_indices(expected[key]):
            expected_pairs.add((key[0], key[1], note_index))
    for key in actual_keys:
        for note_index in _note_indices(actual[key]):
            actual_pairs.add((key[0], key[1], note_index))
    matched_pairs = expected_pairs & actual_pairs
    pair_precision = (
        len(matched_pairs) / len(actual_pairs)
        if actual_pairs
        else (1.0 if not expected_pairs else 0.0)
    )
    pair_recall = (
        len(matched_pairs) / len(expected_pairs)
        if expected_pairs
        else (1.0 if not actual_pairs else 0.0)
    )
    pair_f1 = (
        2 * pair_precision * pair_recall / (pair_precision + pair_recall)
        if pair_precision + pair_recall > 0
        else 1.0
    )

    assignment_exact_count = 0
    text_exact_count = 0
    for key in expected_keys:
        expected_syllable = expected[key]
        actual_syllable = actual.get(key)
        if actual_syllable is None:
            continue
        text_matches = actual_syllable.get("text") == expected_syllable.get("text")
        if text_matches:
            text_exact_count += 1
        if text_matches and _note_indices(actual_syllable) == _note_indices(expected_syllable):
            assignment_exact_count += 1
    exact_denominator = max(len(expected_keys), len(actual_keys))
    assignment_exact_rate = (
        assignment_exact_count / exact_denominator if exact_denominator > 0 else 1.0
    )

    expected_melisma_keys = {
        key
        for key, syllable in expected.items()
        if bool(syllable.get("melisma"))
    }
    actual_melisma_keys = {
        key for key, syllable in actual.items() if bool(syllable.get("melisma"))
    }
    melisma_matched = 0
    for key in sorted(expected_melisma_keys):
        actual_syllable = actual.get(key)
        expected_syllable = expected[key]
        if (
            actual_syllable is not None
            and bool(actual_syllable.get("melisma"))
            and _note_indices(actual_syllable) == _note_indices(expected_syllable)
        ):
            melisma_matched += 1
    melisma_expected_count = len(expected_melisma_keys)
    melisma_actual_count = len(actual_melisma_keys)
    if melisma_expected_count > 0:
        melisma_accuracy = melisma_matched / melisma_expected_count
    else:
        melisma_accuracy = 1.0 if melisma_actual_count == 0 else 0.0
    melisma_false_positive = len(actual_melisma_keys - expected_melisma_keys)
    melisma_false_negative = melisma_expected_count - melisma_matched

    expected_empty_keys = {
        key for key, syllable in expected.items() if not _note_indices(syllable)
    }
    actual_empty_keys = {
        key for key, syllable in actual.items() if not _note_indices(syllable)
    }
    no_note_matched = 0
    for key in sorted(expected_empty_keys):
        actual_syllable = actual.get(key)
        expected_syllable = expected[key]
        if (
            actual_syllable is not None
            and actual_syllable.get("text") == expected_syllable.get("text")
            and not _note_indices(actual_syllable)
        ):
            no_note_matched += 1
    if expected_empty_keys:
        no_note_accuracy = no_note_matched / len(expected_empty_keys)
    else:
        no_note_accuracy = 1.0 if not actual_empty_keys else 0.0
    empty_false_positive = len(actual_empty_keys - expected_empty_keys)

    start_errors: list[float] = []
    end_errors: list[float] = []
    for key in expected_keys:
        expected_syllable = expected[key]
        actual_syllable = actual.get(key)
        if actual_syllable is None:
            continue
        if not (
            _is_number(expected_syllable.get("start"))
            and _is_number(expected_syllable.get("end"))
        ):
            continue
        if _is_number(actual_syllable.get("start")):
            start_errors.append(
                abs(float(actual_syllable["start"]) - float(expected_syllable["start"])) * 1000.0
            )
        if _is_number(actual_syllable.get("end")):
            end_errors.append(
                abs(float(actual_syllable["end"]) - float(expected_syllable["end"])) * 1000.0
            )
    boundary_errors = start_errors + end_errors
    boundary_stats = _stats(boundary_errors)
    start_stats = _stats(start_errors)
    end_stats = _stats(end_errors)

    return {
        "lineCount": len(alignment.get("lines", [])),
        "syllableCount": len(actual_keys),
        "expectedSyllableCount": len(expected_keys),
        "syllableTextExactCount": text_exact_count,
        "expectedPairCount": len(expected_pairs),
        "actualPairCount": len(actual_pairs),
        "matchedPairCount": len(matched_pairs),
        "assignmentPrecision": _round(pair_precision),
        "assignmentRecall": _round(pair_recall),
        "assignmentF1": _round(pair_f1),
        "assignmentExactCount": assignment_exact_count,
        "assignmentExactRate": _round(assignment_exact_rate),
        "melismaExpectedCount": melisma_expected_count,
        "melismaActualCount": melisma_actual_count,
        "melismaMatchedCount": melisma_matched,
        "melismaAccuracy": _round(melisma_accuracy),
        "melismaFalsePositiveCount": melisma_false_positive,
        "melismaFalseNegativeCount": melisma_false_negative,
        "noNoteExpectedCount": len(expected_empty_keys),
        "noNoteMatchedCount": no_note_matched,
        "noNoteAccuracy": _round(no_note_accuracy),
        "emptySyllableFalsePositiveCount": empty_false_positive,
        "boundarySamples": boundary_stats["count"],
        "boundaryStartMeanAbsErrorMs": start_stats["mean"],
        "boundaryStartMedianAbsErrorMs": start_stats["median"],
        "boundaryStartMaxAbsErrorMs": start_stats["max"],
        "boundaryEndMeanAbsErrorMs": end_stats["mean"],
        "boundaryEndMedianAbsErrorMs": end_stats["median"],
        "boundaryEndMaxAbsErrorMs": end_stats["max"],
        "boundaryMeanAbsErrorMs": boundary_stats["mean"],
        "boundaryMaxAbsErrorMs": boundary_stats["max"],
    }


def _classify_case(row: dict[str, Any]) -> tuple[bool, str]:
    passed = (
        row["assignmentF1"] >= 1.0 - 1e-9
        and row["assignmentExactRate"] >= 1.0 - 1e-9
        and row["melismaAccuracy"] >= 1.0 - 1e-9
        and row["noNoteAccuracy"] >= 1.0 - 1e-9
        and row["boundaryMaxAbsErrorMs"] <= BOUNDARY_TARGET_MS + 1e-9
        and not row.get("chartValidationErrors")
    )
    return passed, ("exact" if passed else "review")


def evaluate_alignment_case(
    case_entry: dict[str, Any],
    *,
    repo_root: Path = REPO_ROOT,
    options: AlignmentOptions | None = None,
) -> dict[str, Any]:
    lyrics_path = repo_root / case_entry["lyrics"]
    annotation_path = repo_root / case_entry["annotation"]
    lyrics_sha = _sha256(lyrics_path)
    annotation_sha = _sha256(annotation_path)
    if lyrics_sha != case_entry["lyricsSha256"]:
        raise ValueError(
            f"Empreinte SHA-256 des paroles incohérente pour {case_entry['id']}."
        )
    if annotation_sha != case_entry["annotationSha256"]:
        raise ValueError(
            f"Empreinte SHA-256 de l'annotation incohérente pour {case_entry['id']}."
        )
    annotation = json.loads(annotation_path.read_text(encoding="utf-8"))
    lines, detected_format = parse_lyrics_file(lyrics_path)
    expected_format = case_entry.get("lyricsFormat")
    if expected_format and detected_format != expected_format:
        raise ValueError(
            f"Format de paroles détecté ({detected_format}) différent de l'annonce "
            f"({expected_format}) pour {case_entry['id']}."
        )
    options = _options_from_annotation(annotation, options)
    result = align_lyrics(
        lines,
        annotation["notes"],
        duration=float(annotation["duration"]),
        options=options,
    )
    chart_payload = {
        "schemaVersion": 1,
        "id": case_entry["id"],
        "title": case_entry["title"],
        "duration": float(annotation["duration"]),
        "lyrics": lines,
        "notes": annotation["notes"],
        "alignment": result.alignment,
    }
    validation_errors = validate_chart_dict(chart_payload)
    metrics = _compare_case(annotation, result.alignment)
    row: dict[str, Any] = {
        "caseId": case_entry["id"],
        "title": case_entry["title"],
        "language": annotation.get("language", options.language),
        "lyricsFormat": detected_format,
        "expectedLyricsFormat": expected_format,
        "duration": float(annotation["duration"]),
        "noteCount": len(annotation["notes"]),
        "engine": result.alignment.get("engine"),
        "backend": result.alignment.get("backend"),
        "fallback": bool(result.alignment.get("fallback")),
        "chartValidationErrors": validation_errors,
        "melismas": {
            "expected": metrics["melismaExpectedCount"],
            "actual": metrics["melismaActualCount"],
            "matched": metrics["melismaMatchedCount"],
        },
        **metrics,
    }
    passed, classification = _classify_case(row)
    row["passed"] = passed
    row["classification"] = classification
    return row


def _aggregate_rows(rows: list[dict[str, Any]]) -> dict[str, Any]:
    expected_pairs = sum(row["expectedPairCount"] for row in rows)
    actual_pairs = sum(row["actualPairCount"] for row in rows)
    matched_pairs = sum(row["matchedPairCount"] for row in rows)
    precision = (
        matched_pairs / actual_pairs
        if actual_pairs
        else (1.0 if expected_pairs == 0 else 0.0)
    )
    recall = (
        matched_pairs / expected_pairs
        if expected_pairs
        else (1.0 if actual_pairs == 0 else 0.0)
    )
    f1 = (
        2 * precision * recall / (precision + recall)
        if precision + recall > 0
        else 1.0
    )
    exact_denominator = sum(
        max(row["expectedSyllableCount"], row["syllableCount"]) for row in rows
    )
    assignment_exact_count = sum(row["assignmentExactCount"] for row in rows)
    melisma_expected = sum(row["melismaExpectedCount"] for row in rows)
    melisma_actual = sum(row["melismaActualCount"] for row in rows)
    melisma_matched = sum(row["melismaMatchedCount"] for row in rows)
    if melisma_expected:
        melisma_accuracy = melisma_matched / melisma_expected
    else:
        melisma_accuracy = 1.0 if melisma_actual == 0 else 0.0
    no_note_expected = sum(row["noNoteExpectedCount"] for row in rows)
    no_note_matched = sum(row["noNoteMatchedCount"] for row in rows)
    no_note_actual_empty = sum(
        row["noNoteMatchedCount"] + row["emptySyllableFalsePositiveCount"] for row in rows
    )
    if no_note_expected:
        no_note_accuracy = no_note_matched / no_note_expected
    else:
        no_note_accuracy = 1.0 if no_note_actual_empty == 0 else 0.0
    boundary_samples = sum(row["boundarySamples"] for row in rows)
    boundary_weighted_sum = sum(
        row["boundaryMeanAbsErrorMs"] * row["boundarySamples"] for row in rows
    )
    boundary_mean = boundary_weighted_sum / boundary_samples if boundary_samples else 0.0
    boundary_max = max((row["boundaryMaxAbsErrorMs"] for row in rows), default=0.0)
    return {
        "caseCount": len(rows),
        "passedCaseCount": sum(1 for row in rows if row["passed"]),
        "allCasesPassed": all(row["passed"] for row in rows) if rows else True,
        "syllableCount": sum(row["syllableCount"] for row in rows),
        "expectedSyllableCount": sum(row["expectedSyllableCount"] for row in rows),
        "syllableTextExactCount": sum(row["syllableTextExactCount"] for row in rows),
        "noteCount": sum(row["noteCount"] for row in rows),
        "expectedPairCount": expected_pairs,
        "actualPairCount": actual_pairs,
        "matchedPairCount": matched_pairs,
        "assignmentPrecision": _round(precision),
        "assignmentRecall": _round(recall),
        "assignmentF1": _round(f1),
        "assignmentExactCount": assignment_exact_count,
        "assignmentExactRate": _round(
            assignment_exact_count / exact_denominator if exact_denominator else 1.0
        ),
        "melismaExpectedCount": melisma_expected,
        "melismaActualCount": melisma_actual,
        "melismaMatchedCount": melisma_matched,
        "melismaAccuracy": _round(melisma_accuracy),
        "melismaFalsePositiveCount": sum(
            row["melismaFalsePositiveCount"] for row in rows
        ),
        "melismaFalseNegativeCount": sum(
            row["melismaFalseNegativeCount"] for row in rows
        ),
        "noNoteExpectedCount": no_note_expected,
        "noNoteMatchedCount": no_note_matched,
        "noNoteAccuracy": _round(no_note_accuracy),
        "emptySyllableFalsePositiveCount": sum(
            row["emptySyllableFalsePositiveCount"] for row in rows
        ),
        "boundarySamples": boundary_samples,
        "boundaryMeanAbsErrorMs": _round(boundary_mean),
        "boundaryMaxAbsErrorMs": _round(boundary_max),
        "chartValidationErrorCount": sum(
            len(row["chartValidationErrors"]) for row in rows
        ),
    }


def evaluate_alignment_corpus(
    *,
    manifest_path: Path | None = None,
    case_ids: tuple[str, ...] | None = None,
    options: AlignmentOptions | None = None,
    repo_root: Path = REPO_ROOT,
) -> dict[str, Any]:
    manifest_file = manifest_path or DEFAULT_ALIGNMENT_MANIFEST
    manifest = load_alignment_manifest(manifest_file)
    entries = list(manifest["cases"])
    if case_ids:
        selected = set(case_ids)
        known = {entry.get("id") for entry in entries}
        unknown = sorted(selected - known)
        if unknown:
            raise ValueError(f"Cas d'alignement inconnu(s) : {', '.join(unknown)}.")
        entries = [entry for entry in entries if entry.get("id") in selected]
    if not entries:
        raise ValueError("Le corpus d'alignement ne contient aucun cas à évaluer.")
    rows = [
        evaluate_alignment_case(entry, repo_root=repo_root, options=options)
        for entry in entries
    ]
    aggregates = _aggregate_rows(rows)
    try:
        manifest_label = str(manifest_file.resolve().relative_to(REPO_ROOT.resolve()))
    except ValueError:
        manifest_label = manifest_file.name
    corpus_cases = []
    for entry in entries:
        corpus_cases.append(
            {
                "id": entry["id"],
                "title": entry["title"],
                "language": entry.get("language", "auto"),
                "lyricsFormat": entry.get("lyricsFormat"),
                "lyrics": entry["lyrics"],
                "lyricsSha256": entry["lyricsSha256"],
                "annotation": entry["annotation"],
                "annotationSha256": entry["annotationSha256"],
                "source": entry["source"],
                "rights": entry["rights"],
                "particularities": entry["particularities"],
            }
        )
    return {
        "schemaVersion": REPORT_SCHEMA_VERSION,
        "tool": "karascope-chart",
        "report": REPORT_NAME,
        "engine": ALIGNMENT_ENGINE,
        "syllabifierVersion": SYLLABIFIER_VERSION,
        "alignmentExportFormat": ALIGNMENT_EXPORT_FORMAT,
        "environment": {
            "networkRequired": False,
            "gpuUsed": False,
            "externalModelRequired": False,
            "realAudioUsed": False,
            "pythonStdlibOnly": True,
        },
        "method": {
            "engine": ALIGNMENT_ENGINE,
            "syllabifierVersion": SYLLABIFIER_VERSION,
            "defaultOptions": {
                "language": "auto",
                "lineToleranceMs": 150.0,
                "maxMelismaGapMs": 200.0,
                "shortNoteShareMs": 250.0,
                "minNoteConfidence": 0.05,
            },
            "assignment": "paires (lyricIndex, position de syllabe, index de note) ; précision = paires correctes / paires produites, rappel = paires correctes / paires attendues, F1 = moyenne harmonique",
            "assignmentExactRate": "syllabes dont le texte et la liste ordonnée noteIndices correspondent exactement à l'annotation ; dénominateur = max(syllabes attendues, syllabes produites)",
            "melismaAccuracy": "mélismes attendus (melisma=true) dont la sortie a melisma=true et exactement les mêmes notes consécutives / mélismes attendus ; 1 si aucun mélisme attendu et aucun produit",
            "boundaryErrorMs": "écart absolu en millisecondes entre début/fin produits et début/fin annotés des syllabes alignées ; moyenne, médiane et maximum",
            "noNoteAccuracy": "syllabes sans note attendues qui conservent leur texte avec noteIndices vide / syllabes sans note attendues ; aucune note inventée",
            "validation": "chaque alignement produit est validé par le miroir Python du schéma #73 (validate_chart_dict)",
        },
        "corpus": {
            "manifest": manifest_label,
            "title": manifest.get("title", ""),
            "description": manifest.get("description", ""),
            "caseCount": len(manifest.get("cases", [])),
            "evaluatedCaseCount": len(entries),
            "lyricsFormats": sorted({row["lyricsFormat"] for row in rows}),
            "languages": sorted({row["language"] for row in rows}),
            "cases": corpus_cases,
        },
        "thresholds": THRESHOLDS,
        "results": rows,
        "aggregates": aggregates,
        "limits": LIMITS,
        "unverified": UNVERIFIED,
    }


def _format_sha(sha: str) -> str:
    return sha[:16] + '…' if sha else '—'


def render_alignment_validation_markdown(report: dict[str, Any]) -> str:
    aggregates = report["aggregates"]
    corpus = report["corpus"]
    method = report["method"]
    thresholds = report["thresholds"]
    lines = [
        "# Validation de l’alignement syllabique des paroles (#78)",
        "",
        "Rapport **versionné** généré par",
        "`python3 tools/chart/evaluate_alignment.py --json docs/lyrics-alignment-validation.json --markdown docs/lyrics-alignment-validation.md`",
        f"à partir du corpus synthétique [`tools/chart/corpus/alignment/manifest.json`](../tools/chart/corpus/alignment/manifest.json).",
        "",
        "## Environnement et honnêteté de mesure",
        "",
        "- Exécution **hors ligne** sur CPU avec la bibliothèque standard Python uniquement : aucun réseau, aucun GPU,",
        "  aucun modèle ni poids externe, aucun audio réel sous droits.",
        f"- Moteur évalué : `{report['engine']}` (déterministe), syllabisation `{report['syllabifierVersion']}`.",
        "- Les 11 cas du corpus sont des créations synthétiques du dépôt (paroles courtes inventées, notes MIDI",
        "  explicites, annotations humaines) ; chaque fichier porte une empreinte SHA-256 vérifiée avant évaluation.",
        "",
        "## Méthode et métriques",
        "",
        f"- Affectation : {method['assignment']}.",
        f"- Exactitude par syllabe : {method['assignmentExactRate']}.",
        f"- Mélismes : {method['melismaAccuracy']}.",
        f"- Bornes : {method['boundaryErrorMs']}.",
        f"- Syllabes sans note : {method['noNoteAccuracy']}.",
        "- Validation : " + method["validation"] + ".",
        f"- Options par défaut : `{json.dumps(method['defaultOptions'], ensure_ascii=False, sort_keys=True)}`.",
        "",
        f"## Corpus ({corpus['evaluatedCaseCount']} cas évalués sur {corpus['caseCount']})",
        "",
        "| Cas | Titre | Format | Langue | Paroles SHA-256 | Annotation SHA-256 | Particularités |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for entry in corpus["cases"]:
        lines.append(
            f"| `{entry['id']}` | {entry['title']} | {str(entry['lyricsFormat']).upper()} | "
            f"{entry['language']} | `{_format_sha(entry['lyricsSha256'])}` | "
            f"`{_format_sha(entry['annotationSha256'])}` | {entry['particularities']} |"
        )
    lines.extend(
        [
            "",
            "Provenance et droits : chaque cas est une création synthétique sans emprunt à une œuvre existante ;",
            "les empreintes complètes, la provenance et les droits figurent dans le manifeste et le rapport JSON.",
            "",
            "## Seuils et interprétation",
            "",
            "Seuils **proposés** pour ce corpus synthétique de référence, à recalibrer sur de vrais enregistrements annotés :",
            "",
            f"- F1 d’affectation ≥ {thresholds['assignmentF1']['min']:.2f} — {thresholds['assignmentF1']['description']}",
            f"- Taux de syllabes exactes ≥ {thresholds['assignmentExactRate']['min']:.2f} — {thresholds['assignmentExactRate']['description']}",
            f"- Exactitude des mélismes ≥ {thresholds['melismaAccuracy']['min']:.2f} — {thresholds['melismaAccuracy']['description']}",
            f"- Erreur maximale de bornes ≤ {thresholds['boundaryMaxAbsErrorMs']['max']:g} ms — {thresholds['boundaryMaxAbsErrorMs']['description']}",
            "",
            f"Résultat global : **{aggregates['passedCaseCount']} / {aggregates['caseCount']} cas exacts** ; "
            "ces seuils vérifient la reproductibilité et le contrat de l’aligneur déterministe, pas une performance universelle sur voix chantée réelle.",
            "",
            "## Résultats par cas",
            "",
            "| Cas | Syllabes | Notes | F1 affectation | Exactitude syllabes | Mélismes attendus | Mélismes exacts | Erreur bornes moy. (ms) | Max (ms) | Sans note exacts | Statut |",
            "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
        ]
    )
    for row in report["results"]:
        no_note = (
            f"{row['noNoteMatchedCount']}/{row['noNoteExpectedCount']}"
            if row["noNoteExpectedCount"]
            else "—"
        )
        lines.append(
            f"| `{row['caseId']}` | {row['syllableCount']} | {row['noteCount']} | "
            f"{row['assignmentF1']:.3f} | {row['assignmentExactRate']:.3f} | "
            f"{row['melismaExpectedCount']} | {row['melismaMatchedCount']} | "
            f"{row['boundaryMeanAbsErrorMs']:.3f} | {row['boundaryMaxAbsErrorMs']:.3f} | "
            f"{no_note} | {'exact' if row['passed'] else 'relecture'} |"
        )
    lines.extend(
        [
            "",
            "## Agrégats",
            "",
            f"- Cas évalués : {aggregates['caseCount']} ; cas exacts : {aggregates['passedCaseCount']} ; "
            f"tous exacts : {'oui' if aggregates['allCasesPassed'] else 'non'}.",
            f"- Syllabes : {aggregates['syllableCount']} produites pour {aggregates['expectedSyllableCount']} attendues ; "
            f"{aggregates['syllableTextExactCount']} textes exacts ; taux d’affectation exacte : {aggregates['assignmentExactRate']:.3f}.",
            f"- Paires syllabe-note : {aggregates['matchedPairCount']} correctes sur {aggregates['actualPairCount']} produites et "
            f"{aggregates['expectedPairCount']} attendues ; précision {aggregates['assignmentPrecision']:.3f}, "
            f"rappel {aggregates['assignmentRecall']:.3f}, F1 {aggregates['assignmentF1']:.3f}.",
            f"- Mélismes : {aggregates['melismaMatchedCount']} exacts sur {aggregates['melismaExpectedCount']} attendus "
            f"({aggregates['melismaActualCount']} produits) ; exactitude {aggregates['melismaAccuracy']:.3f} ; "
            f"faux positifs {aggregates['melismaFalsePositiveCount']}, faux négatifs {aggregates['melismaFalseNegativeCount']}.",
            f"- Bornes : {aggregates['boundarySamples']} mesures ; erreur absolue moyenne {aggregates['boundaryMeanAbsErrorMs']:.3f} ms, "
            f"maximum {aggregates['boundaryMaxAbsErrorMs']:.3f} ms.",
            f"- Syllabes sans note : {aggregates['noNoteMatchedCount']} exactes sur {aggregates['noNoteExpectedCount']} attendues ; "
            f"aucune note inventée (faux positifs vides : {aggregates['emptySyllableFalsePositiveCount']}).",
            f"- Erreurs de validation du schéma #73 : {aggregates['chartValidationErrorCount']}.",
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
        ]
    )
    for item in report["unverified"]:
        lines.append(f"- {item}")
    lines.extend(
        [
            "",
            "## Relancer l’évaluation",
            "",
            "```bash",
            "python3 tools/chart/evaluate_alignment.py \\",
            "  --json docs/lyrics-alignment-validation.json \\",
            "  --markdown docs/lyrics-alignment-validation.md",
            "```",
            "",
            "Pour un sous-ensemble : ajouter `--case fr-melisme-cinq-notes`.",
            "",
        ]
    )
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Évalue l'alignement syllabique déterministe sur le corpus synthétique local."
    )
    parser.add_argument("--manifest", type=Path, default=DEFAULT_ALIGNMENT_MANIFEST)
    parser.add_argument("--json", type=Path, default=None, help="rapport JSON à écrire")
    parser.add_argument(
        "--markdown", type=Path, default=None, help="rapport Markdown à écrire"
    )
    parser.add_argument(
        "--case",
        action="append",
        default=None,
        help="limiter à un ou plusieurs identifiants de cas",
    )
    args = parser.parse_args(argv)
    try:
        report = evaluate_alignment_corpus(
            manifest_path=args.manifest,
            case_ids=tuple(args.case) if args.case else None,
        )
    except (ValueError, OSError) as error:
        print(f"Erreur : {error}", file=sys.stderr)
        return 2
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(
            json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
            encoding="utf-8",
        )
    if args.markdown:
        args.markdown.parent.mkdir(parents=True, exist_ok=True)
        args.markdown.write_text(
            render_alignment_validation_markdown(report), encoding="utf-8"
        )
    if not args.json and not args.markdown:
        print(render_alignment_validation_markdown(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
