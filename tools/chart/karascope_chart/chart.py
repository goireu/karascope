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
SYLLABLE_OVERLAP_TOLERANCE_SECONDS = 0.02
NOTE_OVERLAP_TOLERANCE_SECONDS = 0.02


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


def _validate_alignment(
    alignment: Any,
    *,
    duration: float,
    notes: Any,
    lyrics: Any,
    errors: list[str],
) -> None:
    if not isinstance(alignment, dict):
        errors.append("alignment : doit être un objet d'alignement.")
        return
    unknown = sorted(set(alignment) - {"version", "engine", "backend", "fallback", "fallbackReason", "lines"})
    if unknown:
        errors.append(f"alignment : clé inconnue : « {', '.join(unknown)} ».")
    version = alignment.get("version")
    if not _is_int(version) or version != 1:
        errors.append(
            f"alignment.version : version d'alignement non prise en charge (reçu : {version!r} ; attendu : 1)."
        )
    _validate_text(alignment.get("engine"), "alignment.engine", 100, errors)
    if "backend" in alignment:
        _validate_text(alignment.get("backend"), "alignment.backend", 100, errors)
    if "fallback" in alignment and not isinstance(alignment.get("fallback"), bool):
        errors.append("alignment.fallback : doit être un booléen.")
    if "fallbackReason" in alignment:
        _validate_text(alignment.get("fallbackReason"), "alignment.fallbackReason", 500, errors)
    lines = alignment.get("lines")
    if not isinstance(lines, list):
        errors.append("alignment.lines : doit être un tableau de lignes alignées.")
        return
    notes_list = notes if isinstance(notes, list) else []
    lyrics_list = lyrics if isinstance(lyrics, list) else []
    previous_lyric_index: int | None = None
    note_owners: dict[int, list[tuple[int, int, int]]] = {}
    for line_index, line in enumerate(lines):
        base = f"alignment.lines[{line_index}]"
        if not isinstance(line, dict):
            errors.append(f"{base} : objet ligne alignée invalide.")
            continue
        unknown_line = sorted(set(line) - {"lyricIndex", "text", "start", "end", "syllables"})
        if unknown_line:
            errors.append(f"{base} : clé inconnue : « {', '.join(unknown_line)} ».")
        lyric_index = line.get("lyricIndex")
        lyric_line: dict[str, Any] | None = None
        if not _is_int(lyric_index) or lyric_index < 0:
            errors.append(f"{base}.lyricIndex : doit être un entier supérieur ou égal à 0.")
        elif lyric_index >= len(lyrics_list):
            errors.append(
                f"{base}.lyricIndex : la ligne de paroles référencée n'existe pas (index {lyric_index} sur {len(lyrics_list)})."
            )
        else:
            if previous_lyric_index is not None and lyric_index <= previous_lyric_index:
                errors.append(
                    f"{base}.lyricIndex : les lignes alignées doivent référencer des lignes de paroles croissantes et uniques."
                )
            previous_lyric_index = lyric_index
            candidate = lyrics_list[lyric_index]
            if isinstance(candidate, dict):
                lyric_line = candidate
        _validate_text(line.get("text"), f"{base}.text", 500, errors)
        if lyric_line is not None and isinstance(line.get("text"), str):
            if line["text"].strip() != str(lyric_line.get("text", "")).strip():
                errors.append(f"{base}.text : ne correspond pas au texte de la ligne de paroles référencée.")
        line_start = line.get("start")
        line_start_value: float | None = None
        if not _is_finite_number(line_start) or float(line_start) < 0:
            errors.append(f"{base}.start : doit être supérieur ou égal à 0 seconde.")
        else:
            line_start_value = float(line_start)
            if line_start_value > duration:
                errors.append(f"{base}.start : la ligne alignée commence après la fin de la chanson.")
        line_end = line.get("end")
        line_end_value: float | None = None
        if line_end is not None:
            if not _is_finite_number(line_end) or (
                line_start_value is not None and float(line_end) <= line_start_value
            ):
                errors.append(f"{base}.end : la fin doit être strictement postérieure au début.")
            else:
                line_end_value = float(line_end)
                if line_end_value > duration:
                    errors.append(f"{base}.end : la ligne alignée se termine après la fin de la chanson.")
        syllables = line.get("syllables")
        if not isinstance(syllables, list):
            errors.append(f"{base}.syllables : doit être un tableau de syllabes alignées.")
            continue
        previous_syllable: dict[str, Any] | None = None
        for syllable_index, syllable in enumerate(syllables):
            syllable_path = f"{base}.syllables[{syllable_index}]"
            if not isinstance(syllable, dict):
                errors.append(f"{syllable_path} : objet syllabe alignée invalide.")
                continue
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
            unknown_syllable = sorted(set(syllable) - allowed_syllable)
            if unknown_syllable:
                errors.append(
                    f"{syllable_path} : clé inconnue : « {', '.join(unknown_syllable)} »."
                )
            _validate_text(syllable.get("text"), f"{syllable_path}.text", 200, errors)
            has_text_start = "textStart" in syllable
            has_text_end = "textEnd" in syllable
            if has_text_start != has_text_end:
                errors.append(
                    f"{syllable_path} : textStart et textEnd doivent être fournis ensemble."
                )
            elif has_text_start and has_text_end:
                text_start = syllable.get("textStart")
                text_end = syllable.get("textEnd")
                if (
                    not _is_int(text_start)
                    or not _is_int(text_end)
                    or text_start < 0
                    or text_end <= text_start
                ):
                    errors.append(
                        f"{syllable_path} : les bornes textStart/textEnd doivent être des entiers valides (textStart < textEnd)."
                    )
                elif isinstance(line.get("text"), str):
                    if text_end > len(line["text"]):
                        errors.append(
                            f"{syllable_path}.textEnd : les bornes de texte dépassent la longueur de la ligne."
                        )
                    elif isinstance(syllable.get("text"), str) and line["text"][text_start:text_end] != syllable["text"]:
                        errors.append(
                            f"{syllable_path}.text : le texte de la syllabe ne correspond pas à ses bornes textStart/textEnd."
                        )
            syllable_start = syllable.get("start")
            syllable_start_value: float | None = None
            if not _is_finite_number(syllable_start) or float(syllable_start) < 0:
                errors.append(f"{syllable_path}.start : doit être supérieur ou égal à 0 seconde.")
            else:
                syllable_start_value = float(syllable_start)
                if syllable_start_value > duration:
                    errors.append(f"{syllable_path}.start : la syllabe commence après la fin de la chanson.")
                if line_start_value is not None and syllable_start_value < line_start_value - 1e-6:
                    errors.append(f"{syllable_path}.start : la syllabe commence avant le début de sa ligne alignée.")
                if previous_syllable is not None:
                    prev_start = previous_syllable.get("start")
                    if _is_finite_number(prev_start) and syllable_start_value < float(prev_start) - 1e-9:
                        errors.append(
                            f"{syllable_path}.start : les syllabes doivent être triées par temps de début croissant."
                        )
                    prev_end = previous_syllable.get("end")
                    if _is_finite_number(prev_end) and syllable_start_value < float(prev_end) - SYLLABLE_OVERLAP_TOLERANCE_SECONDS - 1e-9:
                        errors.append(
                            f"{syllable_path}.start : chevauchement de syllabes incompatible avec la syllabe précédente."
                        )
            syllable_end = syllable.get("end")
            syllable_end_value: float | None = None
            if not _is_finite_number(syllable_end) or (
                syllable_start_value is not None and float(syllable_end) <= syllable_start_value
            ):
                errors.append(f"{syllable_path}.end : la fin doit être strictement postérieure au début.")
            else:
                syllable_end_value = float(syllable_end)
                if syllable_end_value > duration:
                    errors.append(f"{syllable_path}.end : la syllabe se termine après la fin de la chanson.")
                if line_end_value is not None and syllable_end_value > line_end_value + 1e-6:
                    errors.append(f"{syllable_path}.end : la syllabe se termine après la fin de sa ligne alignée.")
            if "melisma" not in syllable or not isinstance(syllable.get("melisma"), bool):
                errors.append(f"{syllable_path}.melisma : doit être un booléen.")
            confidence = syllable.get("confidence")
            if not _is_finite_number(confidence) or not (0.0 <= float(confidence) <= 1.0):
                errors.append(f"{syllable_path}.confidence : doit être compris entre 0 et 1.")
            note_indices = syllable.get("noteIndices")
            valid_note_indices: list[int] = []
            if not isinstance(note_indices, list):
                errors.append(f"{syllable_path}.noteIndices : doit être un tableau d'index de notes.")
            else:
                previous_note_index: int | None = None
                for note_position, note_index in enumerate(note_indices):
                    note_path = f"{syllable_path}.noteIndices[{note_position}]"
                    if not _is_int(note_index) or note_index < 0:
                        errors.append(f"{note_path} : doit être un entier supérieur ou égal à 0.")
                        continue
                    if note_index >= len(notes_list):
                        errors.append(
                            f"{note_path} : la note référencée n'existe pas (index {note_index} sur {len(notes_list)} notes)."
                        )
                        continue
                    if previous_note_index is not None:
                        if note_index == previous_note_index:
                            errors.append(
                                f"{note_path} : les index de notes doivent être uniques et strictement croissants."
                            )
                            continue
                        if note_index < previous_note_index:
                            errors.append(
                                f"{note_path} : les index de notes doivent être strictement croissants."
                            )
                            continue
                        if note_index != previous_note_index + 1:
                            errors.append(
                                f"{note_path} : un mélisme doit référencer des notes consécutives."
                            )
                    previous_note_index = note_index
                    valid_note_indices.append(note_index)
                    note = notes_list[note_index]
                    if (
                        isinstance(note, dict)
                        and syllable_start_value is not None
                        and syllable_end_value is not None
                        and _is_finite_number(note.get("start"))
                        and _is_finite_number(note.get("end"))
                    ):
                        note_start = float(note["start"])
                        note_end = float(note["end"])
                        if (
                            syllable_end_value <= note_start - NOTE_OVERLAP_TOLERANCE_SECONDS
                            or syllable_start_value >= note_end + NOTE_OVERLAP_TOLERANCE_SECONDS
                        ):
                            errors.append(
                                f"{syllable_path} : la syllabe ne recouvre pas la note référencée ({note_index})."
                            )
                    note_owners.setdefault(note_index, []).append(
                        (line_index, syllable_index, len(note_indices))
                    )
            if isinstance(syllable.get("melisma"), bool):
                expected_melisma = isinstance(note_indices, list) and len(note_indices) > 1
                if syllable["melisma"] != expected_melisma:
                    errors.append(
                        f"{syllable_path}.melisma : indicateur de mélisme incohérent avec le nombre de notes référencées."
                    )
            previous_syllable = syllable
    for note_index, owners in note_owners.items():
        if len(owners) <= 1:
            continue
        allowed_share = all(owner[2] == 1 for owner in owners) and all(
            owners[i][0] == owners[0][0] and owners[i][1] == owners[i - 1][1] + 1
            for i in range(1, len(owners))
        )
        if not allowed_share:
            last_line, last_syllable, _ = owners[-1]
            errors.append(
                f"alignment.lines[{last_line}].syllables[{last_syllable}].noteIndices : la note {note_index} est déjà référencée par une autre syllabe (chevauchement de notes incompatible)."
            )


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
        "alignment",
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

    if "alignment" in chart:
        _validate_alignment(
            chart.get("alignment"),
            duration=duration_value,
            notes=notes,
            lyrics=chart.get("lyrics"),
            errors=errors,
        )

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
    alignment: dict[str, Any] | None = None,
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
    if alignment:
        chart["alignment"] = alignment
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
