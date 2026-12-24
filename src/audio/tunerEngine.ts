import {
  AudioPipelineError,
  AudioWorkletPipeline,
  type AudioPipelineFrame,
  type AudioPipelineStartOptions,
} from './audioPipeline';
import {
  loadPreferences,
  subscribePreferences,
  updatePreferences,
  type Preferences,
  type PreferencesListener,
} from '../storage/preferences';
import {
  createMicrophoneCapture,
  MicrophoneError,
  normalizeRmsLevel,
  type AudioInputDevice,
  type MicrophoneCapture,
  type MicrophonePermissionState,
  type MicrophoneSnapshot,
} from './micCapture';
import type { RobustPitchOutput, RobustPitchTracker } from './robustPitch';
import { RobustPitchTracker as RobustTracker } from './robustPitch';

/** Fenêtre minimale du mini-historique de hauteur, en millisecondes. */
export const TUNER_HISTORY_WINDOW_MS = 5000;
const TUNER_HISTORY_MAX_POINTS = 600;

export type TunerStatus = 'idle' | 'starting' | 'listening' | 'stopping' | 'error';

export interface TunerErrorInfo {
  code: string;
  message: string;
}

export interface TunerHistoryPoint {
  /** Horodatage relatif au démarrage du worklet, en millisecondes. */
  timeMs: number;
  midi: number | null;
  cents: number | null;
  clarity: number;
  state: RobustPitchOutput['state'];
  held: boolean;
}

export interface TunerSnapshot {
  status: TunerStatus;
  error: TunerErrorInfo | null;
  permission: MicrophonePermissionState;
  devices: AudioInputDevice[];
  selectedDeviceId: string | null;
  /** Niveau d'entrée normalisé dans [0, 1]. */
  level: number;
  /** Clarté courante dans [0, 1]. */
  clarity: number;
  pitch: RobustPitchOutput | null;
  history: TunerHistoryPoint[];
  sensitivity: number;
}

export interface TunerController {
  getSnapshot(): TunerSnapshot;
  subscribe(listener: (snapshot: TunerSnapshot) => void): () => void;
  initialize(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  selectDevice(deviceId: string | null): Promise<void>;
  dispose(): Promise<void>;
}

export interface TunerMicrophoneLike {
  getSnapshot(): MicrophoneSnapshot;
  subscribe(listener: (snapshot: MicrophoneSnapshot) => void): () => void;
  start(deviceId?: string): Promise<void>;
  stop(): Promise<void>;
  changeDevice(deviceId?: string): Promise<void>;
  refreshDevices(): Promise<AudioInputDevice[]>;
  refreshPermissionState(): Promise<MicrophonePermissionState>;
  getStream(): MediaStream | null;
  getAudioContext(): AudioContext | null;
}

export interface TunerPipelineLike {
  start(stream: MediaStream, options?: AudioPipelineStartOptions): Promise<void>;
  stop(): Promise<void>;
  subscribe(listener: (frame: AudioPipelineFrame) => void): () => void;
  onError(listener: (error: AudioPipelineError) => void): () => void;
  dispose?(): Promise<void>;
}

export interface TunerEngineDependencies {
  microphone?: TunerMicrophoneLike;
  pipeline?: TunerPipelineLike;
  tracker?: RobustPitchTracker;
  preferencesLoader?: () => Preferences;
  preferencesUpdater?: (patch: Partial<Preferences>) => Preferences;
  preferencesSubscriber?: (listener: PreferencesListener) => () => void;
}

/** Convertit une erreur connue en message français prêt à afficher dans le Tuner. */
export function toTunerError(error: unknown): TunerErrorInfo {
  if (error instanceof MicrophoneError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof AudioPipelineError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return {
      code: 'UNKNOWN',
      message: `Une erreur inattendue est survenue : ${error.message}`,
    };
  }
  return {
    code: 'UNKNOWN',
    message: 'Une erreur inattendue est survenue. Réessayez.',
  };
}

function defaultPreferencesLoader(): Preferences {
  return loadPreferences();
}

function clampSensitivity(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

/**
 * Moteur du Tuner : orchestre la capture micro, le pipeline AudioWorklet,
 * le post-traitement robuste et un historique glissant de cinq secondes.
 * Le micro n'est jamais démarré automatiquement.
 */
export class TunerEngine implements TunerController {
  private readonly microphone: TunerMicrophoneLike;
  private readonly pipeline: TunerPipelineLike;
  private readonly tracker: RobustPitchTracker;
  private readonly preferencesLoader: () => Preferences;
  private readonly preferencesUpdater: (patch: Partial<Preferences>) => Preferences;
  private readonly preferencesSubscriber: (listener: PreferencesListener) => () => void;
  private unsubscribePreferences: () => void = () => undefined;
  private readonly unsubscribeCapture: () => void;
  private readonly unsubscribeFrames: () => void;
  private readonly unsubscribePipelineErrors: () => void;
  private readonly listeners = new Set<(snapshot: TunerSnapshot) => void>();

  private status: TunerStatus = 'idle';
  private error: TunerErrorInfo | null = null;
  private permission: MicrophonePermissionState = 'unknown';
  private devices: AudioInputDevice[] = [];
  private selectedDeviceId: string | null = null;
  private level = 0;
  private clarity = 0;
  private pitch: RobustPitchOutput | null = null;
  private history: TunerHistoryPoint[] = [];
  private sensitivity = 0.5;
  private operationId = 0;
  private disposed = false;

  constructor(dependencies: TunerEngineDependencies = {}) {
    const microphone: TunerMicrophoneLike = dependencies.microphone ?? createMicrophoneCapture();
    const pipeline: TunerPipelineLike = dependencies.pipeline ?? new AudioWorkletPipeline();
    this.microphone = microphone;
    this.pipeline = pipeline;
    this.tracker = dependencies.tracker ?? new RobustTracker();
    this.preferencesLoader = dependencies.preferencesLoader ?? defaultPreferencesLoader;
    this.preferencesUpdater =
      dependencies.preferencesUpdater ?? ((patch) => updatePreferences(patch));
    this.preferencesSubscriber =
      dependencies.preferencesSubscriber ??
      (dependencies.preferencesLoader ? () => () => undefined : subscribePreferences);

    this.unsubscribeCapture = this.microphone.subscribe((snapshot) => {
      this.handleMicrophoneSnapshot(snapshot);
    });
    this.unsubscribeFrames = this.pipeline.subscribe((frame) => {
      this.handlePipelineFrame(frame);
    });
    this.unsubscribePipelineErrors = this.pipeline.onError((error) => {
      this.handlePipelineError(error);
    });
    this.unsubscribePreferences = this.preferencesSubscriber((preferences) => {
      this.applyPreferences(preferences);
    });
  }

  /** Applique immédiatement sensibilité et périphérique aux réglages persistés. */
  applyPreferences(preferences: Preferences): void {
    if (this.disposed) return;
    this.sensitivity = clampSensitivity(preferences.micSensitivity);
    this.tracker.setSensitivity(this.sensitivity);
    if (preferences.inputDeviceId !== this.selectedDeviceId) {
      void this.selectDevice(preferences.inputDeviceId, { persist: false });
      return;
    }
    this.emit();
  }

  getSnapshot(): TunerSnapshot {
    return {
      status: this.status,
      error: this.error,
      permission: this.permission,
      devices: [...this.devices],
      selectedDeviceId: this.selectedDeviceId,
      level: this.level,
      clarity: this.clarity,
      pitch: this.pitch ? { ...this.pitch } : null,
      history: this.history.map((point) => ({ ...point })),
      sensitivity: this.sensitivity,
    };
  }

  subscribe(listener: (snapshot: TunerSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    if (this.disposed || this.listeners.size === 0) return;
    const snapshot = this.getSnapshot();
    for (const listener of [...this.listeners]) listener(snapshot);
  }

  private refreshFromMicrophoneSnapshot(snapshot: MicrophoneSnapshot): void {
    this.permission = snapshot.permission;
    this.devices = [...snapshot.devices];
  }

  /** Lit permissions et périphériques sans jamais demander l'accès au micro. */
  async initialize(): Promise<void> {
    if (this.disposed) return;
    this.refreshFromMicrophoneSnapshot(this.microphone.getSnapshot());
    try {
      const preferences = this.preferencesLoader();
      this.sensitivity = clampSensitivity(preferences.micSensitivity);
      if (this.selectedDeviceId === null && preferences.inputDeviceId !== null) {
        this.selectedDeviceId = preferences.inputDeviceId;
      }
    } catch {
      this.sensitivity = 0.5;
    }
    this.tracker.setSensitivity(this.sensitivity);
    this.emit();
    try {
      await Promise.all([
        this.microphone.refreshPermissionState(),
        this.microphone.refreshDevices(),
      ]);
    } catch {
      // Les méthodes de capture gèrent déjà leurs erreurs ; le Tuner reste utilisable.
    }
    this.refreshFromMicrophoneSnapshot(this.microphone.getSnapshot());
    this.emit();
  }

  /** Démarre explicitement le micro puis le pipeline d'analyse. */
  async start(): Promise<void> {
    if (
      this.disposed ||
      this.status === 'starting' ||
      this.status === 'listening' ||
      this.status === 'stopping'
    ) {
      return;
    }
    const token = ++this.operationId;
    this.status = 'starting';
    this.error = null;
    this.emit();

    try {
      try {
        const preferences = this.preferencesLoader();
        this.sensitivity = clampSensitivity(preferences.micSensitivity);
      } catch {
        this.sensitivity = 0.5;
      }
      this.tracker.setSensitivity(this.sensitivity);
      await this.microphone.start(this.selectedDeviceId ?? undefined);
      if (token !== this.operationId) {
        await this.microphone.stop().catch(() => undefined);
        return;
      }
      const stream = this.microphone.getStream();
      if (!stream) {
        throw new MicrophoneError('NO_DEVICE');
      }
      await this.pipeline.start(stream, {
        audioContext: this.microphone.getAudioContext() ?? undefined,
      });
      if (token !== this.operationId) {
        await this.pipeline.stop().catch(() => undefined);
        await this.microphone.stop().catch(() => undefined);
        return;
      }
      const microphoneSnapshot = this.microphone.getSnapshot();
      this.refreshFromMicrophoneSnapshot(microphoneSnapshot);
      if (this.selectedDeviceId === null && microphoneSnapshot.deviceId) {
        this.selectedDeviceId = microphoneSnapshot.deviceId;
      }
      this.tracker.reset();
      this.tracker.setSensitivity(this.sensitivity);
      this.history = [];
      this.pitch = null;
      this.level = 0;
      this.clarity = 0;
      this.status = 'listening';
      this.error = null;
      this.emit();
    } catch (error) {
      if (token !== this.operationId) return;
      await this.cleanupResources();
      this.refreshFromMicrophoneSnapshot(this.microphone.getSnapshot());
      this.tracker.reset();
      this.history = [];
      this.pitch = null;
      this.level = 0;
      this.clarity = 0;
      this.status = 'error';
      this.error = toTunerError(error);
      this.emit();
    }
  }

  private async cleanupResources(): Promise<void> {
    try {
      await this.pipeline.stop();
    } catch {
      // Le pipeline est peut-être déjà arrêté.
    }
    try {
      if (this.microphone.getSnapshot().status !== 'idle') {
        await this.microphone.stop();
      }
    } catch {
      // La capture est peut-être déjà libérée.
    }
  }

  /** Arrête le pipeline puis le micro et vide l'historique et la dernière note. */
  async stop(): Promise<void> {
    if (this.disposed) return;
    if (this.status === 'idle' && this.history.length === 0 && this.pitch === null) {
      await this.cleanupResources();
      return;
    }
    const token = ++this.operationId;
    this.status = 'stopping';
    this.emit();
    try {
      await this.pipeline.stop();
    } catch {
      // Arrêt idempotent.
    }
    try {
      await this.microphone.stop();
    } catch {
      // Arrêt idempotent.
    }
    if (token !== this.operationId) return;
    this.refreshFromMicrophoneSnapshot(this.microphone.getSnapshot());
    this.tracker.reset();
    this.tracker.setSensitivity(this.sensitivity);
    this.history = [];
    this.pitch = null;
    this.level = 0;
    this.clarity = 0;
    this.error = null;
    this.status = 'idle';
    this.emit();
  }

  /** Change de périphérique ; si le micro tourne, l'ancien flux est arrêté avant le nouveau. */
  async selectDevice(deviceId: string | null, options: { persist?: boolean } = {}): Promise<void> {
    if (this.disposed) return;
    const normalized = typeof deviceId === 'string' && deviceId.trim().length > 0 ? deviceId : null;
    const changed = normalized !== this.selectedDeviceId;
    this.selectedDeviceId = normalized;
    if (changed && options.persist !== false) {
      try {
        this.preferencesUpdater({ inputDeviceId: normalized });
      } catch {
        // Le changement reste actif pour la session même si le stockage échoue.
      }
    }
    this.emit();
    if (this.status !== 'listening') return;

    const token = ++this.operationId;
    this.status = 'starting';
    this.error = null;
    this.emit();
    try {
      await this.pipeline.stop();
      await this.microphone.changeDevice(normalized ?? undefined);
      if (token !== this.operationId) {
        await this.cleanupResources();
        return;
      }
      const stream = this.microphone.getStream();
      if (!stream) throw new MicrophoneError('NO_DEVICE');
      await this.pipeline.start(stream, {
        audioContext: this.microphone.getAudioContext() ?? undefined,
      });
      if (token !== this.operationId) {
        await this.cleanupResources();
        return;
      }
      this.refreshFromMicrophoneSnapshot(this.microphone.getSnapshot());
      this.tracker.reset();
      this.tracker.setSensitivity(this.sensitivity);
      this.history = [];
      this.pitch = null;
      this.level = 0;
      this.clarity = 0;
      this.status = 'listening';
      this.error = null;
      this.emit();
    } catch (error) {
      if (token !== this.operationId) return;
      await this.cleanupResources();
      this.refreshFromMicrophoneSnapshot(this.microphone.getSnapshot());
      this.tracker.reset();
      this.history = [];
      this.pitch = null;
      this.level = 0;
      this.clarity = 0;
      this.status = 'error';
      this.error = toTunerError(error);
      this.emit();
    }
  }

  private handleMicrophoneSnapshot(snapshot: MicrophoneSnapshot): void {
    if (this.disposed) return;
    this.refreshFromMicrophoneSnapshot(snapshot);
    if (snapshot.status === 'error' && snapshot.error && this.status === 'listening') {
      this.operationId += 1;
      this.tracker.reset();
      this.history = [];
      this.pitch = null;
      this.level = 0;
      this.clarity = 0;
      this.status = 'error';
      this.error = toTunerError(snapshot.error);
      this.emit();
      void this.pipeline.stop().catch(() => undefined);
      return;
    }
    if (snapshot.status !== 'error') this.emit();
  }

  private handlePipelineFrame(frame: AudioPipelineFrame): void {
    if (this.disposed || this.status !== 'listening') return;
    const output = this.tracker.process(frame.pitch);
    const previousTime = this.history[this.history.length - 1]?.timeMs ?? 0;
    let timeMs =
      Number.isFinite(frame.timestamp) && frame.timestamp >= 0
        ? frame.timestamp * 1000
        : previousTime + 20;
    if (timeMs < previousTime) timeMs = previousTime;
    const point: TunerHistoryPoint = {
      timeMs,
      midi: output.midi,
      cents: output.cents,
      clarity: output.clarte,
      state: output.state,
      held: output.held,
    };
    this.history.push(point);
    const cutoff = timeMs - TUNER_HISTORY_WINDOW_MS;
    while (this.history.length > 0 && (this.history[0]?.timeMs ?? 0) < cutoff) {
      this.history.shift();
    }
    if (this.history.length > TUNER_HISTORY_MAX_POINTS) {
      this.history.splice(0, this.history.length - TUNER_HISTORY_MAX_POINTS);
    }
    this.pitch = output;
    this.level = normalizeRmsLevel(frame.pitch.rms);
    this.clarity = output.clarte;
    this.emit();
  }

  private handlePipelineError(error: AudioPipelineError): void {
    if (this.disposed || this.status !== 'listening') return;
    this.operationId += 1;
    this.tracker.reset();
    this.history = [];
    this.pitch = null;
    this.level = 0;
    this.clarity = 0;
    this.status = 'error';
    this.error = toTunerError(error);
    this.emit();
    void this.pipeline.stop().catch(() => undefined);
    void this.microphone.stop().catch(() => undefined);
  }

  /** Arrête tout, retire les abonnements internes et libère le moteur. */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.unsubscribeCapture();
    this.unsubscribeFrames();
    this.unsubscribePipelineErrors();
    this.unsubscribePreferences();
    this.listeners.clear();
    try {
      await this.stop();
    } catch {
      // Nettoyage de fin de vie.
    }
    if (this.pipeline.dispose) {
      try {
        await this.pipeline.dispose();
      } catch {
        // Déjà libéré.
      }
    }
    this.listeners.clear();
    this.disposed = true;
  }
}

/** Fabrique le moteur du Tuner avec les dépendances navigateur par défaut. */
export function createTunerEngine(dependencies: TunerEngineDependencies = {}): TunerEngine {
  return new TunerEngine(dependencies);
}

export type { MicrophoneCapture };
