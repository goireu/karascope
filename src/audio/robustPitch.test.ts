import { describe, expect, it } from 'vitest';
import {
  AdaptiveNoiseFloor,
  RobustPitchTracker,
  sensitivityToNoiseMultiplier,
} from './robustPitch';
import { PitchWorkletCore } from './pitchWorkletCore';
import type { RawPitchFrame } from './pitchDetector';

const SAMPLE_RATE = 48000;

function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function noisyTone(
  durationSeconds: number,
  frequencyAt: (time: number) => number,
  snrDb: number | null,
  amplitude = 0.35,
  harmonics: readonly number[] = [],
): Float32Array {
  const length = Math.floor(durationSeconds * SAMPLE_RATE);
  const samples = new Float32Array(length);
  const random = createRandom(4242);
  const signalRms = amplitude / Math.SQRT2;
  const noiseRms = snrDb === null ? 0 : signalRms / 10 ** (snrDb / 20);
  const noiseAmplitude = noiseRms * Math.sqrt(3);
  let phase = 0;
  for (let index = 0; index < length; index += 1) {
    const time = index / SAMPLE_RATE;
    phase += (2 * Math.PI * frequencyAt(time)) / SAMPLE_RATE;
    let value = Math.sin(phase);
    for (let harmonic = 0; harmonic < harmonics.length; harmonic += 1) {
      value += (harmonics[harmonic] ?? 0) * Math.sin((harmonic + 2) * phase);
    }
    samples[index] = amplitude * value + noiseAmplitude * (random() * 2 - 1);
  }
  return samples;
}

function sineFrame(
  hz: number,
  timestamp: number,
  overrides: Partial<RawPitchFrame> = {},
): RawPitchFrame {
  return { hz, clarte: 0.95, rms: 0.2, timestamp, ...overrides };
}

describe('AdaptiveNoiseFloor', () => {
  it('monte vers un bruit plus fort en moins de deux secondes puis redescend', () => {
    const floor = new AdaptiveNoiseFloor({ initialFloor: 0.002 });
    let timestamp = 0;
    for (let index = 0; index < 50; index += 1) {
      floor.observe(0.002, 0.1, timestamp);
      timestamp += 0.02;
    }
    expect(floor.floor).toBeCloseTo(0.002, 4);

    const jumpStart = timestamp;
    while (timestamp - jumpStart < 1.8 - 1e-9) {
      floor.observe(0.08, 0.1, timestamp);
      timestamp += 0.02;
    }
    expect(floor.floor).toBeGreaterThan(0.08 * 0.9);
    expect(floor.floor).toBeLessThanOrEqual(0.08);

    const dropStart = timestamp;
    while (timestamp - dropStart < 1.8 - 1e-9) {
      floor.observe(0.002, 0.1, timestamp);
      timestamp += 0.02;
    }
    expect(floor.floor).toBeLessThan(0.004);
    expect(floor.floor).toBeGreaterThanOrEqual(0);
  });

  it('n’absorbe pas une voix douce et stable quand la clarté est bonne', () => {
    const floor = new AdaptiveNoiseFloor({ initialFloor: 0.003 });
    let timestamp = 0;
    for (let index = 0; index < 100; index += 1) {
      floor.observe(0.03, 0.95, timestamp);
      timestamp += 0.02;
    }
    expect(floor.floor).toBeCloseTo(0.003, 5);
  });

  it('borne la sensibilité et reste robuste aux valeurs invalides', () => {
    expect(sensitivityToNoiseMultiplier(0)).toBeGreaterThan(sensitivityToNoiseMultiplier(1));
    expect(sensitivityToNoiseMultiplier(-5)).toBeGreaterThanOrEqual(1.6);
    expect(sensitivityToNoiseMultiplier(5)).toBeLessThanOrEqual(3.2);
    const floor = new AdaptiveNoiseFloor();
    expect(floor.observe(Number.NaN, Number.NaN, Number.NaN)).toBeGreaterThanOrEqual(0);
    floor.reset();
    expect(floor.floor).toBeCloseTo(0.002, 6);
    floor.reset(0);
    expect(floor.floor).toBe(0);
  });
});

describe('RobustPitchTracker — octave et bruit', () => {
  it('ignore un saut d’octave isolé d’une trame', () => {
    const tracker = new RobustPitchTracker({ octaveConfirmFrames: 3 });
    const outputs = [];
    for (let index = 0; index < 10; index += 1) {
      outputs.push(tracker.process(sineFrame(440, index * 0.02)));
    }
    outputs.push(tracker.process(sineFrame(880, 0.2)));
    for (let index = 11; index < 20; index += 1) {
      outputs.push(tracker.process(sineFrame(440, index * 0.02)));
    }
    expect(outputs.every((output) => output.label === 'La4')).toBe(true);
    expect(outputs.every((output) => output.midi === 69)).toBe(true);
  });

  it('finit par accepter un vrai changement d’octave maintenu', () => {
    const tracker = new RobustPitchTracker({ octaveConfirmFrames: 3 });
    for (let index = 0; index < 8; index += 1) tracker.process(sineFrame(440, index * 0.02));
    const outputs = [];
    for (let index = 0; index < 10; index += 1) {
      outputs.push(tracker.process(sineFrame(880, 0.16 + index * 0.02)));
    }
    const last = outputs[outputs.length - 1];
    expect(last?.label).toBe('La5');
    expect(last?.midi).toBe(81);
  });

  it('suit un vibrato de ±50 cents à 5,5 Hz sans créer de notes distinctes', () => {
    const tracker = new RobustPitchTracker();
    const labels = new Set<string>();
    for (let index = 0; index < 120; index += 1) {
      const time = (index * 20) / 1000;
      const cents = 50 * Math.sin(2 * Math.PI * 5.5 * time);
      const hz = 440 * 2 ** (cents / 1200);
      const output = tracker.process(sineFrame(hz, time));
      if (output.label) labels.add(output.label);
    }
    expect(Array.from(labels)).toEqual(['La4']);
  });

  it('suit les transitions légitimes et les silences', () => {
    const tracker = new RobustPitchTracker();
    for (let index = 0; index < 8; index += 1) tracker.process(sineFrame(440, index * 0.02));
    const transition = [];
    for (let index = 0; index < 8; index += 1) {
      transition.push(tracker.process(sineFrame(523.25, 0.16 + index * 0.02)));
    }
    expect(transition[transition.length - 1]?.label).toBe('Do5');
    let lastOutput = transition[transition.length - 1];
    for (let index = 0; index < 9; index += 1) {
      lastOutput = tracker.process(sineFrame(0, 0.32 + index * 0.02, { clarte: 0, rms: 0 }));
      if (index <= 6) expect(lastOutput.state).toBe('voice');
    }
    expect(lastOutput?.state).toBe('silence');
    expect(lastOutput?.label).toBeNull();
  });
});

describe('RobustPitchTracker — sinus bruité et YIN', () => {
  it('garde la même note sur au moins 90 % des trames stables à 10 dB de SNR', () => {
    const signal = noisyTone(2.2, () => 440, 10, 0.35);
    const core = new PitchWorkletCore({ sampleRate: SAMPLE_RATE, hopSize: 1024, windowSize: 2048 });
    const tracker = new RobustPitchTracker();
    const frames = [];
    for (let offset = 0; offset < signal.length; offset += 1024) {
      const chunk = signal.subarray(offset, Math.min(signal.length, offset + 1024));
      for (const frame of core.push(chunk)) {
        frames.push({ pitch: frame.pitch, output: tracker.process(frame.pitch) });
      }
    }
    const stable = frames.slice(10);
    const la4 = stable.filter(({ output }) => output.state === 'voice' && output.label === 'La4');
    expect(la4.length / stable.length).toBeGreaterThanOrEqual(0.9);
    for (const { output } of stable) {
      if (output.state === 'voice') expect(Number.isFinite(output.cents)).toBe(true);
    }
  });

  it('reste stable sur un timbre harmonique bruité à 20 dB', () => {
    const signal = noisyTone(1.2, () => 220, 20, 0.3, [0.5, 0.3, 0.2]);
    const core = new PitchWorkletCore({ sampleRate: SAMPLE_RATE, hopSize: 1024, windowSize: 2048 });
    const tracker = new RobustPitchTracker();
    const labels: string[] = [];
    for (let offset = 0; offset < signal.length; offset += 1024) {
      const chunk = signal.subarray(offset, Math.min(signal.length, offset + 1024));
      for (const frame of core.push(chunk)) {
        const output = tracker.process(frame.pitch);
        if (output.state === 'voice') labels.push(output.label ?? '');
      }
    }
    const la3 = labels.filter((label) => label === 'La3').length;
    expect(la3 / Math.max(1, labels.length)).toBeGreaterThanOrEqual(0.9);
  });
});
