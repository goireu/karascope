"""Alignement déterministe syllabes ↔ notes par programme dynamique (stdlib, #75).

Le module prend les lignes de paroles horodatées (LRC/SRT), les découpe avec
:mod:`karascope_chart.syllabify`, puis corrèle les syllabes aux notes cibles
issues de ``tools/chart`` (quantifiées depuis la F0). Aucune reconnaissance
phonétique n'est réalisée : l'ordre des syllabes et celui des notes sont
respectés, les silences (absence de note) ne sont jamais inventés et les
mélismes sont des blocs de notes consécutives.

Algorithme (documenté dans ``docs/lyrics-alignment.md``) :

- pour chaque ligne, on calcule une fenêtre temporelle (fin SRT explicite, sinon
  début de la ligne suivante, sinon durée de la chanson) élargie d'une
  tolérance ``line_tolerance_seconds`` (0,15 s par défaut) ;
- seules les notes qui recouvrent cette fenêtre, dont la confiance atteint
  ``min_note_confidence`` et qui ne sont pas déjà attribuées à une ligne
  précédente, sont candidates ;
- un programme dynamique ordonné (syllabes × notes candidates) choisit pour
  chaque syllabe soit un bloc de notes consécutives (mélisme si > 1), soit
  aucune note ; les notes sans syllabe sont autorisées (coût de saut) ;
- un mélisme ne franchit jamais une coupure de silence supérieure à
  ``max_melisma_gap_seconds`` (0,20 s par défaut) ;
- lorsque plusieurs syllabes se disputent une note très courte
  (``short_note_share_seconds``, 0,25 s par défaut), la note peut être partagée
  par des syllabes consécutives, avec découpage temporel de la note ;
- les scores de confiance combinent la confiance des notes, leur recouvrement
  temporel et une pénalité de partage ; les lignes sans note fiable gardent
  leurs syllabes avec ``noteIndices: []`` et ``confidence: 0``.

Le résultat est strictement déterministe pour une même entrée et respecte le
modèle d'alignement #73 (validable par ``validate_chart_dict``).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, replace
from typing import Any, Iterable

from .syllabify import Syllable, syllabify_text

ENGINE_DETERMINISTIC = "deterministic-dp-v1"
MIN_SLOT_SECONDS = 0.001

# Coûts du programme dynamique (documentés dans le guide).
SKIP_NOTE_COST = 0.60
MELISMA_EXTRA_NOTE_COST = 0.45
EMPTY_SYLLABLE_COST = 1.50
BALANCE_WEIGHT = 0.05
SHARED_NOTE_CONFIDENCE_FACTOR = 0.85


@dataclass(frozen=True)
class AlignmentOptions:
    """Paramètres déterministes de l'aligneur."""

    language: str = "auto"
    line_tolerance_seconds: float = 0.15
    max_melisma_gap_seconds: float = 0.20
    min_note_confidence: float = 0.05
    short_note_share_seconds: float = 0.25
    engine: str = ENGINE_DETERMINISTIC
    backend: str = "deterministic"
    fallback: bool = False
    fallback_reason: str | None = None

    def validated(self) -> "AlignmentOptions":
        if not math.isfinite(self.line_tolerance_seconds) or self.line_tolerance_seconds < 0:
            raise ValueError("La tolérance de ligne doit être un nombre fini supérieur ou égal à 0.")
        if (
            not math.isfinite(self.max_melisma_gap_seconds)
            or self.max_melisma_gap_seconds < 0
        ):
            raise ValueError("Le seuil de silence de mélisme doit être supérieur ou égal à 0.")
        if not (0.0 <= self.min_note_confidence <= 1.0):
            raise ValueError("La confiance minimale de note doit être comprise entre 0 et 1.")
        if not math.isfinite(self.short_note_share_seconds) or self.short_note_share_seconds < 0:
            raise ValueError("Le seuil de note courte doit être supérieur ou égal à 0.")
        return self


@dataclass
class AlignmentResult:
    """Alignement sérialisable + diagnostics pour le rapport et le manifeste."""

    alignment: dict[str, Any]
    diagnostics: dict[str, Any]


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def _is_letter(char: str) -> bool:
    return char.isalpha()


def _has_letter(text: str) -> bool:
    return any(_is_letter(char) for char in text)


def _round(value: float) -> float:
    return round(float(value), 6)


def _note_confidence(note: dict[str, Any]) -> float:
    value = note.get("confidence", 1.0)
    if not _is_number(value):
        return 1.0
    return max(0.0, min(1.0, float(value)))


def _normalize_notes(notes: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    normalized: list[dict[str, Any]] = []
    for index, raw in enumerate(notes):
        if not isinstance(raw, dict):
            continue
        start = raw.get("start")
        end = raw.get("end")
        if not (_is_number(start) and _is_number(end)):
            continue
        start_value, end_value = float(start), float(end)
        if end_value <= start_value:
            continue
        normalized.append(
            {
                "index": index,
                "start": start_value,
                "end": end_value,
                "midi": raw.get("midi"),
                "confidence": _note_confidence(raw),
            }
        )
    return normalized


def _line_base_window(
    lines: list[dict[str, Any]],
    line_index: int,
    duration: float,
) -> tuple[float, float] | None:
    line = lines[line_index]
    start_raw = line.get("start")
    if not _is_number(start_raw):
        return None
    start = max(0.0, float(start_raw))
    if start >= duration:
        return None
    end_raw = line.get("end")
    end: float | None = None
    if _is_number(end_raw) and float(end_raw) > start:
        end = float(end_raw)
    if end is None:
        for following in lines[line_index + 1 :]:
            following_start = following.get("start")
            if _is_number(following_start) and float(following_start) > start:
                end = float(following_start)
                break
    if end is None:
        end = duration
    end = min(end, duration)
    if end <= start:
        end = min(duration, start + max(0.05, min(0.25, duration / 4.0)))
    if end <= start:
        return None
    return start, end


def _clip_interval(
    start: float,
    end: float,
    window_start: float,
    window_end: float,
) -> tuple[float, float] | None:
    clipped_start = max(start, window_start)
    clipped_end = min(end, window_end)
    if clipped_end <= clipped_start + 1e-9:
        return None
    return clipped_start, clipped_end


def _dp_align(
    syllable_count: int,
    candidate_notes: list[dict[str, Any]],
    *,
    window_start: float,
    window_end: float,
    options: AlignmentOptions,
) -> list[list[int]]:
    """Retourne pour chaque syllabe la liste des index de notes (ordre local)."""

    note_count = len(candidate_notes)
    if syllable_count <= 0:
        return []
    if note_count <= 0:
        return [[] for _ in range(syllable_count)]
    target = note_count / syllable_count
    inf = float("inf")
    costs = [[inf] * (note_count + 1) for _ in range(syllable_count + 1)]
    parents: list[list[tuple[tuple[int, int], tuple[str, int]] | None]] = [
        [None] * (note_count + 1) for _ in range(syllable_count + 1)
    ]
    costs[0][0] = 0.0

    def relax(
        source: tuple[int, int],
        target_state: tuple[int, int],
        cost: float,
        action: tuple[str, int],
    ) -> None:
        current = costs[target_state[0]][target_state[1]]
        if cost + 1e-12 < current:
            costs[target_state[0]][target_state[1]] = cost
            parents[target_state[0]][target_state[1]] = (source, action)

    for i in range(syllable_count + 1):
        for j in range(note_count + 1):
            base_cost = costs[i][j]
            if not math.isfinite(base_cost):
                continue
            if j < note_count:
                # Sauter une note (note sans syllabe / silence non aligné).
                relax((i, j), (i, j + 1), base_cost + SKIP_NOTE_COST, ("skip", 0))
            if i < syllable_count:
                # Syllabe sans note fiable.
                relax(
                    (i, j),
                    (i + 1, j),
                    base_cost + EMPTY_SYLLABLE_COST,
                    ("empty", 0),
                )
                # Bloc de notes consécutives (mélisme si r > 1).
                for length in range(1, note_count - j + 1):
                    if length > 1:
                        previous = candidate_notes[j + length - 2]
                        current_note = candidate_notes[j + length - 1]
                        gap = current_note["start"] - previous["end"]
                        if gap > options.max_melisma_gap_seconds + 1e-9:
                            break
                    block_cost = (
                        MELISMA_EXTRA_NOTE_COST * (length - 1)
                        + BALANCE_WEIGHT * abs(length - target)
                    )
                    relax(
                        (i, j),
                        (i + 1, j + length),
                        base_cost + block_cost,
                        ("block", length),
                    )

    assignments: list[list[int]] = [[] for _ in range(syllable_count)]
    state = (syllable_count, note_count)
    transitions: list[tuple[tuple[int, int], tuple[int, int], tuple[str, int]]] = []
    while state != (0, 0):
        parent = parents[state[0]][state[1]]
        if parent is None:
            break
        source, action = parent
        transitions.append((source, state, action))
        state = source
    transitions.reverse()
    source_i = 0
    for source, target_state, action in transitions:
        kind, length = action
        if kind == "skip":
            continue
        if kind == "empty":
            source_i += 1
            continue
        if kind == "block":
            assignments[source_i] = [
                candidate_notes[position]["index"]
                for position in range(source[1], source[1] + length)
            ]
            source_i += 1
    return assignments


def _note_lookup(notes: list[dict[str, Any]]) -> dict[int, dict[str, Any]]:
    return {note["index"]: note for note in notes}


def _merge_sharing(
    full_syllables: list[Syllable],
    vocal_positions: list[int],
    assignments: list[list[int]],
    notes_by_index: dict[int, dict[str, Any]],
    options: AlignmentOptions,
) -> dict[int, list[int]]:
    """Partage une note très courte entre syllabes consécutives sans note."""

    result = {position: list(assignments[index]) for index, position in enumerate(vocal_positions)}
    for index in range(len(vocal_positions)):
        if result[vocal_positions[index]]:
            continue
        position = vocal_positions[index]

        def can_share(other_position: int) -> bool:
            if abs(other_position - position) != 1:
                return False
            other_notes = result.get(other_position, [])
            if len(other_notes) != 1:
                return False
            note = notes_by_index.get(other_notes[0])
            if note is None:
                return False
            return (note["end"] - note["start"]) <= options.short_note_share_seconds + 1e-9

        if index > 0 and can_share(vocal_positions[index - 1]):
            previous_position = vocal_positions[index - 1]
            result[position] = list(result[previous_position])
        elif index + 1 < len(vocal_positions) and can_share(vocal_positions[index + 1]):
            next_position = vocal_positions[index + 1]
            result[position] = list(result[next_position])
    # Propage aux éventuels vides restants entre deux syllabes partageant la même note.
    for index in range(len(vocal_positions)):
        position = vocal_positions[index]
        if result[position]:
            continue
        if index > 0 and index + 1 < len(vocal_positions):
            previous_position = vocal_positions[index - 1]
            next_position = vocal_positions[index + 1]
            previous_notes = result.get(previous_position, [])
            next_notes = result.get(next_position, [])
            if len(previous_notes) == 1 and previous_notes == next_notes:
                note = notes_by_index.get(previous_notes[0])
                if note is not None and (
                    note["end"] - note["start"]
                ) <= options.short_note_share_seconds + 1e-9:
                    if abs(next_position - previous_position) <= 2 and abs(position - previous_position) == 1 and abs(next_position - position) == 1:
                        result[position] = list(previous_notes)
    return result


def _allocate_unassigned(
    intervals: list[dict[str, Any] | None],
    window_start: float,
    window_end: float,
) -> None:
    """Remplit les syllabes sans note avec des intervalles ordonnés dans la fenêtre."""

    count = len(intervals)
    index = 0
    while index < count:
        if intervals[index] is not None:
            index += 1
            continue
        run_start = index
        while index < count and intervals[index] is None:
            index += 1
        run_end = index  # exclusive
        run_length = run_end - run_start
        left_index = run_start - 1
        right_index = run_end
        left_interval = intervals[left_index] if left_index >= 0 else None
        right_interval = intervals[right_index] if right_index < count else None
        left_bound = left_interval["end"] if left_interval is not None else window_start
        right_bound = right_interval["start"] if right_interval is not None else window_end
        gap = right_bound - left_bound
        if gap < run_length * MIN_SLOT_SECONDS:
            desired = run_length * MIN_SLOT_SECONDS
            need = max(0.0, desired - max(0.0, gap))
            if left_interval is not None and need > 0:
                capacity = max(0.0, (left_interval["end"] - left_interval["start"]) * 0.9)
                take = min(need, capacity)
                left_interval["end"] -= take
                left_bound -= take
                need -= take
            if right_interval is not None and need > 0:
                capacity = max(0.0, (right_interval["end"] - right_interval["start"]) * 0.9)
                take = min(need, capacity)
                right_interval["start"] += take
                right_bound += take
                need -= take
            gap = right_bound - left_bound
            if gap <= 0:
                # Dernier recours : répartir uniformément dans toute la fenêtre.
                left_bound = window_start
                right_bound = window_end
                gap = right_bound - left_bound
        slot = gap / run_length if run_length > 0 else 0.0
        if slot <= 0:
            slot = max(1e-6, (window_end - window_start) / max(1, count))
            left_bound = window_start
        for offset in range(run_length):
            start = left_bound + slot * offset
            end = left_bound + slot * (offset + 1)
            if end <= start:
                end = start + 1e-6
            intervals[run_start + offset] = {"start": start, "end": end}
    # Dernière sécurité : borner dans la fenêtre et garantir end > start.
    for item in intervals:
        if item is None:
            continue
        item["start"] = min(max(window_start, item["start"]), window_end)
        item["end"] = min(max(item["start"] + 1e-6, item["end"]), window_end)
        if item["end"] <= item["start"]:
            item["end"] = min(window_end, item["start"] + 1e-6)
            if item["end"] <= item["start"]:
                item["start"] = max(window_start, item["end"] - 1e-6)


def align_lyrics(
    lyrics: list[dict[str, Any]] | None,
    notes: list[dict[str, Any]] | None,
    *,
    duration: float,
    options: AlignmentOptions | None = None,
) -> AlignmentResult:
    """Aligne les lignes de paroles sur les notes et retourne l'alignement #73."""

    if options is None:
        options = AlignmentOptions()
    options = options.validated()
    lyrics_list = [line for line in (lyrics or []) if isinstance(line, dict)]
    notes_list = _normalize_notes(notes or [])
    notes_by_index = _note_lookup(notes_list)
    alignment_lines: list[dict[str, Any]] = []
    diagnostics_lines: list[dict[str, Any]] = []
    warnings: list[str] = []

    if not _is_number(duration) or float(duration) <= 0.0:
        warnings.append("Durée nulle ou invalide : aucun alignement temporel produit.")
        alignment = _alignment_document(options, [])
        return AlignmentResult(
            alignment=alignment,
            diagnostics={
                "lines": [],
                "warnings": warnings,
                "assignedNotes": 0,
                "unassignedNotes": len(notes_list),
                "syllableCount": 0,
                "melismaCount": 0,
            },
        )
    duration_value = float(duration)
    claimed: set[int] = set()
    last_assigned_index = -1

    for line_index, line in enumerate(lyrics_list):
        base_window = _line_base_window(lyrics_list, line_index, duration_value)
        if base_window is None:
            warnings.append(f"Ligne {line_index} ignorée : horodatage absent ou hors durée.")
            continue
        base_start, base_end = base_window
        effective_start = max(0.0, base_start - options.line_tolerance_seconds)
        effective_end = min(
            duration_value, base_end + options.line_tolerance_seconds
        )
        if effective_end <= effective_start:
            warnings.append(f"Ligne {line_index} ignorée : fenêtre temporelle vide.")
            continue
        raw_text = line.get("text")
        line_text = raw_text.strip() if isinstance(raw_text, str) else ""
        if not line_text:
            warnings.append(f"Ligne {line_index} ignorée : texte vide.")
            continue
        try:
            syllables = syllabify_text(line_text, language=options.language)
        except (TypeError, ValueError) as error:
            warnings.append(f"Ligne {line_index} ignorée : {error}")
            continue
        full_syllables = list(syllables)
        vocal_positions = [
            position for position, syllable in enumerate(full_syllables) if _has_letter(syllable.text)
        ]

        # Bornage de l'appartenance par le début de note : une note qui commence
        # à la ligne suivante (ou après la borne de tolérance) n'est jamais
        # captée par la ligne courante. La tolérance s'applique dans les marges
        # sans empiéter sur le début de la ligne suivante.
        owner_end = effective_end
        for following in lyrics_list[line_index + 1 :]:
            following_start = following.get("start")
            if _is_number(following_start) and float(following_start) > base_start:
                owner_end = min(owner_end, float(following_start))
                break
        candidate_notes: list[dict[str, Any]] = []
        for note in notes_list:
            if note["index"] <= last_assigned_index or note["index"] in claimed:
                continue
            if note["confidence"] < options.min_note_confidence:
                continue
            if note["start"] < effective_start - 1e-9 or note["start"] >= owner_end - 1e-9:
                continue
            clipped = _clip_interval(
                note["start"], note["end"], effective_start, effective_end
            )
            if clipped is None:
                continue
            candidate_notes.append(
                {
                    **note,
                    "clipStart": clipped[0],
                    "clipEnd": clipped[1],
                }
            )
        candidate_notes.sort(key=lambda item: (item["start"], item["index"]))
        # Les index de notes restent croissants dans une ligne.
        assignments = _dp_align(
            len(vocal_positions),
            candidate_notes,
            window_start=effective_start,
            window_end=effective_end,
            options=options,
        )
        assignment_by_position = {
            position: assignments[index]
            for index, position in enumerate(vocal_positions)
        }
        assignment_by_position = _merge_sharing(
            full_syllables,
            vocal_positions,
            assignments,
            notes_by_index,
            options,
        )

        # Regroupement des syllabes consécutives partageant exactement la même note unique.
        intervals: list[dict[str, Any] | None] = [None] * len(full_syllables)
        shared_groups: dict[int, list[int]] = {}
        for position in range(len(full_syllables)):
            assigned = assignment_by_position.get(position, [])
            if len(assigned) == 1:
                note_index = assigned[0]
                note = notes_by_index.get(note_index)
                if note is not None:
                    # Uniquement un partage si le même index est utilisé par des syllabes
                    # consécutives de la ligne complète.
                    group = shared_groups.setdefault(note_index, [])
                    if not group or position == group[-1] + 1:
                        group.append(position)
                    else:
                        group = [position]
                        shared_groups[note_index] = group
        for note_index, positions in shared_groups.items():
            note = notes_by_index.get(note_index)
            if note is None:
                continue
            clipped = _clip_interval(
                note["start"], note["end"], effective_start, effective_end
            )
            if clipped is None:
                continue
            ns, ne = clipped
            share_count = len(positions)
            for part_index, position in enumerate(positions):
                part_start = ns + (ne - ns) * part_index / share_count
                part_end = ns + (ne - ns) * (part_index + 1) / share_count
                intervals[position] = {
                    "start": part_start,
                    "end": part_end,
                    "shared": share_count > 1,
                }

        for position, syllable in enumerate(full_syllables):
            assigned = assignment_by_position.get(position, [])
            if not assigned:
                continue
            if len(assigned) == 1:
                # Les syllabes uniques ayant déjà un intervalle (partage) sont conservées.
                if intervals[position] is not None:
                    continue
                note = notes_by_index.get(assigned[0])
                if note is None:
                    continue
                clipped = _clip_interval(
                    note["start"], note["end"], effective_start, effective_end
                )
                if clipped is not None:
                    intervals[position] = {
                        "start": clipped[0],
                        "end": clipped[1],
                        "shared": False,
                    }
            else:
                notes_for_syllable = [
                    notes_by_index[note_index]
                    for note_index in assigned
                    if note_index in notes_by_index
                ]
                if not notes_for_syllable:
                    continue
                clipped_first = _clip_interval(
                    notes_for_syllable[0]["start"],
                    notes_for_syllable[0]["end"],
                    effective_start,
                    effective_end,
                )
                clipped_last = _clip_interval(
                    notes_for_syllable[-1]["start"],
                    notes_for_syllable[-1]["end"],
                    effective_start,
                    effective_end,
                )
                if clipped_first and clipped_last:
                    intervals[position] = {
                        "start": clipped_first[0],
                        "end": clipped_last[1],
                        "shared": False,
                    }
        _allocate_unassigned(intervals, effective_start, effective_end)

        line_syllables: list[dict[str, Any]] = []
        melisma_count = 0
        assigned_syllable_count = 0
        shared_note_groups = 0
        for note_index, positions in shared_groups.items():
            if len(positions) > 1:
                shared_note_groups += 1
        for position, syllable in enumerate(full_syllables):
            assigned = assignment_by_position.get(position, [])
            interval = intervals[position]
            if interval is None:
                interval = {"start": effective_start, "end": effective_end}
            start_value = _round(interval["start"])
            end_value = _round(interval["end"])
            if end_value <= start_value:
                end_value = round(start_value + 0.001, 6)
            # Borne finale (arrondi) dans la fenêtre et la durée.
            if start_value < _round(effective_start):
                start_value = _round(effective_start)
            if start_value > _round(effective_end):
                start_value = _round(effective_end)
            if end_value > _round(effective_end):
                end_value = _round(effective_end)
            if end_value <= start_value:
                start_value = max(_round(effective_start), start_value - 0.001)
                end_value = min(_round(effective_end), start_value + 0.001)
                if end_value <= start_value:
                    interval_start = max(effective_start, effective_end - 0.001)
                    start_value = _round(interval_start)
                    end_value = _round(effective_end)
            # Les syllabes partageant une note trop courte gardent start < end et
            # ne se chevauchent pas : le découpage initial suffit généralement.
            if assigned:
                mean_conf = sum(
                    notes_by_index[index]["confidence"]
                    for index in assigned
                    if index in notes_by_index
                ) / len(assigned)
                span = max(1e-9, interval["end"] - interval["start"])
                overlap = 0.0
                for note_index in assigned:
                    note = notes_by_index.get(note_index)
                    if note is None:
                        continue
                    overlap += max(
                        0.0,
                        min(interval["end"], note["end"])
                        - max(interval["start"], note["start"]),
                    )
                coverage = min(1.0, overlap / span)
                factor = SHARED_NOTE_CONFIDENCE_FACTOR if interval.get("shared") else 1.0
                confidence = round(
                    max(0.0, min(1.0, mean_conf * (0.7 + 0.3 * coverage) * factor)),
                    4,
                )
                assigned_syllable_count += 1
            else:
                confidence = 0.0
            melisma = len(assigned) > 1
            if melisma:
                melisma_count += 1
            if _round(effective_start) <= start_value < end_value <= _round(effective_end):
                pass
            syllable_payload: dict[str, Any] = {
                "text": syllable.text,
                "start": start_value,
                "end": end_value,
                "noteIndices": list(assigned),
                "melisma": melisma,
                "confidence": confidence,
                "textStart": syllable.start,
                "textEnd": syllable.end,
            }
            line_syllables.append(syllable_payload)

        # Garantit l'ordre et l'absence de chevauchement incompatible après arrondi.
        previous_end = _round(effective_start)
        for syllable_payload in line_syllables:
            if syllable_payload["start"] < previous_end - 0.02:
                # Ajustement minimal : repousse le début dans la marge disponible.
                syllable_payload["start"] = previous_end
                if syllable_payload["end"] <= syllable_payload["start"]:
                    syllable_payload["end"] = min(
                        _round(effective_end), syllable_payload["start"] + 0.001
                    )
            previous_end = max(previous_end, syllable_payload["end"])

        assigned_notes = sorted({index for assigned in assignment_by_position.values() for index in assigned})
        claimed.update(assigned_notes)
        if assigned_notes:
            last_assigned_index = max(last_assigned_index, max(assigned_notes))
        if not assigned_notes:
            warnings.append(
                f"Ligne {line_index} : aucune note fiable dans la fenêtre temporelle ; "
                "syllabes conservées sans note."
            )
        alignment_lines.append(
            {
                "lyricIndex": line_index,
                "text": line_text,
                "start": _round(effective_start),
                "end": _round(effective_end),
                "syllables": line_syllables,
            }
        )
        diagnostics_lines.append(
            {
                "lyricIndex": line_index,
                "text": line_text,
                "start": _round(effective_start),
                "end": _round(effective_end),
                "syllableCount": len(line_syllables),
                "alignedSyllableCount": assigned_syllable_count,
                "melismaCount": melisma_count,
                "noteIndices": assigned_notes,
                "emptySyllableCount": len(line_syllables) - assigned_syllable_count,
                "sharedNoteGroups": shared_note_groups,
            }
        )

    unassigned_notes = sorted(
        note["index"] for note in notes_list if note["index"] not in claimed
    )
    alignment = _alignment_document(options, alignment_lines)
    return AlignmentResult(
        alignment=alignment,
        diagnostics={
            "lines": diagnostics_lines,
            "warnings": warnings,
            "assignedNotes": len(claimed),
            "unassignedNotes": unassigned_notes,
            "noteIndicesUnassigned": unassigned_notes,
            "syllableCount": sum(len(line["syllables"]) for line in alignment_lines),
            "melismaCount": sum(
                1
                for line in alignment_lines
                for syllable in line["syllables"]
                if syllable["melisma"]
            ),
        },
    )


def _alignment_document(
    options: AlignmentOptions,
    lines: list[dict[str, Any]],
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "version": 1,
        "engine": options.engine,
        "backend": options.backend,
        "fallback": bool(options.fallback),
        "lines": lines,
    }
    if options.fallback_reason:
        payload["fallbackReason"] = options.fallback_reason[:500]
    return payload


def align_lyrics_dict(
    lyrics: list[dict[str, Any]] | None,
    notes: list[dict[str, Any]] | None,
    *,
    duration: float,
    options: AlignmentOptions | None = None,
) -> dict[str, Any]:
    """Raccourci retournant uniquement le document d'alignement sérialisable."""

    return align_lyrics(lyrics, notes, duration=duration, options=options).alignment


def summarize_alignment(alignment: dict[str, Any] | None) -> dict[str, Any]:
    """Résumé déterministe par ligne et global pour rapport, manifeste et exports."""

    if not isinstance(alignment, dict):
        return {
            "lineCount": 0,
            "syllableCount": 0,
            "melismaCount": 0,
            "alignedSyllableCount": 0,
            "emptySyllableCount": 0,
            "meanConfidence": 0.0,
            "lines": [],
        }
    lines_summary: list[dict[str, Any]] = []
    syllable_count = 0
    melisma_count = 0
    aligned_count = 0
    empty_count = 0
    confidence_sum = 0.0
    for line in alignment.get("lines", []):
        if not isinstance(line, dict):
            continue
        syllables = line.get("syllables", [])
        if not isinstance(syllables, list):
            syllables = []
        line_melisma = 0
        line_aligned = 0
        line_empty = 0
        notes: list[int] = []
        for syllable in syllables:
            if not isinstance(syllable, dict):
                continue
            note_indices = syllable.get("noteIndices", [])
            if isinstance(note_indices, list):
                notes.extend(int(index) for index in note_indices if isinstance(index, int))
            if syllable.get("melisma"):
                line_melisma += 1
            if isinstance(note_indices, list) and note_indices:
                line_aligned += 1
            else:
                line_empty += 1
            confidence = syllable.get("confidence", 0.0)
            if _is_number(confidence):
                confidence_sum += float(confidence)
            syllable_count += 1
        melisma_count += line_melisma
        aligned_count += line_aligned
        empty_count += line_empty
        lines_summary.append(
            {
                "lyricIndex": line.get("lyricIndex", len(lines_summary)),
                "text": line.get("text", ""),
                "start": line.get("start", 0.0),
                "end": line.get("end"),
                "syllableCount": len(syllables),
                "alignedSyllableCount": line_aligned,
                "emptySyllableCount": line_empty,
                "melismaCount": line_melisma,
                "noteIndices": sorted(set(notes)),
            }
        )
    mean_conf = round(confidence_sum / syllable_count, 4) if syllable_count else 0.0
    return {
        "lineCount": len(lines_summary),
        "syllableCount": syllable_count,
        "melismaCount": melisma_count,
        "alignedSyllableCount": aligned_count,
        "emptySyllableCount": empty_count,
        "meanConfidence": mean_conf,
        "lines": lines_summary,
    }


def render_alignment_markdown(
    alignment: dict[str, Any] | None,
    diagnostics: dict[str, Any] | None = None,
) -> str:
    """Rendu lisible par ligne (syllabes, notes, mélismes) pour le rapport CLI."""

    summary = summarize_alignment(alignment)
    lines = [
        "## Alignement syllabique",
        "",
    ]
    if not alignment or summary["lineCount"] == 0:
        lines.append("- Aucun alignement syllabique produit.")
        return "\n".join(lines)
    lines.extend(
        [
            f"- Moteur : `{alignment.get('engine', '—')}` ; backend : `{alignment.get('backend', '—')}` ; "
            f"repli : {'oui' if alignment.get('fallback') else 'non'}",
            f"- Lignes alignées : {summary['lineCount']} ; syllabes : {summary['syllableCount']} ; "
            f"mélismes : {summary['melismaCount']} ; syllabes sans note : {summary['emptySyllableCount']} ; "
            f"confiance moyenne : {summary['meanConfidence']}",
            "",
            "| Ligne | Index | Texte | Fenêtre (s) | Syllabes | Notes | Mélismes | Sans note |",
            "| ----- | ----- | ----- | ----------- | -------- | ----- | -------- | --------- |",
        ]
    )
    for line_summary in summary["lines"]:
        end = line_summary.get("end")
        window = (
            f"{line_summary['start']:.3f}–{float(end):.3f}"
            if isinstance(end, (int, float))
            else f"{line_summary['start']:.3f}–"
        )
        notes = ", ".join(str(index) for index in line_summary["noteIndices"]) or "—"
        lines.append(
            f"| {line_summary['lyricIndex']} | {line_summary['lyricIndex']} | "
            f"{str(line_summary['text']).replace('|', '/')} | {window} | "
            f"{line_summary['syllableCount']} | {notes} | {line_summary['melismaCount']} | "
            f"{line_summary['emptySyllableCount']} |"
        )
    if alignment.get("fallbackReason"):
        lines.extend(["", f"- Raison du repli : {alignment['fallbackReason']}"])
    if diagnostics and diagnostics.get("warnings"):
        lines.append("")
        for warning in diagnostics["warnings"]:
            lines.append(f"- Avertissement : {warning}")
    lines.append("")
    return "\n".join(lines)


def with_backend_metadata(
    options: AlignmentOptions,
    *,
    engine: str,
    backend: str,
    fallback: bool,
    fallback_reason: str | None,
) -> AlignmentOptions:
    return replace(
        options,
        engine=engine,
        backend=backend,
        fallback=fallback,
        fallback_reason=fallback_reason,
    )
