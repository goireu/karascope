import {
  AudioPipelineError,
  AudioWorkletPipeline,
  type AudioPipelineFrame,
  type AudioPipelineStartOptions,
} from '../audio/audioPipeline';
import {
  alignFrameTime,
  latencyBoundsForDevice,
  latencyStepForDevice,
  roundLatencyOffsetMs,
} from '../audio/latency';
import {
  MicrophoneError,
  createMicrophoneCapture,
  type AudioInputDevice,
  type MicrophoneCapture,
  type MicrophoneSnapshot,
} from '../audio/micCapture';
import { RobustPitchTracker, type RobustPitchOutput } from '../audio/robustPitch';
import { AudioTransport, TransportError } from '../audio/transport';
import type { TransportSnapshot } from '../audio/transport';
import {
  DEFAULT_PREFERENCES,
  loadPreferences,
  subscribePreferences,
  updatePreferences,
  type OctaveShift,
  type Preferences,
  type PreferencesListener,
} from '../storage/preferences';
import type { LyricsLine, PitchPoint, TargetNote } from '../song/types';
import {
  INITIAL_SESSION_STATE,
  reduceSessionState,
  type SessionState,
  type SessionStatus,
} from './state';
import { getLyricsView, sortLyricsLines, type LyricsView } from './lyrics';
import { computePitchRange, type PitchRange } from './laneGeometry';
import { applyOctaveShift, OctaveShiftTracker } from './octave';
import { JustesseEvaluator, type JustesseReading, type JustesseState } from './justesse';
import { findActiveNote } from './pitchLaneRenderer';
import { VoiceTraceBuffer, type VoiceTracePoint } from './voiceTrace';
import { createScreenWakeLock, type SessionWakeLock } from './wakeLock';
import {
  loadDemoSessionSong,
  readAudioBytes,
  type LoadedSessionSong,
  type SessionLoadDependencies,
} from './songLoader';

export type SessionErrorKind = 'load' | 'decode' | 'micro' | 'transport';

export interface SessionErrorInfo {
  kind: SessionErrorKind;
  message: string;
  /** Vrai si une action de reprise est disponible dans l’interface. */
  recoverable: boolean;
}

export interface SessionTransportLike {
  load(data: ArrayBuffer): Promise<void>;
  play(offset?: number): Promise<void>;
  preload?(data: ArrayBuffer): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  stop(): void;
  dispose(): void | Promise<void>;
  setVolume?(volume: number): void;
  getVolume?(): number;
  /** Débloque le contexte audio sur geste utilisateur (Safari). */
  unlock?(): Promise<boolean> | boolean;
  getState(): string;
  getPosition(): number;
  getDuration(): number;
  subscribe(listener: (event: { type: string; snapshot?: TransportSnapshot }) => void): () => void;
}

export interface SessionSnapshot {
  status: SessionStatus;
  error: SessionErrorInfo | null;
  microphoneError: SessionErrorInfo | null;
  /** Vrai pendant l’ouverture du micro avant le compte à rebours. */
  starting: boolean;
  song: {
    id: string;
    title: string;
    artist?: string;
    duration: number;
    source: 'storage' | 'files';
    hasLyrics: boolean;
    hasNotes: boolean;
    hasPitchCurve: boolean;
  } | null;
  notes: readonly TargetNote[];
  lyrics: readonly LyricsLine[];
  pitchCurve: readonly PitchPoint[];
  lyricsView: LyricsView;
  position: number;
  duration: number;
  countdown: number | null;
  activeNoteIndex: number;
  nextNoteIndex: number;
  activeNote: TargetNote | null;
  nextNote: TargetNote | null;
  octaveMode: OctaveShift;
  effectiveOctaveShift: -12 | 0 | 12;
  justesse: JustesseReading;
  showOriginalPitchCurve: boolean;
  toleranceCents: number;
  musicVolume: number;
  micSensitivity: number;
  latencyOffsetMs: number;
  microphoneActive: boolean;
  microphonePermission: string;
  inputDevices: readonly AudioInputDevice[];
  noVoiceHint: boolean;
  emptyPartition: boolean;
  voicePoints: number;
  /** Vrai quand le verrou d'écran veille est actif pendant la session. */
  wakeLockActive: boolean;
}

export interface SessionLaneData {
  position: number;
  activeIndex: number;
  nextIndex: number;
  voiceSegments: VoiceTracePoint[][];
  voiceSample: VoiceTracePoint | null;
  voicePointCount: number;
  effectiveOctaveShift: -12 | 0 | 12;
}

export interface SessionControllerDependencies {
  loadSong?: () => Promise<LoadedSessionSong>;
  transport?: SessionTransportLike;
  createTransport?: () => SessionTransportLike;
  microphone?: {
    getSnapshot(): MicrophoneSnapshot;
    subscribe(listener: (snapshot: MicrophoneSnapshot) => void): () => void;
    start(deviceId?: string): Promise<void>;
    stop(): Promise<void>;
    changeDevice?(deviceId?: string): Promise<void>;
    refreshDevices(): Promise<AudioInputDevice[]>;
    refreshPermissionState(): Promise<string>;
    getStream(): MediaStream | null;
    getAudioContext(): AudioContext | null;
  };
  pipeline?: {
    start(stream: MediaStream, options?: AudioPipelineStartOptions): Promise<void>;
    stop(): Promise<void>;
    subscribe(listener: (frame: AudioPipelineFrame) => void): () => void;
    onError(listener: (error: AudioPipelineError) => void): () => void;
    dispose?(): Promise<void>;
  };
  tracker?: RobustPitchTracker;
  preferencesLoader?: () => Preferences;
  preferencesUpdater?: (patch: Partial<Preferences>) => Preferences;
  preferencesSubscriber?: (listener: PreferencesListener) => () => void;
  now?: () => number;
  countdownStepMs?: number;
  tickIntervalMs?: number;
  loadDependencies?: SessionLoadDependencies;
  visibility?: 'auto' | 'manual';
  wakeLock?: SessionWakeLock;
}

const DEFAULT_JUSTESSE: JustesseReading = {
  state: 'attente',
  rawState: 'attente',
  pending: false,
  targetMidi: null,
  targetLabel: null,
  voiceMidi: null,
  shiftedVoiceMidi: null,
  voiceLabel: null,
  cents: null,
  toleranceCents: 35,
};

class UnavailableTransport implements SessionTransportLike {
  private readonly error: TransportError;

  constructor(cause: unknown) {
    this.error =
      cause instanceof TransportError
        ? cause
        : new TransportError('AUDIO_CONTEXT_ERROR', undefined, { cause });
  }

  async load(): Promise<void> {
    throw this.error;
  }

  async play(): Promise<void> {
    throw this.error;
  }

  pause(): void {
    // Aucun contexte audio disponible.
  }

  seek(): void {
    // Aucun contexte audio disponible.
  }

  stop(): void {
    // Aucun contexte audio disponible.
  }

  dispose(): void {
    // Rien à libérer.
  }

  getState(): string {
    return 'error';
  }

  getPosition(): number {
    return 0;
  }

  getDuration(): number {
    return 0;
  }

  subscribe(): () => void {
    return () => undefined;
  }
}

function createSafeTransport(): SessionTransportLike {
  try {
    return new AudioTransport() as unknown as SessionTransportLike;
  } catch (error) {
    return new UnavailableTransport(error);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function defaultNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function messageFromError(error: unknown, fallback: string): string {
  if (
    error instanceof MicrophoneError ||
    error instanceof AudioPipelineError ||
    error instanceof TransportError
  ) {
    return error.message;
  }
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return fallback;
}

/**
 * Contrôleur de la session de chant : orchestre chargement, machine à états,
 * transport, micro/pipeline, suivi de hauteur, octave, justesse et trace de voix.
 * Il expose un store externe : `subscribe` pour les changements structurants
 * (paroles, note active, état) et `subscribeLive` pour la position et les cents.
 */
export class SessionController {
  private readonly transport: SessionTransportLike;
  private readonly microphone: NonNullable<SessionControllerDependencies['microphone']>;
  private readonly pipeline: NonNullable<SessionControllerDependencies['pipeline']>;
  private readonly tracker: RobustPitchTracker;
  private readonly wakeLock: SessionWakeLock;
  private wakeLockWanted = false;
  private wakeLockActive = false;
  private readonly loadSong: () => Promise<LoadedSessionSong>;
  private readonly preferencesLoader: () => Preferences;
  private readonly preferencesUpdater: (patch: Partial<Preferences>) => Preferences;
  private readonly preferencesSubscriber: (listener: PreferencesListener) => () => void;
  private unsubscribePreferences: () => void = () => undefined;
  private readonly now: () => number;
  private readonly countdownStepMs: number;
  private readonly tickIntervalMs: number;

  private readonly octaveTracker: OctaveShiftTracker;
  private readonly justesse: JustesseEvaluator;
  private readonly voiceTrace = new VoiceTraceBuffer({ trailSeconds: 2.5 });
  private readonly coarseListeners = new Set<() => void>();
  private readonly liveListeners = new Set<() => void>();

  private readonly unsubscribeTransport: () => void;
  private readonly unsubscribeMicrophone: () => void;
  private readonly unsubscribeFrames: () => void;
  private readonly unsubscribePipelineErrors: () => void;

  private state: SessionState = INITIAL_SESSION_STATE;
  private song: LoadedSessionSong | null = null;
  private notes: TargetNote[] = [];
  private sortedNotes: TargetNote[] = [];
  private lyrics: LyricsLine[] = [];
  private pitchCurve: PitchPoint[] = [];
  private range: PitchRange = { minMidi: 60, maxMidi: 72 };
  private error: SessionErrorInfo | null = null;
  private microphoneError: SessionErrorInfo | null = null;
  private microphoneActive = false;
  private microphonePermission = 'unknown';
  private inputDevices: AudioInputDevice[] = [];
  private busy = false;

  private octaveMode: OctaveShift = 'auto';
  private showOriginalPitchCurve = true;
  private latencyOffsetMs = 0;
  private musicVolume = DEFAULT_PREFERENCES.musicVolume;
  private micSensitivity = DEFAULT_PREFERENCES.micSensitivity;
  private inputDeviceId: string | null = null;
  private justesseReading: JustesseReading = DEFAULT_JUSTESSE;
  private lastVoice: RobustPitchOutput | null = null;
  private lastReliableVoicePosition = 0;
  private noVoiceHint = false;

  private microphoneCleanup: Promise<void> = Promise.resolve();
  private countdownTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private pausedCountdownValue: number | null = null;
  private resumeAfterVisibility = false;
  private resumeCountdownAfterVisibility = false;
  private resumeAfterMicrophoneRetry = false;
  private disposed = false;
  private loadToken = 0;
  private operationToken = 0;

  private liveSnapshot: SessionSnapshot;
  private coarseSnapshot: SessionSnapshot;
  private coarseSignature = '';

  constructor(dependencies: SessionControllerDependencies = {}) {
    const transport =
      dependencies.transport ??
      (dependencies.createTransport ? dependencies.createTransport() : createSafeTransport());
    this.transport = transport;
    this.microphone = dependencies.microphone ?? createMicrophoneCapture();
    this.pipeline = dependencies.pipeline ?? new AudioWorkletPipeline();
    this.tracker = dependencies.tracker ?? new RobustPitchTracker();
    this.wakeLock = dependencies.wakeLock ?? createScreenWakeLock();
    this.loadSong =
      dependencies.loadSong ?? (() => loadDemoSessionSong(dependencies.loadDependencies ?? {}));
    this.preferencesLoader = dependencies.preferencesLoader ?? (() => loadPreferences());
    this.preferencesUpdater =
      dependencies.preferencesUpdater ?? ((patch) => updatePreferences(patch));
    this.preferencesSubscriber =
      dependencies.preferencesSubscriber ??
      (dependencies.preferencesLoader ? () => () => undefined : subscribePreferences);
    this.now = dependencies.now ?? defaultNowMs;
    this.countdownStepMs =
      finite(dependencies.countdownStepMs) && dependencies.countdownStepMs > 0
        ? dependencies.countdownStepMs
        : 1000;
    this.tickIntervalMs =
      finite(dependencies.tickIntervalMs) && dependencies.tickIntervalMs > 0
        ? dependencies.tickIntervalMs
        : 50;

    const initialPreferences = this.readPreferencesSafely();
    this.musicVolume = initialPreferences.musicVolume;
    this.micSensitivity = initialPreferences.micSensitivity;
    this.inputDeviceId = initialPreferences.inputDeviceId;
    this.octaveMode = initialPreferences.octaveShift;
    this.showOriginalPitchCurve = initialPreferences.showOriginalPitchCurve;
    this.latencyOffsetMs = initialPreferences.latencyOffsetMs;
    try {
      this.transport.setVolume?.(this.musicVolume);
    } catch {
      // Volume ignoré si le transport simulé ne le prend pas en charge.
    }
    this.tracker.setSensitivity(this.micSensitivity);
    this.octaveTracker = new OctaveShiftTracker({ mode: this.octaveMode });
    this.justesse = new JustesseEvaluator({
      toleranceCents: initialPreferences.toleranceCents,
      now: this.now,
    });
    this.justesseReading = {
      ...DEFAULT_JUSTESSE,
      state: 'attente',
      rawState: 'attente',
      toleranceCents: this.justesse.getToleranceCents(),
    };

    this.unsubscribeTransport = this.transport.subscribe((event) => {
      if (event.type === 'ended') {
        this.handleTransportEnded();
      } else if (event.type === 'statechange' && event.snapshot?.state === 'ended') {
        this.handleTransportEnded();
      }
    });
    this.unsubscribeMicrophone = this.microphone.subscribe((snapshot) => {
      this.inputDevices = [...snapshot.devices];
      this.microphonePermission = snapshot.permission;
      if (snapshot.status === 'error' && this.microphoneActive) {
        this.handleMicrophoneLost(snapshot.error);
      }
    });
    this.unsubscribeFrames = this.pipeline.subscribe((frame) => this.handleFrame(frame));
    this.unsubscribePipelineErrors = this.pipeline.onError((error) => {
      if (this.microphoneActive) this.handleMicrophoneLost(error);
    });

    this.liveSnapshot = this.buildSnapshot();
    this.coarseSnapshot = this.liveSnapshot;
    this.coarseSignature = this.computeCoarseSignature(this.liveSnapshot);
    this.unsubscribePreferences = this.preferencesSubscriber((preferences) => {
      this.applyPreferences(preferences);
    });
  }

  private readPreferencesSafely(): Preferences {
    try {
      return this.preferencesLoader();
    } catch {
      return { ...DEFAULT_PREFERENCES };
    }
  }

  /** Applique immédiatement les préférences à la session ouverte (volume, micro, octave, tolérance...). */
  applyPreferences(preferences?: Preferences): void {
    if (this.disposed) return;
    const next = preferences ?? this.readPreferencesSafely();
    const previousDevice = this.inputDeviceId;
    this.musicVolume = finite(next.musicVolume) ? clamp(next.musicVolume, 0, 1) : 0.8;
    this.micSensitivity = finite(next.micSensitivity) ? clamp(next.micSensitivity, 0, 1) : 0.5;
    this.inputDeviceId = next.inputDeviceId;
    this.octaveMode = next.octaveShift;
    this.showOriginalPitchCurve = Boolean(next.showOriginalPitchCurve);
    this.latencyOffsetMs = finite(next.latencyOffsetMs) ? next.latencyOffsetMs : 0;
    try {
      this.transport.setVolume?.(this.musicVolume);
    } catch {
      // Volume ignoré si le transport ne le prend pas en charge.
    }
    try {
      this.tracker.setSensitivity(this.micSensitivity);
    } catch {
      // Le tracker simulé peut ne pas exposer de sensibilité.
    }
    try {
      this.octaveTracker.setMode(this.octaveMode);
    } catch {
      // Initialisation en cours.
    }
    try {
      this.justesse.setToleranceCents(next.toleranceCents);
      this.justesseReading = {
        ...this.justesseReading,
        toleranceCents: this.justesse.getToleranceCents(),
      };
    } catch {
      // Initialisation en cours.
    }
    if (previousDevice !== this.inputDeviceId && this.microphoneActive) {
      void this.switchMicrophoneDevice(this.inputDeviceId);
    }
    this.refresh(true);
  }

  /** Relit les préférences persistées et les applique sans redémarrer la session. */
  reloadPreferences(): void {
    this.applyPreferences(this.readPreferencesSafely());
  }

  private async switchMicrophoneDevice(deviceId: string | null): Promise<void> {
    if (
      this.disposed ||
      !this.microphoneActive ||
      typeof this.microphone.changeDevice !== 'function'
    ) {
      return;
    }
    try {
      await this.pipeline.stop();
      await this.microphone.changeDevice(deviceId ?? undefined);
      if (this.disposed || !this.microphoneActive) return;
      const stream = this.microphone.getStream();
      if (!stream) throw new MicrophoneError('NO_DEVICE');
      await this.pipeline.start(stream, {
        audioContext: this.microphone.getAudioContext() ?? undefined,
      });
      this.tracker.reset();
      this.tracker.setSensitivity(this.micSensitivity);
    } catch (error) {
      if (this.microphoneActive) this.handleMicrophoneLost(error);
    }
  }

  private persistPreferences(patch: Partial<Preferences>): void {
    try {
      this.preferencesUpdater(patch);
    } catch {
      // Le réglage reste actif pour la session même si le stockage local échoue.
    }
  }

  // ---------------------------------------------------------------- Store externe

  getSnapshot = (): SessionSnapshot => {
    return this.coarseSnapshot;
  };

  getLiveSnapshot = (): SessionSnapshot => {
    return this.liveSnapshot;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.coarseListeners.add(listener);
    return () => {
      this.coarseListeners.delete(listener);
    };
  };

  subscribeLive = (listener: () => void): (() => void) => {
    this.liveListeners.add(listener);
    return () => {
      this.liveListeners.delete(listener);
    };
  };

  private computeCoarseSignature(snapshot: SessionSnapshot): string {
    return JSON.stringify([
      snapshot.status,
      snapshot.error?.kind ?? '',
      snapshot.error?.message ?? '',
      snapshot.microphoneError?.message ?? '',
      snapshot.starting,
      snapshot.song?.id ?? '',
      snapshot.song?.source ?? '',
      snapshot.countdown,
      snapshot.activeNoteIndex,
      snapshot.nextNoteIndex,
      snapshot.lyricsView.currentIndex,
      snapshot.lyricsView.nextIndex,
      snapshot.lyricsView.activeWordIndex,
      snapshot.octaveMode,
      snapshot.effectiveOctaveShift,
      snapshot.showOriginalPitchCurve,
      snapshot.toleranceCents,
      snapshot.musicVolume,
      snapshot.micSensitivity,
      snapshot.latencyOffsetMs,
      snapshot.justesse.state,
      snapshot.justesse.rawState,
      snapshot.justesse.pending,
      snapshot.justesse.targetMidi,
      snapshot.microphoneActive,
      snapshot.microphonePermission,
      snapshot.inputDevices.length,
      snapshot.noVoiceHint,
      snapshot.emptyPartition,
      snapshot.wakeLockActive,
    ]);
  }

  private refresh(forceCoarse = false): void {
    if (this.disposed) return;
    const snapshot = this.buildSnapshot();
    this.liveSnapshot = snapshot;
    const signature = this.computeCoarseSignature(snapshot);
    const coarseChanged = forceCoarse || signature !== this.coarseSignature;
    if (coarseChanged) {
      this.coarseSignature = signature;
      this.coarseSnapshot = snapshot;
    }
    if (coarseChanged) {
      for (const listener of [...this.coarseListeners]) listener();
    }
    for (const listener of [...this.liveListeners]) listener();
  }

  private buildSnapshot(): SessionSnapshot {
    const position = this.readPosition();
    const duration = this.readDuration();
    const activation = findActiveNote(this.sortedNotes, position);
    const activeNote =
      activation.activeIndex >= 0 ? (this.sortedNotes[activation.activeIndex] ?? null) : null;
    const nextNote =
      activation.nextIndex >= 0 ? (this.sortedNotes[activation.nextIndex] ?? null) : null;
    const lyricsView = getLyricsView(this.lyrics, position);
    return {
      status: this.state.status,
      error: this.error,
      microphoneError: this.microphoneError,
      starting: this.busy,
      song: this.song
        ? {
            id: this.song.id,
            title: this.song.title,
            artist: this.song.artist,
            duration: this.song.duration,
            source: this.song.source,
            hasLyrics: this.lyrics.length > 0,
            hasNotes: this.notes.length > 0,
            hasPitchCurve: this.pitchCurve.length > 0,
          }
        : null,
      notes: this.notes,
      lyrics: this.lyrics,
      pitchCurve: this.pitchCurve,
      lyricsView,
      position,
      duration,
      countdown: this.state.countdown,
      activeNoteIndex: activation.activeIndex,
      nextNoteIndex: activation.nextIndex,
      activeNote,
      nextNote,
      octaveMode: this.octaveMode,
      effectiveOctaveShift: this.octaveTracker.getEffectiveShift(),
      justesse: {
        ...this.justesseReading,
        toleranceCents: this.justesse.getToleranceCents(),
      },
      showOriginalPitchCurve: this.showOriginalPitchCurve,
      toleranceCents: this.justesse.getToleranceCents(),
      musicVolume: this.musicVolume,
      micSensitivity: this.micSensitivity,
      latencyOffsetMs: this.latencyOffsetMs,
      microphoneActive: this.microphoneActive,
      microphonePermission: this.microphonePermission,
      inputDevices: this.inputDevices,
      noVoiceHint: this.noVoiceHint,
      emptyPartition: this.notes.length === 0,
      voicePoints: this.voiceTrace.validCount,
      wakeLockActive: this.wakeLockActive,
    };
  }

  private readPosition(): number {
    if (this.state.status === 'ended') {
      const duration = this.readDuration();
      return duration;
    }
    const value = this.transport.getPosition();
    return finite(value) && value >= 0 ? value : 0;
  }

  private readDuration(): number {
    const transportDuration = this.transport.getDuration();
    if (finite(transportDuration) && transportDuration > 0) return transportDuration;
    return this.song?.duration ?? 0;
  }

  // ---------------------------------------------------------------- Chargement

  /** Charge la chanson et prépare le transport. Peut être rappelée via Réessayer. */
  async initialize(): Promise<void> {
    if (this.disposed) return;
    const token = ++this.loadToken;
    this.error = null;
    this.microphoneError = null;
    this.song = null;
    this.notes = [];
    this.sortedNotes = [];
    this.lyrics = [];
    this.pitchCurve = [];
    this.justesseReading = DEFAULT_JUSTESSE;
    this.state = reduceSessionState(this.state, { type: 'load-start' });
    this.refresh(true);

    try {
      const loaded = await this.loadSong();
      if (token !== this.loadToken) return;
      const bytes = await readAudioBytes(loaded.audio);
      if (token !== this.loadToken) return;
      await this.transport.load(bytes);
      if (token !== this.loadToken) return;

      this.song = loaded;
      this.notes = loaded.chart.notes;
      this.sortedNotes = [...loaded.chart.notes].sort((a, b) => a.start - b.start);
      this.lyrics = sortLyricsLines(loaded.lyrics);
      this.pitchCurve = [...(loaded.chart.pitchCurve ?? [])];
      this.range = computePitchRange(this.sortedNotes);
      this.resetTracking();
      this.applyPreferences(this.readPreferencesSafely());
      this.state = reduceSessionState(this.state, { type: 'load-success' });
      this.refresh(true);
    } catch (error) {
      if (token !== this.loadToken) return;
      const kind: SessionErrorKind =
        error instanceof TransportError && error.code === 'DECODE_FAILED' ? 'decode' : 'load';
      const message = messageFromError(
        error,
        'Impossible de charger la chanson de démonstration. Vérifiez les fichiers puis réessayez.',
      );
      this.error = { kind, message, recoverable: true };
      this.state = reduceSessionState(this.state, { type: 'load-error', message });
      this.refresh(true);
    }
  }

  async retry(): Promise<void> {
    if (this.state.status !== 'error') return;
    await this.initialize();
  }

  private resetTracking(): void {
    this.voiceTrace.clear();
    this.justesse.reset();
    this.tracker.reset();
    this.lastVoice = null;
    this.lastReliableVoicePosition = 0;
    this.noVoiceHint = false;
    this.octaveTracker.reset();
    this.justesseReading = {
      ...DEFAULT_JUSTESSE,
      state: 'attente',
      rawState: 'attente',
      toleranceCents: this.justesse.getToleranceCents(),
    };
  }

  // ---------------------------------------------------------------- Micro et pipeline

  private async ensureMicrophone(): Promise<boolean> {
    try {
      // Attend la libération éventuelle d’un micro perdu avant d’en rouvrir un.
      await this.microphoneCleanup;
      const deviceId = this.inputDeviceId ?? undefined;
      await this.microphone.start(deviceId);
      const stream = this.microphone.getStream();
      if (!stream) {
        throw new MicrophoneError('NO_DEVICE');
      }
      await this.pipeline.start(stream, {
        audioContext: this.microphone.getAudioContext() ?? undefined,
      });
      this.microphoneActive = true;
      this.microphoneError = null;
      this.microphonePermission = this.microphone.getSnapshot().permission;
      this.inputDevices = [...this.microphone.getSnapshot().devices];
      this.tracker.reset();
      this.tracker.setSensitivity(this.micSensitivity);
      return true;
    } catch (error) {
      this.microphoneActive = false;
      await this.cleanupMicrophone();
      this.microphoneError = {
        kind: 'micro',
        message: messageFromError(
          error,
          "Le micro n'a pas pu être ouvert. Vérifiez l'autorisation puis réessayez.",
        ),
        recoverable: true,
      };
      return false;
    }
  }

  private async cleanupMicrophone(): Promise<void> {
    try {
      await this.pipeline.stop();
    } catch {
      // Déjà arrêté.
    }
    try {
      await this.microphone.stop();
    } catch {
      // Déjà arrêté.
    }
  }

  /** Sérialise les libérations du micro pour qu’une reprise ne soit jamais coupée par l’ancienne. */
  private scheduleCleanupMicrophone(): Promise<void> {
    this.microphoneCleanup = this.microphoneCleanup.then(() => this.cleanupMicrophone());
    return this.microphoneCleanup;
  }

  private handleMicrophoneLost(error: unknown): void {
    if (this.disposed) return;
    this.microphoneActive = false;
    this.microphoneError = {
      kind: 'micro',
      message: messageFromError(error, 'Le micro a été interrompu. Rebranchez-le puis réessayez.'),
      recoverable: true,
    };
    if (this.state.status === 'playing') {
      this.resumeAfterMicrophoneRetry = true;
      try {
        this.transport.pause();
      } catch {
        // Transport déjà arrêté.
      }
      this.stopTicker();
      this.state = reduceSessionState(this.state, { type: 'pause' });
    }
    this.refresh(true);
    void this.releaseWakeLock();
    void this.scheduleCleanupMicrophone();
  }

  async retryMicrophone(): Promise<void> {
    if (this.disposed) return;
    if (this.state.status === 'error') return;
    if (this.state.status === 'ready' && this.microphoneError) {
      this.microphoneError = null;
      this.refresh(true);
      await this.start();
      return;
    }
    if (this.state.status === 'paused' && this.microphoneError) {
      const ok = await this.ensureMicrophone();
      if (ok) {
        if (this.resumeAfterMicrophoneRetry) {
          this.resumeAfterMicrophoneRetry = false;
          await this.resume();
        } else {
          this.refresh(true);
        }
      } else {
        this.refresh(true);
      }
      return;
    }
    this.microphoneError = null;
    this.refresh(true);
  }

  // ---------------------------------------------------------------- Écran allumé

  private async acquireWakeLock(): Promise<void> {
    this.wakeLockWanted = true;
    if (this.disposed) return;
    try {
      this.wakeLockActive = await this.wakeLock.request();
    } catch {
      this.wakeLockActive = false;
    }
    this.refresh(true);
  }

  private async releaseWakeLock(keepWanted = false): Promise<void> {
    if (!keepWanted) this.wakeLockWanted = false;
    try {
      await this.wakeLock.release();
    } catch {
      // Un échec de libération ne doit jamais bloquer la session.
    }
    this.wakeLockActive = false;
    this.refresh(true);
  }

  // ---------------------------------------------------------------- Compte à rebours et lecture

  /** Démarre la session : ouverture explicite du micro, compte à rebours 3-2-1 puis lecture. */
  /**
   * Tente de reprendre le contexte audio sur un geste utilisateur (Safari desktop/iOS).
   * Sans effet si le contexte est déjà actif ; ne lève jamais.
   */
  async unlockAudio(): Promise<boolean> {
    if (this.disposed) return false;
    try {
      if (typeof this.transport.unlock === 'function') {
        return await this.transport.unlock();
      }
      return true;
    } catch {
      return false;
    }
  }

  async start(): Promise<void> {
    if (this.disposed || this.state.status !== 'ready' || this.busy) return;
    // Débloque le transport pendant le geste utilisateur, avant tout await.
    void this.unlockAudio();
    this.microphoneError = null;
    this.error = null;
    this.resetTracking();
    this.busy = true;
    this.refresh(true);
    const token = ++this.operationToken;
    const ok = await this.ensureMicrophone();
    if (token !== this.operationToken || this.disposed) return;
    this.busy = false;
    if (!ok) {
      this.refresh(true);
      return;
    }
    await this.acquireWakeLock();
    if (token !== this.operationToken || this.disposed) return;
    this.beginCountdown(3);
  }

  private beginCountdown(value: number): void {
    this.clearCountdownTimer();
    this.state = reduceSessionState(this.state, { type: 'start-countdown', count: value });
    this.refresh(true);
    this.scheduleCountdownStep();
  }

  private scheduleCountdownStep(): void {
    this.clearCountdownTimer();
    this.countdownTimer = setTimeout(() => {
      this.countdownTimer = null;
      if (this.disposed || this.state.status !== 'countdown') return;
      const current = this.state.countdown ?? 1;
      if (current > 1) {
        this.state = reduceSessionState(this.state, {
          type: 'countdown-tick',
          value: current - 1,
        });
        this.refresh(true);
        this.scheduleCountdownStep();
      } else {
        void this.beginPlayback();
      }
    }, this.countdownStepMs);
  }

  private clearCountdownTimer(): void {
    if (this.countdownTimer !== null) {
      clearTimeout(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  private async beginPlayback(): Promise<void> {
    this.state = reduceSessionState(this.state, { type: 'countdown-end' });
    this.refresh(true);
    try {
      await this.transport.play(0);
      if (this.state.status === 'playing') {
        this.startTicker();
        this.refresh(true);
      }
    } catch (error) {
      this.error = {
        kind: 'transport',
        message: messageFromError(error, "La lecture audio n'a pas pu démarrer. Réessayez."),
        recoverable: true,
      };
      this.stopTicker();
      this.state = reduceSessionState(this.state, {
        type: 'fail',
        message: this.error.message,
      });
      this.refresh(true);
    }
  }

  async pause(): Promise<void> {
    if (this.disposed) return;
    if (this.state.status === 'countdown') {
      this.pausedCountdownValue = this.state.countdown ?? 3;
      this.clearCountdownTimer();
      this.state = reduceSessionState(this.state, { type: 'pause' });
      this.refresh(true);
      void this.releaseWakeLock();
      return;
    }
    if (this.state.status !== 'playing') return;
    try {
      this.transport.pause();
    } catch {
      // Transport déjà en pause.
    }
    this.stopTicker();
    this.state = reduceSessionState(this.state, { type: 'pause' });
    this.refresh(true);
    void this.releaseWakeLock();
  }

  async resume(): Promise<void> {
    if (this.disposed || this.state.status !== 'paused') return;
    void this.unlockAudio();
    if (this.pausedCountdownValue !== null) {
      const remaining = this.pausedCountdownValue;
      this.pausedCountdownValue = null;
      // reset depuis paused -> ready puis relance du compte à rebours restant.
      this.state = reduceSessionState(this.state, { type: 'reset' });
      await this.acquireWakeLock();
      if (this.disposed || this.state.status !== 'ready') return;
      this.beginCountdown(remaining);
      return;
    }
    try {
      await this.transport.play();
    } catch (error) {
      this.error = {
        kind: 'transport',
        message: messageFromError(error, "La lecture audio n'a pas pu reprendre. Réessayez."),
        recoverable: true,
      };
      this.state = reduceSessionState(this.state, {
        type: 'fail',
        message: this.error.message,
      });
      this.refresh(true);
      return;
    }
    this.state = reduceSessionState(this.state, { type: 'resume' });
    this.startTicker();
    await this.acquireWakeLock();
    this.refresh(true);
  }

  async togglePlayPause(): Promise<void> {
    if (this.state.status === 'ready') {
      await this.start();
    } else if (this.state.status === 'playing' || this.state.status === 'countdown') {
      await this.pause();
    } else if (this.state.status === 'paused') {
      await this.resume();
    } else if (this.state.status === 'ended') {
      await this.replay();
    }
  }

  /** Réinitialise depuis `ended` puis relance un nouveau compte à rebours. */
  async replay(): Promise<void> {
    if (this.disposed || this.state.status !== 'ended') return;
    this.resetTracking();
    this.voiceTrace.clear();
    this.state = reduceSessionState(this.state, { type: 'reset' });
    try {
      this.transport.seek(0);
    } catch {
      // Le transport sera recréé depuis 0 par play(0).
    }
    this.refresh(true);
    await this.start();
  }

  seek(seconds: number): void {
    if (this.disposed) return;
    if (!finite(seconds)) return;
    if (
      this.state.status === 'ended' ||
      this.state.status === 'error' ||
      this.state.status === 'loading'
    ) {
      return;
    }
    const duration = this.readDuration();
    const target = clamp(seconds, 0, duration);
    try {
      this.transport.seek(target);
    } catch {
      return;
    }
    this.voiceTrace.clear();
    this.justesse.reset();
    this.octaveTracker.reset();
    this.lastVoice = null;
    this.lastReliableVoicePosition = target;
    this.noVoiceHint = false;
    this.justesseReading = {
      ...DEFAULT_JUSTESSE,
      state: 'attente',
      rawState: 'attente',
      toleranceCents: this.justesse.getToleranceCents(),
    };
    this.refresh(true);
  }

  private handleTransportEnded(): void {
    if (this.disposed) return;
    if (this.state.status !== 'playing' && this.state.status !== 'paused') return;
    this.clearCountdownTimer();
    this.stopTicker();
    this.state = reduceSessionState(this.state, { type: 'ended' });
    this.microphoneActive = false;
    this.refresh(true);
    void this.releaseWakeLock();
    void this.scheduleCleanupMicrophone();
  }

  private startTicker(): void {
    if (this.tickTimer !== null) return;
    this.tickTimer = setInterval(() => this.tick(), this.tickIntervalMs);
  }

  private stopTicker(): void {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private tick(): void {
    if (this.disposed || this.state.status !== 'playing') return;
    const position = this.readPosition();
    const aligned = alignFrameTime(position, {
      manualOffsetMs: this.latencyOffsetMs,
      bounds: latencyBoundsForDevice(),
    });
    const activation = findActiveNote(this.sortedNotes, aligned);
    const targetMidi =
      activation.activeIndex >= 0 ? (this.sortedNotes[activation.activeIndex]?.midi ?? null) : null;
    const elapsedSinceVoice = position - this.lastReliableVoicePosition;
    if (elapsedSinceVoice >= 4 && targetMidi !== null && this.microphoneActive) {
      this.noVoiceHint = true;
    }
    // Si la cible change sans nouvelle trame, l’état de justesse se met à jour.
    if (this.lastVoice) {
      this.justesseReading = this.justesse.evaluate({
        targetMidi,
        voiceMidi: this.lastVoice.state === 'voice' ? this.lastVoice.midiFloat : null,
        octaveShift: this.octaveTracker.getEffectiveShift(),
        voiceState: this.lastVoice.state,
        clarity: this.lastVoice.clarte,
        timestampMs: position * 1000,
      });
    } else {
      this.justesseReading = {
        ...this.justesseReading,
        targetMidi,
        targetLabel: targetMidi === null ? null : this.justesseReading.targetLabel,
      };
      if (targetMidi === null) {
        this.justesseReading = {
          ...DEFAULT_JUSTESSE,
          state: 'attente',
          rawState: 'attente',
          toleranceCents: this.justesse.getToleranceCents(),
        };
      }
    }
    this.refresh(false);
  }

  // ---------------------------------------------------------------- Trames micro

  private handleFrame(frame: AudioPipelineFrame): void {
    if (this.disposed || this.state.status !== 'playing') return;
    const rawPosition = this.readPosition();
    const alignedTime = alignFrameTime(rawPosition, {
      manualOffsetMs: this.latencyOffsetMs,
      bounds: latencyBoundsForDevice(),
    });
    const safeTime = Math.max(0, alignedTime);
    const output = this.tracker.process(frame.pitch);
    this.lastVoice = output;

    const activation = findActiveNote(this.sortedNotes, safeTime);
    const targetMidi =
      activation.activeIndex >= 0 ? (this.sortedNotes[activation.activeIndex]?.midi ?? null) : null;
    const reliable = output.state === 'voice' && output.midiFloat !== null;
    this.octaveTracker.observe({
      voiceMidi: reliable ? output.midiFloat : null,
      targetMidi,
      reliable,
      timestampSeconds: safeTime,
    });
    const shift = this.octaveTracker.getEffectiveShift();
    const shiftedMidi =
      reliable && output.midiFloat !== null
        ? applyOctaveShift(output.midiFloat, this.octaveMode, shift)
        : null;
    const clarity = finite(output.clarte) ? clamp(output.clarte, 0, 1) : 0;
    if (shiftedMidi !== null && Number.isFinite(shiftedMidi)) {
      this.voiceTrace.push({
        timeSeconds: safeTime,
        midi: shiftedMidi,
        clarity,
        voice: true,
      });
      this.lastReliableVoicePosition = rawPosition;
      this.noVoiceHint = false;
    } else {
      this.voiceTrace.pushSilence(safeTime);
    }

    this.justesseReading = this.justesse.evaluate({
      targetMidi,
      voiceMidi: output.state === 'voice' ? output.midiFloat : null,
      octaveShift: shift,
      voiceState: output.state,
      clarity,
      timestampMs: safeTime * 1000,
    });
    this.refresh(false);
  }

  // ---------------------------------------------------------------- Réglages

  setOctaveMode(mode: OctaveShift): void {
    if (mode !== 'auto' && mode !== -12 && mode !== 0 && mode !== 12) return;
    this.octaveMode = mode;
    this.octaveTracker.setMode(mode);
    this.persistPreferences({ octaveShift: mode });
    this.refresh(true);
  }

  setShowOriginalPitchCurve(show: boolean): void {
    this.showOriginalPitchCurve = Boolean(show);
    this.persistPreferences({ showOriginalPitchCurve: this.showOriginalPitchCurve });
    this.refresh(true);
  }

  setToleranceCents(value: number): void {
    if (!finite(value)) return;
    this.justesse.setToleranceCents(value);
    this.persistPreferences({ toleranceCents: this.justesse.getToleranceCents() });
    this.refresh(true);
  }

  /** Applique et persiste le décalage de latence de l'appareil (bornes desktop/mobile). */
  setLatencyOffsetMs(value: number): void {
    if (!finite(value)) return;
    const bounds = latencyBoundsForDevice();
    const step = latencyStepForDevice();
    const rounded = roundLatencyOffsetMs(value, step, bounds);
    this.latencyOffsetMs = rounded;
    this.persistPreferences({ latencyOffsetMs: rounded });
    this.refresh(true);
  }

  // ---------------------------------------------------------------- Onglet masqué

  async handleVisibilityChange(hidden: boolean): Promise<void> {
    if (this.disposed) return;
    if (hidden) {
      if (this.state.status === 'playing') {
        this.resumeAfterVisibility = true;
        try {
          this.transport.pause();
        } catch {
          // Déjà en pause.
        }
        this.stopTicker();
        this.state = reduceSessionState(this.state, { type: 'pause' });
        this.refresh(true);
        void this.releaseWakeLock(true);
      } else if (this.state.status === 'countdown') {
        this.resumeCountdownAfterVisibility = true;
        this.pausedCountdownValue = this.state.countdown ?? 3;
        this.clearCountdownTimer();
        this.state = reduceSessionState(this.state, { type: 'pause' });
        this.refresh(true);
        void this.releaseWakeLock(true);
      }
      return;
    }
    if (this.resumeAfterVisibility && this.state.status === 'paused') {
      this.resumeAfterVisibility = false;
      await this.resume();
    } else if (this.resumeCountdownAfterVisibility && this.state.status === 'paused') {
      this.resumeCountdownAfterVisibility = false;
      const remaining = this.pausedCountdownValue ?? 3;
      this.pausedCountdownValue = null;
      this.state = reduceSessionState(this.state, { type: 'reset' });
      await this.acquireWakeLock();
      if (this.disposed || this.state.status !== 'ready') return;
      this.beginCountdown(remaining);
    } else if (
      this.wakeLockWanted &&
      (this.state.status === 'playing' || this.state.status === 'countdown')
    ) {
      await this.acquireWakeLock();
    }
  }

  // ---------------------------------------------------------------- Données du couloir

  /** Données lues par la boucle Canvas hors React (aucun setState). */
  getLaneData(): SessionLaneData {
    const position = this.readPosition();
    const activation = findActiveNote(this.sortedNotes, position);
    const segments = this.voiceTrace.getSegments(position);
    const sample = this.voiceTrace.sampleAt(position);
    let voicePointCount = 0;
    let hasSampleTime = false;
    for (const segment of segments) {
      voicePointCount += segment.length;
      if (
        sample &&
        segment.some((point) => Math.abs(point.timeSeconds - sample.timeSeconds) < 1e-6)
      ) {
        hasSampleTime = true;
      }
    }
    if (sample && !hasSampleTime) voicePointCount += 1;
    return {
      position,
      activeIndex: activation.activeIndex,
      nextIndex: activation.nextIndex,
      voiceSegments: segments,
      voiceSample: sample,
      voicePointCount,
      effectiveOctaveShift: this.octaveTracker.getEffectiveShift(),
    };
  }

  getPitchRange(): PitchRange {
    return this.range;
  }

  getNotes(): readonly TargetNote[] {
    return this.notes;
  }

  getPitchCurve(): readonly PitchPoint[] {
    return this.pitchCurve;
  }

  getPosition(): number {
    return this.readPosition();
  }

  getDuration(): number {
    return this.readDuration();
  }

  getChartNotes(): readonly TargetNote[] {
    return this.notes;
  }

  // ---------------------------------------------------------------- Fin de vie

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.loadToken += 1;
    this.operationToken += 1;
    this.clearCountdownTimer();
    this.stopTicker();
    this.unsubscribeTransport();
    this.unsubscribeMicrophone();
    this.unsubscribeFrames();
    this.unsubscribePipelineErrors();
    this.unsubscribePreferences();
    await this.releaseWakeLock();
    await this.scheduleCleanupMicrophone();
    try {
      await this.transport.dispose();
    } catch {
      // Déjà libéré.
    }
    if (this.pipeline.dispose) {
      try {
        await this.pipeline.dispose();
      } catch {
        // Déjà libéré.
      }
    }
    this.coarseListeners.clear();
    this.liveListeners.clear();
  }
}

export function createSessionController(
  dependencies: SessionControllerDependencies = {},
): SessionController {
  return new SessionController(dependencies);
}

export type { JustesseState, MicrophoneCapture, PitchRange, RobustPitchOutput };
