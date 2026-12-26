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
from karascope_chart.synthesis import SAMPLE_RATE, _mix_into, _tone_with_harmonics, hz_from_midi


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

    def test_vibrato_and_small_slide_do_not_fragment_at_25ms(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name, samples in (
                ("vibrato", vibrato_samples(2.0, depth=50.0)),
            ):
                audio = root / f"{name}.wav"
                write_wav(audio, samples)
                for backend in ("crepe", "pyin"):
                    with self.subTest(name=name, backend=backend):
                        f0_result = extract_f0(audio, backend=backend, fmin=65, fmax=1200, hop_ms=25)
                        result = quantize_frames(f0_result.frames, duration=2.0)
                        self.assertEqual([note["midi"] for note in result.notes], [69])
                        self.assertGreater(result.notes[0]["end"] - result.notes[0]["start"], 1.8)
            glide = array("f")
            phase = 0.0
            sr = 16000
            for index in range(int(2.0 * sr)):
                t = index / sr
                frequency = 440.0 * 2.0 ** ((40.0 * math.sin(2.0 * math.pi * 2.0 * t)) / 1200.0)
                phase += 2.0 * math.pi * frequency / sr
                glide.append(0.5 * math.sin(phase))
            audio = root / "petit-glissement.wav"
            write_wav(audio, glide)
            for backend in ("crepe", "pyin"):
                with self.subTest(name="slide", backend=backend):
                    f0_result = extract_f0(audio, backend=backend, fmin=65, fmax=1200, hop_ms=25)
                    result = quantize_frames(f0_result.frames, duration=2.0)
                    self.assertEqual([note["midi"] for note in result.notes], [69])
                    self.assertGreater(result.notes[0]["end"] - result.notes[0]["start"], 1.8)

    def test_repeated_notes_and_rapid_transitions_are_preserved_at_25ms(self) -> None:
        sr = SAMPLE_RATE
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repeated = array("f", [0.0] * int(2.0 * sr))
            for start in (0.0, 0.56, 1.12, 1.68):
                tone = _tone_with_harmonics(
                    hz_from_midi(67), 0.4, amplitude=0.45, harmonics=(1.0, 0.2), attack=0.01, release=0.02
                )
                _mix_into(repeated, start, tone, sr)
            repeated_path = root / "repetees.wav"
            write_wav(repeated_path, repeated)
            for backend in ("crepe", "pyin"):
                with self.subTest(case="repeated", backend=backend):
                    f0_result = extract_f0(repeated_path, backend=backend, fmin=65, fmax=1200, hop_ms=25)
                    result = quantize_frames(f0_result.frames, duration=2.0)
                    self.assertEqual([note["midi"] for note in result.notes], [67, 67, 67, 67])
                    for note in result.notes:
                        self.assertAlmostEqual(note["end"] - note["start"], 0.4, delta=0.09)
                    starts = [note["start"] for note in result.notes]
                    for expected, actual in zip((0.0, 0.56, 1.12, 1.68), starts):
                        self.assertAlmostEqual(actual, expected, delta=0.06)

            rapid = array("f", [0.0] * int(1.5 * sr))
            for start, midi in ((0.0, 60), (0.25, 62), (0.5, 64), (0.75, 65), (1.0, 67)):
                tone = _tone_with_harmonics(
                    hz_from_midi(midi), 0.2, amplitude=0.45, harmonics=(1.0, 0.2), attack=0.005, release=0.01
                )
                _mix_into(rapid, start, tone, sr)
            rapid_path = root / "rapides.wav"
            write_wav(rapid_path, rapid)
            params = QuantizeParams(min_voicing=0.5, min_note_ms=80.0, median_filter_ms=0.0)
            for backend in ("crepe", "pyin"):
                with self.subTest(case="rapid", backend=backend):
                    f0_result = extract_f0(rapid_path, backend=backend, fmin=65, fmax=1200, hop_ms=25)
                    result = quantize_frames(f0_result.frames, duration=1.5, params=params)
                    self.assertEqual([note["midi"] for note in result.notes], [60, 62, 64, 65, 67])
                    for note in result.notes:
                        self.assertGreaterEqual(note["end"] - note["start"], 0.15)

    def test_grid_min_duration_bounds_and_summary_metrics(self) -> None:
        values: list[tuple[float, float, float]] = []
        for index in range(80):
            t = index * 0.025
            if t < 0.5:
                hz = 440.0
            elif t < 0.575:
                hz = 659.255  # court 75 ms sous le seuil de 100 ms
            elif t < 1.0:
                hz = 493.883
            else:
                hz = 0.0
            values.append((t, hz, 0.9))
        params = QuantizeParams(
            min_voicing=0.5,
            min_note_ms=100.0,
            median_filter_ms=0.0,
            bridge_gap_ms=0.0,
            grid_ms=50.0,
            hysteresis_cents=15.0,
        )
        result = quantize_frames(frames_from_hz(values), duration=2.0, params=params)
        self.assertEqual([note["midi"] for note in result.notes], [69, 71])
        for note in result.notes:
            self.assertEqual(round(note["start"] / 0.05, 6), note["start"] / 0.05)
            self.assertEqual(round(note["end"] / 0.05, 6), note["end"] / 0.05)
            self.assertGreaterEqual(note["start"], 0.0)
            self.assertLessEqual(note["end"], 2.0)
            self.assertGreaterEqual(note["end"] - note["start"], 0.1 - 1e-6)
            self.assertGreaterEqual(note["confidence"], 0.0)
            self.assertLessEqual(note["confidence"], 1.0)
        summary = result.summary
        self.assertEqual(summary["resolutionMs"], 25.0)
        self.assertEqual(summary["notesCount"], 2)
        self.assertEqual(summary["notesWithoutVoicedFrames"], 0)
        self.assertAlmostEqual(summary["minNoteDurationMs"], 450.0, delta=1.0)
        self.assertAlmostEqual(summary["maxNoteDurationMs"], 500.0, delta=1.0)
        self.assertGreater(summary["meanDurationMs"], 0.0)
        self.assertAlmostEqual(summary["meanConfidence"], 0.9, delta=0.01)
        for value in summary.values():
            if isinstance(value, float):
                self.assertTrue(math.isfinite(value))
        text = format_summary(summary)
        self.assertIn("résolution 25 ms", text)
        self.assertIn("grille 50 ms", text)

    def test_min_duration_is_configurable_for_short_notes(self) -> None:
        values: list[tuple[float, float, float]] = []
        for index in range(40):
            t = index * 0.025
            hz = 659.255 if 0.2 <= t < 0.3 else 440.0
            values.append((t, hz, 0.95))
        frames = frames_from_hz(values)
        lenient = quantize_frames(
            frames,
            duration=1.0,
            params=QuantizeParams(min_note_ms=80.0, median_filter_ms=0.0, bridge_gap_ms=0.0),
        )
        strict = quantize_frames(
            frames,
            duration=1.0,
            params=QuantizeParams(min_note_ms=150.0, median_filter_ms=0.0, bridge_gap_ms=0.0),
        )
        self.assertIn(76, [note["midi"] for note in lenient.notes])
        self.assertNotIn(76, [note["midi"] for note in strict.notes])

    def test_cli_quantization_options_confidence_and_grid_are_validated(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = root / "sine.wav"
            write_wav(audio, sine_samples(440, 0.8))
            out = root / "out"
            result = run_cli(
                [
                    str(audio),
                    "--out",
                    str(out),
                    "--separation",
                    "none",
                    "--backend",
                    "crepe",
                    "--min-duration-ms",
                    "100",
                    "--bridge-gap-ms",
                    "0",
                    "--grid-ms",
                    "50",
                    "--hysteresis-cents",
                    "20",
                    "--median-filter-ms",
                    "0",
                ]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            chart = json.loads((out / "chart.json").read_text(encoding="utf-8"))
            self.assertEqual(validate_chart_dict(chart), [])
            self.assertEqual(len(chart["notes"]), 1)
            self.assertIn("confidence", chart["notes"][0])
            self.assertTrue(0.0 <= chart["notes"][0]["confidence"] <= 1.0)
            summary = json.loads((out / "summary.json").read_text(encoding="utf-8"))
            self.assertEqual(summary["resolutionMs"], 25.0)
            self.assertEqual(summary["parameters"]["gridMs"], 50.0)
            self.assertEqual(summary["parameters"]["bridgeGapMs"], 0.0)
            self.assertEqual(summary["parameters"]["hysteresisCents"], 20.0)
            self.assertEqual(summary["parameters"]["minNoteMs"], 100.0)
            self.assertEqual(summary["notesWithoutVoicedFrames"], 0)
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["options"]["gridMs"], 50.0)
            self.assertEqual(manifest["f0"]["hopMs"], 25.0)
            invalid = run_cli(
                [
                    str(audio),
                    "--out",
                    str(root / "bad"),
                    "--grid-ms",
                    "2",
                ]
            )
            self.assertNotEqual(invalid.returncode, 0)
            self.assertIn("Grille de quantification invalide", invalid.stderr)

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
                {
                    "voice-stem",
                    "f0-csv",
                    "chart-json",
                    "summary-json",
                    "report-markdown",
                    "manifest-json",
                    "alignment-json",
                    "aligned-lrc",
                },
            )
            self.assertTrue((out / "f0.csv").is_file())
            self.assertTrue((out / "alignment.json").is_file())
            self.assertTrue((out / "lyrics-aligned.lrc").is_file())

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

    def test_chart_optional_note_confidence_is_validated(self) -> None:
        chart = {
            "schemaVersion": 1,
            "id": "x",
            "title": "X",
            "duration": 1.0,
            "notes": [{"start": 0.0, "end": 1.0, "midi": 60, "confidence": 0.875}],
        }
        self.assertEqual(validate_chart_dict(chart), [])
        bad = {
            **chart,
            "notes": [{"start": 0.0, "end": 1.0, "midi": 60, "confidence": 1.5}],
        }
        errors = validate_chart_dict(bad)
        self.assertTrue(any("confidence" in error for error in errors))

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
