"""Construction, validation miroir et export de chart.json (schéma 1 de l'application)."""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

from .errors import ChartValidationError

MAX_ID = 120
MAX_TITLE = 200
MAX_ARTIST = 200
MAX_CREDITS = 2000


def slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug[:MAX_ID] or "extraction"


def _is_finite_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _validate_text(value: Any, path: str, max_length: int, errors: list[str]) -> None:
    if not isinstance(value, str):
        errors.append(f"{path} : doit être un texte.")
        return
    stripped = value.strip()
    if not stripped:
        errors.append(f"{path} : ne doit pas être vide.")
    if len(stripped) > max_length:
        errors.append(f"{path} : ne doit pas dépasser {max_length} caractères.")


def _validate_lyrics(lyrics: Any, duration: float, errors: list[str]) -> None:
    if not isinstance(lyrics, list):
        errors.append("lyrics : doit être un tableau de lignes de paroles.")
        return
    previous_start: float | None = None
    for index, line in enumerate(lyrics):
        base = f"lyrics[{index}]"
        if not isinstance(line, dict):
            errors.append(f"{base} : objet ligne de paroles invalide.")
            continue
        allowed = {"start", "end", "text", "words"}
        unknown = sorted(set(line) - allowed)
        if unknown:
            errors.append(f"{base} : clé inconnue : « {', '.join(unknown)} ».")
        start = line.get("start")
        if not _is_finite_number(start) or float(start) < 0:
            errors.append(f"{base}.start : doit être supérieur ou égal à 0 seconde.")
            continue
        start_value = float(start)
        if start_value > duration:
            errors.append(f"{base}.start : la ligne commence après la fin de la chanson.")
        if previous_start is not None and start_value < previous_start:
            errors.append(f"{base}.start : les lignes de paroles doivent être triées par temps de début croissant.")
        previous_start = start_value
        end = line.get("end")
        if end is not None:
            if not _is_finite_number(end) or float(end) <= start_value:
                errors.append(f"{base}.end : la fin doit être strictement postérieure au début.")
            elif float(end) > duration:
                errors.append(f"{base}.end : la ligne se termine après la fin de la chanson.")
        _validate_text(line.get("text"), f"{base}.text", 500, errors)
        words = line.get("words")
        if words is not None:
            if not isinstance(words, list):
                errors.append(f"{base}.words : doit être un tableau de mots.")
            else:
                previous_word_start: float | None = None
                for word_index, word in enumerate(words):
                    word_path = f"{base}.words[{word_index}]"
                    if not isinstance(word, dict):
                        errors.append(f"{word_path} : objet mot invalide.")
                        continue
                    word_start = word.get("start")
                    if not _is_finite_number(word_start) or float(word_start) < 0:
                        errors.append(f"{word_path}.start : doit être supérieur ou égal à 0 seconde.")
                    else:
                        w_start = float(word_start)
                        if previous_word_start is not None and w_start < previous_word_start:
                            errors.append(
                                f"{word_path}.start : les mots doivent être triés par heure de début croissante."
                            )
                        if w_start < start_value:
                            errors.append(f"{word_path}.start : le mot commence avant le début de sa ligne.")
                        previous_word_start = w_start
                    word_end = word.get("end")
                    if word_end is not None:
                        if not _is_finite_number(word_end) or (
                            _is_finite_number(word_start) and float(word_end) <= float(word_start)
                        ):
                            errors.append(f"{word_path}.end : la fin doit être strictement postérieure au début.")
                    _validate_text(word.get("text"), f"{word_path}.text", 200, errors)


def validate_chart_dict(chart: Any) -> list[str]:
    """Miroir Python du validateur applicatif (src/song/validation.ts) pour le schéma 1."""

    if not isinstance(chart, dict):
        return ["chart : la partition doit être un objet JSON."]
    errors: list[str] = []
    allowed_keys = {
        "schemaVersion",
        "id",
        "title",
        "artist",
        "duration",
        "credits",
        "lyrics",
        "notes",
        "pitchCurve",
    }
    unknown = sorted(set(chart) - allowed_keys)
    if unknown:
        errors.append(f"chart : clé inconnue : « {', '.join(unknown)} ».")
    if chart.get("schemaVersion") != 1:
        errors.append(
            f"schemaVersion : version de schéma non prise en charge (reçu : {chart.get('schemaVersion')!r} ; attendu : 1)."
        )
    _validate_text(chart.get("id"), "id", MAX_ID, errors)
    _validate_text(chart.get("title"), "title", MAX_TITLE, errors)
    if "artist" in chart:
        _validate_text(chart.get("artist"), "artist", MAX_ARTIST, errors)
    if "credits" in chart:
        _validate_text(chart.get("credits"), "credits", MAX_CREDITS, errors)
    duration = chart.get("duration")
    if not _is_finite_number(duration) or float(duration) <= 0:
        errors.append("duration : doit être strictement supérieure à 0 seconde.")
        duration_value = 0.0
    else:
        duration_value = float(duration)

    notes = chart.get("notes")
    if not isinstance(notes, list):
        errors.append("notes : doit être un tableau de notes.")
    else:
        previous_start: float | None = None
        for index, note in enumerate(notes):
            base = f"notes[{index}]"
            if not isinstance(note, dict):
                errors.append(f"{base} : objet note invalide.")
                continue
            unknown_note = sorted(set(note) - {"start", "end", "midi", "confidence"})
            if unknown_note:
                errors.append(f"{base} : clé inconnue : « {', '.join(unknown_note)} ».")
            if "confidence" in note:
                confidence = note.get("confidence")
                if not _is_finite_number(confidence) or not (0.0 <= float(confidence) <= 1.0):
                    errors.append(f"{base}.confidence : doit être compris entre 0 et 1.")
            start = note.get("start")
            end = note.get("end")
            midi = note.get("midi")
            if not _is_finite_number(start) or float(start) < 0:
                errors.append(f"{base}.start : doit être supérieur ou égal à 0 seconde.")
                continue
            start_value = float(start)
            if previous_start is not None and start_value < previous_start:
                errors.append(f"{base}.start : les notes cibles doivent être triées par temps de début croissant.")
            previous_start = start_value
            if not _is_finite_number(end) or float(end) <= start_value:
                errors.append(f"{base}.end : la fin doit être strictement postérieure au début.")
            elif float(end) > duration_value:
                errors.append(
                    f"{base}.end : la note se termine après la durée de la chanson ({duration_value} s)."
                )
            if not _is_int(midi) or not (0 <= midi <= 127):
                errors.append(f"{base}.midi : doit être un entier MIDI compris entre 0 et 127.")

    if "lyrics" in chart:
        _validate_lyrics(chart.get("lyrics"), duration_value, errors)

    if "pitchCurve" in chart:
        curve = chart.get("pitchCurve")
        if not isinstance(curve, list):
            errors.append("pitchCurve : doit être un tableau de points F0.")
        else:
            previous_t: float | None = None
            for index, point in enumerate(curve):
                base = f"pitchCurve[{index}]"
                if not isinstance(point, dict):
                    errors.append(f"{base} : objet point F0 invalide.")
                    continue
                unknown_point = sorted(set(point) - {"t", "hz", "confidence"})
                if unknown_point:
                    errors.append(f"{base} : clé inconnue : « {', '.join(unknown_point)} ».")
                t_value = point.get("t")
                hz_value = point.get("hz")
                if not _is_finite_number(t_value) or float(t_value) < 0:
                    errors.append(f"{base}.t : doit être supérieur ou égal à 0 seconde.")
                else:
                    t_float = float(t_value)
                    if t_float > duration_value:
                        errors.append(f"{base}.t : le point F0 se situe après la fin de la chanson.")
                    if previous_t is not None and t_float < previous_t:
                        errors.append(f"{base}.t : les points F0 doivent être triés par temps croissant.")
                    previous_t = t_float
                if not _is_finite_number(hz_value) or float(hz_value) <= 0:
                    errors.append(f"{base}.hz : doit être strictement positif.")
                if "confidence" in point:
                    confidence = point.get("confidence")
                    if not _is_finite_number(confidence) or not (0.0 <= float(confidence) <= 1.0):
                        errors.append(f"{base}.confidence : doit être compris entre 0 et 1.")
    return errors


def assert_valid_chart(chart: dict[str, Any]) -> None:
    errors = validate_chart_dict(chart)
    if errors:
        raise ChartValidationError("Partition invalide :\n" + "\n".join(f"- {message}" for message in errors))


def build_chart(
    *,
    audio_path: Path,
    duration: float,
    notes: list[dict[str, Any]],
    title: str | None = None,
    artist: str | None = None,
    credits: str | None = None,
    song_id: str | None = None,
    lyrics: list[dict[str, Any]] | None = None,
    pitch_curve: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    chart: dict[str, Any] = {
        "schemaVersion": 1,
        "id": song_id.strip() if song_id else slugify(audio_path.stem),
        "title": (title.strip() if title else audio_path.stem.replace("_", " ").replace("-", " ").strip())
        or "Extraction",
        "duration": round(float(duration), 6),
        "notes": [
            {
                "start": round(float(note["start"]), 6),
                "end": round(float(note["end"]), 6),
                "midi": int(note["midi"]),
                **(
                    {"confidence": round(float(note["confidence"]), 4)}
                    if note.get("confidence") is not None
                    else {}
                ),
            }
            for note in notes
        ],
    }
    if artist:
        chart["artist"] = artist.strip()
    if credits:
        chart["credits"] = credits.strip()
    if lyrics:
        chart["lyrics"] = lyrics
    if pitch_curve:
        chart["pitchCurve"] = pitch_curve
    # Nettoyer les clés optionnelles vides.
    if "title" in chart and len(chart["title"]) > MAX_TITLE:
        chart["title"] = chart["title"][:MAX_TITLE].rstrip()
    assert_valid_chart(chart)
    return chart


def write_chart_json(path: Path, chart: dict[str, Any]) -> None:
    assert_valid_chart(chart)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(
        json.dumps(chart, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    temp.replace(path)
