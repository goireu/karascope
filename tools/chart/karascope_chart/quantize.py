"""Quantification F0 -> notes cibles (médiane, demi-tons, glitches, vibrato, silences)."""

from __future__ import annotations

import json
import math
import statistics
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .audio import hz_to_midi
from .f0 import F0Frame

DEFAULTS_PATH = Path(__file__).with_name("quantization-defaults.json")


@dataclass(frozen=True)
class QuantizeParams:
    min_voicing: float = 0.5
    min_note_ms: float = 80.0
    median_filter_ms: float = 50.0
    bridge_gap_ms: float = 80.0
    grid_ms: float = 0.0
    hysteresis_cents: float = 15.0


@dataclass
class QuantizeResult:
    notes: list[dict[str, Any]]
    pitch_curve: list[dict[str, Any]] | None
    summary: dict[str, Any]


def load_defaults() -> tuple[int, QuantizeParams]:
    payload = json.loads(DEFAULTS_PATH.read_text(encoding="utf-8"))
    version = int(payload.get("schemaVersion", 1))
    defaults = payload.get("defaults", {})
    params = QuantizeParams(
        min_voicing=float(defaults.get("min_voicing", 0.5)),
        min_note_ms=float(defaults.get("min_note_ms", 80.0)),
        median_filter_ms=float(defaults.get("median_filter_ms", 50.0)),
        bridge_gap_ms=float(defaults.get("bridge_gap_ms", 80.0)),
        grid_ms=float(defaults.get("grid_ms", 0.0)),
        hysteresis_cents=float(defaults.get("hysteresis_cents", 15.0)),
    )
    return version, params


def _round_midi(value: float) -> int:
    return int(math.floor(value + 0.5))


def _label_with_hysteresis(
    midis: list[float | None], *, hysteresis_cents: float
) -> list[int | None]:
    """Arrondit au demi-ton sans osciller autour d'une frontière (vibrato/glissando)."""

    labels: list[int | None] = []
    current: int | None = None
    tolerance = 0.5 + max(0.0, hysteresis_cents) / 100.0
    for value in midis:
        if value is None:
            labels.append(None)
            current = None
            continue
        if current is None:
            current = _round_midi(value)
        elif abs(value - current) > tolerance + 1e-9:
            current = _round_midi(value)
        labels.append(current)
    return labels


def _median_filter_voiced(midis: list[float | None], half_window: int) -> list[float | None]:
    if half_window <= 0:
        return list(midis)
    smoothed: list[float | None] = [None] * len(midis)
    for index, value in enumerate(midis):
        if value is None:
            continue
        start = max(0, index - half_window)
        end = min(len(midis), index + half_window + 1)
        neighbors = [midis[i] for i in range(start, end) if midis[i] is not None]
        smoothed[index] = statistics.median(neighbors) if neighbors else value
    return smoothed


def _runs(labels: list[int | None]) -> list[tuple[int | None, int, int]]:
    if not labels:
        return []
    runs: list[tuple[int | None, int, int]] = []
    start = 0
    current = labels[0]
    for index in range(1, len(labels)):
        if labels[index] != current:
            runs.append((current, start, index))
            start = index
            current = labels[index]
    runs.append((current, start, len(labels)))
    return runs


def quantize_frames(
    frames: list[F0Frame],
    *,
    duration: float,
    params: QuantizeParams | None = None,
    include_pitch_curve: bool = False,
) -> QuantizeResult:
    if params is None:
        _, params = load_defaults()
    ordered = sorted(frames, key=lambda frame: frame.t)
    if not ordered:
        summary = {
            "notesCount": 0,
            "duration": round(duration, 6),
            "parameters": {
                "minVoicing": params.min_voicing,
                "minNoteMs": params.min_note_ms,
                "medianFilterMs": params.median_filter_ms,
                "bridgeGapMs": params.bridge_gap_ms,
                "gridMs": params.grid_ms,
                "hysteresisCents": params.hysteresis_cents,
            },
            "frames": 0,
            "voicedFrames": 0,
            "resolutionMs": 0.0,
            "minNoteDurationMs": 0.0,
            "maxNoteDurationMs": 0.0,
            "meanDurationMs": 0.0,
            "meanConfidence": 0.0,
            "minConfidence": 0.0,
            "notesWithoutVoicedFrames": 0,
            "pitchCurveIncluded": bool(include_pitch_curve),
        }
        return QuantizeResult(notes=[], pitch_curve=[] if include_pitch_curve else None, summary=summary)
    differences = [
        ordered[index].t - ordered[index - 1].t
        for index in range(1, len(ordered))
        if ordered[index].t > ordered[index - 1].t
    ]
    dt = statistics.median(differences) if differences else 0.01
    if dt <= 0 or not math.isfinite(dt):
        dt = 0.01

    midis: list[float | None] = []
    voiced_count = 0
    for frame in ordered:
        if (
            math.isfinite(frame.t)
            and math.isfinite(frame.hz)
            and frame.hz > 0.0
            and math.isfinite(frame.confidence)
            and frame.confidence >= params.min_voicing
        ):
            midi = hz_to_midi(frame.hz)
            if math.isfinite(midi) and 0 <= midi <= 127:
                midis.append(midi)
                voiced_count += 1
                continue
        midis.append(None)

    half_window = int(round((params.median_filter_ms / 1000.0) / dt / 2.0))
    smoothed = _median_filter_voiced(midis, max(0, half_window))
    labels = _label_with_hysteresis(smoothed, hysteresis_cents=params.hysteresis_cents)

    # Supprimer les segments plus courts que la durée minimale (glitches, pics de vibrato).
    min_frames = max(1.0, (params.min_note_ms / 1000.0) / dt)
    changed = True
    while changed:
        changed = False
        for label, start, end in _runs(labels):
            count = end - start
            if label is not None and count < min_frames:
                for index in range(start, end):
                    labels[index] = None
                changed = True
        # Une fusion peut créer un segment plus long ; on reboucle tant que des segments courts existent.

    # Fusionner les segments de même hauteur séparés par un trou court (glitch supprimé).
    runs = _runs(labels)
    max_gap_frames = max(0.0, (params.bridge_gap_ms / 1000.0) / dt)
    compact: list[tuple[int | None, int, int]] = []
    index = 0
    while index < len(runs):
        label, start, end = runs[index]
        if label is not None and index + 2 < len(runs) and runs[index + 1][0] is None:
            gap_label, gap_start, gap_end = runs[index + 1]
            next_label, next_start, next_end = runs[index + 2]
            if (
                gap_label is None
                and next_label == label
                and (gap_end - gap_start) <= max_gap_frames + 1e-9
            ):
                compact.append((label, start, next_end))
                index += 3
                continue
        compact.append((label, start, end))
        index += 1

    def _confidence_for(start_index: int, end_index: int) -> float:
        values = [
            ordered[i].confidence
            for i in range(start_index, end_index)
            if midis[i] is not None
            and math.isfinite(ordered[i].confidence)
        ]
        if not values:
            return 0.0
        return max(0.0, min(1.0, sum(values) / len(values)))

    notes: list[dict[str, Any]] = []
    for label, start, end in compact:
        if label is None:
            continue
        start_time = max(0.0, ordered[start].t - dt / 2.0)
        end_time = min(duration, ordered[end - 1].t + dt / 2.0)
        if end_time <= start_time:
            continue
        if (end_time - start_time) * 1000.0 < params.min_note_ms - 1e-6:
            continue
        note = {
            "start": round(start_time, 6),
            "end": round(end_time, 6),
            "midi": int(label),
            "confidence": round(_confidence_for(start, end), 4),
        }
        if notes and notes[-1]["midi"] == note["midi"] and note["start"] <= notes[-1]["end"] + 1e-6:
            notes[-1]["end"] = max(notes[-1]["end"], note["end"])
            notes[-1]["confidence"] = round(
                max(0.0, min(1.0, (notes[-1]["confidence"] + note["confidence"]) / 2.0)), 4
            )
        else:
            notes.append(note)

    # Normalisation finale : tri, bornes, grille optionnelle et fusion de contigus.
    notes.sort(key=lambda note: note["start"])
    grid_seconds = max(0.0, params.grid_ms) / 1000.0
    final_notes: list[dict[str, Any]] = []
    for note in notes:
        start_value = float(note["start"])
        end_value = min(float(note["end"]), duration)
        if grid_seconds > 0.0:
            start_value = round(round(start_value / grid_seconds) * grid_seconds, 6)
            end_value = round(round(end_value / grid_seconds) * grid_seconds, 6)
            start_value = max(0.0, min(start_value, duration))
            end_value = max(0.0, min(end_value, duration))
            if end_value <= start_value:
                steps = max(1.0, math.ceil((params.min_note_ms / 1000.0) / grid_seconds - 1e-9))
                end_value = min(duration, round(start_value + steps * grid_seconds, 6))
            if end_value <= start_value:
                continue
            if (end_value - start_value) * 1000.0 < params.min_note_ms - 1e-6:
                steps = max(1.0, math.ceil((params.min_note_ms / 1000.0) / grid_seconds - 1e-9))
                end_value = min(duration, round(start_value + steps * grid_seconds, 6))
            if end_value <= start_value or (end_value - start_value) * 1000.0 < params.min_note_ms - 1e-6:
                continue
        else:
            if end_value <= start_value:
                continue
        final_note = {
            "start": round(start_value, 6),
            "end": round(end_value, 6),
            "midi": int(note["midi"]),
            "confidence": round(float(note.get("confidence", 0.0)), 4),
        }
        if (
            final_notes
            and final_notes[-1]["midi"] == final_note["midi"]
            and final_note["start"] <= final_notes[-1]["end"] + 1e-6
        ):
            final_notes[-1]["end"] = max(final_notes[-1]["end"], final_note["end"])
            final_notes[-1]["confidence"] = round(
                max(0.0, min(1.0, (final_notes[-1]["confidence"] + final_note["confidence"]) / 2.0)), 4
            )
        else:
            final_notes.append(final_note)

    pitch_curve: list[dict[str, Any]] | None = None
    if include_pitch_curve:
        pitch_curve = []
        for frame in ordered:
            if (
                math.isfinite(frame.t)
                and math.isfinite(frame.hz)
                and frame.hz > 0.0
                and 0.0 <= frame.t <= duration
                and math.isfinite(frame.confidence)
            ):
                pitch_curve.append(
                    {
                        "t": round(frame.t, 6),
                        "hz": round(frame.hz, 6),
                        "confidence": round(max(0.0, min(1.0, frame.confidence)), 4),
                    }
                )
        pitch_curve.sort(key=lambda point: point["t"])

    durations_ms = [(note["end"] - note["start"]) * 1000.0 for note in final_notes]
    confidences = [float(note.get("confidence", 0.0)) for note in final_notes]
    voiced_times = [
        ordered[i].t
        for i in range(len(ordered))
        if midis[i] is not None
    ]
    notes_without_voiced = 0
    for note in final_notes:
        if not any(note["start"] - dt / 2.0 <= t <= note["end"] + dt / 2.0 for t in voiced_times):
            notes_without_voiced += 1
    summary = {
        "notesCount": len(final_notes),
        "duration": round(duration, 6),
        "resolutionMs": round(dt * 1000.0, 3),
        "parameters": {
            "minVoicing": params.min_voicing,
            "minNoteMs": params.min_note_ms,
            "medianFilterMs": params.median_filter_ms,
            "bridgeGapMs": params.bridge_gap_ms,
            "gridMs": params.grid_ms,
            "hysteresisCents": params.hysteresis_cents,
        },
        "frames": len(ordered),
        "voicedFrames": voiced_count,
        "minNoteDurationMs": round(min(durations_ms), 3) if durations_ms else 0.0,
        "maxNoteDurationMs": round(max(durations_ms), 3) if durations_ms else 0.0,
        "meanDurationMs": round(sum(durations_ms) / len(durations_ms), 3) if durations_ms else 0.0,
        "meanConfidence": round(sum(confidences) / len(confidences), 4) if confidences else 0.0,
        "minConfidence": round(min(confidences), 4) if confidences else 0.0,
        "notesWithoutVoicedFrames": notes_without_voiced,
        "pitchCurveIncluded": bool(include_pitch_curve),
        "pitchCurvePoints": len(pitch_curve) if pitch_curve is not None else 0,
    }
    return QuantizeResult(notes=final_notes, pitch_curve=pitch_curve, summary=summary)


def format_summary(summary: dict[str, Any]) -> str:
    params = summary["parameters"]
    resolution = summary.get("resolutionMs")
    resolution_text = f"résolution {resolution:g} ms, " if isinstance(resolution, (int, float)) else ""
    grid = params.get("gridMs")
    grid_text = f", grille {grid:g} ms" if isinstance(grid, (int, float)) and grid else ""
    return (
        f"Résumé : {summary['notesCount']} note(s), durée {summary['duration']:.3f} s ; "
        f"{resolution_text}voisement >= {params['minVoicing']:.2f}, durée min {params['minNoteMs']:g} ms, "
        f"filtre médian {params['medianFilterMs']:g} ms, fusion trou <= {params['bridgeGapMs']:g} ms{grid_text}."
    )
