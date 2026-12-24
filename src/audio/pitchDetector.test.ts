import { describe, expect, it } from 'vitest';
import { estimatePitch, YinPitchDetector } from './pitchDetector';
import { PitchWorkletCore } from './pitchWorkletCore';

const SAMPLE_RATE = 48000;

function sine(
  frequency: number,
  length: number,
  amplitude = 0.5,
  phase = 0,
  harmonics: readonly number[] = [],
): Float32Array {
  const samples = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const angle = (2 * Math.PI * frequency * index) / SAMPLE_RATE + phase;
    let value = Math.sin(angle);
    for (let harmonic = 0; harmonic < harmonics.length; harmonic += 1) {
      value += (harmonics[harmonic] ?? 0) * Math.sin((harmonic + 2) * angle);
    }
    samples[index] = amplitude * value;
  }
  return samples;
}

function centsError(measured: number, reference: number): number {
  return 1200 * Math.log2(measured / reference);
}

function createRandom(seed = 123456789): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function whiteNoise(length: number, amplitude: number, seed = 42): Float32Array {
  const random = createRandom(seed);
  const samples = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    samples[index] = amplitude * (random() * 2 - 1);
  }
  return samples;
}

function generateVariableTone(
  durationSeconds: number,
  frequencyAt: (time: number) => number,
  options: {
    amplitude?: number;
    noise?: number;
    seed?: number;
    harmonics?: readonly number[];
  } = {},
): Float32Array {
  const amplitude = options.amplitude ?? 0.4;
  const noise = options.noise ?? 0;
  const harmonics = options.harmonics ?? [];
  const random = createRandom(options.seed ?? 99);
  const length = Math.floor(durationSeconds * SAMPLE_RATE);
  const samples = new Float32Array(length);
  let phase = 0;
  for (let index = 0; index < length; index += 1) {
    const time = index / SAMPLE_RATE;
    const frequency = frequencyAt(time);
    phase += (2 * Math.PI * frequency) / SAMPLE_RATE;
    let value = Math.sin(phase);
    for (let harmonic = 0; harmonic < harmonics.length; harmonic += 1) {
      value += (harmonics[harmonic] ?? 0) * Math.sin((harmonic + 2) * phase);
    }
    samples[index] = amplitude * value + noise * (random() * 2 - 1);
  }
  return samples;
}

function collectEstimates(
  signal: Float32Array,
  hopSize = 1024,
): ReturnType<PitchWorkletCore['push']> {
  const core = new PitchWorkletCore({ sampleRate: SAMPLE_RATE, hopSize, windowSize: 2048 });
  const frames = [];
  for (let offset = 0; offset < signal.length; offset += hopSize) {
    const chunk = signal.subarray(offset, Math.min(signal.length, offset + hopSize));
    frames.push(...core.push(chunk));
  }
  return frames;
}

function expectFinitePitch(pitch: { hz: number; clarte: number; rms: number; timestamp: number }) {
  expect(Number.isFinite(pitch.hz)).toBe(true);
  expect(Number.isFinite(pitch.clarte)).toBe(true);
  expect(Number.isFinite(pitch.rms)).toBe(true);
  expect(Number.isFinite(pitch.timestamp)).toBe(true);
  expect(pitch.hz).toBeGreaterThanOrEqual(0);
  expect(pitch.clarte).toBeGreaterThanOrEqual(0);
  expect(pitch.clarte).toBeLessThanOrEqual(1);
}

describe('détecteur YIN — sinus et timbre', () => {
  it('estime un sinus pur de 440 Hz à moins de 10 cents sur 95 % des trames', () => {
    const detector = new YinPitchDetector({ sampleRate: SAMPLE_RATE });
    const estimates = [];
    for (let frame = 0; frame < 60; frame += 1) {
      const phase = (frame * 0.37) % (Math.PI * 2);
      estimates.push(detector.estimate(sine(440, 2048, 0.5, phase), frame * 0.02));
    }
    const accurate = estimates.filter(
      (estimate) => estimate.hz > 0 && Math.abs(centsError(estimate.hz, 440)) < 10,
    );
    expect(accurate.length / estimates.length).toBeGreaterThanOrEqual(0.95);
    expect(accuracyRatio(estimates, 440)).toBeGreaterThanOrEqual(0.95);
    for (const estimate of estimates) expectFinitePitch(estimate);
    const first = estimates[0];
    expect(first?.hz).toBeCloseTo(440, 0);
    expect(Math.abs(centsError(first?.hz ?? 0, 440))).toBeLessThan(10);
    expect(first?.clarte).toBeGreaterThan(0.9);
    expect(first?.timestamp).toBe(0);
  });

  it('reconnaît la fondamentale d’un timbre harmonique sans erreur d’octave ni de quinte', () => {
    const detector = new YinPitchDetector({ sampleRate: SAMPLE_RATE });
    const estimates = [];
    for (let frame = 0; frame < 50; frame += 1) {
      const phase = (frame * 0.21) % (Math.PI * 2);
      estimates.push(
        detector.estimate(sine(440, 2048, 0.35, phase, [0.6, 0.4, 0.25, 0.15]), frame * 0.02),
      );
    }
    const accurate = accuracyRatio(estimates, 440);
    expect(accurate).toBeGreaterThanOrEqual(0.95);
    for (const estimate of estimates) {
      expectFinitePitch(estimate);
      if (estimate.hz > 0) {
        expect(estimate.hz).toBeGreaterThan(400);
        expect(estimate.hz).toBeLessThan(480);
      }
    }
  });

  it('suit un glissando et un vibrato sans saut d’octave hors transition', () => {
    const glissando = generateVariableTone(1.2, (time) => 220 + (220 * time) / 1.2);
    const glissandoFrames = collectEstimates(glissando);
    const glissandoPitches = glissandoFrames
      .map((frame) => frame.pitch)
      .filter((pitch) => pitch.hz > 0);
    expect(glissandoPitches.length).toBeGreaterThan(25);
    for (let index = 1; index < glissandoPitches.length; index += 1) {
      const previous = glissandoPitches[index - 1]?.hz ?? 0;
      const current = glissandoPitches[index]?.hz ?? 0;
      expect(current / previous).toBeGreaterThan(0.9);
      expect(current / previous).toBeLessThan(1.12);
    }
    expect(glissandoPitches[0]?.hz ?? 0).toBeGreaterThan(200);
    expect(glissandoPitches[glissandoPitches.length - 1]?.hz ?? 0).toBeGreaterThan(420);

    const vibrato = generateVariableTone(1.2, (time) => {
      const cents = 50 * Math.sin(2 * Math.PI * 5.5 * time);
      return 440 * 2 ** (cents / 1200);
    });
    const vibratoPitches = collectEstimates(vibrato)
      .map((frame) => frame.pitch)
      .filter((pitch) => pitch.hz > 0);
    expect(vibratoPitches.length).toBeGreaterThan(30);
    for (let index = 1; index < vibratoPitches.length; index += 1) {
      const previous = vibratoPitches[index - 1]?.hz ?? 0;
      const current = vibratoPitches[index]?.hz ?? 0;
      expect(current / previous).toBeGreaterThan(0.95);
      expect(current / previous).toBeLessThan(1.05);
    }
    for (const pitch of vibratoPitches) {
      expect(Math.abs(centsError(pitch.hz, 440))).toBeLessThan(120);
    }
  });
});

function accuracyRatio(estimates: readonly { hz: number }[], referenceHz: number): number {
  const accurate = estimates.filter(
    (estimate) => estimate.hz > 0 && Math.abs(centsError(estimate.hz, referenceHz)) < 10,
  );
  return accurate.length / estimates.length;
}

describe('détecteur YIN — bruit, silence et valeurs invalides', () => {
  it('ne produit aucune note stable sur du bruit blanc et un silence', () => {
    const detector = new YinPitchDetector({ sampleRate: SAMPLE_RATE });
    const noiseEstimates = [];
    for (let frame = 0; frame < 40; frame += 1) {
      const noise = whiteNoise(2048, 0.4, 100 + frame);
      noiseEstimates.push(detector.estimate(noise, frame * 0.02));
    }
    for (const estimate of noiseEstimates) {
      expectFinitePitch(estimate);
      const stable = estimate.hz > 0 && estimate.clarte >= 0.55;
      expect(stable).toBe(false);
      expect(estimate.clarte).toBeLessThan(0.55);
    }

    const silence = detector.estimate(new Float32Array(2048), 1.5);
    expect(silence.hz).toBe(0);
    expect(silence.clarte).toBe(0);
    expect(silence.rms).toBe(0);
    expect(silence.timestamp).toBe(1.5);
  });

  it('rejette les fréquences hors 65–1200 Hz au lieu de les replier', () => {
    const detector = new YinPitchDetector({ sampleRate: SAMPLE_RATE });
    const low = detector.estimate(sine(40, 2048, 0.5));
    const high = detector.estimate(sine(2000, 2048, 0.5));
    expect(low.hz).toBe(0);
    expect(high.hz).toBe(0);
    expectFinitePitch(low);
    expectFinitePitch(high);

    const minLow = detector.estimate(sine(70, 2048, 0.5));
    const maxHigh = detector.estimate(sine(1100, 2048, 0.5));
    expect(minLow.hz).toBeGreaterThan(65);
    expect(minLow.hz).toBeLessThan(75);
    expect(maxHigh.hz).toBeGreaterThan(1050);
    expect(maxHigh.hz).toBeLessThan(1150);
  });

  it('ne produit jamais NaN ou de valeur non finie même sur des entrées corrompues', () => {
    const detector = new YinPitchDetector({ sampleRate: SAMPLE_RATE });
    const corrupted = new Float32Array(2048);
    corrupted[0] = Number.NaN;
    corrupted[1] = Number.POSITIVE_INFINITY;
    corrupted[2] = Number.NEGATIVE_INFINITY;
    corrupted[3] = 1e30;
    for (let index = 4; index < corrupted.length; index += 1) {
      corrupted[index] = (index % 17) / 17 - 0.5;
    }
    const estimate = detector.estimate(corrupted, Number.NaN);
    expectFinitePitch(estimate);
    expect(estimate.timestamp).toBe(0);

    const empty = detector.estimate(new Float32Array(0));
    expectFinitePitch(empty);
    expect(empty.hz).toBe(0);

    const weirdOptions = new YinPitchDetector({
      sampleRate: Number.NaN,
      minHz: -10,
      maxHz: Number.POSITIVE_INFINITY,
      threshold: Number.NaN,
      minClarity: 5,
      minRms: -2,
    });
    expectFinitePitch(weirdOptions.estimate(sine(440, 2048)));
  });

  it('mesure un coût CPU par trame compatible avec la cadence temps réel', () => {
    const detector = new YinPitchDetector({ sampleRate: SAMPLE_RATE });
    const frame = sine(440, 2048, 0.5, 0, [0.4, 0.2]);
    // Échauffement JIT.
    for (let index = 0; index < 5; index += 1) detector.estimate(frame);
    const iterations = 60;
    const start = performance.now();
    for (let index = 0; index < iterations; index += 1) detector.estimate(frame);
    const averageMs = (performance.now() - start) / iterations;
    // Large marge pour les runners CI ; la valeur mesurée est documentée dans le README.
    expect(averageMs).toBeLessThan(12);
  });
});

describe('détecteur YIN — API ponctuelle', () => {
  it('expose une fonction pure et un horodatage fiable', () => {
    const estimate = estimatePitch(sine(261.63, 2048), { sampleRate: SAMPLE_RATE }, 0.42);
    expect(estimate.hz).toBeCloseTo(261.63, 0);
    expect(estimate.timestamp).toBe(0.42);
    expect(estimate.clarte).toBeGreaterThan(0.9);
  });
});
