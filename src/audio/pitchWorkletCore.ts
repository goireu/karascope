import {
  computeWindowRms,
  YinPitchDetector,
  type PitchDetectorOptions,
  type RawPitchFrame,
} from './pitchDetector';
import { RingBuffer } from './ringBuffer';

export interface PitchWorkletCoreOptions extends PitchDetectorOptions {
  /** Nombre d'échantillons par trame envoyée (1024 à 48 kHz ≈ 21 ms). */
  hopSize?: number;
  /** Fenêtre glissante analysée par YIN (2048 à 48 kHz). */
  windowSize?: number;
}

export interface PitchWorkletFrame {
  type: 'frame';
  /** Échantillons de la trame, buffer transférable. */
  samples: Float32Array;
  sampleRate: number;
  /** Horodatage monotone en secondes depuis le démarrage du worklet. */
  timestamp: number;
  sequence: number;
  pitch: RawPitchFrame;
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback;
}

/**
 * Cœur du processeur AudioWorklet, testable hors navigateur.
 * Il accumule les blocs audio, découpe des trames de `hopSize` échantillons,
 * entretient un tampon circulaire de `windowSize` échantillons et produit une
 * estimation YIN par trame avec un horodatage strictement croissant.
 */
export class PitchWorkletCore {
  readonly sampleRate: number;
  readonly hopSize: number;
  readonly windowSize: number;
  private readonly history: RingBuffer;
  private readonly hopBuffer: Float32Array;
  private readonly detector: YinPitchDetector;
  private hopFill = 0;
  private emittedSamples = 0;
  private sequenceNumber = 0;

  constructor(options: PitchWorkletCoreOptions = {}) {
    this.sampleRate =
      typeof options.sampleRate === 'number' &&
      Number.isFinite(options.sampleRate) &&
      options.sampleRate >= 1000
        ? options.sampleRate
        : 48000;
    this.hopSize = positiveInteger(options.hopSize, 1024);
    this.windowSize = Math.max(this.hopSize, positiveInteger(options.windowSize, 2048));
    this.history = new RingBuffer(this.windowSize);
    this.hopBuffer = new Float32Array(this.hopSize);
    this.detector = new YinPitchDetector({ ...options, sampleRate: this.sampleRate });
  }

  get pendingSamples(): number {
    return this.hopFill;
  }

  get frameCount(): number {
    return this.sequenceNumber;
  }

  /**
   * Ajoute un bloc d'échantillons et retourne les trames complètes produites.
   * Les blocs peuvent avoir n'importe quelle longueur ; aucun échantillon n'est
   * perdu ni dupliqué.
   */
  push(samples: ArrayLike<number>): PitchWorkletFrame[] {
    const frames: PitchWorkletFrame[] = [];
    for (let index = 0; index < samples.length; index += 1) {
      const value = samples[index];
      this.hopBuffer[this.hopFill] =
        typeof value === 'number' && Number.isFinite(value) ? value : 0;
      this.hopFill += 1;
      if (this.hopFill === this.hopSize) {
        frames.push(this.emitFrame());
        this.hopFill = 0;
      }
    }
    return frames;
  }

  private emitFrame(): PitchWorkletFrame {
    const frameSamples = this.hopBuffer.slice();
    this.history.push(frameSamples);
    this.emittedSamples += this.hopSize;
    const timestamp = this.emittedSamples / this.sampleRate;
    this.sequenceNumber += 1;

    let pitch: RawPitchFrame;
    if (this.history.size >= this.windowSize) {
      const analysisWindow = this.history.toArray();
      pitch = this.detector.estimate(analysisWindow, timestamp);
    } else {
      pitch = {
        hz: 0,
        clarte: 0,
        rms: computeWindowRms(frameSamples),
        timestamp,
      };
    }

    return {
      type: 'frame',
      samples: frameSamples,
      sampleRate: this.sampleRate,
      timestamp,
      sequence: this.sequenceNumber,
      pitch,
    };
  }

  /** Vide les tampons et remet l'horodatage et la séquence à zéro. */
  reset(): void {
    this.history.clear();
    this.hopBuffer.fill(0);
    this.hopFill = 0;
    this.emittedSamples = 0;
    this.sequenceNumber = 0;
  }
}
