import type { OctaveShift } from '../storage/preferences';

type NumericOctaveShift = -12 | 0 | 12;

/** Ordre de préférence en cas d'égalité : 0, puis -12, puis +12. */
const OCTAVE_SHIFT_CANDIDATES: readonly NumericOctaveShift[] = [0, -12, 12];
const DEFAULT_WINDOW_SECONDS = 6;
const MIN_WINDOW_SECONDS = 5;
const MAX_WINDOW_SECONDS = 10;
const AUTO_CONFIRMATIONS = 2;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNumericOctaveShift(value: unknown): value is NumericOctaveShift {
  return value === -12 || value === 0 || value === 12;
}

function normalizeMode(mode: OctaveShift): OctaveShift {
  return mode === 'auto' || isNumericOctaveShift(mode) ? mode : 'auto';
}

function shiftForMode(mode: OctaveShift, autoShift: number): NumericOctaveShift {
  if (mode === 'auto') return isNumericOctaveShift(autoShift) ? autoShift : 0;
  return isNumericOctaveShift(mode) ? mode : 0;
}

function clampWindowSeconds(value: number | undefined): number {
  if (!isFiniteNumber(value)) return DEFAULT_WINDOW_SECONDS;
  return Math.min(MAX_WINDOW_SECONDS, Math.max(MIN_WINDOW_SECONDS, value));
}

function defaultNowSeconds(): number {
  return Date.now() / 1000;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? 0;
  const lower = sorted[middle - 1] ?? 0;
  const upper = sorted[middle] ?? 0;
  return (lower + upper) / 2;
}

/**
 * Applique le décalage d'octave à une note de voix uniquement.
 * Retourne null si le MIDI de la voix n'est pas fini.
 */
export function applyOctaveShift(
  midi: number,
  mode: OctaveShift,
  autoShift: -12 | 0 | 12 = 0,
): number | null {
  if (!isFiniteNumber(midi)) return null;
  return midi + shiftForMode(mode, autoShift);
}

/**
 * Choisit le décalage d'octave le plus cohérent entre les voix et les cibles.
 * Le score de chaque candidat est la médiane des écarts absolus.
 * Sans paire valide, retourne 0.
 */
export function selectAutoOctaveShift(
  pairs: readonly { voiceMidi: number; targetMidi: number }[],
): NumericOctaveShift {
  const validPairs = pairs.filter(
    (pair) => isFiniteNumber(pair.voiceMidi) && isFiniteNumber(pair.targetMidi),
  );
  if (validPairs.length === 0) return 0;

  let bestShift: NumericOctaveShift = 0;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const shift of OCTAVE_SHIFT_CANDIDATES) {
    const gaps = validPairs.map((pair) => Math.abs(pair.voiceMidi + shift - pair.targetMidi));
    const score = median(gaps);
    // Strictement inférieur : l'ordre des candidats départage les égalités.
    if (score < bestScore) {
      bestScore = score;
      bestShift = shift;
    }
  }

  return bestShift;
}

interface OctaveShiftTrackerOptions {
  mode?: OctaveShift;
  windowSeconds?: number;
  now?: () => number;
}

interface OctaveObservation {
  voiceMidi: number | null;
  targetMidi: number | null;
  reliable: boolean;
  timestampSeconds?: number;
}

interface WindowedPair {
  voiceMidi: number;
  targetMidi: number;
  timestampSeconds: number;
}

/**
 * Suit le décalage d'octave en mode automatique sur une fenêtre glissante.
 * La décision n'est modifiée qu'après confirmation sur deux observations
 * fiables consécutives cohérentes.
 */
export class OctaveShiftTracker {
  private mode: OctaveShift;
  private readonly windowSeconds: number;
  private readonly now: () => number;
  private pairs: WindowedPair[] = [];
  private autoShift: NumericOctaveShift = 0;
  private pendingShift: NumericOctaveShift | null = null;
  private pendingCount = 0;

  constructor(options: OctaveShiftTrackerOptions = {}) {
    this.mode = normalizeMode(options.mode ?? 'auto');
    this.windowSeconds = clampWindowSeconds(options.windowSeconds);
    this.now = typeof options.now === 'function' ? options.now : defaultNowSeconds;
  }

  getMode(): OctaveShift {
    return this.mode;
  }

  setMode(mode: OctaveShift): void {
    const normalized = normalizeMode(mode);
    if (normalized === this.mode) return;
    this.mode = normalized;
    this.clearAutoState();
  }

  getEffectiveShift(): NumericOctaveShift {
    if (this.mode === 'auto') return this.autoShift;
    return this.mode;
  }

  observe(sample: OctaveObservation): void {
    if (!sample.reliable) return;
    const { voiceMidi, targetMidi } = sample;
    if (voiceMidi === null || targetMidi === null) return;
    if (!isFiniteNumber(voiceMidi) || !isFiniteNumber(targetMidi)) return;
    if (this.mode !== 'auto') return;

    const timestamp = this.resolveTimestamp(sample.timestampSeconds);
    if (timestamp === null) return;

    const cutoff = timestamp - this.windowSeconds;
    this.pairs = this.pairs.filter((pair) => pair.timestampSeconds >= cutoff);
    this.pairs.push({ voiceMidi, targetMidi, timestampSeconds: timestamp });
    this.updateAutoShift();
  }

  /** Vide la fenêtre et remet le décalage automatique à 0. */
  reset(): void {
    this.clearAutoState();
  }

  private resolveTimestamp(timestampSeconds: number | undefined): number | null {
    if (isFiniteNumber(timestampSeconds)) return timestampSeconds;
    try {
      const value = this.now();
      return isFiniteNumber(value) ? value : null;
    } catch {
      return null;
    }
  }

  private updateAutoShift(): void {
    const desired = selectAutoOctaveShift(this.pairs);
    if (desired === this.autoShift) {
      this.pendingShift = null;
      this.pendingCount = 0;
      return;
    }

    if (desired === this.pendingShift) {
      this.pendingCount += 1;
    } else {
      this.pendingShift = desired;
      this.pendingCount = 1;
    }

    if (this.pendingCount >= AUTO_CONFIRMATIONS) {
      this.autoShift = desired;
      this.pendingShift = null;
      this.pendingCount = 0;
    }
  }

  private clearAutoState(): void {
    this.pairs = [];
    this.autoShift = 0;
    this.pendingShift = null;
    this.pendingCount = 0;
  }
}
