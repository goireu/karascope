from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest

from support import TOOLS_DIR

from karascope_chart.syllabify import (
    SYLLABIFIER_VERSION,
    SUPPORTED_LANGUAGES,
    Syllable,
    syllabify_line,
    syllabify_text,
)


def texts(line: str, language: str = "auto") -> list[str]:
    return [syllable.text for syllable in syllabify_text(line, language=language)]


class SyllabifyFrenchTests(unittest.TestCase):
    def test_typical_french_line_and_offsets(self) -> None:
        syllables = syllabify_text("Au clair de la lune")
        self.assertEqual(
            [(s.text, s.start, s.end) for s in syllables],
            [
                ("Au", 0, 2),
                ("clair", 3, 8),
                ("de", 9, 11),
                ("la", 12, 14),
                ("lune", 15, 19),
            ],
        )

    def test_french_vowel_groups_accents_and_cedilla(self) -> None:
        self.assertEqual(texts("oiseau"), ["oi", "seau"])
        self.assertEqual(texts("cœur"), ["cœur"])
        self.assertEqual(texts("où"), ["où"])
        self.assertEqual(texts("ça va"), ["ça", "va"])
        self.assertEqual(texts("Élise"), ["É", "lise"])
        self.assertEqual(texts("déjà"), ["dé", "jà"])
        self.assertEqual(texts("petite"), ["pe", "tite"])
        self.assertEqual(texts("maison"), ["mai", "son"])
        self.assertEqual(texts("bonjour"), ["bon", "jour"])
        self.assertEqual(texts("lune"), ["lune"])
        self.assertEqual(texts("portes"), ["portes"])
        self.assertEqual(texts("écoles"), ["é", "coles"])
        self.assertEqual(texts("cœur, déjà là !"), ["cœur,", "dé", "jà", "là", "!"])

    def test_french_elisions_and_mute_h(self) -> None:
        self.assertEqual(texts("l'ami"), ["l'a", "mi"])
        self.assertEqual(texts("L'ÉTÉ"), ["L'É", "TÉ"])
        self.assertEqual(texts("d'accord"), ["d'ac", "cord"])
        self.assertEqual(texts("qu'il chante"), ["qu'il", "chante"])
        self.assertEqual(texts("l'on"), ["l'on"])
        self.assertEqual(texts("l'homme"), ["l'homme"])
        self.assertEqual(texts("aujourd'hui"), ["au", "jourd'", "hui"])
        self.assertEqual(texts("rock'n'roll"), ["rock'", "n'", "roll"])
        # Le texte exact conserve l'apostrophe typographique.
        self.assertEqual(texts("l’été"), ["l’é", "té"])

    def test_hyphens_short_words_and_fallback(self) -> None:
        self.assertEqual(texts("chante-t-il"), ["chante-", "t-", "il"])
        self.assertEqual(texts("-a-b"), ["-a-", "b"])
        self.assertEqual(texts("a--"), ["a--"])
        self.assertEqual(texts("a"), ["a"])
        self.assertEqual(texts("xyz"), ["xyz"])
        self.assertEqual(texts("brrr"), ["brrr"])
        self.assertEqual(texts("123 45"), ["123", "45"])
        self.assertEqual(texts("R2D2"), ["R2D2"])
        self.assertEqual(texts("!a!"), ["!a!"])
        self.assertEqual(texts("?! ..."), ["?!", "..."])
        self.assertEqual(texts("—"), ["—"])
        self.assertEqual(texts("AU CLAIR DE LA LUNE"), ["AU", "CLAIR", "DE", "LA", "LUNE"])

    def test_whitespace_never_creates_syllable(self) -> None:
        syllables = syllabify_text("  Bonjour   le   monde  ")
        self.assertEqual([s.text for s in syllables], ["Bon", "jour", "le", "monde"])
        self.assertTrue(all(not any(char.isspace() for char in s.text) for s in syllables))


class SyllabifyMultilingualTests(unittest.TestCase):
    def test_english_functional(self) -> None:
        self.assertEqual(texts("hello world", "en"), ["hel", "lo", "world"])
        self.assertEqual(texts("singing", "en"), ["sin", "ging"])
        self.assertEqual(texts("table", "en"), ["ta", "ble"])
        self.assertEqual(texts("make", "en"), ["make"])
        self.assertEqual(texts("don't", "en"), ["don'", "t"])
        self.assertEqual(texts("123", "en"), ["123"])

    def test_spanish_and_italian_functional(self) -> None:
        self.assertEqual(texts("canción de cuna", "es"), ["can", "ción", "de", "cu", "na"])
        self.assertEqual(texts("corazón", "es"), ["co", "ra", "zón"])
        self.assertEqual(texts("bella ciao", "it"), ["bel", "la", "cia", "o"])
        self.assertEqual(texts("piano", "it"), ["pia", "no"])
        self.assertEqual(texts("più", "it"), ["più"])

    def test_non_latin_scripts_fallback(self) -> None:
        self.assertEqual(texts("こんにちは", "auto"), ["こ", "ん", "に", "ち", "は"])
        self.assertEqual(texts("こんにちは", "ja"), ["こ", "ん", "に", "ち", "は"])
        self.assertEqual(texts("你好，世界", "auto"), ["你", "好，", "世", "界"])
        self.assertEqual(texts("你好，世界", "zh"), ["你", "好，", "世", "界"])
        self.assertEqual(
            texts("مَرْحَبًا", "auto"),
            ["مَ", "رْ", "حَ", "بً", "ا"],
        )
        self.assertEqual(texts("مَرْحَبًا", "ar"), ["مَ", "رْ", "حَ", "بً", "ا"])
        # Écriture non prise en charge : repli sans perte de texte.
        self.assertEqual(texts("привет", "auto"), ["привет"])
        self.assertEqual(texts("привет", "fr"), ["привет"])

    def test_explicit_language_on_foreign_token_falls_back_without_crash(self) -> None:
        self.assertEqual(texts("l'été こんにちは", "fr"), ["l'é", "té", "こ", "ん", "に", "ち", "は"])
        self.assertEqual(texts("hello world", "auto"), ["hel", "lo", "world"])


class SyllabifyInvariantAndErrorTests(unittest.TestCase):
    SAMPLES = [
        "Au clair de la lune, mon ami Pierrot !",
        "L'été où l'on appelle le cœur, déjà là ?",
        "chante-t-il aujourd'hui ? l’homme d’accord",
        "Élise, Ça va ? 123 R2D2 — ...",
        "hello world, don't stop; singing!",
        "canción de cuna: corazón & pià",
        "bella ciao, piano, più",
        "こんにちは、世界！",
        "你好，世界！",
        "مَرْحَبًا يا صديقي!",
        "привет мир",
    ]

    def test_reconstruction_offsets_and_ordering_properties(self) -> None:
        for line in self.SAMPLES:
            with self.subTest(line=line):
                syllables = syllabify_text(line)
                self.assertTrue(syllables)
                previous_end = 0
                for syllable in syllables:
                    self.assertIsInstance(syllable, Syllable)
                    self.assertTrue(syllable.text)
                    self.assertFalse(any(char.isspace() for char in syllable.text))
                    self.assertGreater(syllable.end, syllable.start)
                    self.assertEqual(syllable.text, line[syllable.start : syllable.end])
                    self.assertGreaterEqual(syllable.start, previous_end)
                    previous_end = syllable.end
                self.assertEqual("".join(s.text for s in syllables), "".join(line.split()))
                # Chaque caractère non blanc appartient à exactement une syllabe.
                covered = set()
                for syllable in syllables:
                    covered.update(range(syllable.start, syllable.end))
                expected = {index for index, char in enumerate(line) if not char.isspace()}
                self.assertEqual(covered, expected)
                # Déterminisme strict.
                self.assertEqual(
                    [(s.text, s.start, s.end, s.word_index) for s in syllables],
                    [(s.text, s.start, s.end, s.word_index) for s in syllabify_text(line)],
                )

    def test_serializable_line_matches_dataclasses(self) -> None:
        line = "L'été où l'on chante"
        self.assertEqual(
            syllabify_line(line),
            [syllable.to_dict() for syllable in syllabify_text(line)],
        )
        self.assertIn("wordIndex", syllabify_line(line)[0])

    def test_invalid_inputs_are_rejected_cleanly(self) -> None:
        with self.assertRaisesRegex(ValueError, "nul"):
            syllabify_text(None)  # type: ignore[arg-type]
        with self.assertRaisesRegex(ValueError, "vide"):
            syllabify_text("")
        with self.assertRaisesRegex(ValueError, "vide"):
            syllabify_text("   \t\n")
        with self.assertRaisesRegex(TypeError, "chaîne"):
            syllabify_text(42)  # type: ignore[arg-type]
        with self.assertRaisesRegex(ValueError, "Langue"):
            syllabify_text("bonjour", language="de")
        self.assertIn("auto", SUPPORTED_LANGUAGES)
        self.assertIn("ar", SUPPORTED_LANGUAGES)
        self.assertEqual(SYLLABIFIER_VERSION, "syllabify-v1")

    def test_module_cli_is_usable_and_reports_errors(self) -> None:
        env = dict(os.environ)
        env["PYTHONPATH"] = str(TOOLS_DIR) + os.pathsep + env.get("PYTHONPATH", "")
        result = subprocess.run(
            [
                sys.executable,
                "-m",
                "karascope_chart.syllabify",
                "--language",
                "fr",
                "--json",
                "L'été où l'on chante",
            ],
            capture_output=True,
            text=True,
            env=env,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        payload = json.loads(result.stdout)
        self.assertEqual(payload["language"], "fr")
        self.assertEqual(
            [item["text"] for item in payload["syllables"]],
            ["L'é", "té", "où", "l'on", "chante"],
        )
        textual = subprocess.run(
            [sys.executable, "-m", "karascope_chart.syllabify", "Au clair de la lune"],
            capture_output=True,
            text=True,
            env=env,
            check=False,
        )
        self.assertEqual(textual.returncode, 0, textual.stderr)
        self.assertEqual(textual.stdout.strip(), "Au | clair | de | la | lune")
        invalid = subprocess.run(
            [sys.executable, "-m", "karascope_chart.syllabify", "   "],
            capture_output=True,
            text=True,
            env=env,
            check=False,
        )
        self.assertNotEqual(invalid.returncode, 0)
        self.assertIn("vide", invalid.stderr)

    def test_no_regression_with_filtered_lyrics(self) -> None:
        # Exemples déjà filtrés (texte + ponctuation uniquement), sans emoji ni balise.
        line = "Bonjour le monde, aujourd'hui !"
        syllables = syllabify_line(line)
        self.assertTrue(all(not any(char.isspace() for char in str(item["text"])) for item in syllables))
        self.assertEqual("".join(str(item["text"]) for item in syllables), "".join(line.split()))


if __name__ == "__main__":
    unittest.main()
