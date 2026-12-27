/**
 * Génération automatique de partition cible dans le navigateur.
 *
 * Port TypeScript local et déterministe des algorithmes de référence Python
 * (`f0.py`, `quantize.py`, `align.py`) : rééchantillonnage mono 16 kHz,
 * F0 par autocorrélation par trame (25 ms), quantification en notes MIDI et
 * alignement syllabique. Aucun backend, réseau, WebAssembly, modèle ou code
 * Python n'est utilisé : seuls des calculs purs JavaScript s'exécutent.
 */

import type { Alignment, Chart, LyricsLine, PitchPoint, TargetNote } from '../song/types';
import { validateChart } from '../song/validation';
import { alignLyrics } from './align';
import { fftRadix2 } from './fft';

export const TARGET_SAMPLE_RATE = 16000;
export const DEFAULT_FRAME_SIZE = 1024;
export const DEFAULT_HOP_MS = 25;
export const MIN_AUDIO_DURATION_SECONDS = 0.5;
export const SILENCE_RMS_THRESHOLD = 1e-4;

export type AutoChartErrorCode =
  | 'SILENT_AUDIO'
  | 'TOO_SHORT'
  | 'NO_VOICE'
  | 'NO_LYRICS'
  | 'LYRICS_OUT_OF_RANGE'
  | 'AUDIO_UNUSABLE'
  | 'GENERATION_FAILED';

/** Erreur de génération avec code stable et message français prêt à afficher. */
export class AutoChartError extends Error {
  readonly code: AutoChartErrorCode;

  constructor(code: AutoChartErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AutoChartError';
    this.code = code;
  }
}

/** Erreur d'annulation (nom standard `AbortError`, message français). */
export class AutoChartAbortError extends Error {
  constructor() {
    super('Génération de la partition annulée.');
    this.name = 'AbortError';
  }
}

export function isAutoChartAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

export type AutoChartPhase = 'prepare' | 'pitch' | 'notes' | 'alignment' | 'validate';

export interface AutoChartProgress {
  readonly phase: AutoChartPhase;
  /** Avancement entre 0 et 1. */
  readonly ratio: number;
  /** Message court en français pour l'interface. */
  readonly message: string;
}

export interface AutoChartAudioSamples {
  readonly samples: Float32Array;
  readonly sampleRate: number;
  readonly duration: number;
}

export interface GenerateChartInput {
  title: string;
  artist?: string;
  id?: string;
  audio: AutoChartAudioSamples;
  lyrics: readonly LyricsLine[];
}

export interface GenerateChartOptions {
  signal?: AbortSignal;
  onProgress?: (progress: AutoChartProgress) => void;
  includePitchCurve?: boolean;
  /** Intervalle de trames entre deux cessions au navigateur (défaut : 24). */
  yieldEveryFrames?: number;
}

export interface F0Frame {
  readonly t: number;
  readonly hz: number;
  readonly confidence: number;
}

export interface QuantizeParams {
  minVoicing: number;
  minNoteMs: number;
  medianFilterMs: number;
  bridgeGapMs: number;
  gridMs: number;
  hysteresisCents: number;
}

export const DEFAULT_QUANTIZE_PARAMS: Readonly<QuantizeParams> = {
  minVoicing: 0.5,
  minNoteMs: 80,
  medianFilterMs: 50,
  bridgeGapMs: 50,
  gridMs: 0,
  hysteresisCents: 15,
};

export interface QuantizeSummary {
  notesCount: number;
  duration: number;
  frames: number;
  voicedFrames: number;
  meanConfidence: number;
}

export interface QuantizeResult {
  notes: TargetNote[];
  pitchCurve?: PitchPoint[];
  summary: QuantizeSummary;
}

const MIN_SEMITONE = 0;
const MAX_SEMITONE = 127;

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function round4(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

function roundMidi(value: number): number {
  return Math.floor(value + 0.5);
}

function hzToMidi(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  if (sorted.length % 2 === 1) return upper;
  const lower = sorted[middle - 1] ?? upper;
  return (lower + upper) / 2;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new AutoChartAbortError();
}

function nextBrowserTurn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** Rééchantillonne un signal mono vers 16 kHz (même logique que `resample_mono`). */
export function resampleMono(
  samples: Float32Array,
  sourceRate: number,
  targetRate: number,
): Float32Array {
  if (sourceRate === targetRate) return samples;
  if (targetRate <= 0 || sourceRate <= 0) {
    throw new AutoChartError(
      'AUDIO_UNUSABLE',
      "La fréquence d'échantillonnage de l'audio est invalide.",
    );
  }
  if (sourceRate % targetRate === 0) {
    const factor = sourceRate / targetRate;
    if (factor <= 16) {
      const limit = samples.length - (samples.length % factor);
      const out = new Float32Array(Math.floor(limit / factor));
      const inv = 1 / factor;
      let outIndex = 0;
      for (let index = 0; index < limit; index += factor) {
        let sum = 0;
        for (let offset = 0; offset < factor; offset += 1) {
          sum += samples[index + offset] ?? 0;
        }
        out[outIndex] = sum * inv;
        outIndex += 1;
      }
      return out;
    }
  }
  const ratio = sourceRate / targetRate;
  const outCount = Math.max(1, Math.round((samples.length * targetRate) / sourceRate));
  const out = new Float32Array(outCount);
  const last = samples.length - 1;
  for (let index = 0; index < outCount; index += 1) {
    const position = index * ratio;
    const left = Math.floor(position);
    const fraction = position - left;
    if (left >= last) {
      out[index] = samples[last] ?? 0;
    } else {
      const a = samples[left] ?? 0;
      const b = samples[left + 1] ?? 0;
      out[index] = a + (b - a) * fraction;
    }
  }
  return out;
}

const hannCache = new Map<number, Float64Array>();

function hannWindow(size: number): Float64Array {
  const cached = hannCache.get(size);
  if (cached) return cached;
  const window = new Float64Array(size);
  if (size === 1) {
    window[0] = 1;
  } else {
    for (let index = 0; index < size; index += 1) {
      window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (size - 1));
    }
  }
  hannCache.set(size, window);
  return window;
}

function nextPowerOfTwo(value: number): number {
  let power = 1;
  while (power < value) power <<= 1;
  return power;
}

function frameSizeFor(fmin: number, sampleRate: number): number {
  const needed = Math.ceil((3 * sampleRate) / Math.max(fmin, 1)) + 2;
  return Math.max(DEFAULT_FRAME_SIZE, nextPowerOfTwo(needed));
}

function prepareFrame(
  samples: Float32Array,
  center: number,
  size: number,
  window: Float64Array,
  real: Float64Array,
  imag: Float64Array,
): void {
  const start = center - Math.floor(size / 2);
  const length = samples.length;
  for (let index = 0; index < size; index += 1) {
    const position = start + index;
    const sample = position >= 0 && position < length ? (samples[position] ?? 0) : 0;
    real[index] = sample * (window[index] ?? 0);
    imag[index] = 0;
  }
}

function frameRms(frame: Float64Array): number {
  if (frame.length === 0) return 0;
  let sum = 0;
  for (let index = 0; index < frame.length; index += 1) {
    const value = frame[index] ?? 0;
    sum += value * value;
  }
  return Math.sqrt(sum / frame.length);
}

interface PitchScratch {
  readonly real: Float64Array;
  readonly imag: Float64Array;
  readonly powerReal: Float64Array;
  readonly powerImag: Float64Array;
  readonly cmndf: Float64Array;
}

function createScratch(size: number): PitchScratch {
  return {
    real: new Float64Array(size),
    imag: new Float64Array(size),
    powerReal: new Float64Array(size),
    powerImag: new Float64Array(size),
    cmndf: new Float64Array(size),
  };
}

/**
 * Estimation F0 par autocorrélation (algorithme type YIN) sur une trame.
 * Retourne `hz = 0` si la trame est silencieuse ou non voisée.
 */
export function autocorrelationPitch(
  frame: Float64Array,
  options: { sampleRate: number; fmin: number; fmax: number; size: number },
  scratch?: PitchScratch,
): { hz: number; confidence: number } {
  const { sampleRate, fmin, fmax, size } = options;
  const rms = frameRms(frame);
  if (rms < SILENCE_RMS_THRESHOLD) return { hz: 0, confidence: 0 };
  const buffers = scratch && scratch.real.length === size ? scratch : createScratch(size);
  const { real, imag, powerReal, powerImag, cmndf } = buffers;
  for (let index = 0; index < size; index += 1) {
    real[index] = frame[index] ?? 0;
    imag[index] = 0;
  }
  fftRadix2(real, imag, false);
  for (let index = 0; index < size; index += 1) {
    const re = real[index] ?? 0;
    const im = imag[index] ?? 0;
    powerReal[index] = re * re + im * im;
    powerImag[index] = 0;
  }
  fftRadix2(powerReal, powerImag, true);
  const r0 = powerReal[0] ?? 0;
  if (r0 <= 1e-12) return { hz: 0, confidence: 0 };
  const lagMin = Math.max(1, Math.floor(sampleRate / fmax));
  const lagMax = Math.min(Math.floor(size / 2) - 1, Math.ceil(sampleRate / fmin));
  if (lagMax <= lagMin + 1) return { hz: 0, confidence: 0 };
  let running = 0;
  for (let tau = 1; tau <= lagMax; tau += 1) {
    const difference = Math.max(0, 2 * (r0 - (powerReal[tau] ?? 0)));
    running += difference;
    cmndf[tau - 1] = running > 0 ? (difference * tau) / running : 1;
  }
  let bestTau = lagMin;
  let bestValue = Number.POSITIVE_INFINITY;
  for (let tau = lagMin; tau <= lagMax; tau += 1) {
    const value = cmndf[tau - 1] ?? 1;
    if (tau < lagMax && value < (cmndf[tau - 2] ?? 1) && value <= (cmndf[tau] ?? 1)) {
      if (value < 0.25) {
        bestTau = tau;
        bestValue = value;
        break;
      }
    }
    if (value < bestValue) {
      bestTau = tau;
      bestValue = value;
    }
  }
  let delta = 0;
  if (bestTau > 1 && bestTau < lagMax) {
    const a = cmndf[bestTau - 2] ?? 0;
    const b = cmndf[bestTau - 1] ?? 0;
    const c = cmndf[bestTau] ?? 0;
    const denominator = a - 2 * b + c;
    delta = Math.abs(denominator) > 1e-12 ? (0.5 * (a - c)) / denominator : 0;
    delta = Math.max(-0.5, Math.min(0.5, delta));
  }
  const frequency = sampleRate / (bestTau + delta);
  const confidence = Math.max(0, Math.min(1, 1 - bestValue));
  if (confidence < 0.2 || !Number.isFinite(frequency)) {
    return { hz: 0, confidence };
  }
  return { hz: frequency, confidence };
}

async function extractFrames(
  samples: Float32Array,
  sampleRate: number,
  options: GenerateChartOptions,
  report: (phase: AutoChartPhase, ratio: number, message: string) => void,
): Promise<F0Frame[]> {
  const fmin = 65;
  const fmax = 1200;
  const hopMs = DEFAULT_HOP_MS;
  const size = frameSizeFor(fmin, sampleRate);
  const window = hannWindow(size);
  const hopSamples = Math.max(1, Math.round((sampleRate * hopMs) / 1000));
  const scratch = createScratch(size);
  const frameReal = new Float64Array(size);
  const totalFrames = Math.floor((samples.length - 1) / hopSamples) + 1;
  const yieldEvery = Math.max(1, options.yieldEveryFrames ?? 24);
  const frames: F0Frame[] = [];
  let lastReportedPercent = -1;

  for (let frameIndex = 0; frameIndex < totalFrames; frameIndex += 1) {
    throwIfAborted(options.signal);
    const center = frameIndex * hopSamples;
    prepareFrame(samples, center, size, window, frameReal, scratch.imag);
    // Le tableau `real` de la trame est copié dans scratch.real par autocorrelationPitch.
    const pitch = autocorrelationPitch(frameReal, { sampleRate, fmin, fmax, size }, scratch);
    const confidence = Number.isFinite(pitch.confidence)
      ? Math.max(0, Math.min(1, pitch.confidence))
      : 0;
    const hz = Number.isFinite(pitch.hz) && pitch.hz > 0 ? pitch.hz : 0;
    frames.push({ t: round6(center / sampleRate), hz, confidence });
    const percent = Math.floor((frameIndex / Math.max(1, totalFrames - 1)) * 100);
    if (percent >= lastReportedPercent + 2 || frameIndex === totalFrames - 1) {
      lastReportedPercent = percent;
      report(
        'pitch',
        0.15 + 0.6 * (frameIndex / Math.max(1, totalFrames - 1)),
        `Analyse de la hauteur… ${frameIndex + 1}/${totalFrames} trames`,
      );
    }
    if ((frameIndex + 1) % yieldEvery === 0) {
      await nextBrowserTurn();
      throwIfAborted(options.signal);
    }
  }
  return frames;
}

/** Quantification des trames F0 en notes cibles (port de `quantize.py`). */
export function quantizeFrames(
  inputFrames: readonly F0Frame[],
  options: {
    duration: number;
    params?: QuantizeParams;
    includePitchCurve?: boolean;
  },
): QuantizeResult {
  const params = options.params ?? DEFAULT_QUANTIZE_PARAMS;
  const duration = options.duration;
  const ordered = [...inputFrames].sort((a, b) => a.t - b.t);
  if (ordered.length === 0) {
    return {
      notes: [],
      ...(options.includePitchCurve ? { pitchCurve: [] } : {}),
      summary: {
        notesCount: 0,
        duration: round6(duration),
        frames: 0,
        voicedFrames: 0,
        meanConfidence: 0,
      },
    };
  }
  const differences: number[] = [];
  for (let index = 1; index < ordered.length; index += 1) {
    const current = ordered[index];
    const previous = ordered[index - 1];
    if (current && previous && current.t > previous.t) differences.push(current.t - previous.t);
  }
  let dt = differences.length > 0 ? median(differences) : 0.01;
  if (dt <= 0 || !Number.isFinite(dt)) dt = 0.01;

  const midis: Array<number | null> = [];
  let voicedCount = 0;
  for (const frame of ordered) {
    if (
      Number.isFinite(frame.t) &&
      Number.isFinite(frame.hz) &&
      frame.hz > 0 &&
      Number.isFinite(frame.confidence) &&
      frame.confidence >= params.minVoicing
    ) {
      const midi = hzToMidi(frame.hz);
      if (Number.isFinite(midi) && midi >= MIN_SEMITONE && midi <= MAX_SEMITONE) {
        midis.push(midi);
        voicedCount += 1;
        continue;
      }
    }
    midis.push(null);
  }

  const halfWindow = Math.round(params.medianFilterMs / 1000 / dt / 2);
  const smoothed: Array<number | null> = midis.map((value, index) => {
    if (value === null || halfWindow <= 0) return value;
    const start = Math.max(0, index - halfWindow);
    const end = Math.min(midis.length, index + halfWindow + 1);
    const neighbors: number[] = [];
    for (let neighborIndex = start; neighborIndex < end; neighborIndex += 1) {
      const neighbor = midis[neighborIndex];
      if (neighbor !== null && neighbor !== undefined) neighbors.push(neighbor);
    }
    return neighbors.length > 0 ? median(neighbors) : value;
  });

  const labels: Array<number | null> = [];
  let currentLabel: number | null = null;
  const tolerance = 0.5 + Math.max(0, params.hysteresisCents) / 100;
  for (const value of smoothed) {
    if (value === null) {
      labels.push(null);
      currentLabel = null;
      continue;
    }
    if (currentLabel === null) currentLabel = roundMidi(value);
    else if (Math.abs(value - currentLabel) > tolerance + 1e-9) currentLabel = roundMidi(value);
    labels.push(currentLabel);
  }

  type Run = { label: number | null; start: number; end: number };
  const runsOf = (values: readonly (number | null)[]): Run[] => {
    if (values.length === 0) return [];
    const runs: Run[] = [];
    let start = 0;
    let current = values[0] ?? null;
    for (let index = 1; index < values.length; index += 1) {
      const value = values[index] ?? null;
      if (value !== current) {
        runs.push({ label: current, start, end: index });
        start = index;
        current = value;
      }
    }
    runs.push({ label: current, start, end: values.length });
    return runs;
  };

  const minFrames = Math.max(1, params.minNoteMs / 1000 / dt);
  let changed = true;
  while (changed) {
    changed = false;
    for (const run of runsOf(labels)) {
      if (run.label !== null && run.end - run.start < minFrames) {
        for (let index = run.start; index < run.end; index += 1) labels[index] = null;
        changed = true;
      }
    }
  }

  const runs = runsOf(labels);
  const maxGapFrames = Math.max(0, params.bridgeGapMs / 1000 / dt);
  const compact: Run[] = [];
  let runIndex = 0;
  while (runIndex < runs.length) {
    const run = runs[runIndex];
    if (!run) break;
    const gapRun = runs[runIndex + 1];
    const nextRun = runs[runIndex + 2];
    if (
      run.label !== null &&
      gapRun &&
      nextRun &&
      gapRun.label === null &&
      nextRun.label === run.label &&
      gapRun.end - gapRun.start <= maxGapFrames + 1e-9
    ) {
      compact.push({ label: run.label, start: run.start, end: nextRun.end });
      runIndex += 3;
      continue;
    }
    compact.push(run);
    runIndex += 1;
  }

  const confidenceFor = (startIndex: number, endIndex: number): number => {
    const values: number[] = [];
    for (let index = startIndex; index < endIndex; index += 1) {
      const frame = ordered[index];
      const midi = midis[index];
      if (frame && midi !== null && midi !== undefined && Number.isFinite(frame.confidence)) {
        values.push(frame.confidence);
      }
    }
    if (values.length === 0) return 0;
    return Math.max(0, Math.min(1, values.reduce((sum, value) => sum + value, 0) / values.length));
  };

  interface WorkingNote {
    start: number;
    end: number;
    midi: number;
    confidence: number;
  }
  const notes: WorkingNote[] = [];
  for (const run of compact) {
    if (run.label === null) continue;
    const firstFrame = ordered[run.start];
    const lastFrame = ordered[run.end - 1];
    if (!firstFrame || !lastFrame) continue;
    const startTime = Math.max(0, firstFrame.t - dt / 2);
    const endTime = Math.min(duration, lastFrame.t + dt / 2);
    if (endTime <= startTime) continue;
    if ((endTime - startTime) * 1000 < params.minNoteMs - 1e-6) continue;
    const note: WorkingNote = {
      start: round6(startTime),
      end: round6(endTime),
      midi: run.label,
      confidence: round4(confidenceFor(run.start, run.end)),
    };
    const previous = notes[notes.length - 1];
    if (previous && previous.midi === note.midi && note.start <= previous.end + 1e-6) {
      previous.end = Math.max(previous.end, note.end);
      previous.confidence = round4(
        Math.max(0, Math.min(1, (previous.confidence + note.confidence) / 2)),
      );
    } else {
      notes.push(note);
    }
  }

  notes.sort((a, b) => a.start - b.start);
  const gridSeconds = Math.max(0, params.gridMs) / 1000;
  const finalNotes: WorkingNote[] = [];
  for (const note of notes) {
    let startValue = note.start;
    let endValue = Math.min(note.end, duration);
    if (gridSeconds > 0) {
      startValue = round6(Math.round(startValue / gridSeconds) * gridSeconds);
      endValue = round6(Math.round(endValue / gridSeconds) * gridSeconds);
      startValue = Math.max(0, Math.min(startValue, duration));
      endValue = Math.max(0, Math.min(endValue, duration));
      if (endValue <= startValue) {
        const steps = Math.max(1, Math.ceil(params.minNoteMs / 1000 / gridSeconds - 1e-9));
        endValue = Math.min(duration, round6(startValue + steps * gridSeconds));
      }
      if (endValue <= startValue) continue;
      if ((endValue - startValue) * 1000 < params.minNoteMs - 1e-6) {
        const steps = Math.max(1, Math.ceil(params.minNoteMs / 1000 / gridSeconds - 1e-9));
        endValue = Math.min(duration, round6(startValue + steps * gridSeconds));
      }
      if (endValue <= startValue || (endValue - startValue) * 1000 < params.minNoteMs - 1e-6) {
        continue;
      }
    } else if (endValue <= startValue) {
      continue;
    }
    const finalNote: WorkingNote = {
      start: round6(startValue),
      end: round6(endValue),
      midi: note.midi,
      confidence: round4(note.confidence),
    };
    const previous = finalNotes[finalNotes.length - 1];
    if (previous && previous.midi === finalNote.midi && finalNote.start <= previous.end + 1e-6) {
      previous.end = Math.max(previous.end, finalNote.end);
      previous.confidence = round4(
        Math.max(0, Math.min(1, (previous.confidence + finalNote.confidence) / 2)),
      );
    } else {
      finalNotes.push(finalNote);
    }
  }

  let pitchCurve: PitchPoint[] | undefined;
  if (options.includePitchCurve) {
    pitchCurve = [];
    for (const frame of ordered) {
      if (
        Number.isFinite(frame.t) &&
        Number.isFinite(frame.hz) &&
        frame.hz > 0 &&
        frame.t >= 0 &&
        frame.t <= duration &&
        Number.isFinite(frame.confidence)
      ) {
        pitchCurve.push({
          t: round6(frame.t),
          hz: round6(frame.hz),
          confidence: round4(Math.max(0, Math.min(1, frame.confidence))),
        });
      }
    }
    pitchCurve.sort((a, b) => a.t - b.t);
  }

  const confidences = finalNotes.map((note) => note.confidence);
  const targetNotes: TargetNote[] = finalNotes.map((note) => ({
    start: note.start,
    end: note.end,
    midi: note.midi,
    confidence: note.confidence,
  }));
  return {
    notes: targetNotes,
    ...(pitchCurve !== undefined ? { pitchCurve } : {}),
    summary: {
      notesCount: targetNotes.length,
      duration: round6(duration),
      frames: ordered.length,
      voicedFrames: voicedCount,
      meanConfidence:
        confidences.length > 0
          ? round4(confidences.reduce((sum, value) => sum + value, 0) / confidences.length)
          : 0,
    },
  };
}

/** Slug ASCII stable pour un identifiant de partition (proche de `chart.py`). */
export function slugifyChartId(value: string): string {
  const slug = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  return slug.length > 0 ? slug : 'extraction';
}

/** Identifiant local unique (slug du titre + suffixe aléatoire court). */
export function createUniqueChartId(title: string, randomValue?: string): string {
  const base = slugifyChartId(title);
  let suffix = randomValue;
  if (!suffix) {
    const cryptoScope = globalThis as typeof globalThis & {
      crypto?: { randomUUID?: () => string; getRandomValues?: (array: Uint8Array) => Uint8Array };
    };
    if (typeof cryptoScope.crypto?.randomUUID === 'function') {
      suffix = cryptoScope.crypto.randomUUID().replace(/-/g, '').slice(0, 8);
    } else if (typeof cryptoScope.crypto?.getRandomValues === 'function') {
      const bytes = cryptoScope.crypto.getRandomValues(new Uint8Array(4));
      suffix = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    } else {
      suffix = Math.floor(Math.random() * 0xffffffff)
        .toString(16)
        .padStart(8, '0');
    }
  }
  const cleanSuffix =
    suffix
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 12) || 'local';
  const trimmedBase = base.slice(0, Math.max(1, 119 - cleanSuffix.length));
  return `${trimmedBase}-${cleanSuffix}`.slice(0, 120);
}

function normalizeLyricsForChart(lyrics: readonly LyricsLine[], duration: number): LyricsLine[] {
  const result: LyricsLine[] = [];
  for (const line of lyrics) {
    if (!line || typeof line !== 'object') continue;
    if (!Number.isFinite(line.start) || line.start < 0 || line.start > duration) {
      throw new AutoChartError(
        'LYRICS_OUT_OF_RANGE',
        `Une ligne de sous-titres commence hors de la durée de l’audio (${line.start} s pour ${duration.toFixed(2)} s).`,
      );
    }
    const text = typeof line.text === 'string' ? line.text.trim() : '';
    if (text.length === 0) continue;
    const rawEnd = line.end;
    let end: number | undefined;
    if (rawEnd !== undefined) {
      if (!Number.isFinite(rawEnd) || rawEnd <= line.start) {
        throw new AutoChartError(
          'LYRICS_OUT_OF_RANGE',
          'Une ligne de sous-titres possède une fin invalide.',
        );
      }
      if (rawEnd > duration + 0.05) {
        throw new AutoChartError(
          'LYRICS_OUT_OF_RANGE',
          `Les sous-titres se terminent au-delà de la durée de l’audio (${rawEnd.toFixed(2)} s pour ${duration.toFixed(2)} s).`,
        );
      }
      const clampedEnd = Math.min(rawEnd, duration);
      if (clampedEnd > line.start) end = clampedEnd;
    }
    const words = Array.isArray(line.words)
      ? line.words
          .filter(
            (word) =>
              word &&
              typeof word.text === 'string' &&
              word.text.trim().length > 0 &&
              Number.isFinite(word.start) &&
              word.start >= line.start &&
              word.start <= duration,
          )
          .map((word) => {
            const wordPayload: { start: number; text: string; end?: number } = {
              start: word.start,
              text: word.text.trim(),
            };
            if (word.end !== undefined && Number.isFinite(word.end) && word.end > word.start) {
              const clampedWordEnd = Math.min(word.end, end ?? duration);
              if (clampedWordEnd > word.start) wordPayload.end = clampedWordEnd;
            }
            return wordPayload;
          })
      : undefined;
    result.push({
      start: line.start,
      text,
      ...(end !== undefined ? { end } : {}),
      ...(words && words.length > 0 ? { words } : {}),
    });
  }
  if (result.length === 0) {
    throw new AutoChartError(
      'NO_LYRICS',
      'Les sous-titres ne contiennent aucune ligne de paroles exploitable.',
    );
  }
  result.sort((a, b) => a.start - b.start);
  return result;
}

/**
 * Génère une partition cible valide depuis des échantillons PCM mono et des
 * sous-titres horodatés. Asynchrone pour céder la main au navigateur (progression
 * et annulation) sans jamais utiliser de réseau ni de dépendance externe.
 */
export async function generateChartFromAudio(
  input: GenerateChartInput,
  options: GenerateChartOptions = {},
): Promise<Chart> {
  const report = (phase: AutoChartPhase, ratio: number, message: string) => {
    options.onProgress?.({
      phase,
      ratio: Math.max(0, Math.min(1, ratio)),
      message,
    });
  };
  throwIfAborted(options.signal);
  report('prepare', 0.02, 'Préparation de l’audio…');

  const audio = input.audio;
  if (
    !audio ||
    !(audio.samples instanceof Float32Array) ||
    audio.samples.length === 0 ||
    !Number.isFinite(audio.sampleRate) ||
    audio.sampleRate <= 0
  ) {
    throw new AutoChartError(
      'AUDIO_UNUSABLE',
      'Les données audio décodées sont inutilisables. Réimportez un fichier MP3, WAV ou OGG valide.',
    );
  }
  let duration =
    Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : audio.samples.length / audio.sampleRate;
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new AutoChartError(
      'AUDIO_UNUSABLE',
      'La durée de l’audio est inutilisable pour générer la partition.',
    );
  }
  duration = round6(duration);
  let sumSquares = 0;
  for (let index = 0; index < audio.samples.length; index += 1) {
    const sample = audio.samples[index] ?? 0;
    if (!Number.isFinite(sample)) {
      throw new AutoChartError(
        'AUDIO_UNUSABLE',
        'Les échantillons audio contiennent des valeurs invalides. Réimportez le fichier audio.',
      );
    }
    sumSquares += sample * sample;
  }
  const rms = Math.sqrt(sumSquares / audio.samples.length);
  if (rms < SILENCE_RMS_THRESHOLD) {
    throw new AutoChartError(
      'SILENT_AUDIO',
      'L’audio importé est silencieux : aucune voix n’a pu être analysée. Choisissez un enregistrement audible.',
    );
  }
  if (duration < MIN_AUDIO_DURATION_SECONDS) {
    throw new AutoChartError(
      'TOO_SHORT',
      `L’audio est trop court (${duration.toFixed(2)} s). Importez un extrait d’au moins ${MIN_AUDIO_DURATION_SECONDS.toFixed(1)} s pour générer une partition.`,
    );
  }

  const resampled = resampleMono(audio.samples, audio.sampleRate, TARGET_SAMPLE_RATE);
  await nextBrowserTurn();
  throwIfAborted(options.signal);
  report('pitch', 0.15, 'Analyse de la hauteur…');

  const frames = await extractFrames(resampled, TARGET_SAMPLE_RATE, options, report);
  throwIfAborted(options.signal);
  report('notes', 0.78, 'Segmentation des notes…');
  await nextBrowserTurn();
  throwIfAborted(options.signal);
  const quantized = quantizeFrames(frames, {
    duration,
    includePitchCurve: options.includePitchCurve ?? false,
  });
  if (quantized.notes.length === 0) {
    throw new AutoChartError(
      'NO_VOICE',
      'Aucune voix chantée n’a été détectée dans cet audio. Vérifiez qu’il contient une mélodie audible et suffisamment nette, puis réessayez.',
    );
  }

  const lyrics = normalizeLyricsForChart(input.lyrics, duration);
  throwIfAborted(options.signal);
  report('alignment', 0.9, 'Alignement des paroles…');
  await nextBrowserTurn();
  throwIfAborted(options.signal);
  const alignment: Alignment = alignLyrics(lyrics, quantized.notes, { duration });
  report('validate', 0.97, 'Validation de la partition…');

  const title = input.title.trim().length > 0 ? input.title.trim() : 'Chanson importée';
  const artist = input.artist?.trim() ?? '';
  const id = input.id?.trim().length ? input.id.trim() : slugifyChartId(title);
  const candidate: Record<string, unknown> = {
    schemaVersion: 1,
    id,
    title,
    duration: round6(duration),
    notes: quantized.notes,
    lyrics,
    alignment,
  };
  if (artist.length > 0) candidate.artist = artist;
  if (quantized.pitchCurve !== undefined) candidate.pitchCurve = quantized.pitchCurve;
  const validated = validateChart(candidate);
  if (!validated.ok) {
    const details = validated.errors
      .slice(0, 3)
      .map((issue) => issue.message)
      .join(' ; ');
    throw new AutoChartError(
      'GENERATION_FAILED',
      `La partition générée automatiquement est invalide : ${details}`,
    );
  }
  throwIfAborted(options.signal);
  report('validate', 1, 'Partition générée et validée.');
  return validated.value;
}
