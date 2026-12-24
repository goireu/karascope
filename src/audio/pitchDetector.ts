/**
 * Détecteur de hauteur YIN (seuil et différence cumulée normalisée),
 * exécutable aussi bien dans l'AudioWorklet que dans les tests.
 */

export interface PitchDetectorOptions {
  /** Fréquence d'échantillonnage du signal, en hertz. */
  sampleRate?: number;
  /** Borne basse de recherche, en hertz. */
  minHz?: number;
  /** Borne haute de recherche, en hertz. */
  maxHz?: number;
  /** Seuil YIN de passage sous le minimum normalisé (0 à 1). */
  threshold?: number;
  /** Clarté minimale (1 − apériodicité) pour accepter une hauteur. */
  minClarity?: number;
  /** RMS minimal pour lancer l'analyse. */
  minRms?: number;
}

/** Estimation brute d'une trame, sans conversion en note ni lissage. */
export interface RawPitchFrame {
  /** Fréquence estimée en hertz, ou 0 si aucune hauteur fiable. */
  hz: number;
  /** Clarté dans [0, 1] (1 = signal parfaitement périodique). */
  clarte: number;
  /** Valeur RMS du signal analysé. */
  rms: number;
  /** Horodatage en secondes fourni par l'appelant (0 par défaut). */
  timestamp: number;
}

export const DEFAULT_PITCH_DETECTOR_OPTIONS = Object.freeze({
  sampleRate: 48000,
  minHz: 65,
  maxHz: 1200,
  threshold: 0.15,
  minClarity: 0.55,
  minRms: 0.003,
});

function finiteOr(value: number | undefined, fallback: number, min?: number, max?: number): number {
  const candidate = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  if (min !== undefined && candidate < min) return fallback;
  if (max !== undefined && candidate > max) return fallback;
  return candidate;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function computeWindowRms(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index];
    const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    sum += safe * safe;
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * Détecteur YIN paramétrable.
 * - Différence cumulée normalisée ;
 * - premier minimum sous le seuil, sinon minimum global de la plage ;
 * - interpolation parabolique du minimum pour affiner la période ;
 * - rejet des fréquences hors [minHz, maxHz] et des sorties non finies.
 */
export class YinPitchDetector {
  readonly sampleRate: number;
  readonly minHz: number;
  readonly maxHz: number;
  readonly threshold: number;
  readonly minClarity: number;
  readonly minRms: number;

  constructor(options: PitchDetectorOptions = {}) {
    this.sampleRate = finiteOr(options.sampleRate, 48000, 1000, 384000);
    this.minHz = finiteOr(options.minHz, 65, 1, this.sampleRate / 4);
    this.maxHz = finiteOr(options.maxHz, 1200, this.minHz, this.sampleRate / 2);
    this.threshold = finiteOr(options.threshold, 0.15, 0.0001, 1);
    this.minClarity = finiteOr(options.minClarity, 0.55, 0, 1);
    this.minRms = finiteOr(options.minRms, 0.003, 0, 10);
  }

  estimate(frame: ArrayLike<number>, timestamp = 0): RawPitchFrame {
    const safeTimestamp =
      typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : 0;
    const length = frame.length;
    const rms = computeWindowRms(frame);
    const silent = (): RawPitchFrame => ({
      hz: 0,
      clarte: 0,
      rms: Number.isFinite(rms) ? rms : 0,
      timestamp: safeTimestamp,
    });

    if (length < 256 || rms < this.minRms) return silent();

    const tauMin = Math.max(2, Math.floor(this.sampleRate / this.maxHz));
    const tauMax = Math.min(
      Math.floor(this.sampleRate / this.minHz),
      Math.floor(length / 2) - 1,
      length - 64,
    );
    if (tauMax <= tauMin) return silent();

    const comparisonLength = length - tauMax;
    if (comparisonLength < 32) return silent();

    // Différence cumulée d(tau) = somme_{j=0}^{W-1} (x[j] - x[j+tau])^2.
    // Un tableau local de taille fixe serait plus rapide, mais tauMax dépend de
    // la fréquence d'échantillonnage : on réutilise un tampon par instance.
    const difference = this.getDifferenceScratch(tauMax + 1);
    difference[0] = 0;

    for (let tau = 1; tau <= tauMax; tau += 1) {
      let sum = 0;
      for (let j = 0; j < comparisonLength; j += 1) {
        const a = frame[j] ?? 0;
        const b = frame[j + tau] ?? 0;
        const safeA = typeof a === 'number' && Number.isFinite(a) ? a : 0;
        const safeB = typeof b === 'number' && Number.isFinite(b) ? b : 0;
        const delta = safeA - safeB;
        sum += delta * delta;
      }
      difference[tau] = sum;
    }

    // Normalisation par la moyenne cumulée : d'(tau) = d(tau) / moyenne(d(1..tau)).
    const normalized = this.getNormalizedScratch(tauMax + 1);
    normalized[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau <= tauMax; tau += 1) {
      const raw = difference[tau] ?? 0;
      runningSum += raw;
      normalized[tau] = runningSum > 0 ? (raw * tau) / runningSum : 1;
    }

    // Premier creux sous le seuil YIN (YIN « absolu »), en suivant la pente
    // descendante jusqu'au minimum local. À défaut, minimum global de la plage.
    let candidate = -1;
    for (let tau = tauMin; tau <= tauMax; tau += 1) {
      if ((normalized[tau] ?? 1) < this.threshold) {
        let cursor = tau;
        while (cursor < tauMax && (normalized[cursor + 1] ?? 1) < (normalized[cursor] ?? 1)) {
          cursor += 1;
        }
        candidate = cursor;
        break;
      }
    }
    if (candidate === -1) {
      let bestValue = Number.POSITIVE_INFINITY;
      for (let tau = tauMin; tau <= tauMax; tau += 1) {
        const value = normalized[tau] ?? 1;
        if (value < bestValue) {
          bestValue = value;
          candidate = tau;
        }
      }
    }
    if (candidate < tauMin || candidate > tauMax) return silent();

    // Une périodicité nette sous `tauMin` signale une fondamentale plus aiguë
    // que `maxHz` : on la rejette au lieu de retourner un sous-harmonique.
    if (tauMin > 2) {
      let shortPeriodValue = 1;
      for (let tau = 2; tau < tauMin; tau += 1) {
        const value = normalized[tau] ?? 1;
        if (value < shortPeriodValue) shortPeriodValue = value;
      }
      if (shortPeriodValue < this.threshold) {
        return silent();
      }
    }

    const centerValue = normalized[candidate] ?? 1;
    const clarity = clamp(1 - centerValue, 0, 1);
    if (!Number.isFinite(clarity)) return silent();

    // Interpolation parabolique autour du minimum.
    let refinedTau = candidate;
    if (candidate > 1 && candidate < tauMax) {
      const left = normalized[candidate - 1] ?? centerValue;
      const right = normalized[candidate + 1] ?? centerValue;
      const denominator = left - 2 * centerValue + right;
      if (Number.isFinite(denominator) && Math.abs(denominator) > 1e-12) {
        const delta = (0.5 * (left - right)) / denominator;
        if (Number.isFinite(delta)) {
          refinedTau = Math.min(tauMax, Math.max(tauMin, candidate + clamp(delta, -1, 1)));
        }
      }
    }

    if (refinedTau <= 0 || clarity < this.minClarity) {
      return { hz: 0, clarte: clarity, rms, timestamp: safeTimestamp };
    }

    const hz = this.sampleRate / refinedTau;
    if (!Number.isFinite(hz) || hz < this.minHz || hz > this.maxHz) {
      return { hz: 0, clarte: clarity, rms, timestamp: safeTimestamp };
    }

    return {
      hz: finiteOr(hz, 0, 0, Number.POSITIVE_INFINITY),
      clarte: clarity,
      rms: Number.isFinite(rms) ? rms : 0,
      timestamp: safeTimestamp,
    };
  }

  private differenceScratch: Float32Array = new Float32Array(0);
  private normalizedScratch: Float32Array = new Float32Array(0);

  private getDifferenceScratch(size: number): Float32Array {
    if (this.differenceScratch.length < size) {
      this.differenceScratch = new Float32Array(size);
    }
    return this.differenceScratch;
  }

  private getNormalizedScratch(size: number): Float32Array {
    if (this.normalizedScratch.length < size) {
      this.normalizedScratch = new Float32Array(size);
    }
    return this.normalizedScratch;
  }
}

/** Analyse ponctuelle avec un détecteur YIN configuré par défaut. */
export function estimatePitch(
  frame: ArrayLike<number>,
  options: PitchDetectorOptions = {},
  timestamp = 0,
): RawPitchFrame {
  return new YinPitchDetector(options).estimate(frame, timestamp);
}
