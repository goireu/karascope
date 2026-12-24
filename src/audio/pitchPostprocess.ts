import type { RawPitchFrame } from './pitchDetector';

export const NOTE_NAMES = [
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
] as const;
export type NoteName = (typeof NOTE_NAMES)[number];

export interface PitchNote {
  /** MIDI entier de la note la plus proche (0 à 127). */
  midi: number;
  /** Nom français sans octave (Do, Do#, Ré…). */
  note: NoteName;
  /** Octave scientifique (La4 = 69 = 440 Hz). */
  octave: number;
  /** Libellé complet, par exemple « La4 ». */
  label: string;
  /** Écart en cents dans [−50, +50). */
  cents: number;
}

export interface PitchTrackerOptions {
  /** Taille de la fenêtre médiane (nombre de trames valides). */
  medianWindow?: number;
  /** Coefficient de lissage exponentiel (0 exclu à 1 inclus). */
  emaAlpha?: number;
  /** Clarté minimale pour accepter une trame. */
  minClarity?: number;
  /** RMS minimal pour accepter une trame. */
  minRms?: number;
  /** Durée de maintien de la dernière voix avant de déclarer le silence (ms). */
  holdMs?: number;
}

export type PitchState = 'voice' | 'silence' | 'uncertain';

export interface PitchTrackerOutput {
  state: PitchState;
  /** Dernière note affichable (maintenue pendant `holdMs`), ou null. */
  midi: number | null;
  midiFloat: number | null;
  hz: number | null;
  note: NoteName | null;
  octave: number | null;
  label: string | null;
  cents: number | null;
  clarte: number;
  rms: number;
  /** Vrai quand la note affichée est maintenue après une trame non fiable. */
  held: boolean;
  timestamp: number;
}

function finitePositive(value: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function safeNumber(value: number, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Convertit une fréquence en hauteur MIDI flottante (La4 = 440 Hz = 69). */
export function hzToMidi(hz: number): number | null {
  if (!finitePositive(hz)) return null;
  const midi = 69 + 12 * Math.log2(hz / 440);
  return Number.isFinite(midi) ? midi : null;
}

/** Convertit une hauteur MIDI (même flottante) en fréquence en hertz. */
export function midiToHz(midi: number): number | null {
  if (typeof midi !== 'number' || !Number.isFinite(midi)) return null;
  const hz = 440 * 2 ** ((midi - 69) / 12);
  return Number.isFinite(hz) ? hz : null;
}

/** Retourne le nom français de la classe de hauteur d'un MIDI entier. */
export function noteNameForMidi(midi: number): NoteName | null {
  if (!Number.isFinite(midi)) return null;
  const rounded = Math.round(midi);
  const index = ((rounded % 12) + 12) % 12;
  return NOTE_NAMES[index] ?? null;
}

/**
 * Convertit une hauteur MIDI flottante en note la plus proche, octave et cents.
 * Les cents sont toujours dans [−50, +50) et la note dans [0, 127].
 */
export function midiToPitch(midi: number): PitchNote | null {
  if (typeof midi !== 'number' || !Number.isFinite(midi)) return null;
  const rounded = Math.round(clamp(midi, 0, 127));
  const note = noteNameForMidi(rounded);
  if (!note) return null;
  const octave = Math.floor(rounded / 12) - 1;
  let cents = (midi - rounded) * 100;
  if (!Number.isFinite(cents)) cents = 0;
  cents = clamp(cents, -50, 49.999999);
  return {
    midi: rounded,
    note,
    octave,
    label: `${note}${octave}`,
    cents,
  };
}

/** Médiane d'une liste de nombres ; `null` si la liste est vide ou invalide. */
export function median(values: readonly number[]): number | null {
  const finite = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (finite.length === 0) return null;
  const middle = Math.floor(finite.length / 2);
  if (finite.length % 2 === 1) return finite[middle] ?? null;
  const left = finite[middle - 1] ?? 0;
  const right = finite[middle] ?? 0;
  return (left + right) / 2;
}

/** Moyenne mobile exponentielle d'une valeur. */
export function exponentialSmooth(
  previous: number | null,
  next: number,
  alpha: number,
): number | null {
  if (!Number.isFinite(next)) return previous;
  if (previous === null || !Number.isFinite(previous)) return next;
  const safeAlpha = Number.isFinite(alpha) ? clamp(alpha, 0, 1) : 0.35;
  return safeAlpha * next + (1 - safeAlpha) * previous;
}

function emptyOutput(
  state: PitchState,
  clarte: number,
  rms: number,
  timestamp: number,
): PitchTrackerOutput {
  return {
    state,
    midi: null,
    midiFloat: null,
    hz: null,
    note: null,
    octave: null,
    label: null,
    cents: null,
    clarte,
    rms,
    held: false,
    timestamp,
  };
}

/**
 * Post-traitement de la hauteur brute :
 * - seuils de clarté et de RMS ;
 * - lissage médian des MIDI puis EMA ;
 * - conversion en note française, octave et cents ;
 * - maintien de la dernière voix fiable pendant `holdMs` (150 ms par défaut).
 */
export class PitchTracker {
  readonly medianWindow: number;
  readonly emaAlpha: number;
  readonly minClarity: number;
  readonly minRms: number;
  readonly holdMs: number;

  private recentMidis: number[] = [];
  private emaValue: number | null = null;
  private lastOutput: PitchTrackerOutput | null = null;
  private lastValidTimestamp = 0;
  private lastTimestamp = 0;

  constructor(options: PitchTrackerOptions = {}) {
    const medianWindow =
      typeof options.medianWindow === 'number' &&
      Number.isInteger(options.medianWindow) &&
      options.medianWindow > 0
        ? options.medianWindow
        : 5;
    this.medianWindow = medianWindow;
    this.emaAlpha =
      typeof options.emaAlpha === 'number' && Number.isFinite(options.emaAlpha)
        ? clamp(options.emaAlpha, 0.01, 1)
        : 0.35;
    this.minClarity =
      typeof options.minClarity === 'number' && Number.isFinite(options.minClarity)
        ? clamp(options.minClarity, 0, 1)
        : 0.55;
    this.minRms =
      typeof options.minRms === 'number' && Number.isFinite(options.minRms) && options.minRms >= 0
        ? options.minRms
        : 0.003;
    this.holdMs =
      typeof options.holdMs === 'number' && Number.isFinite(options.holdMs) && options.holdMs >= 0
        ? options.holdMs
        : 150;
  }

  /** Traite une trame brute et retourne une note stable ou un état de silence. */
  process(
    raw: RawPitchFrame,
    overrides: { minRms?: number; minClarity?: number } = {},
  ): PitchTrackerOutput {
    const clarte = clamp(safeNumber(raw.clarte, 0), 0, 1);
    const rms = Math.max(0, safeNumber(raw.rms, 0));
    const timestamp = safeNumber(raw.timestamp, this.lastTimestamp);
    this.lastTimestamp = timestamp;
    const minClarity = overrides.minClarity ?? this.minClarity;
    const minRms = overrides.minRms ?? this.minRms;

    const hz = finitePositive(raw.hz) ? raw.hz : 0;
    const rawMidi = hz > 0 && clarte >= minClarity && rms >= minRms ? hzToMidi(hz) : null;
    const isReliable = rawMidi !== null && Number.isFinite(rawMidi);

    if (isReliable) {
      this.recentMidis.push(rawMidi);
      if (this.recentMidis.length > this.medianWindow) {
        this.recentMidis.splice(0, this.recentMidis.length - this.medianWindow);
      }
      const medianValue = median(this.recentMidis);
      if (medianValue === null) {
        return this.handleUnreliable(clarte, rms, timestamp);
      }
      this.emaValue = exponentialSmooth(this.emaValue, medianValue, this.emaAlpha);
      if (this.emaValue === null) {
        return this.handleUnreliable(clarte, rms, timestamp);
      }
      const pitch = midiToPitch(this.emaValue);
      const smoothedHz = midiToHz(this.emaValue);
      if (!pitch || smoothedHz === null) {
        return this.handleUnreliable(clarte, rms, timestamp);
      }
      this.lastValidTimestamp = timestamp;
      this.lastOutput = {
        state: 'voice',
        midi: pitch.midi,
        midiFloat: this.emaValue,
        hz: smoothedHz,
        note: pitch.note,
        octave: pitch.octave,
        label: pitch.label,
        cents: pitch.cents,
        clarte,
        rms,
        held: false,
        timestamp,
      };
      return { ...this.lastOutput };
    }

    return this.handleUnreliable(clarte, rms, timestamp);
  }

  private handleUnreliable(clarte: number, rms: number, timestamp: number): PitchTrackerOutput {
    const elapsedMs = (timestamp - this.lastValidTimestamp) * 1000;
    if (this.lastOutput && elapsedMs <= this.holdMs + 1e-6) {
      const held: PitchTrackerOutput = {
        ...this.lastOutput,
        clarte,
        rms,
        held: true,
        timestamp,
      };
      return held;
    }
    this.clearVoiceState();
    this.lastOutput = null;
    return emptyOutput('silence', clarte, rms, timestamp);
  }

  private clearVoiceState(): void {
    this.recentMidis = [];
    this.emaValue = null;
  }

  /** Remet le lisseur et le maintien à zéro (par exemple à l'arrêt du micro). */
  reset(): void {
    this.clearVoiceState();
    this.lastOutput = null;
    this.lastValidTimestamp = 0;
    this.lastTimestamp = 0;
  }
}
