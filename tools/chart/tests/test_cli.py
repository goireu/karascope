from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from support import run_cli, sine_samples, write_wav


class CliSkeletonTests(unittest.TestCase):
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
