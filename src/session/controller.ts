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
import type { TransportSnapshot, TransportTransposeInfo } from '../audio/transport';
import { clampTransposeSemitones } from '../audio/pitchShift';
import {
  LocalPerformanceRecorder,
  isRecordingSupported,
  revokeRecordingUrl,
  type RecordingResultInfo,
} from '../audio/recording';
import {
  DEFAULT_PREFERENCES,
  loadPreferences,
  subscribePreferences,
  updatePreferences,
  type OctaveShift,
  type Preferences,
  type PreferencesListener,
} from '../storage/preferences';
import type { Alignment, LyricsLine, PitchPoint, SongSeparation, TargetNote } from '../song/types';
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
import { ScoringEngine, type ScoreDisplay, type SongScoreSummary } from './scoring';
import { findActiveNote } from './pitchLaneRenderer';
import { shiftPitchCurve, shiftTargetNotes } from './transpose';
import {
  AB_LOOP_FADE_MS,
  clearAbLoop,
  defineLoopPointA,
  defineLoopPointB,
  isAbLoopActive,
  shouldTriggerAbLoop,
  type AbLoopPoints,
} from './abLoop';
import { VoiceTraceBuffer, type VoiceTracePoint } from './voiceTrace';
import { createScreenWakeLock, type SessionWakeLock } from './wakeLock';
import {
  loadDemoSessionSong,
  readAudioBytes,
  type LoadedSessionSong,
  type SessionLoadDependencies,
} from './songLoader';

export type SessionErrorKind = 'load' | 'decode' | 'micro' | 'transport';
export type RecordingStatus = 'idle' | 'recording' | 'processing' | 'ready';

export interface SessionErrorInfo {
  kind: SessionErrorKind;
  message: string;
  /** Vrai si une action de reprise est disponible dans l’interface. */
  recoverable: boolean;
}

export interface SessionTransportLike {
  load(data: ArrayBuffer): Promise<void>;
  play(offset?: number, options?: { fadeMs?: number }): Promise<void>;
  preload?(data: ArrayBuffer): Promise<void>;
  pause(): void;
  seek(seconds: number, options?: { fadeMs?: number }): void;
  stop(): void;
  dispose(): void | Promise<void>;
  setVolume?(volume: number): void;
  getVolume?(): number;
  /** Débloque le contexte audio sur geste utilisateur (Safari). */
  unlock?(): Promise<boolean> | boolean;
  /** Transpose l'audio de ±6 demi-tons sans changer le tempo (#61). */
  setTranspose?(
    semitones: number,
  ): Promise<TransportTransposeInfo | void> | TransportTransposeInfo | void;
  isTransposeSupported?(): boolean;
  getTransposeInfo?(): TransportTransposeInfo;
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
    /** Alignement syllabique optionnel chargé depuis la partition. */
    alignment?: Alignment;
    /** Statut de séparation voix/instrumental (lecture réelle vs repli mix). */
    separation?: SongSeparation;
    /** Vrai si un stem voix isolé est stocké. */
    hasVocal?: boolean;
    /** Vrai si un stem instrumental distinct est stocké et joué. */
    hasInstrumental?: boolean;
  } | null;
  notes: readonly TargetNote[];
  lyrics: readonly LyricsLine[];
  /** Alignement syllabique effectif (partage ou chart) utilisé pour les paroles. */
  lyricsAlignment?: Alignment;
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
  /** Score et combo live (mis à jour sans provoquer de re-render React). */
  score: ScoreDisplay;
  /** Résumé complet disponible à la fin de la chanson, sinon null. */
  summary: SongScoreSummary | null;
  /** Transposition courante de l'audio et des notes cibles, en demi-tons (−6 à +6). */
  transposeSemitones: number;
  transposePending: boolean;
  transposeSupported: boolean;
  transposeError: string | null;
  transposeStatusMessage: string;
  /** Durée mesurée du calcul hors ligne, en millisecondes. */
  transposeProcessingMs: number;
  /** Latence de lecture ajoutée (0 ms : calcul hors ligne, changement à position constante). */
  transposeLatencyMs: number;
  /** Points A et B de la boucle en secondes, conservés pendant la session (#63). */
  loopA: number | null;
  loopB: number | null;
  loopActive: boolean;
  loopError: string | null;
  /** Compte à rebours court avant retour à A, sinon null. */
  loopCountdown: number | null;
  /** Enregistrement local de la performance (#64). */
  recordingSupported: boolean;
  recordingStatus: RecordingStatus;
  recordingError: string | null;
  recordingResult: RecordingResultInfo | null;
}

export interface SessionLaneData {
  position: number;
  activeIndex: number;
  nextIndex: number;
  voiceSegments: VoiceTracePoint[][];
  voiceSample: VoiceTracePoint | null;
  voicePointCount: number;
  effectiveOctaveShift: -12 | 0 | 12;
  loopA: number | null;
  loopB: number | null;
  loopActive: boolean;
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
  /** Durée d'un palier du compte à rebours de boucle A-B (défaut 500 ms). */
  loopCountdownStepMs?: number;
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
  private readonly loopCountdownStepMs: number;

  private readonly octaveTracker: OctaveShiftTracker;
  private readonly justesse: JustesseEvaluator;
  private scoring: ScoringEngine;
  private summary: SongScoreSummary | null = null;
  private readonly voiceTrace = new VoiceTraceBuffer({ trailSeconds: 2.5 });
  private readonly coarseListeners = new Set<() => void>();
  private readonly liveListeners = new Set<() => void>();

  private readonly unsubscribeTransport: () => void;
  private readonly unsubscribeMicrophone: () => void;
  private readonly unsubscribeFrames: () => void;
  private readonly unsubscribePipelineErrors: () => void;

  private state: SessionState = INITIAL_SESSION_STATE;
  private song: LoadedSessionSong | null = null;
  /** Alignement syllabique chargé avec la partition (synchronisation des paroles). */
  private alignment: Alignment | null = null;
  private notes: TargetNote[] = [];
  private originalNotes: TargetNote[] = [];
  private sortedNotes: TargetNote[] = [];
  private lyrics: LyricsLine[] = [];
  private pitchCurve: PitchPoint[] = [];
  private originalPitchCurve: PitchPoint[] = [];
  private transposeSemitones = 0;
  private transposePending = false;
  private transposeSupported = true;
  private transposeError: string | null = null;
  private transposeProcessingMs = 0;
  private transposeLatencyMs = 0;
  private transposeRequest = 0;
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
  private loopPoints: AbLoopPoints = { a: null, b: null };
  private loopError: string | null = null;
  private loopCountdown: number | null = null;
  private loopCountdownTimer: ReturnType<typeof setTimeout> | null = null;
  private recordingSupported = isRecordingSupported();
  private recordingStatus: RecordingStatus = 'idle';
  private recordingError: string | null = null;
  private recordingResult: RecordingResultInfo | null = null;
  private recordingRecorder: LocalPerformanceRecorder | null = null;
  private recordingOperation = 0;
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
    this.loopCountdownStepMs =
      finite(dependencies.loopCountdownStepMs) && dependencies.loopCountdownStepMs > 0
        ? dependencies.loopCountdownStepMs
        : 500;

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
    this.scoring = new ScoringEngine({
      notes: [],
      lyrics: [],
      toleranceCents: this.justesse.getToleranceCents(),
    });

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
      this.scoring.setToleranceCents(next.toleranceCents);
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
      snapshot.song?.separation?.status ?? '',
      snapshot.song?.hasVocal ? 'v' : '',
      snapshot.song?.hasInstrumental ? 'i' : '',
      snapshot.countdown,
      snapshot.activeNoteIndex,
      snapshot.nextNoteIndex,
      snapshot.lyricsView.currentIndex,
      snapshot.lyricsView.nextIndex,
      snapshot.lyricsView.activeWordIndex,
      snapshot.lyricsView.activeSyllableIndex,
      snapshot.lyricsView.active,
      snapshot.lyricsView.beforeFirstLine,
      snapshot.lyricsView.afterLastLine,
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
      snapshot.transposeSemitones,
      snapshot.transposePending,
      snapshot.transposeSupported,
      snapshot.transposeError ?? '',
      snapshot.transposeProcessingMs,
      snapshot.transposeLatencyMs,
      snapshot.loopA,
      snapshot.loopB,
      snapshot.loopActive,
      snapshot.loopError ?? '',
      snapshot.loopCountdown,
      snapshot.recordingSupported,
      snapshot.recordingStatus,
      snapshot.recordingError ?? '',
      snapshot.recordingResult?.url ?? '',
      snapshot.recordingResult?.fileName ?? '',
      snapshot.recordingResult?.size ?? 0,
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
    const lyricsView = getLyricsView(this.lyrics, position, this.alignment ?? undefined);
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
            ...(this.song.alignment ? { alignment: this.song.alignment } : {}),
            ...(this.song.separation ? { separation: this.song.separation } : {}),
            ...(this.song.vocal ? { hasVocal: true } : {}),
            ...(this.song.instrumental ? { hasInstrumental: true } : {}),
          }
        : null,
      notes: this.notes,
      lyrics: this.lyrics,
      ...(this.alignment ? { lyricsAlignment: this.alignment } : {}),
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
      score: this.scoring.getDisplay(),
      summary: this.state.status === 'ended' ? this.summary : null,
      transposeSemitones: this.transposeSemitones,
      transposePending: this.transposePending,
      transposeSupported: this.transposeSupported,
      transposeError: this.transposeError,
      transposeStatusMessage: this.buildTransposeStatusMessage(),
      transposeProcessingMs: this.transposeProcessingMs,
      transposeLatencyMs: this.transposeLatencyMs,
      loopA: this.loopPoints.a,
      loopB: this.loopPoints.b,
      loopActive: isAbLoopActive(this.loopPoints),
      loopError: this.loopError,
      loopCountdown: this.loopCountdown,
      recordingSupported: this.recordingSupported,
      recordingStatus: this.recordingStatus,
      recordingError: this.recordingError,
      recordingResult: this.recordingResult,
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
    this.alignment = null;
    this.notes = [];
    this.originalNotes = [];
    this.sortedNotes = [];
    this.lyrics = [];
    this.pitchCurve = [];
    this.originalPitchCurve = [];
    this.transposeRequest += 1;
    this.transposeSemitones = 0;
    this.transposePending = false;
    this.transposeError = null;
    this.transposeProcessingMs = 0;
    this.transposeLatencyMs = 0;
    this.transposeSupported = typeof this.transport.setTranspose === 'function';
    this.recordingSupported = isRecordingSupported();
    this.resetRecordingState();
    this.resetAbLoopState();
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
      this.alignment = loaded.alignment ?? loaded.chart.alignment ?? null;
      this.originalNotes = [...loaded.chart.notes];
      this.originalPitchCurve = [...(loaded.chart.pitchCurve ?? [])];
      this.applyTransposeView();
      this.lyrics = sortLyricsLines(loaded.lyrics);
      this.transposeSupported =
        typeof this.transport.setTranspose === 'function' &&
        (this.transport.isTransposeSupported?.() ?? true);
      this.transposeError = this.transposeSupported
        ? null
        : typeof this.transport.setTranspose === 'function'
          ? 'La transposition audio n’est pas prise en charge pour cette chanson. La session reste jouable à la tonalité d’origine.'
          : 'La transposition audio n’est pas prise en charge par ce navigateur. La session reste jouable à la tonalité d’origine.';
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

  private applyTransposeView(): void {
    this.notes = shiftTargetNotes(this.originalNotes, this.transposeSemitones);
    this.sortedNotes = [...this.notes].sort((a, b) => a.start - b.start);
    this.pitchCurve = shiftPitchCurve(this.originalPitchCurve, this.transposeSemitones);
    this.range = computePitchRange(this.sortedNotes);
  }

  private buildTransposeStatusMessage(): string {
    if (!this.transposeSupported) {
      return (
        this.transposeError ??
        'Transposition audio indisponible dans ce navigateur. La session reste jouable.'
      );
    }
    if (this.transposePending) {
      return `Transposition vers ${this.transposeSemitones >= 0 ? '+' : ''}${this.transposeSemitones} demi-tons en cours de calcul local…`;
    }
    if (this.transposeError) return this.transposeError;
    if (this.transposeSemitones === 0) {
      return this.transposeProcessingMs > 0
        ? `Tonalité d’origine (0 demi-ton). Dernier calcul local : ${Math.round(this.transposeProcessingMs)} ms, latence de lecture ajoutée : 0 ms.`
        : 'Tonalité d’origine : tempo et durée inchangés.';
    }
    const label = `${this.transposeSemitones > 0 ? '+' : ''}${this.transposeSemitones} demi-ton${Math.abs(this.transposeSemitones) > 1 ? 's' : ''}`;
    return `Transposition ${label} : tempo et durée inchangés. Calcul hors ligne ${Math.round(this.transposeProcessingMs)} ms, latence de lecture ajoutée 0 ms (compensée par changement de tampon à position constante).`;
  }

  /** Transpose l'audio et les notes/F0 affichés sans modifier le chart d'origine (#61). */
  async setTransposeSemitones(value: number): Promise<void> {
    if (this.disposed) return;
    if (!finite(value)) return;
    const shift = clampTransposeSemitones(value);
    if (
      this.state.status === 'loading' ||
      this.state.status === 'error' ||
      this.state.status === 'ended'
    ) {
      return;
    }
    if (
      typeof this.transport.setTranspose !== 'function' ||
      !this.transposeSupported ||
      this.transposePending
    ) {
      return;
    }
    if (shift === this.transposeSemitones) return;
    const token = ++this.transposeRequest;
    const previous = this.transposeSemitones;
    this.transposePending = true;
    this.transposeError = null;
    this.refresh(true);
    try {
      const info = await this.transport.setTranspose(shift);
      if (this.disposed || token !== this.transposeRequest) return;
      this.transposeSemitones = shift;
      this.transposePending = false;
      this.transposeError = null;
      this.transposeSupported = info && typeof info === 'object' ? info.supported : true;
      this.transposeProcessingMs =
        info && typeof info === 'object' && finite(info.processingMs) ? info.processingMs : 0;
      this.transposeLatencyMs =
        info && typeof info === 'object' && finite(info.addedLatencyMs) ? info.addedLatencyMs : 0;
      this.applyTransposeView();
      this.resetScoring();
      this.justesse.reset();
      this.octaveTracker.reset();
      this.justesseReading = {
        ...DEFAULT_JUSTESSE,
        state: 'attente',
        rawState: 'attente',
        toleranceCents: this.justesse.getToleranceCents(),
      };
      const activation = findActiveNote(this.sortedNotes, this.readPosition());
      this.scoring.notifySeek(this.readPosition(), activation.activeIndex);
      this.refresh(true);
    } catch (error) {
      if (this.disposed || token !== this.transposeRequest) return;
      this.transposePending = false;
      this.transposeSemitones = previous;
      this.transposeSupported = false;
      const detail = messageFromError(
        error,
        'La transposition audio a échoué. La session reste jouable à la tonalité d’origine.',
      );
      this.transposeError = /transposition/i.test(detail)
        ? `${detail} La transposition est désactivée ; la session reste jouable.`
        : `Transposition désactivée : ${detail} La session reste jouable.`;
      this.applyTransposeView();
      this.refresh(true);
    }
  }

  private createScoringEngine(): ScoringEngine {
    return new ScoringEngine({
      notes: this.sortedNotes,
      lyrics: this.lyrics,
      toleranceCents: this.justesse.getToleranceCents(),
    });
  }

  private resetScoring(): void {
    this.scoring = this.createScoringEngine();
    this.summary = null;
  }

  private resetTracking(): void {
    this.voiceTrace.clear();
    this.justesse.reset();
    this.tracker.reset();
    this.lastVoice = null;
    this.lastReliableVoicePosition = 0;
    this.noVoiceHint = false;
    this.octaveTracker.reset();
    this.resetScoring();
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
    if (this.recordingStatus === 'recording') {
      void this.stopRecording();
    }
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
    this.cancelLoopCountdown();
    try {
      this.transport.pause();
    } catch {
      // Transport déjà en pause.
    }
    this.stopTicker();
    this.state = reduceSessionState(this.state, { type: 'pause' });
    this.refresh(true);
    if (this.recordingStatus === 'recording') {
      await this.stopRecording();
    }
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
    this.resetRecordingState();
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
    const wasLoopCountdown = this.loopCountdown !== null;
    if (wasLoopCountdown) this.cancelLoopCountdown();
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
    this.resetScoring();
    this.justesseReading = {
      ...DEFAULT_JUSTESSE,
      state: 'attente',
      rawState: 'attente',
      toleranceCents: this.justesse.getToleranceCents(),
    };
    const activation = findActiveNote(this.sortedNotes, target);
    this.scoring.notifySeek(target, activation.activeIndex);
    this.refresh(true);
    if (wasLoopCountdown && this.state.status === 'playing') {
      void this.resumeTransportAfterLoopCancel();
    }
  }

  private handleTransportEnded(): void {
    if (this.disposed) return;
    if (this.state.status !== 'playing' && this.state.status !== 'paused') return;
    this.clearCountdownTimer();
    this.cancelLoopCountdown();
    this.stopTicker();
    const duration = this.readDuration();
    this.scoring.finish(duration);
    this.state = reduceSessionState(this.state, { type: 'ended' });
    this.summary = this.scoring.getSummary(duration);
    this.microphoneActive = false;
    this.refresh(true);
    if (this.recordingStatus === 'recording') {
      void this.stopRecording();
    }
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
    if (
      this.loopCountdown === null &&
      shouldTriggerAbLoop(this.loopPoints, position, isAbLoopActive(this.loopPoints))
    ) {
      this.beginAbLoopCountdown();
      return;
    }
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
    this.scoring.advance(aligned, activation.activeIndex);
    this.refresh(false);
  }

  // ---------------------------------------------------------------- Trames micro

  private handleFrame(frame: AudioPipelineFrame): void {
    if (this.disposed || this.state.status !== 'playing' || this.loopCountdown !== null) return;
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
    this.scoring.evaluateFrame({
      timestampSeconds: safeTime,
      activeNoteIndex: activation.activeIndex,
      targetMidi,
      voiceMidi: output.state === 'voice' ? output.midiFloat : null,
      octaveShift: shift,
      voiceState: output.state,
      clarity,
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
    this.scoring.setToleranceCents(this.justesse.getToleranceCents());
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
        if (this.recordingStatus === 'recording') {
          void this.stopRecording();
        }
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

  // ---------------------------------------------------------------- Boucle A-B (#63)

  private clearLoopCountdownTimer(): void {
    if (this.loopCountdownTimer !== null) {
      clearTimeout(this.loopCountdownTimer);
      this.loopCountdownTimer = null;
    }
  }

  private cancelLoopCountdown(): void {
    this.clearLoopCountdownTimer();
    this.loopCountdown = null;
  }

  private resetAbLoopState(): void {
    this.cancelLoopCountdown();
    this.loopPoints = clearAbLoop();
    this.loopError = null;
  }

  /** Définit le point A au temps courant de lecture. */
  setLoopA(): void {
    if (this.disposed) return;
    if (
      this.state.status === 'loading' ||
      this.state.status === 'error' ||
      this.state.status === 'ended' ||
      this.loopCountdown !== null
    ) {
      return;
    }
    const result = defineLoopPointA(this.loopPoints, this.readPosition(), this.readDuration());
    if (!result.ok) {
      this.loopError = result.error;
      this.refresh(true);
      return;
    }
    this.loopPoints = result.points;
    this.loopError = null;
    this.refresh(true);
  }

  /** Définit le point B et active la boucle si A < B. */
  setLoopB(): void {
    if (this.disposed) return;
    if (
      this.state.status === 'loading' ||
      this.state.status === 'error' ||
      this.state.status === 'ended' ||
      this.loopCountdown !== null
    ) {
      return;
    }
    const result = defineLoopPointB(this.loopPoints, this.readPosition(), this.readDuration());
    if (!result.ok) {
      this.loopError = result.error;
      this.refresh(true);
      return;
    }
    this.loopPoints = result.points;
    this.loopError = null;
    this.refresh(true);
  }

  /** Efface A et B et rend la lecture normale depuis la position courante. */
  clearAbLoop(): void {
    if (this.disposed) return;
    const wasCountdown = this.loopCountdown !== null;
    this.cancelLoopCountdown();
    this.loopPoints = clearAbLoop();
    this.loopError = null;
    this.refresh(true);
    if (wasCountdown && this.state.status === 'playing') {
      void this.resumeTransportAfterLoopCancel();
    }
  }

  private beginAbLoopCountdown(): void {
    if (this.disposed || this.loopCountdown !== null) return;
    try {
      this.transport.pause();
    } catch {
      // Déjà en pause.
    }
    this.stopTicker();
    this.loopCountdown = 3;
    this.clearLoopCountdownTimer();
    this.loopCountdownTimer = setTimeout(
      () => this.stepAbLoopCountdown(),
      this.loopCountdownStepMs,
    );
    this.refresh(true);
  }

  private stepAbLoopCountdown(): void {
    this.loopCountdownTimer = null;
    if (this.disposed || this.state.status !== 'playing' || this.loopCountdown === null) return;
    if (this.loopCountdown > 1) {
      this.loopCountdown -= 1;
      this.loopCountdownTimer = setTimeout(
        () => this.stepAbLoopCountdown(),
        this.loopCountdownStepMs,
      );
      this.refresh(true);
      return;
    }
    void this.completeAbLoopReturn();
  }

  private async completeAbLoopReturn(): Promise<void> {
    this.cancelLoopCountdown();
    const a = this.loopPoints.a;
    if (
      this.disposed ||
      this.state.status !== 'playing' ||
      a === null ||
      !isAbLoopActive(this.loopPoints)
    ) {
      this.refresh(true);
      return;
    }
    try {
      this.transport.seek(a);
      this.voiceTrace.clear();
      this.justesse.reset();
      this.octaveTracker.reset();
      this.lastVoice = null;
      this.lastReliableVoicePosition = a;
      this.noVoiceHint = false;
      this.resetScoring();
      this.justesseReading = {
        ...DEFAULT_JUSTESSE,
        state: 'attente',
        rawState: 'attente',
        toleranceCents: this.justesse.getToleranceCents(),
      };
      const activation = findActiveNote(this.sortedNotes, a);
      this.scoring.notifySeek(a, activation.activeIndex);
      await this.transport.play(undefined, { fadeMs: AB_LOOP_FADE_MS });
      if (this.disposed || this.state.status !== 'playing') return;
      this.startTicker();
      this.refresh(true);
    } catch (error) {
      if (this.disposed) return;
      this.error = {
        kind: 'transport',
        message: messageFromError(error, "La boucle n'a pas pu reprendre la lecture. Réessayez."),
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

  private async resumeTransportAfterLoopCancel(): Promise<void> {
    try {
      await this.transport.play(undefined, { fadeMs: AB_LOOP_FADE_MS });
      if (this.disposed || this.state.status !== 'playing') return;
      this.startTicker();
      this.refresh(true);
    } catch (error) {
      if (this.disposed) return;
      this.error = {
        kind: 'transport',
        message: messageFromError(error, "La lecture audio n'a pas pu reprendre. Réessayez."),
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

  // ---------------------------------------------------------------- Enregistrement local (#64)

  private cancelRecordingCapture(): void {
    this.recordingOperation += 1;
    const recorder = this.recordingRecorder;
    this.recordingRecorder = null;
    recorder?.cancel();
  }

  private revokeRecordingResult(): void {
    if (this.recordingResult?.url) {
      revokeRecordingUrl(this.recordingResult.url);
    }
    this.recordingResult = null;
  }

  private resetRecordingState(): void {
    this.cancelRecordingCapture();
    this.revokeRecordingResult();
    this.recordingError = null;
    this.recordingStatus = 'idle';
  }

  /** Démarre un enregistrement local (voix seule via le flux micro actif). */
  async startRecording(): Promise<void> {
    if (this.disposed) return;
    if (this.recordingStatus === 'recording' || this.recordingStatus === 'processing') return;
    if (!this.recordingSupported) {
      this.recordingError =
        'L’enregistrement local n’est pas pris en charge par ce navigateur (MediaRecorder indisponible). La session reste entièrement jouable.';
      this.refresh(true);
      return;
    }
    if (this.state.status !== 'playing') {
      this.recordingError =
        'Lancez la lecture de la chanson avant de démarrer l’enregistrement de votre performance.';
      this.refresh(true);
      return;
    }
    const stream = this.microphone.getStream();
    if (!stream) {
      this.recordingError =
        'Le micro doit être actif pour enregistrer votre voix. Vérifiez l’autorisation puis réessayez.';
      this.refresh(true);
      return;
    }
    this.revokeRecordingResult();
    this.recordingOperation += 1;
    try {
      const recorder = new LocalPerformanceRecorder(stream, { now: this.now });
      recorder.start();
      this.recordingRecorder = recorder;
      this.recordingStatus = 'recording';
      this.recordingError = null;
      this.refresh(true);
    } catch (error) {
      this.recordingRecorder = null;
      this.recordingStatus = 'idle';
      this.recordingError = messageFromError(
        error,
        'L’enregistrement local n’a pas pu démarrer. Vérifiez le micro puis réessayez.',
      );
      this.refresh(true);
    }
  }

  /** Arrête l’enregistrement courant et publie le résultat local s’il n’est pas vide. */
  async stopRecording(): Promise<void> {
    const recorder = this.recordingRecorder;
    if (this.disposed || !recorder || this.recordingStatus !== 'recording') return;
    const token = ++this.recordingOperation;
    this.recordingStatus = 'processing';
    this.refresh(true);
    try {
      const result = await recorder.stop();
      if (this.recordingRecorder === recorder) this.recordingRecorder = null;
      if (token !== this.recordingOperation || this.disposed) {
        if (result?.url) revokeRecordingUrl(result.url);
        return;
      }
      if (!result) {
        this.recordingStatus = 'idle';
        this.recordingError =
          'L’enregistrement était vide : aucun fichier n’a été créé et rien n’a été conservé.';
        this.refresh(true);
        return;
      }
      this.revokeRecordingResult();
      this.recordingResult = {
        url: result.url,
        mimeType: result.mimeType,
        fileName: result.fileName,
        size: result.size,
        durationSeconds: result.durationSeconds,
        createdAt: result.createdAt,
      };
      this.recordingStatus = 'ready';
      this.recordingError = null;
      this.refresh(true);
    } catch (error) {
      if (this.recordingRecorder === recorder) this.recordingRecorder = null;
      if (token !== this.recordingOperation || this.disposed) return;
      this.recordingStatus = 'idle';
      this.recordingError = messageFromError(
        error,
        'L’enregistrement local a échoué. Vérifiez l’espace disponible puis réessayez.',
      );
      this.refresh(true);
    }
  }

  /** Efface le résultat local (URL Blob révoquée) et annule toute capture en cours. */
  clearRecording(): void {
    if (this.disposed) return;
    this.cancelRecordingCapture();
    this.revokeRecordingResult();
    this.recordingError = null;
    this.recordingStatus = 'idle';
    this.refresh(true);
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
      loopA: this.loopPoints.a,
      loopB: this.loopPoints.b,
      loopActive: isAbLoopActive(this.loopPoints),
    };
  }

  getPitchRange(): PitchRange {
    return this.range;
  }

  /** Lecture directe du score live pour l'affichage hors React. */
  getScoreDisplay(): ScoreDisplay {
    return this.scoring.getDisplay();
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

  /** Notes telles que déclarées dans le chart, jamais modifiées par la transposition. */
  getChartNotes(): readonly TargetNote[] {
    return this.originalNotes;
  }

  getChartPitchCurve(): readonly PitchPoint[] {
    return this.originalPitchCurve;
  }

  // ---------------------------------------------------------------- Fin de vie

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.loadToken += 1;
    this.operationToken += 1;
    this.transposeRequest += 1;
    this.clearCountdownTimer();
    this.clearLoopCountdownTimer();
    this.stopTicker();
    this.resetRecordingState();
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
