from __future__ import annotations

import json
import math
import tempfile
import unittest
from array import array
from pathlib import Path

from support import run_cli, sine_samples, write_wav

from karascope_chart.chart import validate_chart_dict, write_chart_json
from karascope_chart.f0 import F0Frame, extract_f0
from karascope_chart.lrc import parse_lrc_text
from karascope_chart.quantize import QuantizeParams, format_summary, load_defaults, quantize_frames


def frames_from_hz(values: list[tuple[float, float, float]]) -> list[F0Frame]:
    return [F0Frame(t=t, hz=hz, confidence=conf) for t, hz, conf in values]


def vibrato_samples(duration: float = 2.0, center: float = 440.0, depth: float = 50.0, rate: float = 5.5) -> array:
    out = array("f")
    phase = 0.0
    sr = 16000
    for index in range(int(duration * sr)):
        t = index / sr
        freq = center * 2.0 ** ((depth * math.sin(2.0 * math.pi * rate * t)) / 1200.0)
        phase += 2.0 * math.pi * freq / sr
        out.append(0.5 * math.sin(phase))
    return out


class QuantizeTests(unittest.TestCase):
    def test_defaults_file_is_versioned(self) -> None:
        version, params = load_defaults()
        self.assertEqual(version, 1)
        self.assertEqual(params.min_voicing, 0.5)
        self.assertEqual(params.min_note_ms, 80.0)
        self.assertEqual(params.median_filter_ms, 50.0)
        self.assertGreater(params.bridge_gap_ms, 0.0)

    def test_stable_sine_produces_single_note_with_good_pitch_and_duration(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "sine.wav"
            write_wav(audio, sine_samples(440, 1.0))
            f0_result = extract_f0(audio, backend="pyin", fmin=65, fmax=1200, hop_ms=10)
            result = quantize_frames(f0_result.frames, duration=1.0)
            self.assertEqual(len(result.notes), 1)
            note = result.notes[0]
            self.assertEqual(note["midi"], 69)
            self.assertAlmostEqual(note["start"], 0.0, delta=0.05)
            self.assertAlmostEqual(note["end"], 1.0, delta=0.05)
            self.assertAlmostEqual(note["end"] - note["start"], 1.0, delta=0.08)
            self.assertIsNone(result.pitch_curve)
            summary = result.summary
            self.assertEqual(summary["notesCount"], 1)
            self.assertAlmostEqual(summary["duration"], 1.0)
            self.assertIn("minVoicing", summary["parameters"])
            text = format_summary(summary)
            self.assertIn("1 note(s)", text)
            self.assertIn("durée 1.000 s", text)
            self.assertIn("voisement", text)

    def test_vibrato_50_cents_does_not_alternate_notes_by_default(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "vibrato.wav"
            write_wav(audio, vibrato_samples(2.0))
            f0_result = extract_f0(audio, backend="crepe", fmin=65, fmax=1200, hop_ms=10)
            result = quantize_frames(f0_result.frames, duration=2.0)
            self.assertEqual([note["midi"] for note in result.notes], [69])
            self.assertGreater(result.notes[0]["end"] - result.notes[0]["start"], 1.8)

    def test_silence_produces_no_notes(self) -> None:
        frames = frames_from_hz([(i * 0.01, 0.0, 0.0) for i in range(100)])
        result = quantize_frames(frames, duration=1.0)
        self.assertEqual(result.notes, [])

    def test_glitches_shorter_than_80ms_are_removed(self) -> None:
        values: list[tuple[float, float, float]] = []
        for i in range(100):
            t = i * 0.01
            if 0.5 <= t < 0.55:
                hz = 659.255  # mi5, glitch de 50 ms
            else:
                hz = 440.0
            values.append((t, hz, 0.95))
        result = quantize_frames(frames_from_hz(values), duration=1.0)
        self.assertEqual(len(result.notes), 1)
        self.assertEqual(result.notes[0]["midi"], 69)
        self.assertAlmostEqual(result.notes[0]["end"] - result.notes[0]["start"], 1.0, delta=0.04)

    def test_contiguous_same_pitch_segments_are_merged(self) -> None:
        values: list[tuple[float, float, float]] = []
        for i in range(60):
            t = i * 0.01
            if 0.29 <= t <= 0.31:
                values.append((t, 0.0, 0.0))
            else:
                values.append((t, 440.0, 0.95))
        result = quantize_frames(frames_from_hz(values), duration=0.6)
        self.assertEqual(len(result.notes), 1)
        self.assertEqual(result.notes[0]["midi"], 69)
        self.assertAlmostEqual(result.notes[0]["end"] - result.notes[0]["start"], 0.6, delta=0.04)

    def test_long_silence_separates_notes(self) -> None:
        values: list[tuple[float, float, float]] = []
        for i in range(120):
            t = i * 0.01
            if 0.4 <= t < 0.7:
                values.append((t, 0.0, 0.0))
            elif t < 0.4:
                values.append((t, 440.0, 0.95))
            else:
                values.append((t, 493.883, 0.95))
        result = quantize_frames(frames_from_hz(values), duration=1.2)
        self.assertEqual([note["midi"] for note in result.notes], [69, 71])

    def test_pitch_curve_only_when_requested_and_sorted_finite(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "sine.wav"
            write_wav(audio, sine_samples(440, 0.6))
            f0_result = extract_f0(audio, backend="pyin", fmin=65, fmax=1200, hop_ms=10)
            # On mélange l'ordre d'entrée pour vérifier le tri de sortie.
            shuffled = list(reversed(f0_result.frames))
            without_curve = quantize_frames(shuffled, duration=0.6)
            self.assertIsNone(without_curve.pitch_curve)
            self.assertNotIn("pitchCurve", json.loads(json.dumps(without_curve.summary)))
            with_curve = quantize_frames(shuffled, duration=0.6, include_pitch_curve=True)
            curve = with_curve.pitch_curve
            self.assertIsNotNone(curve)
            assert curve is not None
            self.assertGreater(len(curve), 10)
            times = [point["t"] for point in curve]
            self.assertEqual(times, sorted(times))
            for point in curve:
                self.assertTrue(math.isfinite(point["t"]))
                self.assertTrue(math.isfinite(point["hz"]))
                self.assertGreater(point["hz"], 0.0)
                self.assertGreaterEqual(point["confidence"], 0.0)
                self.assertLessEqual(point["confidence"], 1.0)
            self.assertTrue(with_curve.summary["pitchCurveIncluded"])

    def test_lrc_parser(self) -> None:
        lines = parse_lrc_text("[ti:Test]\n# commentaire\n[00:01.00]Bonjour\n[00:01.50]Monde\n")
        self.assertEqual(lines, [{"start": 1.0, "text": "Bonjour"}, {"start": 1.5, "text": "Monde"}])

    def test_full_cli_writes_valid_chart_summary_and_optionally_curve(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "ma-voix.wav"
            write_wav(audio, sine_samples(440, 0.8))
            lrc = root / "paroles.lrc"
            lrc.write_text("[00:00.10]La la\n", encoding="utf-8")
            out = root / "sortie"
            result = run_cli(
                [
                    str(audio),
                    "--out",
                    str(out),
                    "--separation",
                    "none",
                    "--backend",
                    "pyin",
                    "--lyrics",
                    str(lrc),
                    "--title",
                    "Ma chanson",
                    "--artist",
                    "Test",
                    "--credits",
                    "Synthétique",
                    "--include-pitch-curve",
                ]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("Résumé : 1 note(s)", result.stdout)
            self.assertIn("durée 0.800 s", result.stdout)
            chart_path = out / "chart.json"
            chart = json.loads(chart_path.read_text(encoding="utf-8"))
            self.assertEqual(validate_chart_dict(chart), [])
            self.assertEqual(chart["schemaVersion"], 1)
            self.assertEqual(chart["id"], "ma-voix")
            self.assertEqual(chart["title"], "Ma chanson")
            self.assertEqual(chart["artist"], "Test")
            self.assertEqual(chart["credits"], "Synthétique")
            self.assertEqual(chart["duration"], 0.8)
            self.assertEqual(len(chart["notes"]), 1)
            self.assertEqual(chart["notes"][0]["midi"], 69)
            self.assertEqual(chart["lyrics"], [{"start": 0.1, "text": "La la"}])
            self.assertTrue(chart["pitchCurve"])
            summary = json.loads((out / "summary.json").read_text(encoding="utf-8"))
            self.assertEqual(summary["notesCount"], 1)
            self.assertIn("parameters", summary)
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            self.assertTrue(all(step["status"] == "completed" for step in manifest["steps"]))
            self.assertEqual(
                {output["kind"] for output in manifest["outputs"]},
                {"voice-stem", "f0-csv", "chart-json", "summary-json"},
            )
            self.assertTrue((out / "f0.csv").is_file())

    def test_chart_without_curve_omits_pitch_curve(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "audio.wav"
            write_wav(audio, sine_samples(440, 0.5))
            out = root / "out"
            result = run_cli([str(audio), "--out", str(out), "--separation", "simulated"])
            self.assertEqual(result.returncode, 0, result.stderr)
            chart = json.loads((out / "chart.json").read_text(encoding="utf-8"))
            self.assertNotIn("pitchCurve", chart)
            self.assertEqual(validate_chart_dict(chart), [])

    def test_invalid_chart_is_rejected_by_python_validator(self) -> None:
        bad = {
            "schemaVersion": 1,
            "id": "x",
            "title": "X",
            "duration": 1.0,
            "notes": [{"start": 0.5, "end": 1.5, "midi": 60}],
        }
        errors = validate_chart_dict(bad)
        self.assertTrue(any("après la durée" in error for error in errors))
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(Exception):
                write_chart_json(Path(tmp) / "chart.json", bad)


if __name__ == "__main__":
    unittest.main()
