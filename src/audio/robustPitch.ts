import type { RawPitchFrame } from './pitchDetector';
import {
  PitchTracker,
  hzToMidi,
  type PitchTrackerOptions,
  type PitchTrackerOutput,
} from './pitchPostprocess';

export interface AdaptiveNoiseFloorOptions {
  /** Plancher initial, en RMS. */
  initialFloor?: number;
  /** Constante de temps de montée quand le bruit augmente (secondes). */
  attackSeconds?: number;
  /** Constante de temps de descente quand le bruit diminue (secondes). */
  releaseSeconds?: number;
  /** Clarté en dessous de laquelle une trame est considérée comme du bruit. */
  lowClarityThreshold?: number;
  /** Plafond de sécurité du plancher. */
  maxFloor?: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Plancher de bruit adaptatif.
 * Il n'est mis à jour que lorsque la clarté est faible ou pendant les pauses,
 * afin de ne pas étouffer une voix douce et stable. La montée est assez rapide
 * pour suivre un changement de bruit de fond en moins de deux secondes.
 */
export class AdaptiveNoiseFloor {
  readonly attackSeconds: number;
  readonly releaseSeconds: number;
  readonly lowClarityThreshold: number;
  readonly maxFloor: number;
  private current: number;
  private lastTimestamp: number | null = null;

  constructor(options: AdaptiveNoiseFloorOptions = {}) {
    const initialFloor = options.initialFloor;
    this.current =
      typeof initialFloor === 'number' && Number.isFinite(initialFloor) && initialFloor >= 0
        ? initialFloor
        : 0.002;
    this.attackSeconds =
      typeof options.attackSeconds === 'number' && options.attackSeconds > 0
        ? options.attackSeconds
        : 0.25;
    this.releaseSeconds =
      typeof options.releaseSeconds === 'number' && options.releaseSeconds > 0
        ? options.releaseSeconds
        : 0.35;
    this.lowClarityThreshold =
      typeof options.lowClarityThreshold === 'number' &&
      Number.isFinite(options.lowClarityThreshold)
        ? clamp(options.lowClarityThreshold, 0, 1)
        : 0.55;
    this.maxFloor =
      typeof options.maxFloor === 'number' && options.maxFloor > 0 ? options.maxFloor : 1;
  }

  get floor(): number {
    return this.current;
  }

  /** Observe une trame et retourne le plancher de bruit courant. */
  observe(rms: number, clarte: number, timestamp: number): number {
    const safeRms = typeof rms === 'number' && Number.isFinite(rms) ? Math.max(0, rms) : 0;
    const safeClarity =
      typeof clarte === 'number' && Number.isFinite(clarte) ? clamp(clarte, 0, 1) : 0;
    const safeTimestamp =
      typeof timestamp === 'number' && Number.isFinite(timestamp)
        ? timestamp
        : (this.lastTimestamp ?? 0);
    const isNoiseLike = safeClarity < this.lowClarityThreshold || safeRms <= this.current * 1.15;
    if (!isNoiseLike) {
      this.lastTimestamp = safeTimestamp;
      return this.current;
    }

    let dt = 0.02;
    if (this.lastTimestamp !== null) {
      const elapsed = safeTimestamp - this.lastTimestamp;
      if (Number.isFinite(elapsed) && elapsed > 0) dt = Math.min(elapsed, 0.5);
    }
    this.lastTimestamp = safeTimestamp;

    const tau = safeRms > this.current ? this.attackSeconds : this.releaseSeconds;
    const factor = 1 - Math.exp(-dt / tau);
    const next = this.current + (safeRms - this.current) * factor;
    this.current = clamp(next, 0, this.maxFloor);
    return this.current;
  }

  reset(initialFloor = 0.002): void {
    this.current = Number.isFinite(initialFloor) && initialFloor >= 0 ? initialFloor : 0;
    this.lastTimestamp = null;
  }
}

/** Convertit la sensibilité micro [0, 1] en multiplicateur du plancher de bruit. */
export function sensitivityToNoiseMultiplier(sensitivity: number): number {
  const safe = clamp(sensitivity, 0, 1);
  // Sensibilité 0 → seuil élevé (3,2 × bruit) ; sensibilité 1 → seuil bas (1,6 × bruit).
  return 3.2 - 1.6 * safe;
}

export interface RobustPitchTrackerOptions extends PitchTrackerOptions {
  sensitivity?: number;
  noiseFloor?: AdaptiveNoiseFloorOptions;
  /** Nombre de trames consécutives hors octave avant d'accepter un vrai changement. */
  octaveConfirmFrames?: number;
  /** Tolérance en demi-tons pour reconnaître un saut d'octave. */
  octaveToleranceSemitones?: number;
}

export interface RobustPitchOutput extends PitchTrackerOutput {
  noiseFloor: number;
  effectiveMinRms: number;
}

function safeTimestamp(value: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Extension robuste du post-traitement :
 * - plancher de bruit adaptatif et sensibilité micro ;
 * - rejet des sauts d'octave isolés (confirmation sur plusieurs trames) ;
 * - délégation du lissage médian/EMA et du maintien à `PitchTracker`.
 */
export class RobustPitchTracker {
  readonly tracker: PitchTracker;
  readonly noiseFloor: AdaptiveNoiseFloor;
  private sensitivity: number;
  private readonly octaveConfirmFrames: number;
  private readonly octaveTolerance: number;
  private lastDisplayedMidi: number | null = null;
  private octaveCandidate: number | null = null;
  private octaveCandidateCount = 0;
  private confirmedOctaveTarget: number | null = null;
  private lastTimestamp = 0;

  constructor(options: RobustPitchTrackerOptions = {}) {
    this.tracker = new PitchTracker(options);
    this.noiseFloor = new AdaptiveNoiseFloor(options.noiseFloor);
    this.sensitivity = clamp(options.sensitivity ?? 0.5, 0, 1);
    this.octaveConfirmFrames =
      typeof options.octaveConfirmFrames === 'number' &&
      Number.isInteger(options.octaveConfirmFrames) &&
      options.octaveConfirmFrames > 0
        ? options.octaveConfirmFrames
        : 3;
    this.octaveTolerance =
      typeof options.octaveToleranceSemitones === 'number' && options.octaveToleranceSemitones > 0
        ? options.octaveToleranceSemitones
        : 1.5;
  }

  setSensitivity(sensitivity: number): void {
    this.sensitivity = clamp(sensitivity, 0, 1);
  }

  getSensitivity(): number {
    return this.sensitivity;
  }

  process(raw: RawPitchFrame): RobustPitchOutput {
    const timestamp = safeTimestamp(raw.timestamp, this.lastTimestamp);
    this.lastTimestamp = timestamp;
    const clarte =
      typeof raw.clarte === 'number' && Number.isFinite(raw.clarte) ? clamp(raw.clarte, 0, 1) : 0;
    const rms = typeof raw.rms === 'number' && Number.isFinite(raw.rms) ? Math.max(0, raw.rms) : 0;

    const floor = this.noiseFloor.observe(rms, clarte, timestamp);
    const sensitivityMultiplier = sensitivityToNoiseMultiplier(this.sensitivity);
    const effectiveMinRms = Math.max(this.tracker.minRms, floor * sensitivityMultiplier);

    const rawHz = typeof raw.hz === 'number' && Number.isFinite(raw.hz) && raw.hz > 0 ? raw.hz : 0;
    const rawMidi = rawHz > 0 && clarte >= this.tracker.minClarity ? hzToMidi(rawHz) : null;
    const reliableForOctave =
      rawMidi !== null && Number.isFinite(rawMidi) && rms >= effectiveMinRms;

    let accepted = raw;
    if (reliableForOctave && this.isIsolatedOctaveJump(rawMidi)) {
      accepted = { ...raw, hz: 0, clarte: 0 };
    } else if (reliableForOctave) {
      this.confirmedOctaveTarget = null;
    } else {
      this.octaveCandidate = null;
      this.octaveCandidateCount = 0;
    }

    const output = this.tracker.process(accepted, {
      minRms: effectiveMinRms,
      minClarity: this.tracker.minClarity,
    });
    if (output.state === 'voice' && Number.isFinite(output.midi)) {
      this.lastDisplayedMidi = output.midi;
    } else if (output.state === 'silence') {
      this.lastDisplayedMidi = null;
      this.octaveCandidate = null;
      this.octaveCandidateCount = 0;
      this.confirmedOctaveTarget = null;
    }
    return { ...output, noiseFloor: floor, effectiveMinRms };
  }

  private isIsolatedOctaveJump(rawMidi: number): boolean {
    if (this.lastDisplayedMidi === null) return false;
    if (
      this.confirmedOctaveTarget !== null &&
      Math.abs(rawMidi - this.confirmedOctaveTarget) <= this.octaveTolerance
    ) {
      return false;
    }
    const difference = Math.abs(rawMidi - this.lastDisplayedMidi);
    const isOctaveJump = Math.abs(difference - 12) <= this.octaveTolerance;
    if (!isOctaveJump) {
      this.octaveCandidate = null;
      this.octaveCandidateCount = 0;
      return false;
    }
    if (
      this.octaveCandidate !== null &&
      Math.abs(rawMidi - this.octaveCandidate) <= this.octaveTolerance
    ) {
      this.octaveCandidateCount += 1;
    } else {
      this.octaveCandidate = rawMidi;
      this.octaveCandidateCount = 1;
    }
    if (this.octaveCandidateCount >= this.octaveConfirmFrames) {
      // Changement d'octave confirmé : on repart du nouveau registre sans
      // traverser les notes intermédiaires avec l'ancien lissage.
      this.confirmedOctaveTarget = rawMidi;
      this.octaveCandidate = null;
      this.octaveCandidateCount = 0;
      this.tracker.reset();
      return false;
    }
    return true;
  }

  reset(): void {
    this.tracker.reset();
    this.noiseFloor.reset();
    this.lastDisplayedMidi = null;
    this.octaveCandidate = null;
    this.octaveCandidateCount = 0;
    this.confirmedOctaveTarget = null;
    this.lastTimestamp = 0;
  }
}
