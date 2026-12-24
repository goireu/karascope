from __future__ import annotations

import json
import math
import random
import tempfile
import unittest
from array import array
from pathlib import Path

from support import run_cli, sine_samples, write_wav

from karascope_chart.audio import hz_to_cents_error
from karascope_chart.f0 import extract_f0, read_f0_csv, write_f0_csv
from karascope_chart.f0_report import compare_backends, render_comparison_markdown


def glissando(duration: float = 2.0, start_hz: float = 200.0, end_hz: float = 400.0) -> array:
    out = array("f")
    phase = 0.0
    sr = 16000
    for index in range(int(duration * sr)):
        t = index / sr
        freq = start_hz + (end_hz - start_hz) * (t / duration)
        phase += 2.0 * math.pi * freq / sr
        out.append(0.5 * math.sin(phase))
    return out


def vibrato(duration: float = 2.0, center: float = 440.0, depth: float = 50.0, rate: float = 5.5) -> array:
    out = array("f")
    phase = 0.0
    sr = 16000
    for index in range(int(duration * sr)):
        t = index / sr
        freq = center * 2.0 ** ((depth * math.sin(2.0 * math.pi * rate * t)) / 1200.0)
        phase += 2.0 * math.pi * freq / sr
        out.append(0.5 * math.sin(phase))
    return out


class F0Tests(unittest.TestCase):
    def _extract(self, samples: array, backend: str, tmp: Path, name: str):
        audio = tmp / f"{name}.wav"
        write_wav(audio, samples)
        result = extract_f0(audio, backend=backend, fmin=65.0, fmax=1200.0, hop_ms=10.0)
        csv_path = tmp / f"{name}-{backend}.csv"
        write_f0_csv(csv_path, result.frames)
        return result, read_f0_csv(csv_path)

    def test_both_backends_write_sorted_f0_csv_with_header(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for backend in ("crepe", "pyin"):
                with self.subTest(backend=backend):
                    result, frames = self._extract(sine_samples(440, 1.0), backend, root, "sine")
                    self.assertEqual(result.backend, backend)
                    self.assertIn(result.engine, ("crepe-reference", "pyin-reference"))
                    csv_path = root / f"sine-{backend}.csv"
                    header = csv_path.read_text(encoding="utf-8").splitlines()[0]
                    self.assertEqual(header, "t,hz,confiance")
                    times = [frame.t for frame in frames]
                    self.assertEqual(times, sorted(times))
                    self.assertGreater(len(frames), 80)
                    for frame in frames:
                        self.assertTrue(math.isfinite(frame.t))
                        self.assertTrue(math.isfinite(frame.hz))
                        self.assertTrue(math.isfinite(frame.confidence))
                        self.assertGreaterEqual(frame.confidence, 0.0)
                        self.assertLessEqual(frame.confidence, 1.0)

    def test_sine_is_under_25_cents_on_voiced_frames_for_each_backend(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for backend in ("crepe", "pyin"):
                with self.subTest(backend=backend):
                    _, frames = self._extract(sine_samples(440, 1.5), backend, root, "sine-long")
                    voiced = [frame for frame in frames if frame.hz > 0 and frame.confidence >= 0.5]
                    self.assertGreater(len(voiced), len(frames) * 0.9)
                    errors = [abs(hz_to_cents_error(frame.hz, 440.0)) for frame in voiced]
                    self.assertLess(max(errors), 25.0)

    def test_glissando_and_vibrato_are_tracked_at_10ms_step(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for backend in ("crepe", "pyin"):
                with self.subTest(backend=backend):
                    result, frames = self._extract(glissando(1.5, 200.0, 350.0), backend, root, "gliss")
                    voiced = [frame for frame in frames if frame.hz > 0 and frame.confidence >= 0.5]
                    self.assertGreater(len(voiced), len(frames) * 0.85)
                    for previous, current in zip(frames, frames[1:]):
                        self.assertAlmostEqual(current.t - previous.t, 0.01, delta=0.002)
                    errors = [
                        abs(hz_to_cents_error(frame.hz, 200.0 + 100.0 * frame.t)) for frame in voiced
                    ]
                    self.assertLess(max(errors), 25.0)
                    self.assertLess(voiced[0].hz, voiced[-1].hz)

                    _, vib_frames = self._extract(vibrato(2.0), backend, root, "vib")
                    vib_voiced = [
                        frame for frame in vib_frames if frame.hz > 0 and frame.confidence >= 0.5
                    ]
                    self.assertGreater(len(vib_voiced), len(vib_frames) * 0.85)
                    for previous, current in zip(vib_frames, vib_frames[1:]):
                        self.assertAlmostEqual(current.t - previous.t, 0.01, delta=0.002)
                    expected = lambda t: 440.0 * 2.0 ** (
                        (50.0 * math.sin(2.0 * math.pi * 5.5 * t)) / 1200.0
                    )
                    errors = [
                        abs(hz_to_cents_error(frame.hz, expected(frame.t))) for frame in vib_voiced
                    ]
                    self.assertLess(max(errors), 25.0)

    def test_silence_and_noise_give_low_confidence_or_zero_hz_without_nan(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            rng = random.Random(0x0BAD_C0DE)
            noise = array("f", (rng.gauss(0.0, 0.2) for _ in range(16000)))
            silence = array("f", [0.0] * 16000)
            for backend in ("crepe", "pyin"):
                for name, samples in (("silence", silence), ("bruit", noise)):
                    with self.subTest(backend=backend, name=name):
                        _, frames = self._extract(samples, backend, root, f"{name}-{backend}")
                        raw_csv = (root / f"{name}-{backend}-{backend}.csv").read_text(encoding="utf-8")
                        self.assertNotIn("nan", raw_csv.lower())
                        self.assertNotIn("inf", raw_csv.lower())
                        for frame in frames:
                            self.assertTrue(math.isfinite(frame.hz))
                            self.assertTrue(math.isfinite(frame.confidence))
                            self.assertTrue(frame.hz == 0.0 or frame.confidence < 0.3)
                            self.assertLessEqual(frame.confidence, 0.3)

    def test_cli_selects_backend_and_writes_f0(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "sine.wav"
            write_wav(audio, sine_samples(440, 0.5))
            for backend in ("crepe", "pyin"):
                with self.subTest(backend=backend):
                    out = root / f"out-{backend}"
                    result = run_cli(
                        [
                            str(audio),
                            "--out",
                            str(out),
                            "--backend",
                            backend,
                            "--separation",
                            "none",
                        ]
                    )
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertTrue((out / "f0.csv").is_file())
                    manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
                    self.assertEqual(manifest["steps"][1]["status"], "completed")
                    self.assertEqual(manifest["f0"]["backend"], backend)
                    self.assertEqual(manifest["f0"]["engine"], f"{backend}-reference")
                    self.assertIn(f"backend={backend}", result.stderr)

    def test_comparison_report_contains_required_metrics(self) -> None:
        report = compare_backends()
        rows = report["rows"]
        self.assertGreaterEqual(len(rows), 10)
        by_key = {(row["fixture"], row["backend"]): row for row in rows}
        for backend in ("crepe", "pyin"):
            sine = by_key[("sinus-440", backend)]
            self.assertIsNotNone(sine["medianErrorCents"])
            self.assertLess(sine["medianErrorCents"], 25.0)
            self.assertAlmostEqual(sine["medianStepMs"], 10.0, delta=0.5)
            self.assertGreater(sine["coverage"], 0.9)
            self.assertIsNotNone(sine["elapsedSeconds"])
            noise = by_key[("bruit-blanc", backend)]
            self.assertEqual(noise["voicedFrames"], 0)
        markdown = render_comparison_markdown(report)
        for expected in ("Erreur médiane", "Couverture", "Temps calcul", "installation", "licences"):
            self.assertIn(expected.lower(), markdown.lower())


if __name__ == "__main__":
    unittest.main()
