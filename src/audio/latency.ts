import {
  loadPreferences,
  updatePreferences,
  type PreferencesOptions,
} from '../storage/preferences';

export interface LatencyBounds {
  readonly minMs: number;
  readonly maxMs: number;
}

/** Bornes desktop de la v0.1 (#20). */
export const DESKTOP_LATENCY_BOUNDS: LatencyBounds = Object.freeze({ minMs: -300, maxMs: 300 });
/** Bornes mobiles (#46) ; le calcul reste identique à #20. */
export const MOBILE_LATENCY_BOUNDS: LatencyBounds = Object.freeze({ minMs: -400, maxMs: 400 });
/** Pas de réglage desktop (5 ms) et mobile (au moins 10 ms). */
export const DESKTOP_LATENCY_STEP_MS = 5;
export const MOBILE_LATENCY_STEP_MS = 10;
export const DEFAULT_LATENCY_BOUNDS = DESKTOP_LATENCY_BOUNDS;
/** Même rupture que la vue compacte : < 768 px ou paysage de téléphone. */
export const MOBILE_LATENCY_QUERY =
  '(max-width: 767px), (max-height: 480px) and (max-width: 932px) and (orientation: landscape) and (pointer: coarse)';

/** Détecte le mode mobile par média query (jamais par agent utilisateur). */
export function isMobileLatencyDevice(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(MOBILE_LATENCY_QUERY).matches
    );
  } catch {
    return false;
  }
}

export function latencyBoundsForDevice(mobile = isMobileLatencyDevice()): LatencyBounds {
  return mobile ? MOBILE_LATENCY_BOUNDS : DESKTOP_LATENCY_BOUNDS;
}

export function latencyStepForDevice(mobile = isMobileLatencyDevice()): number {
  return mobile ? MOBILE_LATENCY_STEP_MS : DESKTOP_LATENCY_STEP_MS;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function nonNegative(value: unknown): number {
  return finiteNumber(value) && value > 0 ? value : 0;
}

/** Borne le décalage manuel dans les limites données (desktop −300…+300 ms par défaut). */
export function clampLatencyOffsetMs(
  value: unknown,
  bounds: LatencyBounds = DEFAULT_LATENCY_BOUNDS,
): number {
  if (!finiteNumber(value)) return 0;
  const min = finiteNumber(bounds.minMs) ? bounds.minMs : DEFAULT_LATENCY_BOUNDS.minMs;
  const max = finiteNumber(bounds.maxMs) ? bounds.maxMs : DEFAULT_LATENCY_BOUNDS.maxMs;
  const safeMin = Math.min(min, max);
  const safeMax = Math.max(min, max);
  return Math.min(safeMax, Math.max(safeMin, value));
}

/** Arrondit un décalage au pas de réglage (5 ms par défaut) après bornage. */
export function roundLatencyOffsetMs(
  value: number,
  stepMs = 5,
  bounds: LatencyBounds = DEFAULT_LATENCY_BOUNDS,
): number {
  const clamped = clampLatencyOffsetMs(value, bounds);
  if (!finiteNumber(stepMs) || stepMs <= 0) return Math.round(clamped);
  return clampLatencyOffsetMs(Math.round(clamped / stepMs) * stepMs, bounds);
}

export interface LatencyContextLike {
  readonly currentTime?: number;
  readonly baseLatency?: number;
  readonly outputLatency?: number;
  getOutputTimestamp?: () => { contextTime?: number; performanceTime?: number } | null;
}

export interface BrowserLatencyReading {
  baseLatencySeconds: number;
  outputLatencySeconds: number;
  /** Latence déduite de `getOutputTimestamp`, ou null si indisponible/invalide. */
  outputTimestampLatencySeconds: number | null;
  /** Latence totale retenue, toujours finie et positive ou nulle. */
  totalSeconds: number;
  source: 'timestamp' | 'context' | 'none';
}

/**
 * Lit les latences navigateur sans jamais lever d'exception.
 * Priorité à `getOutputTimestamp` quand il expose des valeurs exploitables,
 * sinon repli sur `baseLatency + outputLatency`, sinon 0.
 */
export function readBrowserLatency(
  context: LatencyContextLike | null | undefined,
  options: { performanceNowMs?: number } = {},
): BrowserLatencyReading {
  let baseLatencySeconds = 0;
  let outputLatencySeconds = 0;
  let currentTime: number | null = null;
  let timestampLatency: number | null = null;

  if (context) {
    try {
      baseLatencySeconds = nonNegative(context.baseLatency);
    } catch {
      baseLatencySeconds = 0;
    }
    try {
      outputLatencySeconds = nonNegative(context.outputLatency);
    } catch {
      outputLatencySeconds = 0;
    }
    try {
      const value = context.currentTime;
      if (finiteNumber(value) && value >= 0) currentTime = value;
    } catch {
      currentTime = null;
    }

    let performanceNowMs: number | null = null;
    if (finiteNumber(options.performanceNowMs) && options.performanceNowMs >= 0) {
      performanceNowMs = options.performanceNowMs;
    } else {
      try {
        const globalPerformance = globalThis.performance;
        if (globalPerformance && typeof globalPerformance.now === 'function') {
          const now = globalPerformance.now();
          if (finiteNumber(now) && now >= 0) performanceNowMs = now;
        }
      } catch {
        performanceNowMs = null;
      }
    }

    if (
      typeof context.getOutputTimestamp === 'function' &&
      currentTime !== null &&
      performanceNowMs !== null
    ) {
      try {
        const timestamp = context.getOutputTimestamp();
        const contextTime = timestamp?.contextTime;
        const performanceTime = timestamp?.performanceTime;
        if (
          finiteNumber(contextTime) &&
          finiteNumber(performanceTime) &&
          contextTime >= 0 &&
          performanceTime >= 0
        ) {
          const derived = currentTime - contextTime + (performanceTime - performanceNowMs) / 1000;
          if (finiteNumber(derived)) {
            timestampLatency = Math.max(0, derived);
          }
        }
      } catch {
        timestampLatency = null;
      }
    }
  }

  if (timestampLatency !== null) {
    return {
      baseLatencySeconds,
      outputLatencySeconds,
      outputTimestampLatencySeconds: timestampLatency,
      totalSeconds: timestampLatency,
      source: 'timestamp',
    };
  }

  const totalSeconds = Math.max(0, baseLatencySeconds + outputLatencySeconds);
  return {
    baseLatencySeconds,
    outputLatencySeconds,
    outputTimestampLatencySeconds: null,
    totalSeconds: Number.isFinite(totalSeconds) ? totalSeconds : 0,
    source: totalSeconds > 0 ? 'context' : 'none',
  };
}

export interface FrameAlignmentOptions {
  manualOffsetMs?: number;
  browserLatencySeconds?: number;
  bounds?: LatencyBounds;
}

/**
 * Calcule le temps de lecture aligné d'une trame micro.
 * - Un offset manuel positif AVANCE la voix dans le temps de lecture :
 *   le temps aligné diminue d'autant (trame ramenée plus tôt sur la partition).
 * - Les latences navigateur sont retranchées de la même façon.
 * La fonction est pure et ne lève jamais d'exception.
 */
export function alignFrameTime(
  frameTimestamp: number,
  options: FrameAlignmentOptions = {},
): number {
  const raw = finiteNumber(frameTimestamp) ? frameTimestamp : 0;
  const manualOffsetMs = clampLatencyOffsetMs(
    options.manualOffsetMs ?? 0,
    options.bounds ?? DEFAULT_LATENCY_BOUNDS,
  );
  const browserLatencySeconds = nonNegative(options.browserLatencySeconds);
  const aligned = raw - browserLatencySeconds - manualOffsetMs / 1000;
  return finiteNumber(aligned) ? aligned : raw;
}

export interface FramePlaybackInput extends FrameAlignmentOptions {
  context?: LatencyContextLike | null;
  performanceNowMs?: number;
}

/** Calcule le temps de lecture aligné d'une trame à partir d'un contexte audio. */
export function computeFramePlaybackTime(
  frameTimestamp: number,
  input: FramePlaybackInput = {},
): number {
  const reading = readBrowserLatency(input.context, {
    performanceNowMs: input.performanceNowMs,
  });
  return alignFrameTime(frameTimestamp, {
    manualOffsetMs: input.manualOffsetMs,
    browserLatencySeconds: input.browserLatencySeconds ?? reading.totalSeconds,
    bounds: input.bounds,
  });
}

export interface LatencyPreferenceOptions extends PreferencesOptions {
  bounds?: LatencyBounds;
}

/** Lit le décalage manuel persistant pour l'appareil courant, borné selon l'appareil. */
export function loadLatencyOffsetMs(options: LatencyPreferenceOptions = {}): number {
  const preferences = loadPreferences({ storage: options.storage, deviceId: options.deviceId });
  return clampLatencyOffsetMs(
    preferences.latencyOffsetMs,
    options.bounds ?? latencyBoundsForDevice(),
  );
}

/** Enregistre le décalage manuel pour l'appareil courant et retourne la valeur bornée. */
export function saveLatencyOffsetMs(
  offsetMs: number,
  options: LatencyPreferenceOptions = {},
): number {
  const bounds = options.bounds ?? latencyBoundsForDevice();
  const clamped = clampLatencyOffsetMs(offsetMs, bounds);
  const updated = updatePreferences(
    { latencyOffsetMs: clamped },
    { storage: options.storage, deviceId: options.deviceId },
  );
  return clampLatencyOffsetMs(updated.latencyOffsetMs, bounds);
}

export interface CalibrationScheduleOptions {
  clickCount?: number;
  leadInMs?: number;
  intervalMs?: number;
  toneDurationMs?: number;
}

export interface CalibrationSchedule {
  /** Instants absolus des bips, en secondes du contexte audio. */
  clickTimes: number[];
  toneDurationSeconds: number;
  leadInMs: number;
  intervalMs: number;
}

/** Construit le planning guidé : quelques bips réguliers après un court silence. */
export function buildCalibrationSchedule(
  startTimeSeconds: number,
  options: CalibrationScheduleOptions = {},
): CalibrationSchedule {
  const start = finiteNumber(startTimeSeconds) ? Math.max(0, startTimeSeconds) : 0;
  const clickCount =
    typeof options.clickCount === 'number' &&
    Number.isInteger(options.clickCount) &&
    options.clickCount > 0
      ? options.clickCount
      : 4;
  const leadInMs = nonNegative(options.leadInMs ?? 600);
  const intervalMs =
    finiteNumber(options.intervalMs) && options.intervalMs > 0 ? options.intervalMs : 800;
  const toneDurationMs =
    finiteNumber(options.toneDurationMs) && options.toneDurationMs > 0
      ? options.toneDurationMs
      : 80;
  const clickTimes = Array.from(
    { length: clickCount },
    (_, index) => start + (leadInMs + index * intervalMs) / 1000,
  );
  return {
    clickTimes,
    toneDurationSeconds: toneDurationMs / 1000,
    leadInMs,
    intervalMs,
  };
}

export interface LatencyCalibrationInput {
  clickTimesSeconds: readonly number[];
  onsetTimesSeconds: readonly number[];
  browserLatencySeconds?: number;
  toleranceMs?: number;
  minSamples?: number;
  bounds?: LatencyBounds;
  /** Tolérance d'avance (l'utilisateur peut anticiper légèrement). */
  earlyToleranceMs?: number;
  /** Délai maximal accepté après un bip. */
  maxLateMs?: number;
}

export type LatencyCalibrationStatus = 'acceptable' | 'adjustable' | 'insufficient';

export interface LatencyCalibrationResult {
  status: LatencyCalibrationStatus;
  /** Décalage conseillé, borné, ou null si trop peu de mesures. */
  estimatedOffsetMs: number | null;
  /** Décalage brut médian avant bornage (et après retrait des latences navigateur). */
  rawOffsetMs: number | null;
  browserLatencyMs: number;
  /** Écart max − min des délais retenus, en millisecondes. */
  spreadMs: number;
  sampleCount: number;
  acceptable: boolean;
  message: string;
}

function medianValue(values: readonly number[]): number | null {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? null;
  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/**
 * Estime le décalage manuel à partir des bips et des onsets micro.
 * Un délai positif (son capté après le bip) nécessite un offset positif pour
 * ramener la voix sur le temps de lecture, conformément à `alignFrameTime`.
 */
export function estimateLatencyCalibration(
  input: LatencyCalibrationInput,
): LatencyCalibrationResult {
  const bounds = input.bounds ?? DEFAULT_LATENCY_BOUNDS;
  const toleranceMs = nonNegative(input.toleranceMs ?? 60);
  const minSamples =
    typeof input.minSamples === 'number' &&
    Number.isInteger(input.minSamples) &&
    input.minSamples > 0
      ? input.minSamples
      : 3;
  const earlyToleranceMs = nonNegative(input.earlyToleranceMs ?? 120);
  const maxLateMs = finiteNumber(input.maxLateMs) && input.maxLateMs > 0 ? input.maxLateMs : 700;
  const browserLatencyMs = nonNegative(input.browserLatencySeconds) * 1000;

  const clicks = input.clickTimesSeconds
    .filter((time) => finiteNumber(time))
    .slice()
    .sort((a, b) => a - b);
  const onsets = input.onsetTimesSeconds
    .filter((time) => finiteNumber(time))
    .slice()
    .sort((a, b) => a - b);

  const usedOnsets = new Set<number>();
  const delaysMs: number[] = [];
  for (const click of clicks) {
    let bestIndex = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < onsets.length; index += 1) {
      if (usedOnsets.has(index)) continue;
      const onset = onsets[index] ?? Number.NaN;
      const delayMs = (onset - click) * 1000;
      if (delayMs < -earlyToleranceMs || delayMs > maxLateMs) continue;
      const distance = Math.abs(delayMs);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    if (bestIndex >= 0) {
      usedOnsets.add(bestIndex);
      const onset = onsets[bestIndex] ?? 0;
      delaysMs.push((onset - click) * 1000 - browserLatencyMs);
    }
  }

  const sampleCount = delaysMs.length;
  if (sampleCount < minSamples) {
    return {
      status: 'insufficient',
      estimatedOffsetMs: null,
      rawOffsetMs: null,
      browserLatencyMs,
      spreadMs: 0,
      sampleCount,
      acceptable: false,
      message:
        "La calibration n'a pas obtenu assez de mesures fiables. Réessayez en tapant ou en chantant à chaque bip, dans un environnement calme.",
    };
  }

  const rawMedian = medianValue(delaysMs);
  if (rawMedian === null) {
    return {
      status: 'insufficient',
      estimatedOffsetMs: null,
      rawOffsetMs: null,
      browserLatencyMs,
      spreadMs: 0,
      sampleCount: 0,
      acceptable: false,
      message:
        "La calibration n'a pas obtenu de mesure exploitable. Réessayez en tapant ou en chantant à chaque bip.",
    };
  }
  const estimated = Math.round(clampLatencyOffsetMs(rawMedian, bounds));
  const spreadMs = Math.max(...delaysMs) - Math.min(...delaysMs);
  const withinBounds = rawMedian >= bounds.minMs && rawMedian <= bounds.maxMs;
  const acceptable = spreadMs <= toleranceMs && withinBounds;
  const displayValue = estimated > 0 ? `+${estimated}` : `${estimated}`;
  const message = acceptable
    ? `Calibration terminée : décalage estimé à ${displayValue} ms (écart ${Math.round(spreadMs)} ms). Cette valeur est acceptable et peut être enregistrée.`
    : `Calibration terminée : décalage estimé à ${displayValue} ms, mais les mesures sont dispersées (écart ${Math.round(spreadMs)} ms). Vous pouvez ajuster la valeur manuellement.`;
  return {
    status: acceptable ? 'acceptable' : 'adjustable',
    estimatedOffsetMs: estimated,
    rawOffsetMs: rawMedian,
    browserLatencyMs,
    spreadMs,
    sampleCount,
    acceptable,
    message,
  };
}

/**
 * Session de calibration guidée, indépendante du rendu audio.
 * L'appelant planifie les bips avec `begin()`, signale les onsets détectés
 * via `noteOnset()` puis récupère le résultat avec `finish()`.
 */
export class GuidedLatencyCalibration {
  private clickTimes: number[] = [];
  private onsets: number[] = [];
  private active = false;

  get isActive(): boolean {
    return this.active;
  }

  get clicks(): readonly number[] {
    return this.clickTimes;
  }

  get onsetCount(): number {
    return this.onsets.length;
  }

  begin(startTimeSeconds: number, options: CalibrationScheduleOptions = {}): CalibrationSchedule {
    const schedule = buildCalibrationSchedule(startTimeSeconds, options);
    this.clickTimes = [...schedule.clickTimes];
    this.onsets = [];
    this.active = true;
    return schedule;
  }

  /** Signale l'instant de contexte audio auquel un onset a été détecté. */
  noteOnset(timeSeconds: number): void {
    if (!this.active || !finiteNumber(timeSeconds)) return;
    this.onsets.push(timeSeconds);
  }

  finish(
    options: Omit<LatencyCalibrationInput, 'clickTimesSeconds' | 'onsetTimesSeconds'> = {},
  ): LatencyCalibrationResult {
    const result = estimateLatencyCalibration({
      ...options,
      clickTimesSeconds: this.clickTimes,
      onsetTimesSeconds: this.onsets,
    });
    this.active = false;
    this.clickTimes = [];
    this.onsets = [];
    return result;
  }

  reset(): void {
    this.clickTimes = [];
    this.onsets = [];
    this.active = false;
  }
}
