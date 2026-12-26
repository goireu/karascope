from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from support import TOOLS_DIR, run_cli, sine_samples, write_wav

from karascope_chart.chart import validate_chart_dict


class CliSkeletonTests(unittest.TestCase):
    def test_auto_chart_help_version_and_errors(self) -> None:
        help_result = run_cli(["auto-chart", "--help"])
        self.assertEqual(help_result.returncode, 0, help_result.stderr)
        self.assertIn("auto-chart", help_result.stdout)
        self.assertIn("--hop-ms", help_result.stdout)
        self.assertIn("défaut : 25", help_result.stdout)
        self.assertIn("auto-chart audio.wav --out sortie", help_result.stdout)
        version = run_cli(["auto-chart", "--version"])
        self.assertEqual(version.returncode, 0)
        self.assertIn("0.2.0", version.stdout)
        self.assertIn("karascope-chart", version.stdout)
        missing_out = run_cli(["auto-chart", "audio.wav"])
        self.assertEqual(missing_out.returncode, 2)
        self.assertIn("arguments obligatoires manquants", missing_out.stderr)
        unknown = run_cli(["auto-chart", "audio.wav", "--out", "x", "--option-inconnue"])
        self.assertEqual(unknown.returncode, 2)
        self.assertIn("option inconnue", unknown.stderr)

    def test_auto_chart_end_to_end_deterministic_artifacts_and_report(self) -> None:
        from support import TOOLS_DIR

        audio = TOOLS_DIR / "corpus" / "audio" / "melodie-trois-notes.wav"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lyrics = root / "paroles.lrc"
            lyrics.write_text("[00:00.10]La la la\n", encoding="utf-8")
            out = root / "sortie-auto"
            result = run_cli(
                [
                    "auto-chart",
                    str(audio),
                    "--out",
                    str(out),
                    "--separation",
                    "auto",
                    "--device",
                    "cpu",
                    "--backend",
                    "crepe",
                    "--hop-ms",
                    "25",
                    "--title",
                    "Mélodie auto",
                    "--artist",
                    "Synthétique",
                    "--id",
                    "melodie-auto",
                    "--credits",
                    "Signal synthétique libre de droits",
                    "--lyrics",
                    str(lyrics),
                    "--cache-dir",
                    str(root / "cache"),
                ]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            for index in range(1, 5):
                self.assertIn(f"[{index}/4]", result.stderr)
            self.assertNotIn("\r", result.stderr)
            self.assertIn("Résumé : 3 note(s)", result.stdout)
            chart = json.loads((out / "chart.json").read_text(encoding="utf-8"))
            self.assertEqual(validate_chart_dict(chart), [])
            self.assertEqual(chart["id"], "melodie-auto")
            self.assertEqual(chart["title"], "Mélodie auto")
            self.assertEqual(chart["artist"], "Synthétique")
            self.assertEqual(chart["duration"], 3.0)
            self.assertEqual(len(chart["notes"]), 3)
            for note in chart["notes"]:
                self.assertIn("confidence", note)
            self.assertEqual(chart["lyrics"], [{"start": 0.1, "text": "La la la"}])
            f0_lines = (out / "f0.csv").read_text(encoding="utf-8").splitlines()
            self.assertEqual(f0_lines[0], "t,hz,confiance")
            self.assertIn("0.025000", f0_lines[2])
            summary = json.loads((out / "summary.json").read_text(encoding="utf-8"))
            self.assertEqual(summary["resolutionMs"], 25.0)
            self.assertEqual(summary["notesWithoutVoicedFrames"], 0)
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["command"], "auto-chart")
            self.assertEqual(manifest["options"]["hopMs"], 25.0)
            self.assertEqual(manifest["f0"]["engine"], "crepe-reference")
            self.assertEqual(manifest["f0"]["engineKind"], "deterministic-reference")
            self.assertTrue(manifest["f0"]["fallback"])
            self.assertEqual(manifest["separation"]["engine"], "simulated")
            self.assertTrue(manifest["separation"]["fallback"])
            self.assertTrue(manifest["separation"]["fallback_reason"])
            self.assertEqual([step["id"] for step in manifest["steps"]], ["separation", "f0", "quantization", "export"])
            self.assertTrue(all(step["status"] == "completed" for step in manifest["steps"]))
            output_kinds = {output["kind"] for output in manifest["outputs"]}
            self.assertTrue(
                {"voice-stem", "f0-csv", "chart-json", "summary-json", "report-markdown", "manifest-json"}
                <= output_kinds
            )
            report = (out / "report.md").read_text(encoding="utf-8")
            for expected in (
                "# Rapport auto-chart",
                "## Étapes et moteurs",
                "## Métriques de segmentation",
                "## Fichiers produits",
                "## Replis, avertissements et limites",
                "crepe-reference",
                "simulated",
                "Repli de séparation explicite",
                "pas de séparation neuronale",
            ):
                self.assertIn(expected, report)
            for path in (out / "chart.json", out / "f0.csv", out / "summary.json", out / "report.md", out / "manifest.json"):
                self.assertTrue(path.is_file(), path)

    def test_auto_chart_dry_run_plans_without_processing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "audio.wav"
            write_wav(audio, sine_samples(440, 0.4))
            out = root / "plan"
            result = run_cli(
                [
                    "auto-chart",
                    str(audio),
                    "--out",
                    str(out),
                    "--dry-run",
                    "--separation",
                    "simulated",
                    "--hop-ms",
                    "30",
                    "--title",
                    "Plan",
                ]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["command"], "auto-chart")
            self.assertEqual(manifest["options"]["hopMs"], 30.0)
            self.assertEqual(manifest["options"]["title"], "Plan")
            self.assertTrue(all(step["status"] == "planned" for step in manifest["steps"]))
            self.assertFalse((out / "chart.json").exists())
            self.assertFalse((out / "f0.csv").exists())
            self.assertFalse((out / "report.md").exists())

    def test_help_lists_options_and_example(self) -> None:
        result = run_cli(["--help"])
        self.assertEqual(result.returncode, 0, result.stderr)
        for expected in (
            "--out",
            "--lyrics",
            "--backend",
            "--separation",
            "--device",
            "--cache-dir",
            "--no-cache",
            "--purge-cache",
            "--fmin",
            "--fmax",
            "--min-voicing",
            "--include-pitch-curve",
            "--version",
            "audio.wav --out sortie",
        ):
            self.assertIn(expected, result.stdout)
        self.assertIn("uv run extract", result.stdout)
        self.assertIn("Exemples", result.stdout)

    def test_version(self) -> None:
        result = run_cli(["--version"])
        self.assertEqual(result.returncode, 0)
        self.assertIn("karascope-chart", result.stdout)

    def test_extract_creates_output_and_manifest_without_tty(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "audio.wav"
            write_wav(audio, sine_samples(440, 0.4))
            out = root / "sortie"
            result = run_cli([str(audio), "--out", str(out)])
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue(out.is_dir())
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["schemaVersion"], 1)
            ids = [step["id"] for step in manifest["steps"]]
            self.assertEqual(ids, ["separation", "f0", "quantization", "export"])
            self.assertTrue(all(step["title"] for step in manifest["steps"]))
            # Progression en texte simple, sans séquences TTY.
            self.assertIn("[1/4]", result.stderr)
            self.assertIn("[4/4]", result.stderr)
            self.assertNotIn("\r", result.stderr)

    def test_unknown_option_fails_clearly(self) -> None:
        result = run_cli(["audio.wav", "--out", "x", "--inconnue"])
        self.assertEqual(result.returncode, 2)
        self.assertIn("inconnu", result.stderr.lower())

    def test_missing_audio_fails_with_nonzero_code(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "sortie"
            result = run_cli([str(Path(tmp) / "absent.wav"), "--out", str(out)])
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("introuvable", result.stderr)
            self.assertNotIn("Traceback", result.stderr)
            self.assertFalse(out.exists())

    def test_invalid_output_directory_fails_clearly(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "audio.wav"
            write_wav(audio, sine_samples(440, 0.2))
            invalid = root / "fichier"
            invalid.write_text("pas un dossier", encoding="utf-8")
            result = run_cli([str(audio), "--out", str(invalid)])
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("dossier de sortie", result.stderr)
            self.assertIn("invalide", result.stderr)

    def test_invalid_audio_reports_clear_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "audio.wav"
            audio.write_text("pas du wav", encoding="utf-8")
            result = run_cli([str(audio), "--out", str(root / "out")])
            self.assertEqual(result.returncode, 1)
            self.assertIn("Audio illisible", result.stderr)

    def test_backend_device_cache_options_are_validated_and_logged(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "audio.wav"
            write_wav(audio, sine_samples(330, 0.2))
            cache = root / "cache"
            result = run_cli(
                [
                    str(audio),
                    "--out",
                    str(root / "out"),
                    "--dry-run",
                    "--backend",
                    "pyin",
                    "--separation",
                    "simulated",
                    "--device",
                    "gpu",
                    "--cache-dir",
                    str(cache),
                    "--no-cache",
                    "--fmin",
                    "70",
                    "--fmax",
                    "900",
                    "--verbose",
                ]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("backend=pyin", result.stderr)
            self.assertIn("device=gpu", result.stderr)
            self.assertIn("cache=désactivé", result.stderr)
            self.assertIn(str(cache), result.stderr)
            manifest = json.loads((root / "out" / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["options"]["backend"], "pyin")
            self.assertEqual(manifest["options"]["device"], "gpu")
            self.assertEqual(manifest["options"]["hopMs"], 25.0)
            self.assertFalse(manifest["options"]["useCache"])
            self.assertTrue(all(step["status"] == "planned" for step in manifest["steps"]))

    def test_invalid_option_values_are_rejected(self) -> None:
        cases = [
            (["--backend", "magique"], "invalid choice"),
            (["--device", "tpu"], "invalid choice"),
            (["--separation", "miracle"], "invalid choice"),
            (["--fmin", "1200", "--fmax", "65"], "Bornes F0 invalides"),
            (["--hop-ms", "5"], "entre 10 et 100 ms"),
            (["--hop-ms", "150"], "entre 10 et 100 ms"),
            (["--median-filter-ms", "-1"], "filtre médian invalide"),
            (["--fmax", "9000"], "Borne fmax trop élevée"),
            (["--min-voicing", "1.5"], "Seuil de voisement invalide"),
            (["--separation", "provided"], "--stem"),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "audio.wav"
            write_wav(audio, sine_samples(440, 0.1))
            for options, expected in cases:
                with self.subTest(options=options):
                    result = run_cli([str(audio), "--out", str(root / "out"), *options])
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(expected, result.stderr)

    def test_log_file_is_written(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "audio.wav"
            write_wav(audio, sine_samples(440, 0.1))
            log_file = root / "logs" / "extract.log"
            result = run_cli(
                [str(audio), "--out", str(root / "out"), "--dry-run", "--log-file", str(log_file)]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue(log_file.is_file())
            self.assertIn("backend=auto", log_file.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()


class CliAlignmentTests(unittest.TestCase):
    def test_auto_chart_with_srt_aligns_chart_report_manifest_and_disables(self) -> None:
        audio = TOOLS_DIR / "corpus" / "audio" / "melodie-trois-notes.wav"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            srt = root / "paroles.srt"
            srt.write_text(
                "1\n00:00:00,000 --> 00:00:03,000\n<i>La</i> la la 😀\n",
                encoding="utf-8",
            )
            out = root / "with-alignment"
            result = run_cli(
                [
                    "auto-chart",
                    str(audio),
                    "--out",
                    str(out),
                    "--separation",
                    "none",
                    "--lyrics",
                    str(srt),
                    "--language",
                    "fr",
                    "--alignment-tolerance-ms",
                    "100",
                    "--cache-dir",
                    str(root / "cache"),
                ]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            chart = json.loads((out / "chart.json").read_text(encoding="utf-8"))
            self.assertEqual(validate_chart_dict(chart), [])
            self.assertEqual(chart["lyrics"], [{"start": 0.0, "end": 3.0, "text": "La la la"}])
            alignment = chart["alignment"]
            self.assertEqual(alignment["engine"], "deterministic-dp-v1")
            self.assertEqual(alignment["backend"], "deterministic")
            self.assertFalse(alignment["fallback"])
            self.assertEqual(alignment["lines"][0]["lyricIndex"], 0)
            self.assertEqual(
                [s["text"] for s in alignment["lines"][0]["syllables"]],
                ["La", "la", "la"],
            )
            self.assertEqual(
                [s["noteIndices"] for s in alignment["lines"][0]["syllables"]],
                [[0], [1], [2]],
            )
            summary = json.loads((out / "summary.json").read_text(encoding="utf-8"))
            self.assertTrue(summary["alignmentEnabled"])
            self.assertEqual(summary["lyricsFormat"], "srt")
            self.assertEqual(summary["alignment"]["summary"]["syllableCount"], 3)
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["options"]["lyricsLanguage"], "fr")
            self.assertEqual(manifest["options"]["alignmentToleranceMs"], 100.0)
            self.assertTrue(manifest["options"]["alignmentEnabled"])
            self.assertEqual(manifest["alignment"]["backend"], "deterministic")
            self.assertEqual(manifest["alignment"]["summary"]["syllableCount"], 3)
            report = (out / "report.md").read_text(encoding="utf-8")
            self.assertIn("## Alignement syllabique", report)
            self.assertIn("deterministic-dp-v1", report)
            self.assertIn("La la la", report)

            out_disabled = root / "without-alignment"
            disabled = run_cli(
                [
                    "auto-chart",
                    str(audio),
                    "--out",
                    str(out_disabled),
                    "--separation",
                    "none",
                    "--lyrics",
                    str(srt),
                    "--no-alignment",
                    "--cache-dir",
                    str(root / "cache"),
                ]
            )
            self.assertEqual(disabled.returncode, 0, disabled.stderr)
            disabled_chart = json.loads((out_disabled / "chart.json").read_text(encoding="utf-8"))
            self.assertEqual(validate_chart_dict(disabled_chart), [])
            self.assertNotIn("alignment", disabled_chart)
            disabled_summary = json.loads((out_disabled / "summary.json").read_text(encoding="utf-8"))
            self.assertFalse(disabled_summary["alignmentEnabled"])
            self.assertIsNone(disabled_summary["alignment"])

    def test_alignment_cli_options_are_validated_and_help_lists_them(self) -> None:
        help_result = run_cli(["auto-chart", "--help"])
        self.assertEqual(help_result.returncode, 0, help_result.stderr)
        for option in (
            "--lyrics",
            "--language",
            "--no-alignment",
            "--alignment",
            "--alignment-tolerance-ms",
            "--alignment-max-melisma-gap-ms",
            "--alignment-short-note-share-ms",
            "--alignment-min-note-confidence",
        ):
            self.assertIn(option, help_result.stdout)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "audio.wav"
            write_wav(audio, sine_samples(440, 0.4))
            for options, expected in (
                (["--alignment-tolerance-ms", "-1"], "Tolérance d'alignement invalide"),
                (["--alignment-tolerance-ms", "1001"], "Tolérance d'alignement invalide"),
                (["--alignment-min-note-confidence", "1.5"], "Confiance minimale de note invalide"),
                (["--alignment-short-note-share-ms", "-2"], "Seuil de note courte invalide"),
                (["--alignment-max-melisma-gap-ms", "-5"], "Coupure de silence de mélisme invalide"),
            ):
                with self.subTest(options=options):
                    result = run_cli(
                        [str(audio), "--out", str(root / "out"), "--dry-run", *options]
                    )
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(expected, result.stderr)
