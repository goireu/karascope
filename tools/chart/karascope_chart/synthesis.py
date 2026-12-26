"""Génération déterministe des signaux synthétiques du corpus et des tests (#56)."""

from __future__ import annotations

import math
import random
from array import array

SAMPLE_RATE = 16000


def hz_from_midi(midi: float) -> float:
    return 440.0 * 2.0 ** ((midi - 69.0) / 12.0)


def silence(duration: float, sample_rate: int = SAMPLE_RATE) -> array:
    return array("f", [0.0] * int(round(duration * sample_rate)))


def sine(frequency: float, duration: float, amplitude: float = 0.5, sample_rate: int = SAMPLE_RATE) -> array:
    count = int(round(duration * sample_rate))
    return array(
        "f",
        (
            amplitude * math.sin(2.0 * math.pi * frequency * index / sample_rate)
            for index in range(count)
        ),
    )


def noise(duration: float, amplitude: float = 0.2, seed: int = 0x0BAD_C0DE, sample_rate: int = SAMPLE_RATE) -> array:
    generator = random.Random(seed)
    return array("f", (generator.gauss(0.0, amplitude) for _ in range(int(round(duration * sample_rate)))))


def _mix_into(buffer: array, start: float, samples: array, sample_rate: int) -> None:
    start_index = int(round(start * sample_rate))
    for index, value in enumerate(samples):
        target = start_index + index
        if 0 <= target < len(buffer):
            buffer[target] += value


def _tone_with_harmonics(
    frequency: float,
    duration: float,
    *,
    amplitude: float,
    harmonics: tuple[float, ...] = (1.0, 0.35, 0.18),
    vibrato_cents: float = 0.0,
    vibrato_rate: float = 5.5,
    attack: float = 0.01,
    release: float = 0.02,
    sample_rate: int = SAMPLE_RATE,
) -> array:
    count = int(round(duration * sample_rate))
    phases = [0.0] * len(harmonics)
    total_weight = sum(abs(value) for value in harmonics) or 1.0
    out = array("f")
    for index in range(count):
        t = index / sample_rate
        if vibrato_cents:
            frequency_now = frequency * 2.0 ** (
                (vibrato_cents * math.sin(2.0 * math.pi * vibrato_rate * t)) / 1200.0
            )
        else:
            frequency_now = frequency
        envelope = 1.0
        if attack > 0 and t < attack:
            envelope = t / attack
        remaining = duration - t
        if release > 0 and remaining < release:
            envelope = min(envelope, max(0.0, remaining / release))
        value = 0.0
        for harmonic_index, weight in enumerate(harmonics, start=1):
            if weight == 0.0:
                continue
            phases[harmonic_index - 1] = (
                phases[harmonic_index - 1]
                + 2.0 * math.pi * frequency_now * harmonic_index / sample_rate
            ) % (2.0 * math.pi)
            value += weight * math.sin(phases[harmonic_index - 1])
        out.append(amplitude * envelope * value / total_weight)
    return out


def melody_three_notes(sample_rate: int = SAMPLE_RATE) -> array:
    duration = 3.0
    buffer = array("f", [0.0] * int(round(duration * sample_rate)))
    for start, length, midi in ((0.0, 0.8, 57), (1.0, 0.8, 60), (2.0, 0.8, 64)):
        tone = _tone_with_harmonics(hz_from_midi(midi), length, amplitude=0.45, harmonics=(1.0, 0.2))
        _mix_into(buffer, start, tone, sample_rate)
    return buffer


def melody_vibrato(sample_rate: int = SAMPLE_RATE) -> array:
    duration = 3.0
    buffer = array("f", [0.0] * int(round(duration * sample_rate)))
    for start, length, midi in ((0.0, 1.5, 69), (1.5, 1.5, 67)):
        tone = _tone_with_harmonics(
            hz_from_midi(midi),
            length,
            amplitude=0.45,
            harmonics=(1.0, 0.25),
            vibrato_cents=50.0,
            vibrato_rate=5.5,
            attack=0.02,
            release=0.03,
        )
        _mix_into(buffer, start, tone, sample_rate)
    return buffer


def melody_harmonic(sample_rate: int = SAMPLE_RATE) -> array:
    notes = ((0.0, 0.6, 60), (0.6, 0.6, 62), (1.2, 0.6, 64), (1.8, 0.6, 65))
    buffer = array("f", [0.0] * int(round(2.4 * sample_rate)))
    for start, length, midi in notes:
        tone = _tone_with_harmonics(
            hz_from_midi(midi),
            length,
            amplitude=0.45,
            harmonics=(1.0, 0.45, 0.25, 0.12),
            attack=0.005,
            release=0.015,
        )
        _mix_into(buffer, start, tone, sample_rate)
    return buffer


def mixed_voice_accompaniment(sample_rate: int = SAMPLE_RATE) -> array:
    duration = 2.8
    buffer = array("f", [0.0] * int(round(duration * sample_rate)))
    melody = ((0.0, 0.7, 60), (0.7, 0.7, 64), (1.4, 0.7, 62), (2.1, 0.7, 60))
    for start, length, midi in melody:
        tone = _tone_with_harmonics(
            hz_from_midi(midi), length, amplitude=0.4, harmonics=(1.0, 0.25, 0.1), attack=0.01, release=0.02
        )
        _mix_into(buffer, start, tone, sample_rate)
    accompaniment = ((0.0, 2.8, 36), (0.0, 2.8, 43), (0.0, 1.4, 48), (1.4, 1.4, 52))
    for start, length, midi in accompaniment:
        tone = _tone_with_harmonics(
            hz_from_midi(midi), length, amplitude=0.18, harmonics=(1.0, 0.0, 0.15), attack=0.05, release=0.1
        )
        _mix_into(buffer, start, tone, sample_rate)
    return buffer


def negative_silence_noise(sample_rate: int = SAMPLE_RATE) -> array:
    buffer = array("f", [0.0] * int(round(2.0 * sample_rate)))
    _mix_into(buffer, 1.0, noise(1.0, amplitude=0.2, seed=0x0BAD_C0DE, sample_rate=sample_rate), sample_rate)
    return buffer


def _glide_between(
    start_hz: float,
    end_hz: float,
    start: float,
    end: float,
    *,
    amplitude: float = 0.45,
    sample_rate: int = SAMPLE_RATE,
) -> array:
    count = max(1, int(round((end - start) * sample_rate)))
    out = array("f")
    phase = 0.0
    for index in range(count):
        ratio = index / max(1, count - 1)
        frequency = start_hz * (end_hz / start_hz) ** ratio
        phase += 2.0 * math.pi * frequency / sample_rate
        envelope = math.sin(math.pi * min(1.0, max(0.0, index / max(1, count - 1))))
        out.append(amplitude * envelope * math.sin(phase))
    return out


def chant_notes_tenues(sample_rate: int = SAMPLE_RATE) -> array:
    """Trois notes tenues (~1 s) avec timbre harmonique doux et silences courts."""

    duration = 4.0
    buffer = array("f", [0.0] * int(round(duration * sample_rate)))
    for start, length, midi in ((0.1, 1.1, 60), (1.35, 1.15, 64), (2.7, 1.1, 67)):
        tone = _tone_with_harmonics(
            hz_from_midi(midi),
            length,
            amplitude=0.45,
            harmonics=(1.0, 0.3, 0.12),
            attack=0.01,
            release=0.02,
        )
        _mix_into(buffer, start, tone, sample_rate)
    return buffer


def chant_notes_repetees(sample_rate: int = SAMPLE_RATE) -> array:
    """Six notes répétées sur la même hauteur (Fa4), séparées par 150 ms de silence."""

    duration = 3.6
    buffer = array("f", [0.0] * int(round(duration * sample_rate)))
    for index in range(6):
        start = index * 0.6
        tone = _tone_with_harmonics(
            hz_from_midi(65),
            0.45,
            amplitude=0.45,
            harmonics=(1.0, 0.25),
            attack=0.008,
            release=0.02,
        )
        _mix_into(buffer, start, tone, sample_rate)
    return buffer


def chant_glissando(sample_rate: int = SAMPLE_RATE) -> array:
    """Deux notes tenues (La3 puis Mi4) reliées par un court portamento continu."""

    duration = 2.6
    buffer = array("f", [0.0] * int(round(duration * sample_rate)))
    first = _tone_with_harmonics(
        hz_from_midi(57), 1.0, amplitude=0.45, harmonics=(1.0, 0.25), attack=0.01, release=0.01
    )
    _mix_into(buffer, 0.0, first, sample_rate)
    glide = _glide_between(hz_from_midi(57), hz_from_midi(64), 0.98, 1.16, sample_rate=sample_rate)
    _mix_into(buffer, 0.98, glide, sample_rate)
    second = _tone_with_harmonics(
        hz_from_midi(64), 1.2, amplitude=0.45, harmonics=(1.0, 0.25), attack=0.01, release=0.02
    )
    _mix_into(buffer, 1.16, second, sample_rate)
    return buffer


SYNTHETIC_GENERATORS = {
    "sinus-440-synthetique": lambda: sine(440.0, 2.0, 0.5),
    "melodie-trois-notes": melody_three_notes,
    "melodie-vibrato-50c": melody_vibrato,
    "melodie-harmonique": melody_harmonic,
    "voix-mixee-accompagnement": mixed_voice_accompaniment,
    "controle-silence-bruit": negative_silence_noise,
    "chant-notes-tenues": chant_notes_tenues,
    "chant-notes-repetees": chant_notes_repetees,
    "chant-glissando": chant_glissando,
}
