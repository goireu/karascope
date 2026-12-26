from __future__ import annotations

import hashlib
import json
import math
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from support import TOOLS_DIR

from karascope_chart.alignment_evaluation import (
    DEFAULT_ALIGNMENT_MANIFEST,
    _compare_case,
    evaluate_alignment_corpus,
    load_alignment_manifest,
    render_alignment_validation_markdown,
    validate_alignment_manifest,
)
from karascope_chart.evaluation import REPO_ROOT
from karascope_chart.lyrics import parse_lyrics_file


def assert_finite_tree(test: unittest.TestCase, value: object, path: str = "report") -> None:
    if isinstance(value, dict):
        for key, child in value.items():
            assert_finite_tree(test, child, f"{path}.{key}")
    elif isinstance(value, list):
        for index, child in enumerate(value):
            assert_finite_tree(test, child, f"{path}[{index}]")
    elif isinstance(value, float):
        test.assertTrue(math.isfinite(value), path)


class AlignmentCorpusTests(unittest.TestCase):
    def test_manifest_has_11_documented_synthetic_cases_with_hashes(self) -> None:
        self.assertEqual(
            DEFAULT_ALIGNMENT_MANIFEST,
            TOOLS_DIR / "corpus" / "alignment" / "manifest.json",
        )
        manifest = load_alignment_manifest()
        self.assertEqual(manifest["schemaVersion"], 1)
        self.assertTrue(manifest["title"])
        self.assertTrue(manifest["description"])
        cases = manifest["cases"]
        self.assertEqual(len(cases), 11)
        ids = [case["id"] for case in cases]
        self.assertEqual(len(ids), len(set(ids)))
        expected_ids = {
            "fr-trois-syllabes-trois-notes",
            "fr-melisme-trois-notes",
            "fr-melisme-cinq-notes",
            "fr-notes-repetees",
            "fr-silence-separe-melismes",
            "fr-note-courte-partagee",
            "fr-ligne-sans-note",
            "fr-ligne-decalee-tolerance",
            "fr-elision-filtree-srt",
            "en-deux-lignes-srt",
            "ja-sakura-hiragana",
        }
        self.assertEqual(set(ids), expected_ids)
        for case in cases:
            with self.subTest(case=case["id"]):
                for field in (
                    "title",
                    "language",
                    "source",
                    "rights",
                    "particularities",
                ):
                    self.assertTrue(case[field].strip(), f"{field} vide")
                self.assertIn("synthétique", case["source"].lower())
                self.assertIn("sans emprunt", case["rights"].lower())
                lyrics_path = REPO_ROOT / case["lyrics"]
                annotation_path = REPO_ROOT / case["annotation"]
                self.assertTrue(lyrics_path.is_file(), f"paroles absentes : {lyrics_path}")
                self.assertTrue(annotation_path.is_file(), f"annotation absente : {annotation_path}")
                self.assertEqual(
                    hashlib.sha256(lyrics_path.read_bytes()).hexdigest(),
                    case["lyricsSha256"],
                )
                self.assertEqual(
                    hashlib.sha256(annotation_path.read_bytes()).hexdigest(),
                    case["annotationSha256"],
                )
                lines, detected_format = parse_lyrics_file(lyrics_path)
                self.assertEqual(detected_format, case["lyricsFormat"])
                self.assertGreaterEqual(len(lines), 1)
                annotation = json.loads(annotation_path.read_text(encoding="utf-8"))
                self.assertEqual(annotation["id"], case["id"])
                self.assertEqual(annotation["language"], case["language"])
                self.assertGreater(annotation["duration"], 0.0)
                self.assertGreaterEqual(len(annotation["notes"]), 1)
                self.assertGreaterEqual(len(annotation["expected"]["lines"]), 1)
        corpus_root = TOOLS_DIR / "corpus" / "alignment"
        suffixes = {path.suffix.lower() for path in corpus_root.rglob("*") if path.is_file()}
        self.assertEqual(suffixes, {".json", ".lrc", ".srt"})

    def test_manifest_validation_rejects_missing_rights_duplicate_and_bad_format(self) -> None:
        manifest = load_alignment_manifest()
        cases = manifest["cases"]

        def reject(mutator, message: str) -> None:
            payload = json.loads(json.dumps(manifest))
            mutator(payload)
            with self.assertRaisesRegex(ValueError, message):
                validate_alignment_manifest(payload)

        reject(lambda item: item["cases"][0].update({"rights": " "}), "rights")
        reject(
            lambda item: item["cases"][1].update({"id": item["cases"][0]["id"]}),
            "dupliqué",
        )
        reject(lambda item: item["cases"][0].update({"lyricsFormat": "txt"}), "Format")
        reject(
            lambda item: item["cases"][0].update({"lyricsSha256": "abc"}),
            "SHA-256",
        )
        reject(lambda item: item.update({"schemaVersion": 2}), "schemaVersion")
        reject(lambda item: item.update({"cases": []}), "liste de cas")
        self.assertEqual(len(cases), 11)

    def test_versioned_report_matches_regeneration_and_is_finite(self) -> None:
        versioned_path = REPO_ROOT / "docs" / "lyrics-alignment-validation.json"
        self.assertTrue(versioned_path.is_file())
        versioned = json.loads(versioned_path.read_text(encoding="utf-8"))
        report = evaluate_alignment_corpus()
        self.assertEqual(report, versioned)
        self.assertEqual(report["report"], "lyrics-alignment-validation")
        self.assertEqual(report["engine"], "deterministic-dp-v1")
        self.assertEqual(report["syllabifierVersion"], "syllabify-v1")
        self.assertFalse(report["environment"]["networkRequired"])
        self.assertFalse(report["environment"]["gpuUsed"])
        self.assertFalse(report["environment"]["externalModelRequired"])
        self.assertFalse(report["environment"]["realAudioUsed"])
        self.assertTrue(report["environment"]["pythonStdlibOnly"])
        self.assertEqual(report["corpus"]["caseCount"], 11)
        self.assertEqual(report["corpus"]["evaluatedCaseCount"], 11)
        self.assertEqual(report["corpus"]["lyricsFormats"], ["lrc", "srt"])
        self.assertEqual(
            report["corpus"]["languages"],
            ["en", "fr", "ja"],
        )
        aggregates = report["aggregates"]
        self.assertEqual(aggregates["caseCount"], 11)
        self.assertEqual(aggregates["passedCaseCount"], 11)
        self.assertTrue(aggregates["allCasesPassed"])
        self.assertEqual(aggregates["syllableCount"], 32)
        self.assertEqual(aggregates["expectedSyllableCount"], 32)
        self.assertEqual(aggregates["syllableTextExactCount"], 32)
        self.assertEqual(aggregates["noteCount"], 37)
        self.assertEqual(aggregates["expectedPairCount"], 38)
        self.assertEqual(aggregates["actualPairCount"], 38)
        self.assertEqual(aggregates["matchedPairCount"], 38)
        self.assertEqual(aggregates["assignmentPrecision"], 1.0)
        self.assertEqual(aggregates["assignmentRecall"], 1.0)
        self.assertEqual(aggregates["assignmentF1"], 1.0)
        self.assertEqual(aggregates["assignmentExactRate"], 1.0)
        self.assertEqual(aggregates["melismaExpectedCount"], 4)
        self.assertEqual(aggregates["melismaActualCount"], 4)
        self.assertEqual(aggregates["melismaMatchedCount"], 4)
        self.assertEqual(aggregates["melismaAccuracy"], 1.0)
        self.assertEqual(aggregates["melismaFalsePositiveCount"], 0)
        self.assertEqual(aggregates["melismaFalseNegativeCount"], 0)
        self.assertEqual(aggregates["noNoteExpectedCount"], 2)
        self.assertEqual(aggregates["noNoteMatchedCount"], 2)
        self.assertEqual(aggregates["noNoteAccuracy"], 1.0)
        self.assertEqual(aggregates["emptySyllableFalsePositiveCount"], 0)
        self.assertEqual(aggregates["boundarySamples"], 60)
        self.assertEqual(aggregates["boundaryMeanAbsErrorMs"], 0.0)
        self.assertEqual(aggregates["boundaryMaxAbsErrorMs"], 0.0)
        self.assertEqual(aggregates["chartValidationErrorCount"], 0)
        assert_finite_tree(self, report)
        for row in report["results"]:
            self.assertTrue(row["passed"], row["caseId"])
            self.assertEqual(row["classification"], "exact")
            self.assertEqual(row["backend"], "deterministic")
            self.assertFalse(row["fallback"])
            self.assertEqual(row["chartValidationErrors"], [])
            self.assertEqual(row["expectedPairCount"], row["actualPairCount"])
            self.assertEqual(row["matchedPairCount"], row["expectedPairCount"])
            self.assertEqual(row["assignmentF1"], 1.0)
            self.assertEqual(row["assignmentExactRate"], 1.0)
            self.assertEqual(row["melismaAccuracy"], 1.0)
            self.assertEqual(row["noNoteAccuracy"], 1.0)
            self.assertEqual(row["boundaryMaxAbsErrorMs"], 0.0)
        by_id = {row["caseId"]: row for row in report["results"]}
        self.assertEqual(by_id["fr-melisme-cinq-notes"]["melismas"], {"expected": 1, "actual": 1, "matched": 1})
        self.assertEqual(by_id["fr-note-courte-partagee"]["expectedPairCount"], 2)
        self.assertEqual(by_id["fr-ligne-sans-note"]["noNoteMatchedCount"], 2)
        self.assertEqual(by_id["ja-sakura-hiragana"]["syllableCount"], 5)
        json_text = versioned_path.read_text(encoding="utf-8")
        self.assertTrue(json_text.endswith("\n"))
        self.assertNotIn("NaN", json_text)
        self.assertNotIn("Infinity", json_text)

    def test_markdown_report_sections_rows_and_regeneration(self) -> None:
        report = evaluate_alignment_corpus()
        markdown = render_alignment_validation_markdown(report)
        for section in (
            "## Environnement et honnêteté de mesure",
            "## Méthode et métriques",
            "## Corpus",
            "## Seuils et interprétation",
            "## Résultats par cas",
            "## Agrégats",
            "## Limites explicites",
            "## Ce qui reste non vérifié",
            "## Relancer l’évaluation",
        ):
            self.assertIn(section, markdown)
        self.assertIn("11 / 11 cas exacts", markdown)
        self.assertIn("fr-melisme-cinq-notes", markdown)
        self.assertIn("fr-note-courte-partagee", markdown)
        self.assertIn("ja-sakura-hiragana", markdown)
        self.assertIn("python3 tools/chart/evaluate_alignment.py", markdown)
        self.assertIn("non vérifié", markdown.lower())
        versioned_markdown = (
            REPO_ROOT / "docs" / "lyrics-alignment-validation.md"
        ).read_text(encoding="utf-8")
        for section in (
            "## Environnement et honnêteté de mesure",
            "## Méthode et métriques",
            "## Corpus",
            "## Seuils et interprétation",
            "## Résultats par cas",
            "## Agrégats",
            "## Limites explicites",
            "## Ce qui reste non vérifié",
            "## Relancer l’évaluation",
        ):
            self.assertIn(section, versioned_markdown)
        for row in report["results"]:
            self.assertIn(f"`{row['caseId']}`", versioned_markdown)
        self.assertIn("11 / 11 cas exacts", versioned_markdown)
        subset_markdown = render_alignment_validation_markdown(
            evaluate_alignment_corpus(case_ids=("fr-melisme-cinq-notes",))
        )
        self.assertIn("1 / 1 cas exacts", subset_markdown)
        self.assertNotIn("ja-sakura-hiragana", subset_markdown)

    def test_compare_case_metrics_detect_assignment_melisma_empty_and_boundary_errors(self) -> None:
        annotation = {
            "expected": {
                "lines": [
                    {
                        "lyricIndex": 0,
                        "syllables": [
                            {
                                "text": "Oh",
                                "noteIndices": [0, 1],
                                "melisma": True,
                                "start": 0.0,
                                "end": 1.0,
                            },
                            {
                                "text": "là",
                                "noteIndices": [2],
                                "melisma": False,
                                "start": 1.0,
                                "end": 1.5,
                            },
                            {"text": "!", "noteIndices": [], "melisma": False},
                        ],
                    }
                ]
            }
        }
        alignment = {
            "lines": [
                {
                    "lyricIndex": 0,
                    "syllables": [
                        {
                            "text": "Oh",
                            "noteIndices": [0, 1],
                            "melisma": True,
                            "start": 0.005,
                            "end": 0.995,
                        },
                        {
                            "text": "là",
                            "noteIndices": [2],
                            "melisma": False,
                            "start": 1.0,
                            "end": 1.5,
                        },
                        {"text": "!", "noteIndices": [], "melisma": False},
                    ],
                }
            ]
        }
        metrics = _compare_case(annotation, alignment)
        self.assertEqual(metrics["assignmentF1"], 1.0)
        self.assertEqual(metrics["assignmentExactRate"], 1.0)
        self.assertEqual(metrics["melismaAccuracy"], 1.0)
        self.assertEqual(metrics["noNoteAccuracy"], 1.0)
        self.assertEqual(metrics["boundarySamples"], 4)
        self.assertEqual(metrics["boundaryMaxAbsErrorMs"], 5.0)
        self.assertEqual(metrics["boundaryMeanAbsErrorMs"], 2.5)

        broken = {
            "lines": [
                {
                    "lyricIndex": 0,
                    "syllables": [
                        {
                            "text": "Oh",
                            "noteIndices": [0],
                            "melisma": False,
                            "start": 0.015,
                            "end": 1.0,
                        },
                        {
                            "text": "là",
                            "noteIndices": [2],
                            "melisma": False,
                            "start": 1.0,
                            "end": 1.5,
                        },
                        {"text": "!", "noteIndices": [3], "melisma": False},
                    ],
                }
            ]
        }
        metrics_bad = _compare_case(annotation, broken)
        self.assertEqual(metrics_bad["expectedPairCount"], 3)
        self.assertEqual(metrics_bad["actualPairCount"], 3)
        self.assertEqual(metrics_bad["matchedPairCount"], 2)
        self.assertAlmostEqual(metrics_bad["assignmentPrecision"], 2 / 3, places=4)
        self.assertAlmostEqual(metrics_bad["assignmentRecall"], 2 / 3, places=4)
        self.assertAlmostEqual(metrics_bad["assignmentF1"], 2 / 3, places=4)
        self.assertAlmostEqual(metrics_bad["assignmentExactRate"], 1 / 3, places=4)
        self.assertEqual(metrics_bad["melismaExpectedCount"], 1)
        self.assertEqual(metrics_bad["melismaMatchedCount"], 0)
        self.assertEqual(metrics_bad["melismaAccuracy"], 0.0)
        self.assertEqual(metrics_bad["melismaFalseNegativeCount"], 1)
        self.assertEqual(metrics_bad["noNoteExpectedCount"], 1)
        self.assertEqual(metrics_bad["noNoteMatchedCount"], 0)
        self.assertEqual(metrics_bad["emptySyllableFalsePositiveCount"], 0)
        self.assertEqual(metrics_bad["boundarySamples"], 4)
        self.assertEqual(metrics_bad["boundaryMaxAbsErrorMs"], 15.0)

    def test_evaluation_detects_tampered_hash_and_format_mismatch(self) -> None:
        manifest = load_alignment_manifest()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lyrics = root / "cas.lrc"
            lyrics.write_text("[00:00.00]La\n", encoding="utf-8")
            annotation = root / "cas.json"
            annotation.write_text(
                json.dumps(
                    {
                        "id": "cas",
                        "language": "fr",
                        "duration": 1.0,
                        "notes": [{"start": 0.0, "end": 0.5, "midi": 60, "confidence": 0.9}],
                        "expected": {
                            "lines": [
                                {
                                    "lyricIndex": 0,
                                    "syllables": [
                                        {
                                            "text": "La",
                                            "noteIndices": [0],
                                            "melisma": False,
                                            "start": 0.0,
                                            "end": 0.5,
                                        }
                                    ],
                                }
                            ]
                        },
                    }
                ),
                encoding="utf-8",
            )
            payload = json.loads(json.dumps(manifest))
            entry = payload["cases"][0]
            entry.update(
                {
                    "id": "cas",
                    "lyrics": str(lyrics),
                    "annotation": str(annotation),
                    "lyricsSha256": hashlib.sha256(lyrics.read_bytes()).hexdigest(),
                    "annotationSha256": hashlib.sha256(annotation.read_bytes()).hexdigest(),
                }
            )
            manifest_path = root / "manifest.json"
            manifest_path.write_text(json.dumps(payload), encoding="utf-8")
            subset = evaluate_alignment_corpus(
                manifest_path=manifest_path, case_ids=("cas",)
            )
            self.assertEqual(subset["results"][0]["matchedPairCount"], 1)
            self.assertTrue(subset["results"][0]["passed"])

            # Format annoncé incohérent avec l'extension réellement fournie.
            bad_entry = dict(entry, lyricsFormat="srt")
            bad_payload = dict(payload, cases=[bad_entry])
            manifest_path.write_text(json.dumps(bad_payload), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Format de paroles détecté"):
                evaluate_alignment_corpus(manifest_path=manifest_path, case_ids=("cas",))

            # Empreinte altérée.
            bad_hash = dict(payload, cases=[dict(entry, lyricsSha256="0" * 64)])
            manifest_path.write_text(json.dumps(bad_hash), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Empreinte SHA-256"):
                evaluate_alignment_corpus(manifest_path=manifest_path, case_ids=("cas",))

    def test_alignment_evaluation_cli_subset_outputs_and_errors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            json_path = root / "subset.json"
            md_path = root / "subset.md"
            result = subprocess.run(
                [
                    sys.executable,
                    str(TOOLS_DIR / "evaluate_alignment.py"),
                    "--case",
                    "fr-melisme-cinq-notes",
                    "--json",
                    str(json_path),
                    "--markdown",
                    str(md_path),
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            subset = json.loads(json_path.read_text(encoding="utf-8"))
            self.assertEqual(len(subset["results"]), 1)
            self.assertEqual(subset["results"][0]["caseId"], "fr-melisme-cinq-notes")
            self.assertEqual(subset["aggregates"]["caseCount"], 1)
            self.assertEqual(subset["aggregates"]["passedCaseCount"], 1)
            self.assertIn("fr-melisme-cinq-notes", md_path.read_text(encoding="utf-8"))

            unknown = subprocess.run(
                [
                    sys.executable,
                    str(TOOLS_DIR / "evaluate_alignment.py"),
                    "--case",
                    "cas-inexistant",
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(unknown.returncode, 2)
            self.assertIn("inconnu", unknown.stderr)

            invalid_manifest = root / "invalid.json"
            invalid_manifest.write_text(
                json.dumps({"schemaVersion": 1, "title": "x", "description": "y", "cases": []}),
                encoding="utf-8",
            )
            invalid = subprocess.run(
                [
                    sys.executable,
                    str(TOOLS_DIR / "evaluate_alignment.py"),
                    "--manifest",
                    str(invalid_manifest),
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(invalid.returncode, 2)
            self.assertIn("liste de cas", invalid.stderr)

            # Sortie Markdown seule vers stdout sans écrire de fichier.
            stdout_run = subprocess.run(
                [
                    sys.executable,
                    str(TOOLS_DIR / "evaluate_alignment.py"),
                    "--case",
                    "ja-sakura-hiragana",
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(stdout_run.returncode, 0, stdout_run.stderr)
            self.assertIn("## Résultats par cas", stdout_run.stdout)
            self.assertIn("ja-sakura-hiragana", stdout_run.stdout)


if __name__ == "__main__":
    unittest.main()
