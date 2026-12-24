from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from support import TOOLS_DIR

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

    def test_evaluation_functions_use_manifest_by_default(self) -> None:
        self.assertEqual(DEFAULT_MANIFEST, TOOLS_DIR / "corpus" / "manifest.json")


if __name__ == "__main__":
    unittest.main()
