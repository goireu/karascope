"""Lecture et filtrage unifiés des paroles LRC/SRT pour la CLI (#75, #78)."""

from __future__ import annotations

import html
import re
import unicodedata
from pathlib import Path
from typing import Any

from .errors import ChartToolError
from .lrc import parse_lrc_text

STYLE_TAG_RE = re.compile(r"<[^>]*>")
ASS_TAG_RE = re.compile(r"\{[^}]*\}")
TIMESTAMP_LINE_RE = re.compile(
    r"^\s*(?P<h1>\d{1,3}):(?P<m1>[0-5]\d):(?P<s1>[0-5]\d)(?:[,.] (?P<ms1>\d{1,3}))?",
    re.VERBOSE,
)
SRT_TIME_RE = re.compile(
    r"(?P<h1>\d{1,3}):(?P<m1>[0-5]\d):(?P<s1>[0-5]\d)[,.](?P<ms1>\d{1,3})\s*-->\s*"
    r"(?P<h2>\d{1,3}):(?P<m2>[0-5]\d):(?P<s2>[0-5]\d)[,.](?P<ms2>\d{1,3})"
)


def clean_lyrics_text(text: str) -> str:
    """Filtre texte + ponctuation (mêmes principes que l'import web).

    Décode les entités HTML, retire les balises de style HTML/ASS et les
    symboles/emojis, conserve lettres Unicode, marques combinantes, chiffres et
    ponctuation, puis réduit les espaces. Une ligne devenue vide est retournée
    comme chaîne vide.
    """

    if not isinstance(text, str):
        return ""
    cleaned = html.unescape(text)
    cleaned = STYLE_TAG_RE.sub("", cleaned)
    cleaned = ASS_TAG_RE.sub("", cleaned)
    kept: list[str] = []
    for char in cleaned:
        category = unicodedata.category(char)
        if category.startswith(("L", "M", "N")):
            kept.append(char)
        elif category.startswith("P"):
            kept.append(char)
        elif char in (" ", "\t", "\n", "\r"):
            kept.append(" ")
        # Les symboles (emoji, monnaie, mathématiques), contrôles et formats
        # sont retirés comme dans src/song/lyricsFilter.ts.
    return " ".join("".join(kept).split())


def _parse_time_parts(hours: str, minutes: str, seconds: str, fraction: str) -> float:
    milliseconds = int((fraction + "000")[:3]) if fraction else 0
    return int(hours) * 3600.0 + int(minutes) * 60.0 + int(seconds) + milliseconds / 1000.0


def parse_srt_text(text: str) -> list[dict[str, Any]]:
    """Analyse un SRT (numéros optionnels, balises, BOM/CRLF) en lignes filtrées."""

    source = text.replace("\ufeff", "")
    raw_lines = source.splitlines()
    if not any(raw_line.strip() for raw_line in raw_lines):
        raise ChartToolError("Le fichier SRT est vide.")
    lines: list[dict[str, Any]] = []
    order = 0
    index = 0
    line_count = len(raw_lines)
    while index < line_count:
        while index < line_count and not raw_lines[index].strip():
            index += 1
        if index >= line_count:
            break
        block_start = index
        if raw_lines[index].strip().isdigit():
            index += 1
            while index < line_count and not raw_lines[index].strip():
                index += 1
        if index >= line_count:
            raise ChartToolError(
                f"Ligne {block_start + 1} : horodatage invalide (attendu HH:MM:SS,mmm ou HH:MM:SS.mmm)."
            )
        timing_line = raw_lines[index].strip()
        match = SRT_TIME_RE.match(timing_line)
        if not match:
            raise ChartToolError(
                f"Ligne {index + 1} : horodatage invalide (attendu HH:MM:SS,mmm ou HH:MM:SS.mmm) — extrait : « {timing_line} »."
            )
        start = _parse_time_parts(
            match.group("h1"), match.group("m1"), match.group("s1"), match.group("ms1")
        )
        end = _parse_time_parts(
            match.group("h2"), match.group("m2"), match.group("s2"), match.group("ms2")
        )
        if end <= start:
            raise ChartToolError(
                f"Ligne {index + 1} : la fin du cue doit être strictement postérieure au début."
            )
        index += 1
        text_parts: list[str] = []
        while index < line_count:
            current = raw_lines[index]
            if not current.strip():
                break
            # Tolère l'absence de ligne vide entre deux cues (index + horodatage).
            if (
                current.strip().isdigit()
                and index + 1 < line_count
                and SRT_TIME_RE.match(raw_lines[index + 1].strip())
            ):
                break
            text_parts.append(current.strip())
            index += 1
        raw_text = " ".join(text_parts)
        cleaned = clean_lyrics_text(raw_text)
        if cleaned:
            lines.append(
                {
                    "start": round(start, 6),
                    "end": round(end, 6),
                    "text": cleaned,
                    "_order": order,
                }
            )
            order += 1
    if not lines:
        raise ChartToolError("Le fichier SRT ne contient aucun cue exploitable.")
    lines.sort(key=lambda item: (item["start"], item["_order"]))
    for item in lines:
        item.pop("_order", None)
    return lines


def parse_srt_file(path: Path) -> list[dict[str, Any]]:
    try:
        text = path.read_text(encoding="utf-8-sig")
    except OSError as exc:
        raise ChartToolError(f"Lecture du fichier SRT impossible : {path} ({exc}).") from exc
    try:
        return parse_srt_text(text)
    except ChartToolError as exc:
        raise ChartToolError(f"Fichier SRT {path} : {exc.message}") from exc


def parse_lyrics_file(path: Path) -> tuple[list[dict[str, Any]], str]:
    """Analyse un fichier LRC ou SRT (détection extension/contenu) et filtre le texte."""

    if not path.is_file():
        raise ChartToolError(f"Fichier de paroles (LRC/SRT) introuvable : {path}")
    try:
        raw = path.read_text(encoding="utf-8-sig")
    except OSError as exc:
        raise ChartToolError(f"Lecture du fichier de paroles impossible : {path} ({exc}).") from exc
    is_srt = path.suffix.lower() == ".srt" or "-->" in raw
    if is_srt:
        return parse_srt_file(path), "srt"
    try:
        parsed = parse_lrc_text(raw)
    except ChartToolError as exc:
        raise ChartToolError(f"Fichier LRC {path} : {exc.message}") from exc
    filtered: list[dict[str, Any]] = []
    for line in parsed:
        text = clean_lyrics_text(str(line.get("text", "")))
        if not text:
            continue
        start = line.get("start")
        filtered.append({"start": start, "text": text})
    return filtered, "lrc"
