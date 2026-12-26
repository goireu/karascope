from __future__ import annotations

import copy
import json
import unittest
from pathlib import Path

from support import TOOLS_DIR

from karascope_chart.chart import build_chart, validate_chart_dict

FIXTURE = TOOLS_DIR / "tests" / "fixtures" / "alignment-valid.json"


def valid_chart() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


class AlignmentModelTests(unittest.TestCase):
    def test_shared_valid_fixture_is_accepted_and_deterministic(self) -> None:
        chart = valid_chart()
        self.assertEqual(validate_chart_dict(chart), [])
        self.assertEqual(validate_chart_dict(valid_chart()), [])
        line = chart["alignment"]["lines"][1]
        self.assertTrue(line["syllables"][1]["melisma"])
        self.assertEqual(line["syllables"][1]["noteIndices"], [5, 6])

    def test_chart_without_alignment_stays_valid_and_unchanged(self) -> None:
        minimal = {
            "schemaVersion": 1,
            "id": "sans-alignement",
            "title": "Sans alignement",
            "duration": 1.0,
            "notes": [{"start": 0.0, "end": 1.0, "midi": 60}],
        }
        before = copy.deepcopy(minimal)
        self.assertEqual(validate_chart_dict(minimal), [])
        self.assertEqual(minimal, before)
        self.assertNotIn("alignment", minimal)

    def test_build_chart_serializes_alignment_and_notes_confidence(self) -> None:
        source = valid_chart()
        chart = build_chart(
            audio_path=Path("fixture.wav"),
            duration=source["duration"],
            notes=source["notes"],
            title=source["title"],
            song_id=source["id"],
            lyrics=source["lyrics"],
            alignment=source["alignment"],
        )
        self.assertEqual(validate_chart_dict(chart), [])
        self.assertEqual(chart["alignment"], source["alignment"])

    def test_invalid_alignment_cases_are_rejected_with_clear_paths(self) -> None:
        cases = []
        chart = valid_chart()
        chart["alignment"]["lines"][0]["syllables"][0]["end"] = 0.0
        cases.append((chart, "alignment.lines[0].syllables[0].end", "strictement postérieure"))

        chart = valid_chart()
        chart["alignment"]["lines"][0]["syllables"][0]["noteIndices"] = [99]
        cases.append((chart, "alignment.lines[0].syllables[0].noteIndices[0]", "n'existe pas"))

        chart = valid_chart()
        chart["alignment"]["lines"][0]["syllables"][0]["noteIndices"] = [0, 0]
        cases.append((chart, "alignment.lines[0].syllables[0].noteIndices[1]", "uniques"))

        chart = valid_chart()
        chart["alignment"]["lines"][0]["syllables"][0]["noteIndices"] = [0, 2]
        chart["alignment"]["lines"][0]["syllables"][0]["melisma"] = True
        cases.append((chart, "alignment.lines[0].syllables[0].noteIndices[1]", "consécutives"))

        chart = valid_chart()
        chart["alignment"]["lines"][0]["syllables"][0]["melisma"] = True
        cases.append((chart, "alignment.lines[0].syllables[0].melisma", "mélisme incohérent"))

        chart = valid_chart()
        del chart["alignment"]["lines"][0]["syllables"][0]["confidence"]
        cases.append((chart, "alignment.lines[0].syllables[0].confidence", "compris entre 0 et 1"))

        chart = valid_chart()
        del chart["alignment"]["lines"][0]["syllables"][0]["melisma"]
        cases.append((chart, "alignment.lines[0].syllables[0].melisma", "booléen"))

        chart = valid_chart()
        del chart["alignment"]["lines"][0]["syllables"][0]["noteIndices"]
        cases.append((chart, "alignment.lines[0].syllables[0].noteIndices", "tableau d'index"))

        chart = valid_chart()
        chart["alignment"]["lines"][0]["syllables"][1]["start"] = 0.2
        chart["alignment"]["lines"][0]["syllables"][1]["end"] = 0.9
        cases.append((chart, "alignment.lines[0].syllables[1].start", "chevauchement"))

        chart = valid_chart()
        chart["alignment"]["lines"][0]["lyricIndex"] = 5
        cases.append((chart, "alignment.lines[0].lyricIndex", "n'existe pas"))

        chart = valid_chart()
        chart["alignment"]["lines"][0]["text"] = "Autre texte"
        cases.append((chart, "alignment.lines[0].text", "ne correspond pas"))

        chart = valid_chart()
        chart["alignment"]["lines"][0]["syllables"][0]["textEnd"] = 1
        cases.append((chart, "alignment.lines[0].syllables[0].text", "bornes"))

        chart = valid_chart()
        chart["alignment"]["version"] = 2
        cases.append((chart, "alignment.version", "version d'alignement"))

        chart = valid_chart()
        chart["alignment"]["inconnu"] = True
        cases.append((chart, "alignment", "clé inconnue"))

        chart = valid_chart()
        line = chart["alignment"]["lines"][1]
        # La note 5 fait déjà partie d'un mélisme : la partager avec une autre syllabe est interdit.
        line["syllables"].append(
            {
                "text": "é",
                "start": 3.5,
                "end": 3.9,
                "noteIndices": [5],
                "melisma": False,
                "confidence": 0.5,
            }
        )
        line["text"] = "Oh, l'é"
        cases.append((chart, "alignment.lines[1].syllables[2].noteIndices", "déjà référencée"))

        for broken, expected_path, expected_message in cases:
            with self.subTest(path=expected_path, message=expected_message):
                errors = validate_chart_dict(broken)
                self.assertTrue(
                    any(expected_path in error and expected_message in error for error in errors),
                    f"attendu {expected_path!r} + {expected_message!r}, obtenu {errors!r}",
                )

    def test_short_note_can_be_shared_only_by_consecutive_single_note_syllables(self) -> None:
        chart = {
            "schemaVersion": 1,
            "id": "note-courte-partagee",
            "title": "Note courte partagée",
            "duration": 2.0,
            "lyrics": [{"start": 1.0, "end": 2.0, "text": "La la"}],
            "notes": [{"start": 1.0, "end": 2.0, "midi": 60}],
            "alignment": {
                "version": 1,
                "engine": "deterministic-dp-v1",
                "lines": [
                    {
                        "lyricIndex": 0,
                        "text": "La la",
                        "start": 1.0,
                        "end": 2.0,
                        "syllables": [
                            {
                                "text": "La",
                                "start": 1.0,
                                "end": 1.5,
                                "noteIndices": [0],
                                "melisma": False,
                                "confidence": 0.6,
                                "textStart": 0,
                                "textEnd": 2,
                            },
                            {
                                "text": "la",
                                "start": 1.5,
                                "end": 2.0,
                                "noteIndices": [0],
                                "melisma": False,
                                "confidence": 0.6,
                                "textStart": 3,
                                "textEnd": 5,
                            },
                        ],
                    }
                ],
            },
        }
        self.assertEqual(validate_chart_dict(chart), [])
        broken = copy.deepcopy(chart)
        broken["alignment"]["lines"][0]["syllables"][0]["textStart"] = 1
        broken["alignment"]["lines"][0]["syllables"][0]["textEnd"] = 3
        errors = validate_chart_dict(broken)
        self.assertTrue(any("bornes" in error for error in errors), errors)

    def test_schema_version_remains_one_and_alignment_version_is_separate(self) -> None:
        chart = valid_chart()
        chart["schemaVersion"] = 2
        errors = validate_chart_dict(chart)
        self.assertTrue(any("schemaVersion" in error and "non prise en charge" in error for error in errors))
        self.assertTrue(any("alignment" in error for error in validate_chart_dict({**valid_chart(), "alignment": {**valid_chart()["alignment"], "version": 2}})))


if __name__ == "__main__":
    unittest.main()
