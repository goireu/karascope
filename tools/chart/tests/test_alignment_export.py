from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from support import TOOLS_DIR, run_cli

from karascope_chart.align import AlignmentOptions, align_lyrics
from karascope_chart.alignment_export import (
    ALIGNMENT_EXPORT_FORMAT,
    ALIGNMENT_EXPORT_VERSION,
    build_alignment_export,
    parse_aligned_lrc,
    parse_alignment_export,
    read_alignment_export,
    render_aligned_lrc,
    write_aligned_lrc,
    write_alignment_export,
)
from karascope_chart.chart import validate_chart_dict
from karascope_chart.errors import ChartToolError


def make_note(start: float, end: float, midi: int = 60, confidence: float = 0.9) -> dict:
    return {"start": start, "end": end, "midi": midi, "confidence": confidence}


class MelismaExportTests(unittest.TestCase):
    def test_two_three_five_note_melismas_round_trip_alignment_json(self) -> None:
        cases = [2, 3, 5]
        for count in cases:
            with self.subTest(notes=count):
                notes = [make_note(index * 0.25, index * 0.25 + 0.25) for index in range(count)]
                lines = [{"start": 0.0, "end": count * 0.25, "text": "Oh"}]
                result = align_lyrics(
                    lines,
                    notes,
                    duration=count * 0.25,
                    options=AlignmentOptions(line_tolerance_seconds=0.0),
                )
                syllable = result.alignment["lines"][0]["syllables"][0]
                self.assertTrue(syllable["melisma"])
                self.assertEqual(syllable["noteIndices"], list(range(count)))
                self.assertEqual(len(syllable["noteIndices"]), count)
                export = build_alignment_export(result.alignment)
                self.assertEqual(export["format"], ALIGNMENT_EXPORT_FORMAT)
                self.assertEqual(export["formatVersion"], ALIGNMENT_EXPORT_VERSION)
                self.assertEqual(export["summary"]["melismaCount"], 1)
                self.assertEqual(export["summary"]["lines"][0]["melismaCount"], 1)
                self.assertEqual(export["summary"]["lines"][0]["noteIndices"], list(range(count)))
                text = json.dumps(export, ensure_ascii=False)
                parsed = parse_alignment_export(text)
                self.assertEqual(parsed["alignment"], result.alignment)
                chart = {
                    "schemaVersion": 1,
                    "id": "melisme",
                    "title": "Mélisme",
                    "duration": count * 0.25,
                    "lyrics": lines,
                    "notes": notes,
                    "alignment": parsed["alignment"],
                }
                self.assertEqual(validate_chart_dict(chart), [])
                with tempfile.TemporaryDirectory() as tmp:
                    path = Path(tmp) / "alignment.json"
                    write_alignment_export(path, result.alignment)
                    raw = path.read_text(encoding="utf-8")
                    self.assertTrue(raw.endswith("\n"))
                    self.assertEqual(read_alignment_export(path)["alignment"], result.alignment)
                    # Indentation stable et ordre déterministe.
                    write_alignment_export(path, result.alignment)
                    self.assertEqual(path.read_text(encoding="utf-8"), raw)

    def test_repeated_notes_and_silence_split_round_trip(self) -> None:
        repeated = [make_note(i * 0.2, i * 0.2 + 0.18, 60) for i in range(3)]
        lines = [{"start": 0.0, "end": 0.6, "text": "La la la"}]
        result = align_lyrics(
            lines,
            repeated,
            duration=0.6,
            options=AlignmentOptions(line_tolerance_seconds=0.0, short_note_share_seconds=0.1),
        )
        syllables = result.alignment["lines"][0]["syllables"]
        self.assertEqual([s["noteIndices"] for s in syllables], [[0], [1], [2]])
        self.assertEqual({note["midi"] for note in repeated}, {60})
        export = build_alignment_export(result.alignment)
        self.assertEqual(parse_alignment_export(json.dumps(export))["alignment"], result.alignment)

        split_notes = [
            make_note(0.0, 0.3),
            make_note(0.3, 0.6),
            make_note(1.5, 1.8),
            make_note(1.8, 2.1),
        ]
        split_lines = [{"start": 0.0, "end": 2.1, "text": "Oh ah"}]
        split = align_lyrics(
            split_lines,
            split_notes,
            duration=2.1,
            options=AlignmentOptions(
                line_tolerance_seconds=0.0, max_melisma_gap_seconds=0.2
            ),
        )
        split_syllables = split.alignment["lines"][0]["syllables"]
        self.assertEqual([s["noteIndices"] for s in split_syllables], [[0, 1], [2, 3]])
        self.assertTrue(all(s["melisma"] for s in split_syllables))
        self.assertEqual(parse_alignment_export(json.dumps(build_alignment_export(split.alignment)))["alignment"], split.alignment)

    def test_no_note_syllable_and_filtered_lyrics_export(self) -> None:
        notes = [make_note(0.0, 0.5)]
        lines = [{"start": 0.0, "end": 1.0, "text": "La là !"}]
        result = align_lyrics(
            lines,
            notes,
            duration=1.0,
            options=AlignmentOptions(line_tolerance_seconds=0.0, short_note_share_seconds=0.0),
        )
        syllables = result.alignment["lines"][0]["syllables"]
        self.assertEqual([s["text"] for s in syllables], ["La", "là", "!"])
        self.assertEqual(sum(1 for s in syllables if not s["noteIndices"]), 2)
        export = build_alignment_export(result.alignment)
        self.assertEqual(export["summary"]["emptySyllableCount"], 2)
        self.assertEqual(export["summary"]["lines"][0]["emptySyllableCount"], 2)
        parse_alignment_export(json.dumps(export))

        # LRC enrichi : filtre la ponctuation/emoji et reste relisible.
        lines_with_markup = [
            {"start": 0.0, "text": "La la"},
            {"start": 1.0, "text": "Oh, là ! 😀"},
        ]
        notes2 = [
            make_note(0.0, 0.5),
            make_note(0.5, 1.0),
            make_note(1.0, 1.5),
            make_note(1.5, 2.0),
            make_note(2.0, 2.5),
        ]
        aligned = align_lyrics(
            lines_with_markup,
            notes2,
            duration=2.5,
            options=AlignmentOptions(line_tolerance_seconds=0.0),
        )
        lrc = render_aligned_lrc(
            aligned.alignment, title="Ma chanson 😀", artist="Artiste & co"
        )
        self.assertIn("[ti:Ma chanson]", lrc)
        self.assertIn("[ar:Artiste & co]", lrc)
        self.assertNotIn("😀", lrc)
        parsed_lines = parse_aligned_lrc(lrc)
        self.assertEqual([line["text"] for line in parsed_lines], ["La la", "Oh, là !"])
        self.assertEqual([line["start"] for line in parsed_lines], [0.0, 1.0])
        first_words = parsed_lines[0]["words"]
        self.assertEqual([word["text"] for word in first_words], ["La", "la"])
        self.assertEqual([word["start"] for word in first_words], [0.0, 0.5])
        self.assertEqual(parsed_lines[1]["words"][0], {"start": 1.0, "text": "Oh,"})

    def test_lrc_enriched_round_trip_and_fallback(self) -> None:
        lines = [{"start": 0.0, "end": 1.0, "text": "La la"}]
        notes = [make_note(0.0, 0.5), make_note(0.5, 1.0)]
        result = align_lyrics(
            lines, notes, duration=1.0, options=AlignmentOptions(line_tolerance_seconds=0.0)
        )
        lrc = render_aligned_lrc(result.alignment)
        parsed = parse_aligned_lrc(lrc)
        self.assertEqual(parsed[0]["text"], "La la")
        self.assertEqual([word["start"] for word in parsed[0]["words"]], [0.0, 0.5])
        # Alignement sans offsets de texte : repli LRC standard sans balises.
        stripped = json.loads(json.dumps(result.alignment))
        for syllable in stripped["lines"][0]["syllables"]:
            syllable.pop("textStart")
            syllable.pop("textEnd")
        fallback = render_aligned_lrc(stripped)
        self.assertIn("[00:00.000]La la", fallback)
        self.assertNotIn("<00:", fallback)

    def test_malformed_exports_are_rejected_with_french_errors(self) -> None:
        lines = [{"start": 0.0, "end": 0.5, "text": "La"}]
        notes = [make_note(0.0, 0.5)]
        result = align_lyrics(
            lines, notes, duration=0.5, options=AlignmentOptions(line_tolerance_seconds=0.0)
        )
        valid = build_alignment_export(result.alignment)

        def bad(mutator):
            payload = json.loads(json.dumps(valid))
            mutator(payload)
            return json.dumps(payload)

        with self.assertRaisesRegex(ChartToolError, "JSON mal formé"):
            parse_alignment_export("{oops")
        with self.assertRaisesRegex(ChartToolError, "format"):
            parse_alignment_export(json.dumps({"format": "autre"}))
        with self.assertRaisesRegex(ChartToolError, "formatVersion"):
            bad_payload = json.loads(json.dumps(valid))
            bad_payload["formatVersion"] = 2
            parse_alignment_export(json.dumps(bad_payload))
        with self.assertRaisesRegex(ChartToolError, "clé inconnue"):
            parse_alignment_export(bad(lambda payload: payload.update({"extra": 1})))
        with self.assertRaisesRegex(ChartToolError, "version 1"):
            parse_alignment_export(
                bad(lambda payload: payload["alignment"].update({"version": 2}))
            )
        with self.assertRaisesRegex(ChartToolError, "moteur absent"):
            parse_alignment_export(
                bad(lambda payload: payload["alignment"].update({"engine": "  "}))
            )
        with self.assertRaisesRegex(ChartToolError, "lines doit"):
            parse_alignment_export(
                bad(lambda payload: payload["alignment"].update({"lines": {}}))
            )
        with self.assertRaisesRegex(ChartToolError, "lyricIndex"):
            parse_alignment_export(
                bad(lambda payload: payload["alignment"]["lines"][0].update({"lyricIndex": -1}))
            )
        with self.assertRaisesRegex(ChartToolError, "noteIndices"):
            parse_alignment_export(
                bad(
                    lambda payload: payload["alignment"]["lines"][0]["syllables"][0].update(
                        {"noteIndices": "0"}
                    )
                )
            )
        with self.assertRaisesRegex(ChartToolError, "melisma"):
            parse_alignment_export(
                bad(
                    lambda payload: payload["alignment"]["lines"][0]["syllables"][0].update(
                        {"noteIndices": [0, 1]}
                    )
                )
            )
        with self.assertRaisesRegex(ChartToolError, "confidence"):
            parse_alignment_export(
                bad(
                    lambda payload: payload["alignment"]["lines"][0]["syllables"][0].update(
                        {"confidence": 1.5}
                    )
                )
            )
        with self.assertRaisesRegex(ChartToolError, "textStart et textEnd"):
            parse_alignment_export(
                bad(
                    lambda payload: payload["alignment"]["lines"][0]["syllables"][0].pop(
                        "textEnd"
                    )
                )
            )
        with self.assertRaisesRegex(ChartToolError, "ne correspond pas"):
            parse_alignment_export(
                bad(
                    lambda payload: payload["alignment"]["lines"][0]["syllables"][0].update(
                        {"text": "Lo"}
                    )
                )
            )
        with self.assertRaisesRegex(ChartToolError, "chevauchement"):
            payload = json.loads(json.dumps(valid))
            first = payload["alignment"]["lines"][0]["syllables"][0]
            payload["alignment"]["lines"][0]["syllables"] = [
                first,
                {
                    "text": "La",
                    "start": 0.1,
                    "end": 0.5,
                    "noteIndices": [],
                    "melisma": False,
                    "confidence": 0.0,
                    "textStart": 0,
                    "textEnd": 2,
                },
            ]
            parse_alignment_export(json.dumps(payload))
        with self.assertRaisesRegex(ChartToolError, "non triées"):
            payload = json.loads(json.dumps(valid))
            payload["alignment"]["lines"][0]["syllables"] = [
                {**valid["alignment"]["lines"][0]["syllables"][0], "start": 0.4, "end": 0.5},
                {**valid["alignment"]["lines"][0]["syllables"][0], "start": 0.1, "end": 0.5},
            ]
            parse_alignment_export(json.dumps(payload))
        with self.assertRaisesRegex(ChartToolError, "horodatage"):
            parse_aligned_lrc("pas de crochet\n")
        with self.assertRaisesRegex(ChartToolError, "balise de mot"):
            parse_aligned_lrc("[00:00.000]<xx>La\n")

    def test_cli_writes_alignment_exports_and_summary(self) -> None:
        audio = TOOLS_DIR / "corpus" / "audio" / "melodie-trois-notes.wav"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lyrics = root / "paroles.lrc"
            lyrics.write_text("[00:00.00]La la la\n", encoding="utf-8")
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
                    "--title",
                    "Export",
                    "--cache-dir",
                    str(root / "cache"),
                ]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            alignment_path = out / "alignment.json"
            lrc_path = out / "lyrics-aligned.lrc"
            self.assertTrue(alignment_path.is_file())
            self.assertTrue(lrc_path.is_file())
            exported = read_alignment_export(alignment_path)
            chart = json.loads((out / "chart.json").read_text(encoding="utf-8"))
            self.assertEqual(exported["alignment"], chart["alignment"])
            self.assertEqual(exported["summary"]["lineCount"], 1)
            parsed_lrc = parse_aligned_lrc(lrc_path.read_text(encoding="utf-8"))
            self.assertEqual(parsed_lrc[0]["start"], 0.0)
            self.assertEqual(parsed_lrc[0]["text"], "La la la")
            summary = json.loads((out / "summary.json").read_text(encoding="utf-8"))
            self.assertEqual(summary["alignmentJson"], str(alignment_path))
            self.assertEqual(summary["alignedLrc"], str(lrc_path))
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            kinds = {output["kind"]: output["path"] for output in manifest["outputs"]}
            self.assertEqual(kinds["alignment-json"], str(alignment_path))
            self.assertEqual(kinds["aligned-lrc"], str(lrc_path))
            report = (out / "report.md").read_text(encoding="utf-8")
            self.assertIn("Export d'alignement JSON", report)
            self.assertIn("LRC enrichi aligné", report)

            # Désactivation : aucun export d'alignement ni fichiers dédiés.
            out_off = root / "off"
            disabled = run_cli(
                [
                    "auto-chart",
                    str(audio),
                    "--out",
                    str(out_off),
                    "--separation",
                    "none",
                    "--lyrics",
                    str(lyrics),
                    "--no-alignment",
                    "--cache-dir",
                    str(root / "cache"),
                ]
            )
            self.assertEqual(disabled.returncode, 0, disabled.stderr)
            self.assertFalse((out_off / "alignment.json").exists())
            self.assertFalse((out_off / "lyrics-aligned.lrc").exists())
            off_manifest = json.loads((out_off / "manifest.json").read_text(encoding="utf-8"))
            off_kinds = {output["kind"] for output in off_manifest["outputs"]}
            self.assertNotIn("alignment-json", off_kinds)
            self.assertNotIn("aligned-lrc", off_kinds)


if __name__ == "__main__":
    unittest.main()
