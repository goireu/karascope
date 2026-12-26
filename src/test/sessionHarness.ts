import { vi } from 'vitest';
import type { AudioInputDevice, MicrophoneError, MicrophoneSnapshot } from '../audio/micCapture';
import type { AudioPipelineError, AudioPipelineFrame } from '../audio/audioPipeline';
import { hzToMidi, midiToPitch } from '../audio/pitchPostprocess';
import type { RawPitchFrame } from '../audio/pitchDetector';
import type { RobustPitchOutput } from '../audio/robustPitch';
import type { TransportSnapshot } from '../audio/transport';
import type { Chart, LyricsLine, PitchPoint } from '../song/types';
import type { Preferences } from '../storage/preferences';
import {
  createSessionController,
  type SessionController,
  type SessionControllerDependencies,
  type SessionTransportLike,
} from '../session/controller';
import type { LoadedSessionSong } from '../session/songLoader';

export const UI_CHART: Chart = {
  schemaVersion: 1,
  id: 'demo-ui',
  title: 'Au clair de la lune',
  artist: 'Traditionnel',
  duration: 45,
  notes: [
    { start: 2.5, end: 3.125, midi: 60 },
    { start: 3.125, end: 3.75, midi: 60 },
    { start: 3.75, end: 4.375, midi: 62 },
    { start: 6.25, end: 7.5, midi: 62 },
    { start: 10, end: 12.5, midi: 60 },
  ],
  lyrics: [],
};

export const UI_WORD_LYRICS: LyricsLine[] = [
  {
    start: 1,
    end: 4,
    text: 'Bonjour le monde',
    words: [
      { start: 1, end: 1.8, text: 'Bonjour' },
      { start: 2, end: 2.8, text: 'le' },
      { start: 3, end: 3.8, text: 'monde' },
    ],
  },
  { start: 5, end: 8, text: 'Encore une fois' },
];

export const UI_PLAIN_LYRICS: LyricsLine[] = [
  { start: 2.5, end: 7.5, text: 'Au clair de la lune,' },
  { start: 7.5, end: 12.5, text: 'Mon ami Pierrot,' },
];

export const UI_DEFAULT_PREFS: Preferences = {
  inputDeviceId: null,
  musicVolume: 0.8,
  micSensitivity: 0.5,
  latencyOffsetMs: 0,
  octaveShift: 'auto',
  toleranceCents: 35,
  showOriginalPitchCurve: true,
  showScore: true,
  reducedMotion: false,
  highContrast: false,
};

export class UiFakeTransport implements SessionTransportLike {
  state = 'ready';
  position = 0;
  duration = 45;
  playCalls: Array<number | undefined> = [];
  playFadeCalls: Array<number | undefined> = [];
  pauseCalls = 0;
  seekCalls: number[] = [];
  seekFadeCalls: Array<number | undefined> = [];
  disposeCalls = 0;
  unlockCalls = 0;
  loadFailure: Error | null = null;
  transposeSemitones = 0;
  transposeCalls: number[] = [];
  transposeFailure: Error | null = null;
  transposeSupported = true;
  transposeProcessingMs = 12;
  private listeners = new Set<(event: { type: string; snapshot?: TransportSnapshot }) => void>();

  async unlock(): Promise<boolean> {
    this.unlockCalls += 1;
    return true;
  }

  async load(): Promise<void> {
    if (this.loadFailure) {
      this.state = 'error';
      throw this.loadFailure;
    }
    this.state = 'ready';
    this.position = 0;
  }

  async play(offset?: number, options?: { fadeMs?: number }): Promise<void> {
    this.playCalls.push(offset);
    this.playFadeCalls.push(options?.fadeMs);
    if (offset !== undefined) this.position = offset;
    this.state = 'playing';
    this.emit('statechange');
  }

  pause(): void {
    this.pauseCalls += 1;
    if (this.state === 'playing') this.state = 'paused';
    this.emit('statechange');
  }

  seek(seconds: number, options?: { fadeMs?: number }): void {
    this.seekCalls.push(seconds);
    this.seekFadeCalls.push(options?.fadeMs);
    this.position = Math.min(this.duration, Math.max(0, seconds));
    if (this.state === 'ended') this.state = 'paused';
    this.emit('statechange');
  }

  stop(): void {
    this.state = 'ready';
    this.position = 0;
  }

  dispose(): void {
    this.disposeCalls += 1;
  }

  getState(): string {
    return this.state;
  }

  getPosition(): number {
    return this.position;
  }

  getDuration(): number {
    return this.duration;
  }

  isTransposeSupported(): boolean {
    return this.transposeSupported;
  }

  getTransposeInfo() {
    return {
      semitones: this.transposeSemitones,
      supported: this.transposeSupported,
      processingMs: this.transposeProcessingMs,
      addedLatencyMs: 0,
    };
  }

  async setTranspose(semitones: number) {
    this.transposeCalls.push(semitones);
    if (this.transposeFailure) throw this.transposeFailure;
    if (!this.transposeSupported) throw new Error('Transposition non prise en charge.');
    this.transposeSemitones = semitones;
    return this.getTransposeInfo();
  }

  subscribe(listener: (event: { type: string; snapshot?: TransportSnapshot }) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emitEnded(): void {
    this.state = 'ended';
    this.position = this.duration;
    this.emit('ended');
  }

  private emit(type: string): void {
    const snapshot: TransportSnapshot = {
      state: this.state as TransportSnapshot['state'],
      position: this.position,
      duration: this.duration,
      error: null,
    };
    for (const listener of [...this.listeners]) listener({ type, snapshot });
  }
}

export class UiFakeMicrophone {
  startError: MicrophoneError | null = null;
  active = false;
  startCalls = 0;
  stopCalls = 0;
  snapshot: MicrophoneSnapshot = {
    status: 'idle',
    error: null,
    deviceId: null,
    level: 0,
    permission: 'prompt',
    devices: [{ deviceId: 'default', label: 'Micro par défaut', isDefault: true }],
  };
  private listeners = new Set<(snapshot: MicrophoneSnapshot) => void>();

  getSnapshot(): MicrophoneSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: MicrophoneSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(): Promise<void> {
    this.startCalls += 1;
    if (this.startError) {
      const error = this.startError;
      this.update({
        status: 'error',
        error,
        permission: error.code === 'PERMISSION_DENIED' ? 'denied' : this.snapshot.permission,
      });
      throw error;
    }
    this.active = true;
    this.update({ status: 'active', error: null, permission: 'granted', deviceId: 'default' });
  }

  async stop(): Promise<void> {
    this.stopCalls += 1;
    this.active = false;
    this.update({ status: 'idle', error: null });
  }

  async changeDevice(): Promise<void> {
    // Factice.
  }

  async refreshDevices(): Promise<AudioInputDevice[]> {
    return this.snapshot.devices;
  }

  async refreshPermissionState(): Promise<string> {
    return this.snapshot.permission;
  }

  getStream(): MediaStream | null {
    return this.active ? ({ id: 'fake-stream' } as unknown as MediaStream) : null;
  }

  getAudioContext(): AudioContext | null {
    return null;
  }

  emitLost(error: MicrophoneError): void {
    this.active = false;
    this.update({ status: 'error', error, permission: 'denied' });
  }

  private update(patch: Partial<MicrophoneSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of [...this.listeners]) listener(this.snapshot);
  }
}

export class UiFakePipeline {
  started = false;
  startCalls = 0;
  stopCalls = 0;
  private frameListeners = new Set<(frame: AudioPipelineFrame) => void>();
  private errorListeners = new Set<(error: AudioPipelineError) => void>();

  async start(): Promise<void> {
    this.startCalls += 1;
    this.started = true;
  }

  async stop(): Promise<void> {
    this.stopCalls += 1;
    this.started = false;
  }

  subscribe(listener: (frame: AudioPipelineFrame) => void): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  onError(listener: (error: AudioPipelineError) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  async dispose(): Promise<void> {
    this.started = false;
  }

  emitRaw(raw: RawPitchFrame): void {
    const frame = {
      type: 'frame',
      samples: new Float32Array(0),
      timestamp: raw.timestamp,
      pitch: raw,
    } as unknown as AudioPipelineFrame;
    for (const listener of [...this.frameListeners]) listener(frame);
  }

  emitError(error: AudioPipelineError): void {
    for (const listener of [...this.errorListeners]) listener(error);
  }
}

export class UiFakeTracker {
  resetCalls = 0;
  sensitivity = 0.5;
  minClarity = 0.55;
  minRms = 0.02;

  reset(): void {
    this.resetCalls += 1;
  }

  setSensitivity(value: number): void {
    this.sensitivity = Math.min(1, Math.max(0, value));
  }

  process(raw: RawPitchFrame): RobustPitchOutput {
    const clarte = Number.isFinite(raw.clarte) ? Math.min(1, Math.max(0, raw.clarte)) : 0;
    const midiFloat = raw.hz > 0 ? hzToMidi(raw.hz) : null;
    const reliable = midiFloat !== null && clarte >= this.minClarity && raw.rms >= this.minRms;
    const midi = reliable && midiFloat !== null ? Math.round(midiFloat) : null;
    const pitch = midi === null ? null : midiToPitch(midi);
    return {
      state: reliable ? 'voice' : clarte > 0.2 && raw.rms > 0 ? 'uncertain' : 'silence',
      midi,
      midiFloat: reliable ? midiFloat : null,
      hz: reliable ? raw.hz : null,
      note: pitch?.note ?? null,
      octave: pitch?.octave ?? null,
      label: pitch?.label ?? null,
      cents: pitch?.cents ?? null,
      clarte,
      rms: raw.rms,
      held: false,
      timestamp: raw.timestamp,
      noiseFloor: 0.005,
      effectiveMinRms: this.minRms,
    };
  }
}

export function hzForMidi(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function voiceFrame(
  midi: number,
  timestamp: number,
  clarity = 0.95,
  rms = 0.4,
): RawPitchFrame {
  return { hz: hzForMidi(midi), clarte: clarity, rms, timestamp };
}

export function silenceFrame(timestamp: number): RawPitchFrame {
  return { hz: 0, clarte: 0, rms: 0, timestamp };
}

export interface UiSessionEnvOptions {
  chart?: Chart;
  lyrics?: LyricsLine[];
  lrcText?: string;
  pitchCurve?: PitchPoint[];
  noLyrics?: boolean;
  failFirstLoad?: boolean;
  prefs?: Partial<Preferences>;
  duration?: number;
  wakeLock?: SessionControllerDependencies['wakeLock'];
}

export function createUiSessionEnv(options: UiSessionEnvOptions = {}) {
  const transport = new UiFakeTransport();
  const microphone = new UiFakeMicrophone();
  const pipeline = new UiFakePipeline();
  const tracker = new UiFakeTracker();
  const baseChart: Chart = options.chart ?? UI_CHART;
  const chart: Chart = {
    ...baseChart,
    notes: [...baseChart.notes],
    pitchCurve: options.pitchCurve ?? baseChart.pitchCurve,
  };
  const duration = options.duration ?? chart.duration;
  transport.duration = duration;
  const lyrics = options.noLyrics ? [] : (options.lyrics ?? UI_PLAIN_LYRICS);
  let prefs: Preferences = { ...UI_DEFAULT_PREFS, ...options.prefs };
  const preferencePatchCalls: Partial<Preferences>[] = [];
  let loadCount = 0;

  const loadSong = vi.fn(async (): Promise<LoadedSessionSong> => {
    loadCount += 1;
    if (options.failFirstLoad && loadCount === 1) {
      throw new Error('Impossible de charger la démo (audio) : réponse HTTP 404.');
    }
    return {
      id: chart.id,
      title: chart.title,
      artist: chart.artist,
      duration,
      chart,
      audio: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/wav' }),
      lrcText: options.lrcText,
      lyrics,
      ...(chart.alignment ? { alignment: chart.alignment } : {}),
      source: 'files',
    };
  });

  const dependencies: SessionControllerDependencies = {
    loadSong,
    transport,
    microphone,
    pipeline,
    tracker: tracker as unknown as NonNullable<SessionControllerDependencies['tracker']>,
    preferencesLoader: () => prefs,
    preferencesUpdater: (patch) => {
      preferencePatchCalls.push(patch);
      prefs = { ...prefs, ...patch };
      return prefs;
    },
    countdownStepMs: 1000,
    tickIntervalMs: 50,
    wakeLock: options.wakeLock,
  };
  const controller: SessionController = createSessionController(dependencies);
  return {
    controller,
    transport,
    microphone,
    pipeline,
    tracker,
    loadSong,
    preferencePatchCalls,
    getPrefs: () => prefs,
  };
}

export async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}
