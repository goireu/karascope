from __future__ import annotations

import json
import math
import tempfile
import unittest
from pathlib import Path

from support import TOOLS_DIR

from karascope_chart.auto_chart_evaluation import (
    evaluate_auto_chart_corpus,
    render_auto_chart_markdown,
)
from karascope_chart.evaluation import (
    DEFAULT_MANIFEST,
    REPO_ROOT,
    SETTINGS,
    classify_result,
    evaluate_corpus,
    evaluate_excerpt,
    load_annotation,
    load_manifest,
    match_and_score,
    merge_contiguous_notes,
    render_report_markdown,
)


class CorpusTests(unittest.TestCase):
    def test_corpus_has_5_to_10_documented_excerpts(self) -> None:
        manifest = load_manifest()
        excerpts = manifest["excerpts"]
        self.assertGreaterEqual(len(excerpts), 5)
        self.assertLessEqual(len(excerpts), 10)
        ids = [excerpt["id"] for excerpt in excerpts]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertIn("demo-au-clair-de-la-lune", ids)
        for excerpt in excerpts:
            with self.subTest(excerpt=excerpt["id"]):
                for field in ("source", "rights", "particularities", "audio", "annotation"):
                    self.assertTrue(excerpt.get(field), f"{field} manquant pour {excerpt['id']}")
                audio_path = REPO_ROOT / excerpt["audio"]
                self.assertTrue(audio_path.is_file(), f"audio absent : {audio_path}")
                import hashlib

                self.assertEqual(hashlib.sha256(audio_path.read_bytes()).hexdigest(), excerpt["audioSha256"])
                self.assertGreater(excerpt["duration"], 0.0)

    def test_demo_annotation_merges_contiguous_same_pitch(self) -> None:
        manifest = load_manifest()
        demo = next(item for item in manifest["excerpts"] if item["id"] == "demo-au-clair-de-la-lune")
        annotation = load_annotation(demo)
        self.assertGreater(len(annotation), 10)
        for previous, current in zip(annotation, annotation[1:]):
            self.assertFalse(
                previous["midi"] == current["midi"] and previous["end"] + 0.005 >= current["start"],
                "deux notes contiguës de même hauteur auraient dû être fusionnées",
            )

    def test_merge_contiguous_notes(self) -> None:
        notes = [
            {"start": 0.0, "end": 0.5, "midi": 60},
            {"start": 0.5, "end": 1.0, "midi": 60},
            {"start": 1.0, "end": 1.5, "midi": 62},
        ]
        merged = merge_contiguous_notes(notes)
        self.assertEqual(len(merged), 2)
        self.assertEqual(merged[0]["end"], 1.0)
        self.assertEqual(merged[1]["midi"], 62)

    def test_matching_metrics_at_50_cents_and_100ms(self) -> None:
        reference = [
            {"start": 0.0, "end": 0.5, "midi": 60},
            {"start": 1.0, "end": 1.5, "midi": 64},
        ]
        exact = [
            {"start": 0.0, "end": 0.5, "midi": 60},
            {"start": 1.09, "end": 1.5, "midi": 64},
        ]
        score = match_and_score(reference, exact)
        self.assertEqual(score["matched"], 2)
        self.assertAlmostEqual(score["precision"], 1.0)
        self.assertAlmostEqual(score["recall"], 1.0)
        self.assertAlmostEqual(score["f1"], 1.0)

        wrong_pitch = [{"start": 0.0, "end": 0.5, "midi": 61}]
        self.assertEqual(match_and_score(reference[:1], wrong_pitch)["matched"], 0)

        too_late = [{"start": 0.11, "end": 0.5, "midi": 60}]
        self.assertEqual(match_and_score(reference[:1], too_late)["matched"], 0)

        extra = [{"start": 0.0, "end": 0.5, "midi": 60}, {"start": 2.0, "end": 2.5, "midi": 67}]
        partial = match_and_score(reference[:1], extra)
        self.assertAlmostEqual(partial["precision"], 0.5)
        self.assertAlmostEqual(partial["recall"], 1.0)
        self.assertAlmostEqual(partial["f1"], 2 / 3)

        empty_score = match_and_score([], [])
        self.assertEqual(empty_score["f1"], 1.0)

    def test_threshold_classification(self) -> None:
        self.assertEqual(classify_result(0.9, 0.85, 0.9), "recommended")
        self.assertEqual(classify_result(0.7, 0.9, 0.9), "manual_review")
        self.assertEqual(classify_result(0.5, 0.9, 0.9), "not_recommended")
        self.assertEqual(classify_result(0.9, 0.7, 0.9), "manual_review")

    def test_evaluate_excerpt_computes_metrics(self) -> None:
        manifest = load_manifest()
        excerpt = next(item for item in manifest["excerpts"] if item["id"] == "sinus-440-synthetique")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            result = evaluate_excerpt(
                excerpt,
                backend="crepe",
                setting_name="default",
                setting=SETTINGS["default"],
                workdir=root / "work",
                cache_dir=root / "cache",
            )
        self.assertEqual(result["excerptId"], "sinus-440-synthetique")
        self.assertEqual(result["backend"], "crepe")
        self.assertEqual(result["setting"], "default")
        self.assertEqual(result["referenceNotes"], 1)
        self.assertEqual(result["estimatedNotes"], 1)
        self.assertAlmostEqual(result["f1"], 1.0)
        self.assertGreaterEqual(result["elapsedSeconds"], 0.0)

    def test_versioned_validation_report_covers_demo_backends_settings_and_limits(self) -> None:
        report_path = REPO_ROOT / "docs" / "extraction-validation.json"
        self.assertTrue(report_path.is_file())
        report = json.loads(report_path.read_text(encoding="utf-8"))
        self.assertEqual(report["corpus"]["excerptCount"], 7)
        self.assertEqual(len(report["results"]), 28)
        demo_rows = [row for row in report["results"] if row["excerptId"] == "demo-au-clair-de-la-lune"]
        self.assertEqual({(row["backend"], row["setting"]) for row in demo_rows}, {
            ("crepe", "default"),
            ("crepe", "strict"),
            ("pyin", "default"),
            ("pyin", "strict"),
        })
        joined_limits = " ".join(report["limits"]).lower()
        for keyword in ("voix mixée", "chœurs", "fausses notes", "instruments graves"):
            self.assertIn(keyword, joined_limits)
        self.assertIn("minF1", report["thresholds"]["recommended"])
        markdown = (REPO_ROOT / "docs" / "extraction-validation.md").read_text(encoding="utf-8")
        self.assertIn("Au clair de la lune", markdown)
        self.assertIn("Seuils de recommandation", markdown)
        self.assertIn("Limites explicites", markdown)
        self.assertIn("Non vérifié", markdown.replace("non vérifié", "Non vérifié"))

    def test_evaluate_corpus_subset_and_markdown(self) -> None:
        report = evaluate_corpus(
            excerpt_ids=("sinus-440-synthetique",),
            backends=("pyin",),
            setting_names=("default",),
        )
        self.assertEqual(len(report["results"]), 1)
        self.assertEqual(report["aggregates"][0]["backend"], "pyin")
        markdown = render_report_markdown(report)
        self.assertIn("Résultats par extrait", markdown)
        self.assertIn("sinus-440-synthetique", markdown)

    def test_corpus_includes_new_singing_cases_with_provenance_and_sha(self) -> None:
        manifest = load_manifest()
        excerpts = manifest["excerpts"]
        self.assertEqual(len(excerpts), 10)
        by_id = {excerpt["id"]: excerpt for excerpt in excerpts}
        expected_ids = {
            "chant-notes-tenues",
            "chant-notes-repetees",
            "chant-glissando",
            "melodie-vibrato-50c",
            "voix-mixee-accompagnement",
            "controle-silence-bruit",
        }
        self.assertTrue(expected_ids <= set(by_id))
        for excerpt_id in ("chant-notes-tenues", "chant-notes-repetees", "chant-glissando"):
            excerpt = by_id[excerpt_id]
            self.assertTrue(excerpt["generator"].startswith("karascope_chart.synthesis:"))
            self.assertTrue(excerpt["source"])
            self.assertTrue(excerpt["rights"])
            self.assertTrue(excerpt["particularities"])
            self.assertGreaterEqual(len(excerpt["annotation"]["notes"]), 2)
            audio_path = REPO_ROOT / excerpt["audio"]
            import hashlib

            self.assertEqual(hashlib.sha256(audio_path.read_bytes()).hexdigest(), excerpt["audioSha256"])

    def test_versioned_auto_chart_report_is_finite_coherent_and_documented(self) -> None:
        report_path = REPO_ROOT / "docs" / "auto-chart-validation.json"
        markdown_path = REPO_ROOT / "docs" / "auto-chart-validation.md"
        self.assertTrue(report_path.is_file())
        self.assertTrue(markdown_path.is_file())
        report = json.loads(report_path.read_text(encoding="utf-8"))
        self.assertEqual(report["report"], "auto-chart-validation")
        self.assertEqual(report["method"]["resolutionMs"], 25.0)
        self.assertEqual(report["corpus"]["excerptCount"], 10)
        self.assertEqual(report["corpus"]["evaluedExcerptCount"], 10)
        self.assertEqual(len(report["results"]), 20)
        self.assertEqual(len(report["aggregates"]), 2)
        self.assertIn("minF1", report["thresholds"]["recommended"])
        self.assertEqual(
            {row["f0Engine"] for row in report["results"]},
            {"crepe-reference", "pyin-reference"},
        )
        self.assertIn("simulated", {row["separationEngine"] for row in report["results"]})
        self.assertIn("none", {row["separationEngine"] for row in report["results"]})
        self.assertIn("simulated", report["engines"]["separation"]["observed"])
        self.assertFalse(report["environment"]["gpuUsed"])
        self.assertFalse(report["environment"]["networkRequired"])
        for row in report["results"]:
            for key in (
                "precision",
                "recall",
                "f1",
                "onsetErrorMeanMs",
                "onsetErrorMedianMs",
                "endErrorMeanMs",
                "endErrorMedianMs",
                "pitchMedianAbsErrorCents",
                "pitchWithin50CentsRatio",
                "pitchStabilityStdCents",
                "pitchStabilityMaxStdCents",
            ):
                value = row[key]
                self.assertIsInstance(value, (int, float), f"{row['excerptId']}:{key}")
                self.assertTrue(math.isfinite(float(value)), f"{row['excerptId']}:{key}")
            self.assertGreaterEqual(row["precision"], 0.0)
            self.assertLessEqual(row["precision"], 1.0)
            self.assertGreaterEqual(row["recall"], 0.0)
            self.assertLessEqual(row["recall"], 1.0)
            self.assertGreaterEqual(row["f1"], 0.0)
            self.assertLessEqual(row["f1"], 1.0)
            self.assertEqual(
                row["classification"],
                classify_result(row["f1"], row["precision"], row["recall"]),
            )
            self.assertEqual(row["hopMs"], 25.0)
            self.assertEqual(row["resolutionMs"], 25.0)
            self.assertEqual(row["f0Engine"], f"{row['f0Backend']}-reference")
            self.assertIn(row["separationEngine"], ("none", "simulated"))
        json_text = report_path.read_text(encoding="utf-8")
        self.assertNotIn("NaN", json_text)
        self.assertNotIn("Infinity", json_text)
        markdown = markdown_path.read_text(encoding="utf-8")
        for section in (
            "## Environnement et honnêteté de mesure",
            "## Méthode et métriques",
            "## Corpus",
            "## Moteurs et replis distingués",
            "## Résultats par extrait et moteur",
            "## Agrégats par backend F0",
            "## Seuils proposés et interprétation",
            "## Limites explicites",
            "## Ce qui reste non vérifié",
            "## Relancer l’évaluation",
        ):
            self.assertIn(section, markdown)
        self.assertIn("chant-notes-repetees", markdown)
        self.assertIn("chant-glissando", markdown)
        self.assertIn("simulated", markdown)
        self.assertIn("crepe-reference", markdown)

    def test_auto_chart_evaluation_is_regenerable_and_matches_versioned_rows(self) -> None:
        versioned = json.loads(
            (REPO_ROOT / "docs" / "auto-chart-validation.json").read_text(encoding="utf-8")
        )
        subset = evaluate_auto_chart_corpus(
            excerpt_ids=("chant-notes-repetees", "chant-glissando"),
            backends=("crepe", "pyin"),
        )
        self.assertEqual(len(subset["results"]), 4)
        key = lambda row: (row["excerptId"], row["f0Backend"])
        expected_by_key = {key(row): row for row in versioned["results"]}
        for row in subset["results"]:
            expected = expected_by_key[key(row)]
            self.assertEqual(row["matched"], expected["matched"])
            self.assertEqual(row["referenceNotes"], expected["referenceNotes"])
            self.assertEqual(row["estimatedNotes"], expected["estimatedNotes"])
            self.assertAlmostEqual(row["f1"], expected["f1"], places=4)
            self.assertAlmostEqual(row["onsetErrorMeanMs"], expected["onsetErrorMeanMs"], places=2)
            self.assertAlmostEqual(row["endErrorMeanMs"], expected["endErrorMeanMs"], places=2)
            for field in (
                "precision",
                "recall",
                "onsetErrorMedianMs",
                "endErrorMedianMs",
                "pitchMedianAbsErrorCents",
                "pitchStabilityStdCents",
            ):
                self.assertTrue(math.isfinite(float(row[field])))
        markdown = render_auto_chart_markdown(subset)
        self.assertIn("chant-notes-repetees", markdown)
        self.assertIn("Seuils **proposés**", markdown)
        self.assertIn("torchcrepe=", markdown)

    def test_auto_chart_evaluation_cli_outputs_subset_without_nan(self) -> None:
        import subprocess
        import sys

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            json_path = root / "subset.json"
            md_path = root / "subset.md"
            result = subprocess.run(
                [
                    sys.executable,
                    str(TOOLS_DIR / "evaluate_auto_chart.py"),
                    "--backend",
                    "crepe",
                    "--excerpt",
                    "sinus-440-synthetique",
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
            self.assertEqual(subset["results"][0]["excerptId"], "sinus-440-synthetique")
            self.assertAlmostEqual(subset["results"][0]["f1"], 1.0)
            self.assertTrue(md_path.is_file())
            self.assertIn("sinus-440-synthetique", md_path.read_text(encoding="utf-8"))
            bad = subprocess.run(
                [
                    sys.executable,
                    str(TOOLS_DIR / "evaluate_auto_chart.py"),
                    "--hop-ms",
                    "5",
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(bad.returncode, 2)
            self.assertIn("entre 10 et 100 ms", bad.stderr)

    def test_evaluation_functions_use_manifest_by_default(self) -> None:
        self.assertEqual(DEFAULT_MANIFEST, TOOLS_DIR / "corpus" / "manifest.json")


if __name__ == "__main__":
    unittest.main()
