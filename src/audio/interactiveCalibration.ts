import {
  GuidedLatencyCalibration,
  type CalibrationSchedule,
  type CalibrationScheduleOptions,
  type LatencyCalibrationInput,
  type LatencyCalibrationResult,
} from './latency';

/** Horloge audio minimale nécessaire à la calibration guidée interactive. */
export interface InteractiveCalibrationClock {
  readonly currentTime: number;
  /** Latence de sortie connue du navigateur, en secondes (facultatif). */
  readonly latencySeconds?: number;
  /** Planifie un bip court à un instant absolu de l'horloge. */
  scheduleTone(startTimeSeconds: number, durationSeconds: number): void;
  /** Libère les ressources audio éventuelles. */
  close?(): void;
}

export interface InteractiveCalibrationOptions extends CalibrationScheduleOptions {
  /** Court délai avant le premier bip pour laisser l'utilisateur se préparer. */
  initialDelayMs?: number;
}

export interface InteractiveCalibrationTap {
  done: boolean;
  tapCount: number;
  expectedTaps: number;
  result?: LatencyCalibrationResult;
}

/**
 * Déroule une calibration guidée : planifie des bips réguliers sur une horloge audio
 * et enregistre chaque appui de l'utilisateur comme onset, puis estime le décalage.
 */
export class InteractiveLatencyCalibration {
  private readonly guided = new GuidedLatencyCalibration();
  private clock: InteractiveCalibrationClock | null = null;
  private expectedTaps = 0;
  private schedule: CalibrationSchedule | null = null;

  get isActive(): boolean {
    return this.clock !== null && this.guided.isActive;
  }

  get taps(): number {
    return this.guided.onsetCount;
  }

  get expected(): number {
    return this.expectedTaps;
  }

  get plannedClicks(): readonly number[] {
    return this.schedule?.clickTimes ?? [];
  }

  start(
    clock: InteractiveCalibrationClock,
    options: InteractiveCalibrationOptions = {},
  ): CalibrationSchedule {
    this.cancel();
    this.clock = clock;
    const initialDelaySeconds = Math.max(0, (options.initialDelayMs ?? 150) / 1000);
    const schedule = this.guided.begin(clock.currentTime + initialDelaySeconds, {
      clickCount: options.clickCount ?? 4,
      leadInMs: options.leadInMs ?? 400,
      intervalMs: options.intervalMs ?? 900,
      toneDurationMs: options.toneDurationMs ?? 80,
    });
    this.schedule = schedule;
    this.expectedTaps = schedule.clickTimes.length;
    try {
      for (const clickTime of schedule.clickTimes) {
        clock.scheduleTone(clickTime, schedule.toneDurationSeconds);
      }
    } catch {
      this.cancel();
      throw new Error("Le moteur audio n'a pas pu planifier les bips de calibration.");
    }
    return schedule;
  }

  /** Enregistre un appui (bouton ou barre d'espace) et termine dès le nombre de bips atteint. */
  tap(timeSeconds?: number): InteractiveCalibrationTap {
    const clock = this.clock;
    if (!clock || !this.guided.isActive) {
      return { done: false, tapCount: 0, expectedTaps: this.expectedTaps };
    }
    const now =
      typeof timeSeconds === 'number' && Number.isFinite(timeSeconds)
        ? timeSeconds
        : clock.currentTime;
    this.guided.noteOnset(now);
    const tapCount = this.guided.onsetCount;
    if (tapCount >= this.expectedTaps) {
      return {
        done: true,
        tapCount,
        expectedTaps: this.expectedTaps,
        result: this.finish(),
      };
    }
    return { done: false, tapCount, expectedTaps: this.expectedTaps };
  }

  finish(options: Omit<LatencyCalibrationInput, 'clickTimesSeconds' | 'onsetTimesSeconds'> = {}) {
    const clock = this.clock;
    const result = this.guided.finish({
      browserLatencySeconds: clock?.latencySeconds,
      ...options,
    });
    this.clock = null;
    this.schedule = null;
    try {
      clock?.close?.();
    } catch {
      // La libération audio ne doit pas masquer le résultat.
    }
    return result;
  }

  cancel(): void {
    this.guided.reset();
    const clock = this.clock;
    this.clock = null;
    this.schedule = null;
    this.expectedTaps = 0;
    try {
      clock?.close?.();
    } catch {
      // Déjà fermée.
    }
  }
}

interface WebAudioContextLike {
  readonly currentTime: number;
  readonly baseLatency?: number;
  readonly destination: AudioNode;
  resume?(): Promise<void>;
  close?(): Promise<void>;
  createOscillator(): OscillatorNode;
  createGain(): GainNode;
}

type WebAudioContextConstructor = new () => WebAudioContextLike;

function getAudioContextConstructor(): WebAudioContextConstructor | null {
  if (typeof window === 'undefined') return null;
  const candidate = window as unknown as {
    AudioContext?: WebAudioContextConstructor;
    webkitAudioContext?: WebAudioContextConstructor;
  };
  const Constructor = candidate.AudioContext ?? candidate.webkitAudioContext ?? null;
  return typeof Constructor === 'function' ? Constructor : null;
}

/** Crée une horloge Web Audio réelle qui émet de courts bips sinusoïdaux. */
export function createWebAudioCalibrationClock(): InteractiveCalibrationClock {
  const AudioContextCtor = getAudioContextConstructor();
  if (!AudioContextCtor) {
    throw new Error(
      'Ce navigateur ne propose pas de sortie audio pour la calibration. Utilisez le réglage manuel ci-dessous.',
    );
  }
  let context: WebAudioContextLike;
  try {
    context = new AudioContextCtor();
  } catch {
    throw new Error(
      "Le moteur audio n'a pas pu démarrer pour la calibration. Utilisez le réglage manuel ci-dessous.",
    );
  }
  try {
    void context.resume?.().catch(() => undefined);
  } catch {
    // Le contexte peut déjà être actif.
  }
  return {
    get currentTime() {
      return context.currentTime;
    },
    get latencySeconds() {
      return typeof context.baseLatency === 'number' ? context.baseLatency : 0;
    },
    scheduleTone(startTimeSeconds, durationSeconds) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = 880;
      const start = Math.max(context.currentTime, startTimeSeconds);
      const end = start + Math.max(0.03, durationSeconds);
      try {
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.25, start + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, end);
      } catch {
        gain.gain.value = 0.2;
      }
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(end + 0.01);
    },
    close() {
      try {
        void context.close?.().catch(() => undefined);
      } catch {
        // Déjà fermé.
      }
    },
  };
}
