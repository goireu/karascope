import { describe, expect, it } from 'vitest';
import {
  MAX_TRANSPOSE_SEMITONES,
  MIN_TRANSPOSE_SEMITONES,
  clampTransposeSemitones,
  estimateTransposeWorkBytes,
  isTransposableBuffer,
  pitchShiftChannels,
  resampleChannel,
  timeStretchChannel,
  transposeMidi,
  transposeRatio,
} from './pitchShift';

function sine(
  frequency: number,
  sampleRate: number,
  seconds: number,
  amplitude = 0.6,
): Float32Array {
  const length = Math.round(sampleRate * seconds);
  const samples = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    samples[index] = amplitude * Math.sin((2 * Math.PI * frequency * index) / sampleRate);
  }
  return samples;
}

/** Estimation de fréquence par autocorrélation sur une portion stable du signal. */
function estimateFrequency(
  signal: Float32Array,
  sampleRate: number,
  minHz: number,
  maxHz: number,
): number {
  const start = Math.floor(signal.length * 0.3);
  const size = Math.min(Math.floor(signal.length * 0.3), 8192);
  const minLag = Math.max(1, Math.floor(sampleRate / maxHz));
  const maxLag = Math.min(size - 2, Math.ceil(sampleRate / minHz));
  let bestLag = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let sum = 0;
    let energyA = 0;
    let energyB = 0;
    for (let index = 0; index < Math.min(2048, size - lag); index += 1) {
      const a = signal[start + index] ?? 0;
      const b = signal[start + index + lag] ?? 0;
      sum += a * b;
      energyA += a * a;
      energyB += b * b;
    }
    const denominator = Math.sqrt(energyA * energyB);
    const score = denominator > 1e-9 ? sum / denominator : 0;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  return sampleRate / bestLag;
}

function centsError(actual: number, expected: number): number {
  return Math.abs(1200 * Math.log2(actual / expected));
}

describe('Transposition hors ligne — primitives (#61)', () => {
  it('borne les demi-tons à ±6 et calcule le ratio et les MIDI', () => {
    expect(clampTransposeSemitones(-99)).toBe(MIN_TRANSPOSE_SEMITONES);
    expect(clampTransposeSemitones(99)).toBe(MAX_TRANSPOSE_SEMITONES);
    expect(clampTransposeSemitones(2.4)).toBe(2);
    expect(clampTransposeSemitones(Number.NaN)).toBe(0);
    expect(transposeRatio(6)).toBeCloseTo(2 ** 0.5, 5);
    expect(transposeRatio(12)).toBeCloseTo(2 ** 0.5, 5);
    expect(transposeRatio(0)).toBe(1);
    expect(transposeMidi(60, 2)).toBe(62);
    expect(transposeMidi(60, -3)).toBe(57);
    expect(transposeMidi(126, 6)).toBe(127);
    expect(transposeMidi(1, -6)).toBe(0);
  });

  it('détecte un tampon transposable et estime le volume de travail', () => {
    expect(isTransposableBuffer(null)).toBe(false);
    expect(isTransposableBuffer({ duration: 10 })).toBe(false);
    const channel = new Float32Array(4);
    expect(
      isTransposableBuffer({
        sampleRate: 48000,
        numberOfChannels: 1,
        length: 4,
        getChannelData: () => channel,
      }),
    ).toBe(true);
    expect(estimateTransposeWorkBytes(1000, 2)).toBe(1000 * 2 * 4 * 4);
    expect(estimateTransposeWorkBytes(Number.NaN, 0)).toBe(0);
  });

  it('étire puis rééchantillonne en conservant la durée exacte', () => {
    const sampleRate = 48000;
    const source = sine(440, sampleRate, 0.35);
    const stretched = timeStretchChannel(source, 1.2, sampleRate);
    expect(stretched.length).toBe(Math.round(source.length * 1.2));
    const resampled = resampleChannel(stretched, 1.2, source.length);
    expect(resampled.length).toBe(source.length);
    expect(resampled.every((value) => Number.isFinite(value))).toBe(true);
    const empty = pitchShiftChannels([], 48000, 2);
    expect(empty.channels).toEqual([]);
  });

  it('transpose +2 et −3 demi-tons sans changer la durée ni le tempo', () => {
    const sampleRate = 48000;
    const source = sine(440, sampleRate, 0.5);
    for (const semitones of [2, -3, 6, -6]) {
      const result = pitchShiftChannels([source], sampleRate, semitones);
      expect(result.channels).toHaveLength(1);
      const shifted = result.channels[0]!;
      expect(shifted.length).toBe(source.length);
      expect(result.durationSeconds).toBeCloseTo(source.length / sampleRate, 8);
      const expectedHz = 440 * 2 ** (semitones / 12);
      const actualHz = estimateFrequency(shifted, sampleRate, 150, 1200);
      expect(centsError(actualHz, expectedHz), `${semitones} demi-tons`).toBeLessThan(25);
      const peak = shifted.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
      expect(peak).toBeGreaterThan(0.2);
      expect(peak).toBeLessThan(1.2);
    }
  });

  it('laisse le signal identique à 0 demi-ton et traite plusieurs canaux', () => {
    const left = sine(330, 48000, 0.1);
    const right = sine(550, 48000, 0.1);
    const unchanged = pitchShiftChannels([left, right], 48000, 0);
    expect(unchanged.channels).toHaveLength(2);
    expect(Array.from(unchanged.channels[0]!.slice(0, 10))).toEqual(Array.from(left.slice(0, 10)));
    const both = pitchShiftChannels([left, right], 48000, 2);
    expect(both.channels).toHaveLength(2);
    expect(both.channels[1]!.length).toBe(right.length);
  });
});
