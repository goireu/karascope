import type { PitchPoint, TargetNote } from '../song/types';
import { clampTransposeSemitones, transposeMidi, transposeRatio } from '../audio/pitchShift';

/** Décale les notes cibles sans modifier le tableau ni le chart d'origine. */
export function shiftTargetNotes(notes: readonly TargetNote[], semitones: number): TargetNote[] {
  const shift = clampTransposeSemitones(semitones);
  return notes.map((note) => ({
    ...note,
    midi: transposeMidi(note.midi, shift),
  }));
}

/** Décale la courbe F0 (fréquences × ratio) sans modifier les points d'origine. */
export function shiftPitchCurve(curve: readonly PitchPoint[], semitones: number): PitchPoint[] {
  const shift = clampTransposeSemitones(semitones);
  const ratio = transposeRatio(shift);
  return curve.map((point) => {
    const shifted: PitchPoint = {
      ...point,
      hz:
        typeof point.hz === 'number' && Number.isFinite(point.hz) && point.hz > 0
          ? point.hz * ratio
          : point.hz,
    };
    return shifted;
  });
}
