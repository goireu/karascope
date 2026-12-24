import { describe, expect, it } from 'vitest';
import {
  exponentialSmooth,
  hzToMidi,
  median,
  midiToHz,
  midiToPitch,
  noteNameForMidi,
  PitchTracker,
  type PitchTrackerOutput,
} from './pitchPostprocess';
import type { RawPitchFrame } from './pitchDetector';

function raw(hz: number, timestamp: number, overrides: Partial<RawPitchFrame> = {}): RawPitchFrame {
  return { hz, clarte: 0.95, rms: 0.2, timestamp, ...overrides };
}

function feedHz(
  tracker: PitchTracker,
  hz: number,
  count: number,
  startTime = 0,
  stepMs = 20,
): PitchTrackerOutput[] {
  const outputs: PitchTrackerOutput[] = [];
  for (let index = 0; index < count; index += 1) {
    outputs.push(tracker.process(raw(hz, startTime + (index * stepMs) / 1000)));
  }
  return outputs;
}

describe('conversion hauteur → note', () => {
  it('convertit 440 Hz en La4 MIDI 69 et 261,63 Hz en Do4', () => {
    const la = midiToPitch(hzToMidi(440) ?? Number.NaN);
    expect(la).toMatchObject({ midi: 69, note: 'La', octave: 4, label: 'La4', cents: 0 });

    const do4 = midiToPitch(hzToMidi(261.63) ?? Number.NaN);
    expect(do4).toMatchObject({ midi: 60, note: 'Do', octave: 4, label: 'Do4' });
    expect(Math.abs(do4?.cents ?? 100)).toBeLessThan(1);

    expect(midiToPitch(69)).toMatchObject({ note: 'La', label: 'La4', cents: 0 });
    expect(midiToPitch(69.5)).toMatchObject({ note: 'La#', label: 'La#4', cents: -50 });
    expect(midiToPitch(68.49)).toMatchObject({ note: 'Sol#', label: 'Sol#4' });
    expect(midiToPitch(68.49)?.cents).toBeCloseTo(49, 6);
    expect(midiToPitch(68.5)).toMatchObject({ note: 'La', label: 'La4', cents: -50 });
  });

  it('utilise les noms français avec dièse pour les douze classes', () => {
    const labels = Array.from({ length: 12 }, (_, index) => noteNameForMidi(60 + index));
    expect(labels).toEqual([
      'Do',
      'Do#',
      'Ré',
      'Ré#',
      'Mi',
      'Fa',
      'Fa#',
      'Sol',
      'Sol#',
      'La',
      'La#',
      'Si',
    ]);
    expect(midiToPitch(-3)).toMatchObject({ midi: 0, label: 'Do-1' });
    expect(midiToPitch(200)).toMatchObject({ midi: 127, label: 'Sol9' });
  });

  it('garde les cents dans [−50, +50) et retourne null pour les entrées invalides', () => {
    for (let midi = 0; midi <= 127; midi += 0.01) {
      const pitch = midiToPitch(midi);
      expect(pitch).not.toBeNull();
      expect(pitch?.cents).toBeGreaterThanOrEqual(-50);
      expect(pitch?.cents).toBeLessThan(50);
      expect(Number.isFinite(pitch?.cents)).toBe(true);
    }
    expect(midiToPitch(Number.NaN)).toBeNull();
    expect(midiToPitch(Number.POSITIVE_INFINITY)).toBeNull();
    expect(hzToMidi(0)).toBeNull();
    expect(hzToMidi(-440)).toBeNull();
    expect(hzToMidi(Number.NaN)).toBeNull();
    expect(midiToHz(Number.NaN)).toBeNull();
    expect(midiToHz(69)).toBeCloseTo(440, 10);
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([1, Number.NaN, 3])).toBe(2);
    expect(exponentialSmooth(null, 69, 0.5)).toBe(69);
    expect(exponentialSmooth(69, 71, 0.5)).toBe(70);
    expect(exponentialSmooth(69, Number.NaN, 0.5)).toBe(69);
  });
});

describe('PitchTracker — seuils, maintien et silence', () => {
  it('produit une note stable sur 440 Hz avec des cents cohérents', () => {
    const tracker = new PitchTracker();
    const outputs = feedHz(tracker, 440, 8);
    for (const output of outputs) {
      expect(output).toMatchObject({
        state: 'voice',
        midi: 69,
        note: 'La',
        octave: 4,
        label: 'La4',
        held: false,
      });
      expect(output.cents ?? 1).toBeCloseTo(0, 3);
      expect(output.hz ?? 0).toBeCloseTo(440, 1);
      expect(output.clarte).toBe(0.95);
      expect(output.rms).toBe(0.2);
    }
  });

  it('ne crée pas de note stable sous les seuils de clarté ou de RMS', () => {
    const tracker = new PitchTracker({ minClarity: 0.55, minRms: 0.01 });
    const lowClarity = tracker.process(raw(440, 0, { clarte: 0.3 }));
    expect(lowClarity.state).toBe('silence');
    expect(lowClarity.midi).toBeNull();
    const lowRms = tracker.process(raw(440, 0.02, { rms: 0.004 }));
    expect(lowRms.state).toBe('silence');
    expect(lowRms.midi).toBeNull();
    expect(lowRms.cents).toBeNull();

    const finite = tracker.process(
      raw(Number.NaN, Number.NaN, { clarte: Number.NaN, rms: Number.NaN }),
    );
    expect(finite.state).toBe('silence');
    expect(Number.isFinite(finite.timestamp)).toBe(true);
    expect(Number.isFinite(finite.clarte)).toBe(true);
    expect(Number.isFinite(finite.rms)).toBe(true);
  });

  it('maintient une voix fiable 150 ms avant de déclarer le silence', () => {
    const tracker = new PitchTracker({ holdMs: 150 });
    feedHz(tracker, 440, 5, 0);
    const lastVoiceTime = 0.08;

    for (const offsetMs of [20, 60, 100, 140, 150]) {
      const output = tracker.process(
        raw(0, lastVoiceTime + offsetMs / 1000, { clarte: 0.1, rms: 0.001 }),
      );
      expect(output.state).toBe('voice');
      expect(output.held).toBe(true);
      expect(output.label).toBe('La4');
      expect(output.cents).toBeCloseTo(0, 3);
    }

    const silence = tracker.process(raw(0, lastVoiceTime + 151 / 1000, { clarte: 0.05, rms: 0 }));
    expect(silence.state).toBe('silence');
    expect(silence.midi).toBeNull();
    expect(silence.label).toBeNull();
    expect(silence.held).toBe(false);
  });

  it('retrouve immédiatement une voix après le silence sans garder l’ancien lissage', () => {
    const tracker = new PitchTracker();
    feedHz(tracker, 440, 4, 0);
    tracker.process(raw(0, 0.5));
    const restarted = tracker.process(raw(523.25, 0.52));
    expect(restarted.label).toBe('Do5');
  });
});

describe('PitchTracker — lissage et vibrato', () => {
  it('réduit l’écart-type des cents sur un vibrato simulé sans latence excessive', () => {
    const tracker = new PitchTracker({ medianWindow: 5, emaAlpha: 0.35 });
    const rawCents: number[] = [];
    const smoothedCents: number[] = [];
    for (let index = 0; index < 100; index += 1) {
      const timestamp = (index * 20) / 1000;
      const cents = 50 * Math.sin(2 * Math.PI * 5.5 * timestamp);
      const hz = 440 * 2 ** (cents / 1200);
      rawCents.push(((hzToMidi(hz) ?? 69) - 69) * 100);
      const output = tracker.process(raw(hz, timestamp));
      smoothedCents.push(output.cents ?? 0);
      expect(output.label).toBe('La4');
      expect(output.cents ?? 0).toBeGreaterThanOrEqual(-50);
      expect(output.cents ?? 0).toBeLessThan(50);
    }
    const rawSlice = rawCents.slice(10);
    const smoothedSlice = smoothedCents.slice(10);
    const std = (values: number[]) => {
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
    };
    expect(std(smoothedSlice)).toBeLessThan(std(rawSlice) * 0.7);

    // Transition légitime : la nouvelle note est affichée en moins de 120 ms.
    const stepTracker = new PitchTracker();
    feedHz(stepTracker, 440, 10, 0);
    const stepOutputs: PitchTrackerOutput[] = [];
    for (let index = 0; index < 10; index += 1) {
      stepOutputs.push(stepTracker.process(raw(493.88, 0.2 + index * 0.02)));
    }
    const firstDo = stepOutputs.findIndex((output) => output.label === 'Si4');
    expect(firstDo).toBeGreaterThanOrEqual(0);
    expect(firstDo).toBeLessThanOrEqual(5);
  });
});
