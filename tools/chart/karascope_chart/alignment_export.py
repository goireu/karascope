"""Exports d'alignement lisibles et relisibles : JSON dédié et LRC enrichi (#77).

- ``alignment.json`` : enveloppe versionnée ``karascope-alignment`` contenant
  l'objet d'alignement #73 et son résumé par ligne ; relisible par
  :func:`parse_alignment_export`.
- ``lyrics-aligned.lrc`` : LRC enrichi par mots/tags ``<mm:ss.xxx>`` compatible
  avec ``parseLrc`` de l'application (les mots sont horodatés au début de leur
  première syllabe alignée ; le détail syllabique et les mélismes restent dans
  ``chart.json``/``alignment.json``). Les paroles exportées sont filtrées
  (texte + ponctuation uniquement).
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

from .align import summarize_alignment
from .errors import ChartToolError
from .lyrics import clean_lyrics_text

ALIGNMENT_EXPORT_FORMAT = "karascope-alignment"
ALIGNMENT_EXPORT_VERSION = 1

_LRC_TIME_RE = re.compile(r"^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]$")
_WORD_TIME_RE = re.compile(r"^<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>$")


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def build_alignment_export(alignment: dict[str, Any]) -> dict[str, Any]:
    """Construit l'enveloppe JSON déterministe d'export d'alignement."""

    return {
        "format": ALIGNMENT_EXPORT_FORMAT,
        "formatVersion": ALIGNMENT_EXPORT_VERSION,
        "alignment": alignment,
        "summary": summarize_alignment(alignment),
    }


def write_alignment_export(path: Path, alignment: dict[str, Any]) -> None:
    """Écrit ``alignment.json`` (UTF-8, indentation stable, saut de ligne final)."""

    path.parent.mkdir(parents=True, exist_ok=True)
    document = build_alignment_export(alignment)
    payload = json.dumps(document, ensure_ascii=False, indent=2) + "\n"
    temporary = path.with_name(f"{path.name}.tmp")
    temporary.write_text(payload, encoding="utf-8")
    temporary.replace(path)


def _validate_exported_alignment(alignment: Any) -> None:
    """Validation structurelle autonome du sous-ensemble #73 exporté."""

    if not isinstance(alignment, dict):
        raise ChartToolError("Export d'alignement invalide : objet alignment attendu.")
    allowed = {"version", "engine", "backend", "fallback", "fallbackReason", "lines"}
    unknown = sorted(set(alignment) - allowed)
    if unknown:
        raise ChartToolError(f"Export d'alignement invalide : clé inconnue « {', '.join(unknown)} ».")
    if alignment.get("version") != 1:
        raise ChartToolError("Export d'alignement invalide : version 1 attendue.")
    engine = alignment.get("engine")
    if not isinstance(engine, str) or not engine.strip():
        raise ChartToolError("Export d'alignement invalide : moteur absent.")
    if "backend" in alignment and (
        not isinstance(alignment["backend"], str) or not alignment["backend"].strip()
    ):
        raise ChartToolError("Export d'alignement invalide : backend invalide.")
    if "fallback" in alignment and not isinstance(alignment["fallback"], bool):
        raise ChartToolError("Export d'alignement invalide : fallback doit être un booléen.")
    if "fallbackReason" in alignment and (
        not isinstance(alignment["fallbackReason"], str) or not alignment["fallbackReason"].strip()
    ):
        raise ChartToolError("Export d'alignement invalide : fallbackReason invalide.")
    lines = alignment.get("lines")
    if not isinstance(lines, list):
        raise ChartToolError("Export d'alignement invalide : lines doit être un tableau.")
    previous_lyric_index = -1
    for line_index, line in enumerate(lines):
        base = f"alignment.lines[{line_index}]"
        if not isinstance(line, dict):
            raise ChartToolError(f"{base} : objet ligne invalide.")
        if set(line) - {"lyricIndex", "text", "start", "end", "syllables"}:
            raise ChartToolError(f"{base} : clé inconnue.")
        lyric_index = line.get("lyricIndex")
        if not _is_int(lyric_index) or lyric_index < 0 or lyric_index <= previous_lyric_index:
            raise ChartToolError(f"{base}.lyricIndex : index croissant attendu.")
        previous_lyric_index = lyric_index
        if not isinstance(line.get("text"), str) or not line["text"].strip():
            raise ChartToolError(f"{base}.text : texte non vide attendu.")
        start = line.get("start")
        if not _is_number(start) or float(start) < 0:
            raise ChartToolError(f"{base}.start : nombre positif attendu.")
        end = line.get("end")
        if end is not None and (not _is_number(end) or float(end) <= float(start)):
            raise ChartToolError(f"{base}.end : fin strictement postérieure attendue.")
        syllables = line.get("syllables")
        if not isinstance(syllables, list):
            raise ChartToolError(f"{base}.syllables : tableau attendu.")
        previous_syllable: dict[str, Any] | None = None
        for position, syllable in enumerate(syllables):
            spath = f"{base}.syllables[{position}]"
            if not isinstance(syllable, dict):
                raise ChartToolError(f"{spath} : objet syllabe invalide.")
            allowed_syllable = {
                "text",
                "start",
                "end",
                "noteIndices",
                "melisma",
                "confidence",
                "textStart",
                "textEnd",
            }
            if set(syllable) - allowed_syllable:
                raise ChartToolError(f"{spath} : clé inconnue.")
            if not isinstance(syllable.get("text"), str) or not syllable["text"].strip():
                raise ChartToolError(f"{spath}.text : texte non vide attendu.")
            s_start, s_end = syllable.get("start"), syllable.get("end")
            if not _is_number(s_start) or float(s_start) < 0:
                raise ChartToolError(f"{spath}.start : nombre positif attendu.")
            if not _is_number(s_end) or float(s_end) <= float(s_start):
                raise ChartToolError(f"{spath}.end : fin strictement postérieure attendue.")
            if float(s_start) < float(start) - 1e-6:
                raise ChartToolError(f"{spath}.start : début avant la ligne.")
            if end is not None and float(s_end) > float(end) + 1e-6:
                raise ChartToolError(f"{spath}.end : fin après la ligne.")
            if previous_syllable is not None:
                prev_start, prev_end = previous_syllable.get("start"), previous_syllable.get("end")
                if _is_number(prev_start) and float(s_start) < float(prev_start) - 1e-9:
                    raise ChartToolError(f"{spath}.start : syllabes non triées.")
                if _is_number(prev_end) and float(s_start) < float(prev_end) - 0.02 - 1e-9:
                    raise ChartToolError(f"{spath}.start : chevauchement incompatible.")
            note_indices = syllable.get("noteIndices")
            if not isinstance(note_indices, list):
                raise ChartToolError(f"{spath}.noteIndices : tableau attendu.")
            previous_note = None
            for note_position, note_index in enumerate(note_indices):
                if not _is_int(note_index) or note_index < 0:
                    raise ChartToolError(f"{spath}.noteIndices[{note_position}] : entier positif attendu.")
                if previous_note is not None and note_index <= previous_note:
                    raise ChartToolError(f"{spath}.noteIndices : index strictement croissants attendus.")
                previous_note = note_index
            if not isinstance(syllable.get("melisma"), bool):
                raise ChartToolError(f"{spath}.melisma : booléen attendu.")
            if syllable["melisma"] != (len(note_indices) > 1):
                raise ChartToolError(f"{spath}.melisma : incohérent avec noteIndices.")
            confidence = syllable.get("confidence")
            if not _is_number(confidence) or not (0.0 <= float(confidence) <= 1.0):
                raise ChartToolError(f"{spath}.confidence : valeur dans [0, 1] attendue.")
            has_start = "textStart" in syllable
            has_end = "textEnd" in syllable
            if has_start != has_end:
                raise ChartToolError(f"{spath} : textStart et textEnd doivent être fournis ensemble.")
            if has_start:
                ts, te = syllable.get("textStart"), syllable.get("textEnd")
                if not (_is_int(ts) and _is_int(te)) or ts < 0 or te <= ts or te > len(line["text"]):
                    raise ChartToolError(f"{spath} : bornes de texte invalides.")
                if line["text"][ts:te] != syllable["text"]:
                    raise ChartToolError(f"{spath}.text : ne correspond pas aux bornes de texte.")
            previous_syllable = syllable


def parse_alignment_export(text: str) -> dict[str, Any]:
    """Relit et valide un ``alignment.json`` exporté (erreurs françaises claires)."""

    if not isinstance(text, str):
        raise ChartToolError("Export d'alignement invalide : texte JSON attendu.")
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as error:
        raise ChartToolError(
            f"Export d'alignement invalide : JSON mal formé ({error.msg}, ligne {error.lineno})."
        ) from error
    if not isinstance(payload, dict):
        raise ChartToolError("Export d'alignement invalide : objet JSON attendu.")
    if payload.get("format") != ALIGNMENT_EXPORT_FORMAT:
        raise ChartToolError(
            f"Export d'alignement invalide : format « {ALIGNMENT_EXPORT_FORMAT} » attendu."
        )
    if payload.get("formatVersion") != ALIGNMENT_EXPORT_VERSION:
        raise ChartToolError(
            f"Export d'alignement invalide : formatVersion {ALIGNMENT_EXPORT_VERSION} attendue."
        )
    unknown = sorted(set(payload) - {"format", "formatVersion", "alignment", "summary"})
    if unknown:
        raise ChartToolError(f"Export d'alignement invalide : clé inconnue « {', '.join(unknown)} ».")
    if "summary" in payload and not isinstance(payload["summary"], dict):
        raise ChartToolError("Export d'alignement invalide : résumé objet attendu.")
    _validate_exported_alignment(payload.get("alignment"))
    return payload


def read_alignment_export(path: Path) -> dict[str, Any]:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as error:
        raise ChartToolError(f"Lecture de l'export d'alignement impossible : {path} ({error}).") from error
    return parse_alignment_export(text)


def _format_lrc_time(seconds: float) -> str:
    if not _is_number(seconds):
        seconds = 0.0
    total_ms = int(round(max(0.0, float(seconds)) * 1000.0))
    minutes, remainder = divmod(total_ms, 60_000)
    seconds_int, millis = divmod(remainder, 1000)
    return f"{minutes:02d}:{seconds_int:02d}.{millis:03d}"


def _parse_lrc_time(content: str) -> float:
    minutes = int(content[0])
    seconds = int(content[1])
    fraction = content[2] or ""
    value = int(fraction) / (10 ** len(fraction)) if fraction else 0.0
    return minutes * 60.0 + seconds + value


def _word_groups(line_text: str, syllables: list[dict[str, Any]]) -> list[dict[str, Any]] | None:
    """Regroupe les syllabes par mot (séparé par une espace) pour le LRC enrichi."""

    if not syllables:
        return []
    groups: list[dict[str, Any]] = []
    for syllable in syllables:
        if not isinstance(syllable, dict):
            return None
        start_offset = syllable.get("textStart")
        end_offset = syllable.get("textEnd")
        text = syllable.get("text")
        if not (_is_int(start_offset) and _is_int(end_offset) and isinstance(text, str)):
            return None
        if line_text[start_offset:end_offset] != text:
            return None
        start_time = syllable.get("start")
        if not _is_number(start_time):
            return None
        if groups:
            previous = groups[-1]
            gap = line_text[int(previous["textEnd"]) : start_offset]
            if any(char.isspace() for char in gap):
                groups.append(
                    {
                        "textStart": start_offset,
                        "textEnd": end_offset,
                        "start": float(start_time),
                    }
                )
            else:
                previous["textEnd"] = end_offset
        else:
            groups.append(
                {
                    "textStart": start_offset,
                    "textEnd": end_offset,
                    "start": float(start_time),
                }
            )
    for group in groups:
        group["text"] = line_text[int(group["textStart"]) : int(group["textEnd"])]
    return groups


def render_aligned_lrc(
    alignment: dict[str, Any],
    *,
    title: str | None = None,
    artist: str | None = None,
) -> str:
    """Produit un LRC enrichi compatible avec le parseur de l'application."""

    lines: list[str] = []
    if title:
        lines.append(f"[ti:{clean_lyrics_text(title)}]")
    if artist:
        lines.append(f"[ar:{clean_lyrics_text(artist)}]")
    lines.append("[offset:0]")
    for line in alignment.get("lines", []):
        if not isinstance(line, dict):
            continue
        line_text = clean_lyrics_text(str(line.get("text", "")))
        if not line_text:
            continue
        line_start = float(line.get("start", 0.0))
        syllables = line.get("syllables", [])
        groups = _word_groups(str(line.get("text", "")), syllables if isinstance(syllables, list) else [])
        if not groups:
            # Repli sûr : ligne standard horodatée sans balises de mots.
            lines.append(f"[{_format_lrc_time(line_start)}]{line_text}")
            continue
        rendered_words = " ".join(
            f"<{_format_lrc_time(float(group['start']))}>{clean_lyrics_text(str(group['text']))}"
            for group in groups
        )
        lines.append(f"[{_format_lrc_time(line_start)}]{rendered_words}")
    return "\n".join(lines) + "\n"


def write_aligned_lrc(
    path: Path,
    alignment: dict[str, Any],
    *,
    title: str | None = None,
    artist: str | None = None,
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = render_aligned_lrc(alignment, title=title, artist=artist)
    temporary = path.with_name(f"{path.name}.tmp")
    temporary.write_text(payload, encoding="utf-8")
    temporary.replace(path)


def parse_aligned_lrc(text: str) -> list[dict[str, Any]]:
    """Parseur dédié du LRC enrichi exporté (lignes, mots et horodatages)."""

    lines: list[dict[str, Any]] = []
    for raw_line in text.replace("\ufeff", "").splitlines():
        stripped = raw_line.strip()
        if not stripped or stripped.startswith(("#", "//")):
            continue
        match = re.match(r"^\[([^\]]+)\](.*)$", stripped)
        if not match:
            raise ChartToolError(f"LRC aligné invalide : horodatage manquant dans « {stripped} ».")
        content = match.group(1)
        if ":" in content and not content.split(":", 1)[0].isdigit():
            continue  # métadonnée [ti:...], [ar:...], [offset:...]
        time_match = _LRC_TIME_RE.match(f"[{content}]")
        if not time_match:
            raise ChartToolError(f"LRC aligné invalide : horodatage « [{content}] ».")
        line_time = _parse_lrc_time(time_match.groups() or ("0", "0", ""))
        rest = match.group(2)
        words: list[dict[str, Any]] = []
        cursor = 0
        current_start = line_time
        tag_re = re.compile(r"<(.*?)>")
        for tag_match in tag_re.finditer(rest):
            chunk = rest[cursor : tag_match.start()]
            cleaned_chunk = clean_lyrics_text(chunk)
            if cleaned_chunk:
                words.append({"start": round(current_start, 6), "text": cleaned_chunk})
            tag = f"<{tag_match.group(1)}>"
            tag_time = _WORD_TIME_RE.match(tag)
            if not tag_time:
                raise ChartToolError(f"LRC aligné invalide : balise de mot « {tag} ».")
            current_start = _parse_lrc_time(tag_time.groups() or ("0", "0", ""))
            cursor = tag_match.end()
        tail = clean_lyrics_text(rest[cursor:])
        if "<" in rest[cursor:]:
            raise ChartToolError("LRC aligné invalide : balise de mot non fermée.")
        if tail:
            words.append({"start": round(current_start, 6), "text": tail})
        if words:
            full_text = " ".join(word["text"] for word in words)
        else:
            full_text = clean_lyrics_text(rest)
        if not full_text:
            continue
        lines.append(
            {
                "start": round(line_time, 6),
                "text": full_text,
                "words": words,
            }
        )
    lines.sort(key=lambda item: item["start"])
    return lines
