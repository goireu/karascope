from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from support import TOOLS_DIR  # noqa: F401

from karascope_chart.errors import ChartToolError
from karascope_chart.lyrics import (
    clean_lyrics_text,
    parse_lyrics_file,
    parse_srt_text,
)


class LyricsParsingTests(unittest.TestCase):
    def test_srt_parses_cues_filters_and_sorts(self) -> None:
        text = (
            "\ufeff2\r\n"
            "00:00:04.000 --> 00:00:06.000 X1:100\r\n"
            "<i>Deuxième</i> &amp; suite 😀\r\n\r\n"
            "1\r\n"
            "00:00:01,250 --> 00:00:03,500\r\n"
            "Première ligne\r\n"
            "sur deux lignes\r\n"
        )
        lines = parse_srt_text(text)
        self.assertEqual(
            lines,
            [
                {"start": 1.25, "end": 3.5, "text": "Première ligne sur deux lignes"},
                {"start": 4.0, "end": 6.0, "text": "Deuxième & suite"},
            ],
        )

    def test_srt_accepts_missing_blank_between_cues_and_drops_empty_filtered(self) -> None:
        text = (
            "1\n00:00:00,000 --> 00:00:01,000\n🎉\n"
            "2\n00:00:01,000 --> 00:00:02,000\nBonjour\n"
        )
        self.assertEqual(parse_srt_text(text), [{"start": 1.0, "end": 2.0, "text": "Bonjour"}])

    def test_srt_errors_are_clear_in_french(self) -> None:
        with self.assertRaisesRegex(ChartToolError, "vide"):
            parse_srt_text("   \n")
        with self.assertRaisesRegex(ChartToolError, "horodatage invalide"):
            parse_srt_text("1\npas une date\nTexte\n")
        with self.assertRaisesRegex(ChartToolError, "strictement postérieure"):
            parse_srt_text("1\n00:00:02,000 --> 00:00:01,000\nTexte\n")
        with self.assertRaisesRegex(ChartToolError, "aucun cue exploitable"):
            parse_srt_text("1\n00:00:01,000 --> 00:00:02,000\n😀\n")

    def test_parse_lyrics_file_detects_format_and_filters_lrc(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lrc = root / "paroles.lrc"
            lrc.write_text(
                "[00:00.10]<00:00.10>La <00:00.20>la <00:00.30>la 😀\n",
                encoding="utf-8",
            )
            lines, fmt = parse_lyrics_file(lrc)
            self.assertEqual(fmt, "lrc")
            self.assertEqual(lines, [{"start": 0.1, "text": "La la la"}])
            srt = root / "paroles.srt"
            srt.write_text("1\n00:00:01,000 --> 00:00:02,000\nOh <i>là</i>\n", encoding="utf-8")
            lines, fmt = parse_lyrics_file(srt)
            self.assertEqual(fmt, "srt")
            self.assertEqual(lines, [{"start": 1.0, "end": 2.0, "text": "Oh là"}])
            with self.assertRaisesRegex(ChartToolError, "introuvable"):
                parse_lyrics_file(root / "absent.lrc")

    def test_clean_lyrics_keeps_unicode_letters_punctuation_and_numbers(self) -> None:
        self.assertEqual(
            clean_lyrics_text("  Cœur, déjà là ! 123 &amp; <b>çà</b> 😀  "),
            "Cœur, déjà là ! 123 & çà",
        )
        self.assertEqual(clean_lyrics_text("こんにちは، العالم"), "こんにちは، العالم")


if __name__ == "__main__":
    unittest.main()
