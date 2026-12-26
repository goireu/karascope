from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from support import TOOLS_DIR, run_cli, sine_samples, write_wav

from karascope_chart.align import ENGINE_DETERMINISTIC, AlignmentOptions
from karascope_chart.alignment_backend import (
    ALIGNMENT_BACKENDS,
    LOCAL_AI_BACKEND,
    LOCAL_AI_ENGINE,
    AlignmentBackendDeviceError,
    AlignmentBackendMalformedOutput,
    AlignmentBackendResult,
    AlignmentBackendUnavailable,
    AlignmentRequest,
    LocalAiAlignmentBackend,
    align_with_backend,
    backend_capabilities,
)
from karascope_chart.chart import validate_chart_dict


def sample_lines() -> list[dict]:
    return [{"start": 0.0, "end": 1.0, "text": "Oh là"}]


def sample_notes() -> list[dict]:
    return [
        {"start": 0.0, "end": 0.5, "midi": 60, "confidence": 0.9},
        {"start": 0.5, "end": 1.0, "midi": 62, "confidence": 0.85},
    ]


def valid_local_lines() -> list[dict]:
    return [
        {
            "lyricIndex": 0,
            "text": "Oh là",
            "start": 0.0,
            "end": 1.0,
            "syllables": [
                {
                    "text": "Oh",
                    "start": 0.0,
                    "end": 0.5,
                    "noteIndices": [0],
                    "melisma": False,
                    "confidence": 0.91,
                    "textStart": 0,
                    "textEnd": 2,
                },
                {
                    "text": "là",
                    "start": 0.5,
                    "end": 1.0,
                    "noteIndices": [1],
                    "melisma": False,
                    "confidence": 0.89,
                    "textStart": 3,
                    "textEnd": 5,
                },
            ],
        }
    ]


class FakeBackend:
    name = LOCAL_AI_BACKEND

    def __init__(self, result=None, error: Exception | None = None) -> None:
        self.result = result
        self.error = error
        self.requests: list[AlignmentRequest] = []

    def align(self, request: AlignmentRequest) -> AlignmentBackendResult:
        self.requests.append(request)
        if self.error is not None:
            raise self.error
        assert isinstance(self.result, AlignmentBackendResult)
        return self.result


class LocalAiBackendContractTests(unittest.TestCase):
    def test_fake_backend_success_uses_local_ai_without_fallback(self) -> None:
        fake = FakeBackend(AlignmentBackendResult(engine="fake-ai-v1", lines=valid_local_lines()))
        result = align_with_backend(
            sample_lines(),
            sample_notes(),
            duration=1.0,
            backend_name="local-ai",
            backend=fake,
            model_path=Path("/modele/factice"),
        )
        self.assertEqual(len(fake.requests), 1)
        request = fake.requests[0]
        self.assertTrue(request.offline_only)
        self.assertEqual(request.language, "auto")
        self.assertEqual(request.duration, 1.0)
        self.assertEqual(result.alignment["engine"], "fake-ai-v1")
        self.assertEqual(result.alignment["backend"], LOCAL_AI_BACKEND)
        self.assertFalse(result.alignment["fallback"])
        self.assertNotIn("fallbackReason", result.alignment)
        self.assertEqual(
            [s["confidence"] for s in result.alignment["lines"][0]["syllables"]],
            [0.91, 0.89],
        )
        chart = {
            "schemaVersion": 1,
            "id": "ia-locale",
            "title": "IA locale",
            "duration": 1.0,
            "lyrics": sample_lines(),
            "notes": sample_notes(),
            "alignment": result.alignment,
        }
        self.assertEqual(validate_chart_dict(chart), [])
        self.assertFalse(result.diagnostics["fallback"])
        self.assertEqual(result.diagnostics["backendRequested"], LOCAL_AI_BACKEND)

    def test_malformed_output_triggers_deterministic_fallback(self) -> None:
        bad_lines = valid_local_lines()
        bad_lines[0]["syllables"][0]["noteIndices"] = [99]
        fake = FakeBackend(
            AlignmentBackendResult(engine="fake-ai-v1", lines=bad_lines)
        )
        result = align_with_backend(
            sample_lines(),
            sample_notes(),
            duration=1.0,
            backend_name="local-ai",
            backend=fake,
        )
        self.assertEqual(result.alignment["engine"], ENGINE_DETERMINISTIC)
        self.assertEqual(result.alignment["backend"], "deterministic")
        self.assertTrue(result.alignment["fallback"])
        self.assertIn("malformée", result.alignment["fallbackReason"])
        self.assertTrue(result.diagnostics["fallback"])
        self.assertTrue(
            any("Repli du backend IA local" in warning for warning in result.diagnostics["warnings"])
        )
        chart = {
            "schemaVersion": 1,
            "id": "ia-repli",
            "title": "IA repli",
            "duration": 1.0,
            "lyrics": sample_lines(),
            "notes": sample_notes(),
            "alignment": result.alignment,
        }
        self.assertEqual(validate_chart_dict(chart), [])

    def test_device_error_triggers_fallback(self) -> None:
        fake = FakeBackend(error=AlignmentBackendDeviceError("GPU indisponible"))
        result = align_with_backend(
            sample_lines(),
            sample_notes(),
            duration=1.0,
            backend_name="local-ai",
            backend=fake,
        )
        self.assertTrue(result.alignment["fallback"])
        self.assertEqual(result.alignment["engine"], ENGINE_DETERMINISTIC)
        self.assertIn("GPU indisponible", result.alignment["fallbackReason"])
        self.assertEqual(
            [s["noteIndices"] for s in result.alignment["lines"][0]["syllables"]],
            [[0], [1]],
        )

    def test_missing_model_and_unavailable_runtime_fall_back(self) -> None:
        missing = align_with_backend(
            sample_lines(),
            sample_notes(),
            duration=1.0,
            backend_name="local-ai",
            model_path=Path("/modele/absent-xyz"),
        )
        self.assertTrue(missing.alignment["fallback"])
        self.assertEqual(missing.alignment["engine"], ENGINE_DETERMINISTIC)
        self.assertIn("Modèle IA local introuvable", missing.alignment["fallbackReason"])

        no_model = align_with_backend(
            sample_lines(),
            sample_notes(),
            duration=1.0,
            backend_name="local-ai",
        )
        self.assertTrue(no_model.alignment["fallback"])
        self.assertIn("Aucun modèle IA local fourni", no_model.alignment["fallbackReason"])

        with tempfile.TemporaryDirectory() as tmp:
            model = Path(tmp) / "modele.bin"
            model.write_bytes(b"modele local factice")
            # Modèle présent mais runtime non installé : indisponible, repli explicite.
            runtime_missing = align_with_backend(
                sample_lines(),
                sample_notes(),
                duration=1.0,
                backend_name="local-ai",
                model_path=model,
            )
            self.assertTrue(runtime_missing.alignment["fallback"])
            self.assertIn("Runtime d'inférence IA local non installé", runtime_missing.alignment["fallbackReason"])

    def test_local_adapter_runner_success_malformed_and_device_probe(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            model = Path(tmp) / "modele-local"
            model.mkdir()
            request = AlignmentRequest(
                audio_path=Path("audio.wav"),
                lyrics=sample_lines(),
                notes=sample_notes(),
                duration=1.0,
                model_path=model,
            )
            backend = LocalAiAlignmentBackend(
                model,
                device="cpu",
                runner=lambda req: {"engine": "fake-ai-v1", "lines": valid_local_lines()},
            )
            result = backend.align(request)
            self.assertEqual(result.engine, "fake-ai-v1")
            self.assertEqual(result.lines, valid_local_lines())

            malformed = LocalAiAlignmentBackend(
                model,
                device="cpu",
                runner=lambda req: {"lines": []},
            )
            with self.assertRaises(AlignmentBackendMalformedOutput):
                malformed.align(request)

            device_error = LocalAiAlignmentBackend(
                model,
                device="gpu",
                runner=lambda req: {"engine": "fake", "lines": []},
                device_probe=lambda device: False,
            )
            with self.assertRaises(AlignmentBackendDeviceError):
                device_error.align(request)

            gpu_ok = LocalAiAlignmentBackend(
                model,
                device="gpu",
                runner=lambda req: {"engine": "fake-gpu", "lines": valid_local_lines()},
                device_probe=lambda device: device == "gpu",
            )
            self.assertEqual(gpu_ok.align(request).engine, "fake-gpu")

    def test_runner_exception_and_offline_flag_errors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            model = Path(tmp) / "modele"
            model.write_bytes(b"x")
            request = AlignmentRequest(
                audio_path=Path("audio.wav"),
                lyrics=sample_lines(),
                notes=sample_notes(),
                duration=1.0,
                model_path=model,
            )
            def runaway(req):
                raise RuntimeError("CUDA out of memory")

            backend = LocalAiAlignmentBackend(model, device="cpu", runner=runaway)
            with self.assertRaises(AlignmentBackendDeviceError):
                backend.align(request)
            offline_request = AlignmentRequest(
                audio_path=Path("audio.wav"),
                lyrics=sample_lines(),
                notes=sample_notes(),
                duration=1.0,
                model_path=model,
                offline_only=False,
            )
            with self.assertRaisesRegex(AlignmentBackendUnavailable, "hors ligne"):
                LocalAiAlignmentBackend(
                    model, runner=lambda req: {"engine": "x", "lines": []}
                ).align(offline_request)
            with self.assertRaisesRegex(AlignmentBackendUnavailable, "inconnu|Aucun"):
                LocalAiAlignmentBackend(None).align(request)

    def test_backend_capabilities_promise_no_network_or_bundled_models(self) -> None:
        caps = backend_capabilities()
        self.assertEqual(caps["backends"], list(ALIGNMENT_BACKENDS))
        self.assertEqual(caps["default"], "deterministic")
        self.assertTrue(caps["offlineOnly"])
        self.assertFalse(caps["networkAllowed"])
        self.assertFalse(caps["bundledModels"])
        self.assertFalse(caps["modelWeightsInRepository"])
        source = (
            TOOLS_DIR / "karascope_chart" / "alignment_backend.py"
        ).read_text(encoding="utf-8")
        for forbidden in ("import requests", "import urllib", "import socket", "urllib.request", "http.client"):
            self.assertNotIn(forbidden, source)
        self.assertEqual(LOCAL_AI_ENGINE, "local-ai-adapter-v1")


class CliLocalAiFallbackTests(unittest.TestCase):
    def test_cli_local_ai_without_model_falls_back_and_never_claims_ai(self) -> None:
        audio = TOOLS_DIR / "corpus" / "audio" / "melodie-trois-notes.wav"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lyrics = root / "paroles.srt"
            lyrics.write_text(
                "1\n00:00:00,000 --> 00:00:03,000\nLa la la\n",
                encoding="utf-8",
            )
            out = root / "out"
            result = run_cli(
                [
                    "auto-chart",
                    str(audio),
                    "--out",
                    str(out),
                    "--separation",
                    "none",
                    "--lyrics",
                    str(lyrics),
                    "--alignment-backend",
                    "local-ai",
                    "--alignment-model",
                    str(root / "modele-absent"),
                    "--alignment-device",
                    "cpu",
                    "--cache-dir",
                    str(root / "cache"),
                ]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("Repli du backend IA local", result.stderr)
            chart = json.loads((out / "chart.json").read_text(encoding="utf-8"))
            self.assertEqual(validate_chart_dict(chart), [])
            alignment = chart["alignment"]
            self.assertTrue(alignment["fallback"])
            self.assertEqual(alignment["engine"], ENGINE_DETERMINISTIC)
            self.assertEqual(alignment["backend"], "deterministic")
            self.assertIn("introuvable", alignment["fallbackReason"])
            summary = json.loads((out / "summary.json").read_text(encoding="utf-8"))
            self.assertTrue(summary["alignment"]["fallback"])
            self.assertEqual(summary["alignment"]["backend"], "deterministic")
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["options"]["alignmentBackend"], "local-ai")
            self.assertEqual(manifest["options"]["alignmentDevice"], "cpu")
            self.assertTrue(manifest["alignment"]["fallback"])
            report = (out / "report.md").read_text(encoding="utf-8")
            self.assertIn("Raison du repli", report)
            self.assertNotIn("Alignement IA local :", report)

    def test_cli_alignment_backend_options_validation_and_help(self) -> None:
        help_result = run_cli(["auto-chart", "--help"])
        self.assertEqual(help_result.returncode, 0, help_result.stderr)
        for option in ("--alignment-backend", "--alignment-model", "--alignment-device"):
            self.assertIn(option, help_result.stdout)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "audio.wav"
            write_wav(audio, sine_samples(440, 0.2))
            conflict = run_cli(
                [
                    str(audio),
                    "--out",
                    str(root / "out"),
                    "--dry-run",
                    "--alignment-model",
                    str(root / "modele"),
                ]
            )
            self.assertNotEqual(conflict.returncode, 0)
            self.assertIn("--alignment-backend local-ai", conflict.stderr)
            invalid_device = run_cli(
                [
                    str(audio),
                    "--out",
                    str(root / "out"),
                    "--dry-run",
                    "--alignment-device",
                    "tpu",
                ]
            )
            self.assertNotEqual(invalid_device.returncode, 0)
            self.assertIn("invalid choice", invalid_device.stderr)


if __name__ == "__main__":
    unittest.main()
