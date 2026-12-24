import type { PitchState } from '../audio/pitchPostprocess';
import { midiToPitch } from '../audio/pitchPostprocess';

export type JustesseState =
  'attente' | 'silence' | 'juste' | 'trop-bas' | 'trop-haut' | 'mauvaise-note';

export interface JustesseInput {
  /** MIDI entier de la note cible active, ou null hors note. */
  targetMidi: number | null;
  /** MIDI flottant de la voix brute, ou null. */
  voiceMidi: number | null;
  /** Décalage d’octave effectif appliqué à la voix uniquement. */
  octaveShift?: -12 | 0 | 12;
  /** État du tracker de hauteur ; seules les trames `voice` sont fiables. */
  voiceState?: PitchState;
  /** Clarté de la trame vocale, dans [0, 1]. */
  clarity?: number;
  /** Horodatage en millisecondes (pour l’hystérésis). */
  timestampMs?: number;
}

export interface JustesseReading {
  /** État stable après hystérésis. */
  state: JustesseState;
  /** État instantané avant hystérésis. */
  rawState: JustesseState;
  /** Vrai si un changement d’état est en cours de confirmation. */
  pending: boolean;
  targetMidi: number | null;
  targetLabel: string | null;
  voiceMidi: number | null;
  shiftedVoiceMidi: number | null;
  voiceLabel: string | null;
  /** Écart signé après octave : négatif = trop bas, positif = trop haut. */
  cents: number | null;
  toleranceCents: number;
}

export interface JustesseEvaluatorOptions {
  toleranceCents?: number;
  hysteresisMs?: number;
  minClarity?: number;
  now?: () => number;
}

export interface JustesseStateMeta {
  label: string;
  icon: string;
  description: string;
}

/** Libellé, icône et description non colorés pour chaque état de justesse. */
export const JUSTESSE_STATE_META: Record<JustesseState, JustesseStateMeta> = Object.freeze({
  attente: {
    label: 'En attente',
    icon: '…',
    description: 'Aucune note cible active pour le moment.',
  },
  silence: {
    label: 'Silence',
    icon: '○',
    description: 'Aucune voix fiable détectée.',
  },
  juste: {
    label: 'Juste',
    icon: '✓',
    description: 'La voix est dans la zone de tolérance.',
  },
  'trop-bas': {
    label: 'Trop bas',
    icon: '↓',
    description: 'La voix est sous la note cible.',
  },
  'trop-haut': {
    label: 'Trop haut',
    icon: '↑',
    description: 'La voix est au-dessus de la note cible.',
  },
  'mauvaise-note': {
    label: 'Mauvaise note',
    icon: '✕',
    description: 'La classe de hauteur chantée diffère de la cible.',
  },
});

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function pitchClass(midi: number): number {
  return ((Math.round(midi) % 12) + 12) % 12;
}

/**
 * Convertit un écart en cents en position de l’aiguille sur la jauge −50…+50.
 * 0 cent → 50 %, −50 → 0 %, +50 → 100 % ; au-delà, la valeur déborde (< 0 ou > 100).
 */
export function centsToNeedlePercent(cents: number): number | null {
  if (!finiteNumber(cents)) return null;
  return 50 + cents;
}

/**
 * Évalue la justesse d’une voix par rapport à la note cible active.
 * - La classe de hauteur est comparée avant de conclure à une mauvaise note.
 * - L’hystérésis (100 ms par défaut) retarde les changements d’état, jamais l’aiguille.
 * - Sans cible active ou sans voix fiable, l’état n’est jamais « juste ».
 */
export class JustesseEvaluator {
  private toleranceCents: number;
  private readonly hysteresisMs: number;
  private readonly minClarity: number;
  private readonly now: () => number;

  private currentState: JustesseState | null = null;
  private pendingState: JustesseState | null = null;
  private pendingSinceMs: number | null = null;
  private lastTimestampMs = 0;

  constructor(options: JustesseEvaluatorOptions = {}) {
    this.toleranceCents = this.sanitizeTolerance(options.toleranceCents ?? 35);
    const hysteresis = options.hysteresisMs;
    this.hysteresisMs = finiteNumber(hysteresis) && hysteresis >= 0 ? hysteresis : 100;
    const clarity = options.minClarity;
    this.minClarity = finiteNumber(clarity) && clarity >= 0 && clarity <= 1 ? clarity : 0.55;
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
  }

  private sanitizeTolerance(value: number): number {
    if (!finiteNumber(value)) return 35;
    return clamp(value, 10, 50);
  }

  getToleranceCents(): number {
    return this.toleranceCents;
  }

  /** Modifie la zone juste immédiatement, sans redémarrage. */
  setToleranceCents(value: number): void {
    this.toleranceCents = this.sanitizeTolerance(value);
  }

  reset(): void {
    this.currentState = null;
    this.pendingState = null;
    this.pendingSinceMs = null;
    this.lastTimestampMs = 0;
  }

  private resolveTimestamp(input: JustesseInput): number {
    if (finiteNumber(input.timestampMs)) {
      const safe = Math.max(0, input.timestampMs);
      if (safe < this.lastTimestampMs) return this.lastTimestampMs;
      this.lastTimestampMs = safe;
      return safe;
    }
    const now = this.now();
    const safe = finiteNumber(now) ? now : 0;
    if (safe < this.lastTimestampMs) return this.lastTimestampMs;
    this.lastTimestampMs = safe;
    return safe;
  }

  evaluate(input: JustesseInput): JustesseReading {
    const timestampMs = this.resolveTimestamp(input);
    const targetMidi =
      finiteNumber(input.targetMidi) && input.targetMidi >= 0 && input.targetMidi <= 127
        ? Math.round(input.targetMidi)
        : null;
    const targetPitch = targetMidi === null ? null : midiToPitch(targetMidi);

    const shift = input.octaveShift === -12 || input.octaveShift === 12 ? input.octaveShift : 0;
    const voiceMidi = finiteNumber(input.voiceMidi) ? input.voiceMidi : null;
    const clarity = finiteNumber(input.clarity) ? clamp(input.clarity, 0, 1) : 1;
    const reliable =
      voiceMidi !== null &&
      input.voiceState !== 'silence' &&
      input.voiceState !== 'uncertain' &&
      clarity >= this.minClarity;
    const shiftedVoiceMidi = reliable && voiceMidi !== null ? voiceMidi + shift : null;
    const voicePitch = shiftedVoiceMidi === null ? null : midiToPitch(shiftedVoiceMidi);

    let rawState: JustesseState;
    let cents: number | null = null;

    if (targetMidi === null) {
      rawState = 'attente';
    } else if (shiftedVoiceMidi === null) {
      rawState = 'silence';
    } else {
      cents = (shiftedVoiceMidi - targetMidi) * 100;
      if (!Number.isFinite(cents)) cents = null;
      if (pitchClass(shiftedVoiceMidi) !== pitchClass(targetMidi)) {
        rawState = 'mauvaise-note';
      } else if (cents === null) {
        rawState = 'silence';
      } else if (cents < -this.toleranceCents) {
        rawState = 'trop-bas';
      } else if (cents > this.toleranceCents) {
        rawState = 'trop-haut';
      } else {
        rawState = 'juste';
      }
    }

    let state: JustesseState;
    let pending = false;
    if (this.currentState === null) {
      this.currentState = rawState;
      this.pendingState = null;
      this.pendingSinceMs = null;
      state = rawState;
    } else if (rawState === this.currentState) {
      this.pendingState = null;
      this.pendingSinceMs = null;
      state = this.currentState;
    } else if (this.hysteresisMs === 0) {
      this.currentState = rawState;
      this.pendingState = null;
      this.pendingSinceMs = null;
      state = rawState;
    } else {
      if (this.pendingState === rawState && this.pendingSinceMs !== null) {
        if (timestampMs - this.pendingSinceMs >= this.hysteresisMs) {
          this.currentState = rawState;
          this.pendingState = null;
          this.pendingSinceMs = null;
          state = rawState;
        } else {
          state = this.currentState;
          pending = true;
        }
      } else {
        this.pendingState = rawState;
        this.pendingSinceMs = timestampMs;
        state = this.currentState;
        pending = true;
      }
    }

    return {
      state,
      rawState,
      pending,
      targetMidi,
      targetLabel: targetPitch?.label ?? null,
      voiceMidi,
      shiftedVoiceMidi,
      voiceLabel: voicePitch?.label ?? null,
      cents,
      toleranceCents: this.toleranceCents,
    };
  }
}
