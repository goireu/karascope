from __future__ import annotations

import json
import unittest

from support import TOOLS_DIR  # noqa: F401  (ajoute tools/chart au sys.path)

from karascope_chart.align import (
    AlignmentOptions,
    align_lyrics,
    align_lyrics_dict,
    render_alignment_markdown,
    summarize_alignment,
)
from karascope_chart.chart import validate_chart_dict


def make_note(start: float, end: float, midi: int = 60, confidence: float | None = 0.9) -> dict:
    note = {"start": start, "end": end, "midi": midi}
    if confidence is not None:
        note["confidence"] = confidence
    return note


def as_chart(lines: list[dict], notes: list[dict], duration: float, alignment: dict) -> dict:
    return {
        "schemaVersion": 1,
        "id": "test-alignement",
        "title": "Test alignement",
        "duration": duration,
        "lyrics": lines,
        "notes": notes,
        "alignment": alignment,
    }


class DeterministicAlignmentTests(unittest.TestCase):
    def test_synthetic_annotated_melody_and_two_lines(self) -> None:
        notes = [
            make_note(0.0, 0.5, 60, 0.95),
            make_note(0.5, 1.0, 62, 0.9),
            make_note(1.0, 1.5, 64, 0.85),
            make_note(2.0, 2.5, 65, 0.8),
            make_note(2.5, 3.0, 67, 0.8),
            make_note(3.0, 3.5, 69, 0.8),
        ]
        lines = [
            {"start": 0.0, "text": "La lu ne"},
            {"start": 2.0, "text": "Oh bé la"},
        ]
        result = align_lyrics(lines, notes, duration=3.5)
        alignment = result.alignment
        self.assertEqual(alignment["version"], 1)
        self.assertEqual(alignment["engine"], "deterministic-dp-v1")
        self.assertEqual(alignment["backend"], "deterministic")
        self.assertFalse(alignment["fallback"])
        self.assertEqual([line["lyricIndex"] for line in alignment["lines"]], [0, 1])
        first = alignment["lines"][0]["syllables"]
        second = alignment["lines"][1]["syllables"]
        self.assertEqual([s["text"] for s in first], ["La", "lu", "ne"])
        self.assertEqual([s["noteIndices"] for s in first], [[0], [1], [2]])
        self.assertEqual([s["text"] for s in second], ["Oh", "bé", "la"])
        self.assertEqual([s["noteIndices"] for s in second], [[3], [4], [5]])
        for syllable in first + second:
            self.assertFalse(syllable["melisma"])
            self.assertGreater(syllable["end"], syllable["start"])
            self.assertGreaterEqual(syllable["confidence"], 0.0)
            self.assertLessEqual(syllable["confidence"], 1.0)
        # Recouvrement exact des notes attendues.
        self.assertAlmostEqual(first[0]["start"], 0.0)
        self.assertAlmostEqual(first[0]["end"], 0.5)
        self.assertAlmostEqual(second[2]["start"], 3.0)
        self.assertAlmostEqual(second[2]["end"], 3.5)
        # Offsets de texte exacts.
        line = alignment["lines"][0]
        for syllable in first:
            self.assertEqual(
                line["text"][syllable["textStart"] : syllable["textEnd"]],
                syllable["text"],
            )
        self.assertEqual(validate_chart_dict(as_chart(lines, notes, 3.5, alignment)), [])
        # Déterminisme strict.
        again = align_lyrics(lines, notes, duration=3.5)
        self.assertEqual(
            json.dumps(result.alignment, ensure_ascii=False, sort_keys=True),
            json.dumps(again.alignment, ensure_ascii=False, sort_keys=True),
        )
        self.assertEqual(
            json.dumps(result.diagnostics, ensure_ascii=False, sort_keys=True),
            json.dumps(again.diagnostics, ensure_ascii=False, sort_keys=True),
        )
        self.assertEqual(
            align_lyrics_dict(lines, notes, duration=3.5),
            alignment,
        )

    def test_line_tolerance_and_notes_outside_window(self) -> None:
        notes = [
            make_note(0.0, 0.2, 60, 0.9),
            make_note(0.7, 1.0, 62, 0.9),
            make_note(2.0, 2.5, 64, 0.9),
        ]
        lines = [{"start": 0.4, "end": 1.0, "text": "La la"}]
        strict = align_lyrics(
            lines,
            notes,
            duration=3.0,
            options=AlignmentOptions(line_tolerance_seconds=0.1),
        )
        self.assertEqual(
            [s["noteIndices"] for s in strict.alignment["lines"][0]["syllables"]],
            [[], [1]],
        )
        self.assertIn(0, strict.diagnostics["noteIndicesUnassigned"])
        self.assertIn(2, strict.diagnostics["noteIndicesUnassigned"])
        self.assertNotIn(1, strict.diagnostics["noteIndicesUnassigned"])
        # La note 1 (0,7 s) est à 0,3 s après la fin de ligne : tolérance 0,4 s l'accepte
        # et étend la fenêtre effective de la ligne.
        tolerant = align_lyrics(
            lines,
            notes,
            duration=3.0,
            options=AlignmentOptions(line_tolerance_seconds=0.4),
        )
        assigned = [s["noteIndices"] for s in tolerant.alignment["lines"][0]["syllables"]]
        self.assertEqual(assigned, [[0], [1]])
        self.assertNotIn(2, {index for indices in assigned for index in indices})
        self.assertAlmostEqual(tolerant.alignment["lines"][0]["end"], 1.4)
        self.assertEqual(
            validate_chart_dict(as_chart(lines, notes, 3.0, tolerant.alignment)),
            [],
        )

    def test_lrc_line_window_does_not_steal_next_line_note(self) -> None:
        notes = [
            make_note(0.0, 0.5, 60),
            make_note(0.5, 1.0, 62),
            make_note(1.5, 2.0, 64),
            make_note(2.0, 2.5, 65),
        ]
        lines = [
            {"start": 0.0, "text": "La la"},
            {"start": 1.5, "text": "Oh là"},
        ]
        result = align_lyrics(lines, notes, duration=2.5)
        self.assertEqual(
            [s["noteIndices"] for s in result.alignment["lines"][0]["syllables"]],
            [[0], [1]],
        )
        self.assertEqual(
            [s["noteIndices"] for s in result.alignment["lines"][1]["syllables"]],
            [[2], [3]],
        )
        self.assertEqual(validate_chart_dict(as_chart(lines, notes, 2.5, result.alignment)), [])


class MelismaAndCaseTests(unittest.TestCase):
    def test_silence_prevents_melisma_across_gap(self) -> None:
        notes = [
            make_note(0.0, 0.3, 60),
            make_note(1.2, 1.5, 62),
        ]
        lines = [{"start": 0.0, "end": 2.0, "text": "Oh"}]
        result = align_lyrics(lines, notes, duration=2.0)
        syllable = result.alignment["lines"][0]["syllables"][0]
        self.assertEqual(len(syllable["noteIndices"]), 1)
        self.assertFalse(syllable["melisma"])
        self.assertEqual(validate_chart_dict(as_chart(lines, notes, 2.0, result.alignment)), [])

    def test_small_gap_allows_melisma_on_consecutive_notes(self) -> None:
        notes = [
            make_note(0.0, 0.3, 60),
            make_note(0.4, 0.7, 62),
        ]
        lines = [{"start": 0.0, "end": 1.0, "text": "Oh"}]
        result = align_lyrics(lines, notes, duration=1.0)
        syllable = result.alignment["lines"][0]["syllables"][0]
        self.assertEqual(syllable["noteIndices"], [0, 1])
        self.assertTrue(syllable["melisma"])
        self.assertEqual(validate_chart_dict(as_chart(lines, notes, 1.0, result.alignment)), [])

    def test_long_silence_with_two_syllables_does_not_bridge_gap(self) -> None:
        notes = [
            make_note(0.0, 0.25, 60),
            make_note(0.25, 0.5, 62),
            make_note(1.2, 1.45, 64),
            make_note(1.45, 1.7, 65),
        ]
        lines = [{"start": 0.0, "end": 2.0, "text": "La la"}]
        result = align_lyrics(lines, notes, duration=2.0)
        syllables = result.alignment["lines"][0]["syllables"]
        self.assertEqual(len(syllables), 2)
        # Le silence central (0,7 s > 0,2 s) interdit qu'une syllabe couvre les
        # notes des deux groupes ; les index restent consécutifs par groupe.
        for syllable in syllables:
            self.assertLessEqual(len(syllable["noteIndices"]), 2)
            if len(syllable["noteIndices"]) == 2:
                first, second = syllable["noteIndices"]
                self.assertLessEqual(
                    notes[second]["start"] - notes[first]["end"], 0.2 + 1e-9
                )
        self.assertEqual(validate_chart_dict(as_chart(lines, notes, 2.0, result.alignment)), [])

    def test_repeated_and_fast_notes_are_distinguished(self) -> None:
        notes = [make_note(i * 0.1, i * 0.1 + 0.08, 60, 0.75) for i in range(4)]
        lines = [{"start": 0.0, "end": 0.5, "text": "La la la la"}]
        result = align_lyrics(lines, notes, duration=0.5)
        syllables = result.alignment["lines"][0]["syllables"]
        self.assertEqual([s["noteIndices"] for s in syllables], [[0], [1], [2], [3]])
        self.assertTrue(all(not s["melisma"] for s in syllables))
        self.assertEqual(validate_chart_dict(as_chart(lines, notes, 0.5, result.alignment)), [])

    def test_short_note_shared_by_consecutive_syllables(self) -> None:
        notes = [make_note(0.0, 0.2, 60, 0.8)]
        lines = [{"start": 0.0, "end": 0.4, "text": "La la"}]
        result = align_lyrics(
            lines,
            notes,
            duration=0.4,
            options=AlignmentOptions(short_note_share_seconds=0.25),
        )
        syllables = result.alignment["lines"][0]["syllables"]
        self.assertEqual([s["noteIndices"] for s in syllables], [[0], [0]])
        self.assertLess(syllables[0]["end"], syllables[1]["end"])
        self.assertLessEqual(syllables[1]["start"] - syllables[0]["end"], 0.02 + 1e-9)
        self.assertTrue(all(s["confidence"] < 0.8 for s in syllables))
        self.assertEqual(result.diagnostics["lines"][0]["sharedNoteGroups"], 1)
        self.assertEqual(validate_chart_dict(as_chart(lines, notes, 0.4, result.alignment)), [])

    def test_long_note_is_not_shared_and_missing_syllable_keeps_text(self) -> None:
        notes = [make_note(0.0, 0.8, 60, 0.9)]
        lines = [{"start": 0.0, "end": 1.0, "text": "La la"}]
        result = align_lyrics(
            lines,
            notes,
            duration=1.0,
            options=AlignmentOptions(short_note_share_seconds=0.2),
        )
        syllables = result.alignment["lines"][0]["syllables"]
        self.assertEqual([s["text"] for s in syllables], ["La", "la"])
        self.assertEqual(sum(1 for s in syllables if s["noteIndices"]), 1)
        self.assertEqual(sum(1 for s in syllables if not s["noteIndices"]), 1)
        self.assertTrue(any(not s["noteIndices"] for s in syllables))
        self.assertEqual(validate_chart_dict(as_chart(lines, notes, 1.0, result.alignment)), [])

    def test_line_without_notes_is_signalled_and_keeps_syllables(self) -> None:
        lines = [
            {"start": 0.0, "end": 1.0, "text": "Sans note"},
            {"start": 1.0, "end": 2.0, "text": "Avec note"},
        ]
        notes = [make_note(1.0, 2.0, 62, confidence=None)]
        result = align_lyrics(lines, notes, duration=2.0)
        first, second = result.alignment["lines"]
        self.assertEqual([s["text"] for s in first["syllables"]], ["Sans", "note"])
        self.assertTrue(all(s["noteIndices"] == [] for s in first["syllables"]))
        self.assertTrue(all(s["confidence"] == 0.0 for s in first["syllables"]))
        self.assertEqual([s["text"] for s in second["syllables"]], ["A", "vec", "note"])
        self.assertEqual(
            sum(1 for syllable in second["syllables"] if syllable["noteIndices"]), 1
        )
        self.assertTrue(
            any("aucune note fiable" in warning for warning in result.diagnostics["warnings"])
        )
        self.assertEqual(validate_chart_dict(as_chart(lines, notes, 2.0, result.alignment)), [])

    def test_low_confidence_notes_are_ignored_and_confidence_range(self) -> None:
        notes = [
            make_note(0.0, 0.5, 60, 0.01),
            make_note(0.5, 1.0, 62, 1.0),
        ]
        lines = [{"start": 0.0, "end": 1.0, "text": "La"}]
        result = align_lyrics(
            lines,
            notes,
            duration=1.0,
            options=AlignmentOptions(min_note_confidence=0.1),
        )
        syllable = result.alignment["lines"][0]["syllables"][0]
        self.assertEqual(syllable["noteIndices"], [1])
        self.assertGreaterEqual(syllable["confidence"], 0.0)
        self.assertLessEqual(syllable["confidence"], 1.0)
        self.assertEqual(validate_chart_dict(as_chart(lines, notes, 1.0, result.alignment)), [])


class EmptyAndDiagnosticsTests(unittest.TestCase):
    def test_empty_inputs_and_zero_duration_do_not_crash(self) -> None:
        empty = align_lyrics([], [], duration=1.0)
        self.assertEqual(empty.alignment["lines"], [])
        self.assertEqual(validate_chart_dict(as_chart([], [], 1.0, empty.alignment)), [])

        no_notes = align_lyrics(
            [{"start": 0.0, "end": 1.0, "text": "Oh là"}],
            [],
            duration=1.0,
            options=AlignmentOptions(line_tolerance_seconds=0.0),
        )
        self.assertEqual(len(no_notes.alignment["lines"][0]["syllables"]), 2)
        self.assertTrue(
            all(s["noteIndices"] == [] for s in no_notes.alignment["lines"][0]["syllables"])
        )

        no_lyrics = align_lyrics([], [make_note(0.0, 0.5)], duration=1.0)
        self.assertEqual(no_lyrics.alignment["lines"], [])
        self.assertEqual(no_lyrics.diagnostics["noteIndicesUnassigned"], [0])

        zero = align_lyrics(
            [{"start": 0.0, "text": "Oh"}],
            [make_note(0.0, 0.5)],
            duration=0.0,
        )
        self.assertEqual(zero.alignment["lines"], [])
        self.assertTrue(any("Durée nulle" in warning for warning in zero.diagnostics["warnings"]))

    def test_empty_text_and_invalid_options_are_handled(self) -> None:
        result = align_lyrics(
            [{"start": 0.0, "text": "   "}, {"start": 0.0, "text": "La"}],
            [make_note(0.0, 0.5)],
            duration=1.0,
        )
        self.assertTrue(any("texte vide" in warning for warning in result.diagnostics["warnings"]))
        self.assertEqual(len(result.alignment["lines"]), 1)
        with self.assertRaisesRegex(ValueError, "tolérance"):
            align_lyrics([], [], duration=1.0, options=AlignmentOptions(line_tolerance_seconds=-1))
        with self.assertRaisesRegex(ValueError, "confiance"):
            align_lyrics([], [], duration=1.0, options=AlignmentOptions(min_note_confidence=2))

    def test_diagnostics_summary_and_markdown_report(self) -> None:
        notes = [make_note(0.0, 0.5, 60), make_note(0.5, 1.0, 62), make_note(1.0, 1.5, 64)]
        lines = [{"start": 0.0, "end": 1.5, "text": "La lu ne"}]
        result = align_lyrics(lines, notes, duration=1.5)
        summary = summarize_alignment(result.alignment)
        self.assertEqual(summary["lineCount"], 1)
        self.assertEqual(summary["syllableCount"], 3)
        self.assertEqual(summary["alignedSyllableCount"], 3)
        self.assertEqual(summary["melismaCount"], 0)
        self.assertEqual(summary["lines"][0]["noteIndices"], [0, 1, 2])
        markdown = render_alignment_markdown(result.alignment, result.diagnostics)
        self.assertIn("## Alignement syllabique", markdown)
        self.assertIn("| 0 | 0 | La lu ne |", markdown)
        self.assertIn("deterministic-dp-v1", markdown)
        self.assertIn("syllabes", markdown)
        empty_markdown = render_alignment_markdown(None)
        self.assertIn("Aucun alignement", empty_markdown)


if __name__ == "__main__":
    unittest.main()
