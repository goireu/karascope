import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MicrophoneError,
  type AudioInputDevice,
  type MicrophoneSnapshot,
} from '../audio/micCapture';
import type { AudioPipelineError, AudioPipelineFrame } from '../audio/audioPipeline';
import { hzToMidi, midiToPitch } from '../audio/pitchPostprocess';
import type { RawPitchFrame } from '../audio/pitchDetector';
import type { RobustPitchOutput } from '../audio/robustPitch';
import type { TransportSnapshot } from '../audio/transport';
import type { Chart, LyricsLine } from '../song/types';
import type { Preferences } from '../storage/preferences';
import {
  createSessionController,
  type SessionControllerDependencies,
  type SessionTransportLike,
} from './controller';
import type { LoadedSessionSong } from './songLoader';

const CHART: Chart = {
  schemaVersion: 1,
  id: 'demo-test',
  title: 'Chanson test',
  artist: 'Artiste test',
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

const LYRICS: LyricsLine[] = [
  { start: 2.5, end: 7.5, text: 'Première ligne' },
  { start: 7.5, end: 12.5, text: 'Deuxième ligne' },
];

const DEFAULT_PREFS: Preferences = {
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

class FakeTransport implements SessionTransportLike {
  state = 'ready';
  position = 0;
  duration = 45;
  loadedBytes: ArrayBuffer | null = null;
  playCalls: Array<number | undefined> = [];
  pauseCalls = 0;
  seekCalls: number[] = [];
  disposeCalls = 0;
  unlockCalls = 0;
  volume = 0.8;
  volumeCalls: number[] = [];

  setVolume(value: number): void {
    this.volume = Math.min(1, Math.max(0, value));
    this.volumeCalls.push(value);
  }
  private listeners = new Set<(event: { type: string; snapshot?: TransportSnapshot }) => void>();

  async unlock(): Promise<boolean> {
    this.unlockCalls += 1;
    return true;
  }

  async load(data: ArrayBuffer): Promise<void> {
    this.loadedBytes = data;
    this.state = 'ready';
    this.position = 0;
  }

  async play(offset?: number): Promise<void> {
    this.playCalls.push(offset);
    if (offset !== undefined) this.position = offset;
    this.state = 'playing';
    this.emit('statechange');
  }

  pause(): void {
    this.pauseCalls += 1;
    if (this.state === 'playing') this.state = 'paused';
    this.emit('statechange');
  }

  seek(seconds: number): void {
    this.seekCalls.push(seconds);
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

class FakeMicrophone {
  startError: MicrophoneError | null = null;
  active = false;
  startCalls = 0;
  stopCalls = 0;
  changeDeviceCalls: Array<string | undefined> = [];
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

  async changeDevice(deviceId?: string): Promise<void> {
    this.changeDeviceCalls.push(deviceId);
    this.update({ deviceId: deviceId ?? 'default' });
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

class FakePipeline {
  started = false;
  startCalls = 0;
  stopCalls = 0;
  startError: Error | null = null;
  private frameListeners = new Set<(frame: AudioPipelineFrame) => void>();
  private errorListeners = new Set<(error: AudioPipelineError) => void>();

  async start(): Promise<void> {
    this.startCalls += 1;
    if (this.startError) throw this.startError;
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

class FakeTracker {
  resetCalls = 0;
  sensitivity = 0.5;
  lastThreshold = 0.02;
  minClarity = 0.55;

  reset(): void {
    this.resetCalls += 1;
  }

  setSensitivity(value: number): void {
    this.sensitivity = Math.min(1, Math.max(0, value));
  }

  process(raw: RawPitchFrame): RobustPitchOutput {
    const clarte = Number.isFinite(raw.clarte) ? Math.min(1, Math.max(0, raw.clarte)) : 0;
    const midiFloat = raw.hz > 0 ? hzToMidi(raw.hz) : null;
    const reliable =
      midiFloat !== null && clarte >= this.minClarity && raw.rms >= this.lastThreshold;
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
      effectiveMinRms: this.lastThreshold,
    };
  }
}

function hzForMidi(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

function voiceFrame(midi: number, timestamp: number, clarity = 0.95, rms = 0.4): RawPitchFrame {
  return { hz: hzForMidi(midi), clarte: clarity, rms, timestamp };
}

function silenceFrame(timestamp: number): RawPitchFrame {
  return { hz: 0, clarte: 0, rms: 0, timestamp };
}

function createEnv(overrides: Partial<SessionControllerDependencies> = {}) {
  const transport = new FakeTransport();
  const microphone = new FakeMicrophone();
  const pipeline = new FakePipeline();
  const tracker = new FakeTracker();
  let prefs: Preferences = { ...DEFAULT_PREFS, ...(overrides.preferencesLoader ? {} : {}) };
  const preferencePatchCalls: Partial<Preferences>[] = [];
  const loadSong =
    overrides.loadSong ??
    vi.fn(async (): Promise<LoadedSessionSong> => ({
      id: CHART.id,
      title: CHART.title,
      artist: CHART.artist,
      duration: CHART.duration,
      chart: CHART,
      audio: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/wav' }),
      lrcText: '[00:02.50]Première ligne\n[00:07.50]Deuxième ligne',
      lyrics: LYRICS,
      source: 'files',
    }));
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
    ...overrides,
  };
  // Les remplacements de préférences explicites restent prioritaires.
  if (overrides.preferencesLoader) {
    prefs = overrides.preferencesLoader();
  }
  const controller = createSessionController(dependencies);
  return {
    controller,
    transport,
    microphone,
    pipeline,
    tracker,
    loadSong,
    preferencePatchCalls,
    getPrefs: () => prefs,
    setPrefs: (next: Partial<Preferences>) => {
      prefs = { ...prefs, ...next };
    },
  };
}

async function enterPlaying(env: ReturnType<typeof createEnv>): Promise<void> {
  await env.controller.initialize();
  await env.controller.start();
  expect(env.controller.getSnapshot().status).toBe('countdown');
  await vi.advanceTimersByTimeAsync(3000);
  expect(env.controller.getSnapshot().status).toBe('playing');
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('SessionController — chargement et machine à états', () => {
  it('charge la chanson démo et passe en ready avec titre, artiste et durée', async () => {
    const env = createEnv();
    await env.controller.initialize();
    const snapshot = env.controller.getSnapshot();
    expect(snapshot.status).toBe('ready');
    expect(snapshot.song).toMatchObject({
      id: CHART.id,
      title: 'Chanson test',
      artist: 'Artiste test',
      duration: 45,
      source: 'files',
      hasLyrics: true,
      hasNotes: true,
      hasPitchCurve: false,
    });
    expect(snapshot.notes).toHaveLength(CHART.notes.length);
    expect(snapshot.lyrics.map((line) => line.text)).toEqual(['Première ligne', 'Deuxième ligne']);
    expect(env.transport.loadedBytes?.byteLength).toBe(4);
    expect(Array.from(new Uint8Array(env.transport.loadedBytes!))).toEqual([1, 2, 3, 4]);
    expect(env.controller.getPitchRange().minMidi).toBeLessThanOrEqual(59);
    expect(env.controller.getPitchRange().maxMidi).toBeGreaterThanOrEqual(63);
    expect(env.controller.getDuration()).toBe(45);
    await env.controller.dispose();
  });

  it('affiche une erreur française sur échec de chargement et Réessayer recharge', async () => {
    const loadSong = vi
      .fn<() => Promise<LoadedSessionSong>>()
      .mockRejectedValueOnce(new Error('Impossible de charger la démo (audio) : réponse HTTP 404.'))
      .mockResolvedValueOnce({
        id: CHART.id,
        title: CHART.title,
        artist: CHART.artist,
        duration: CHART.duration,
        chart: CHART,
        audio: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/wav' }),
        lrcText: undefined,
        lyrics: LYRICS,
        source: 'files',
      });
    const env = createEnv({ loadSong });
    await env.controller.initialize();
    expect(env.controller.getSnapshot().status).toBe('error');
    expect(env.controller.getSnapshot().error).toMatchObject({
      kind: 'load',
      recoverable: true,
      message: expect.stringContaining('Impossible de charger la démo (audio)'),
    });
    await env.controller.retry();
    expect(env.controller.getSnapshot().status).toBe('ready');
    expect(env.controller.getSnapshot().error).toBeNull();
    expect(loadSong).toHaveBeenCalledTimes(2);
    await env.controller.dispose();
  });

  it('distingue une erreur de décodage audio', async () => {
    const env = createEnv();
    env.transport.load = vi.fn(async () => {
      const { TransportError } = await import('../audio/transport');
      throw new TransportError('DECODE_FAILED');
    });
    await env.controller.initialize();
    expect(env.controller.getSnapshot().status).toBe('error');
    expect(env.controller.getSnapshot().error?.kind).toBe('decode');
    expect(env.controller.getSnapshot().error?.message).toMatch(/audio|décod/i);
    await env.controller.dispose();
  });

  it('exécute le compte à rebours 3-2-1 avant la lecture et n’ouvre le micro qu’au démarrage', async () => {
    const env = createEnv();
    await env.controller.initialize();
    expect(env.microphone.startCalls).toBe(0);
    await env.controller.start();
    expect(env.microphone.startCalls).toBe(1);
    expect(env.pipeline.startCalls).toBe(1);
    expect(env.controller.getSnapshot().status).toBe('countdown');
    expect(env.controller.getSnapshot().countdown).toBe(3);
    expect(env.controller.getSnapshot().position).toBe(0);
    expect(env.transport.playCalls).toEqual([]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(env.controller.getSnapshot().countdown).toBe(2);
    expect(env.controller.getSnapshot().status).toBe('countdown');
    await vi.advanceTimersByTimeAsync(1000);
    expect(env.controller.getSnapshot().countdown).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(env.controller.getSnapshot().status).toBe('playing');
    expect(env.controller.getSnapshot().countdown).toBeNull();
    expect(env.transport.playCalls).toEqual([0]);
    expect(env.controller.getSnapshot().position).toBe(0);
    await env.controller.dispose();
  });

  it('met en pause, reprend et se déplace sans perdre la source de vérité du transport', async () => {
    const env = createEnv();
    await enterPlaying(env);
    env.transport.position = 3.2;
    await env.controller.pause();
    expect(env.controller.getSnapshot().status).toBe('paused');
    expect(env.transport.pauseCalls).toBe(1);
    expect(env.controller.getSnapshot().position).toBeCloseTo(3.2, 6);

    await env.controller.resume();
    expect(env.controller.getSnapshot().status).toBe('playing');
    expect(env.transport.playCalls.at(-1)).toBeUndefined();

    env.controller.seek(50);
    expect(env.transport.seekCalls.at(-1)).toBe(45);
    expect(env.controller.getSnapshot().position).toBe(45);
    env.controller.seek(-3);
    expect(env.controller.getSnapshot().position).toBe(0);
    env.controller.seek(10.5);
    expect(env.controller.getSnapshot().position).toBeCloseTo(10.5, 6);
    const snapshot = env.controller.getSnapshot();
    expect(snapshot.activeNote?.midi).toBe(60);
    expect(snapshot.lyricsView.current?.text).toBe('Deuxième ligne');
    await env.controller.dispose();
  });

  it('passe en ended à la fin, arrête le micro et exige Rejouer pour repartir', async () => {
    const env = createEnv();
    await enterPlaying(env);
    env.transport.position = 44.8;
    env.transport.emitEnded();
    await vi.advanceTimersByTimeAsync(0);
    expect(env.controller.getSnapshot().status).toBe('ended');
    expect(env.controller.getSnapshot().position).toBe(45);
    expect(env.microphone.active).toBe(false);
    expect(env.microphone.stopCalls).toBeGreaterThan(0);
    expect(env.pipeline.started).toBe(false);

    await env.controller.start();
    expect(env.controller.getSnapshot().status).toBe('ended');

    await env.controller.replay();
    expect(env.controller.getSnapshot().status).toBe('countdown');
    expect(env.transport.seekCalls.at(-1)).toBe(0);
    await vi.advanceTimersByTimeAsync(3000);
    expect(env.controller.getSnapshot().status).toBe('playing');
    expect(env.transport.playCalls.at(-1)).toBe(0);
    await env.controller.dispose();
  });

  it('borne le compte à rebours si la touche pause est utilisée pendant celui-ci', async () => {
    const env = createEnv();
    await env.controller.initialize();
    await env.controller.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(env.controller.getSnapshot().countdown).toBe(2);
    await env.controller.pause();
    expect(env.controller.getSnapshot().status).toBe('paused');
    await vi.advanceTimersByTimeAsync(5000);
    expect(env.controller.getSnapshot().status).toBe('paused');
    await env.controller.resume();
    expect(env.controller.getSnapshot().status).toBe('countdown');
    expect(env.controller.getSnapshot().countdown).toBe(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(env.controller.getSnapshot().status).toBe('playing');
    await env.controller.dispose();
  });
});

describe('SessionController — déverrouillage audio Safari (#47)', () => {
  it('débloque le transport avant le démarrage et sur demande de l’interface', async () => {
    const env = createEnv();
    await env.controller.initialize();
    expect(env.transport.unlockCalls).toBe(0);
    expect(await env.controller.unlockAudio()).toBe(true);
    expect(env.transport.unlockCalls).toBe(1);

    await env.controller.togglePlayPause();
    expect(env.transport.unlockCalls).toBeGreaterThanOrEqual(2);
    expect(env.transport.unlockCalls).toBeGreaterThanOrEqual(2);
  });

  it('absorbe un échec de déverrouillage sans bloquer la session', async () => {
    const env = createEnv();
    env.transport.unlock = vi.fn(async () => {
      throw new Error('geste absent');
    });
    expect(await env.controller.unlockAudio()).toBe(false);
  });
});

describe('SessionController — voix, justesse, octave et trace', () => {
  it('alimente la justesse, la note active, la voix et la trace sans NaN', async () => {
    const env = createEnv();
    await enterPlaying(env);
    env.transport.position = 2.6;
    env.pipeline.emitRaw(voiceFrame(60, 2.6));

    let snapshot = env.controller.getSnapshot();
    let live = env.controller.getLiveSnapshot();
    expect(snapshot.activeNote?.midi).toBe(60);
    expect(snapshot.nextNote?.midi).toBe(60);
    expect(snapshot.justesse.state).toBe('juste');
    expect(live.justesse.rawState).toBe('juste');
    expect(live.justesse.targetMidi).toBe(60);
    expect(live.justesse.targetLabel).toBe('Do4');
    expect(live.justesse.voiceMidi).toBeCloseTo(60, 3);
    expect(live.justesse.voiceLabel).toBe('Do4');
    expect(live.justesse.cents).toBeCloseTo(0, 1);
    expect(snapshot.voicePoints).toBe(1);
    expect(snapshot.microphoneActive).toBe(true);

    const lane = env.controller.getLaneData();
    expect(lane.position).toBeCloseTo(2.6, 6);
    expect(lane.activeIndex).toBe(0);
    expect(lane.voiceSegments.flat()).toHaveLength(1);
    expect(lane.voiceSegments.flat()[0]?.midi).toBeCloseTo(60, 3);
    expect(lane.voiceSample?.midi).toBeCloseTo(60, 3);
    expect(lane.voicePointCount).toBeGreaterThanOrEqual(1);

    // Silence : la trace est coupée et l’état passe à silence après hystérésis.
    env.transport.position = 2.65;
    env.pipeline.emitRaw(silenceFrame(2.65));
    snapshot = env.controller.getSnapshot();
    live = env.controller.getLiveSnapshot();
    expect(snapshot.justesse.state).toBe('juste');
    expect(live.justesse.rawState).toBe('silence');
    expect(live.justesse.pending).toBe(true);
    expect(live.justesse.cents).toBeNull();
    const afterSilence = env.controller.getLaneData();
    expect(afterSilence.voiceSegments).toHaveLength(1);

    env.transport.position = 2.8;
    await vi.advanceTimersByTimeAsync(200);
    snapshot = env.controller.getSnapshot();
    live = env.controller.getLiveSnapshot();
    expect(snapshot.justesse.state).toBe('silence');
    expect(live.justesse.pending).toBe(false);
    await env.controller.dispose();
  });

  it('décale la trace et la justesse selon le décalage de latence manuel', async () => {
    const env = createEnv({
      preferencesLoader: () => ({ ...DEFAULT_PREFS, latencyOffsetMs: 200 }),
    });
    await enterPlaying(env);
    // Trame entendue à 2,65 s : avec +200 ms, elle est ramenée à 2,45 s, avant la première note.
    env.transport.position = 2.65;
    env.pipeline.emitRaw(voiceFrame(60, 2.65));
    let lane = env.controller.getLaneData();
    expect(lane.position).toBeCloseTo(2.65, 6);
    expect(
      lane.voiceSegments.flat().some((point) => Math.abs(point.timeSeconds - 2.45) < 1e-6),
    ).toBe(true);
    expect(env.controller.getSnapshot().justesse.targetMidi).toBeNull();
    expect(env.controller.getSnapshot().justesse.state).toBe('attente');

    // Trame suivante à 2,8 s : ramenée à 2,6 s, la cible Do4 est active (confirmation après 100 ms).
    env.transport.position = 2.8;
    env.pipeline.emitRaw(voiceFrame(60, 2.8));
    env.transport.position = 2.95;
    env.pipeline.emitRaw(voiceFrame(60, 2.95));
    lane = env.controller.getLaneData();
    expect(
      lane.voiceSegments.flat().some((point) => Math.abs(point.timeSeconds - 2.6) < 1e-6),
    ).toBe(true);
    expect(lane.activeIndex).toBe(0);
    expect(env.controller.getSnapshot().justesse.state).toBe('juste');
    expect(env.controller.getSnapshot().justesse.targetMidi).toBe(60);
    await env.controller.dispose();
  });

  it('signale l’absence de voix détectée après 4 s sur une note active', async () => {
    const env = createEnv();
    await enterPlaying(env);
    env.transport.position = 2.6;
    env.pipeline.emitRaw(voiceFrame(60, 2.6));
    env.transport.position = 6.8;
    await vi.advanceTimersByTimeAsync(80);
    expect(env.controller.getSnapshot().noVoiceHint).toBe(true);
    expect(env.controller.getSnapshot().activeNote?.midi).toBe(62);
    await env.controller.dispose();
  });

  it('applique les modes d’octave fixes à la trace et à la justesse sans toucher aux cibles', async () => {
    const env = createEnv();
    await env.controller.initialize();
    env.controller.setOctaveMode(12);
    await env.controller.start();
    await vi.advanceTimersByTimeAsync(3000);
    env.transport.position = 2.6;
    env.pipeline.emitRaw(voiceFrame(48, 2.6));
    let snapshot = env.controller.getSnapshot();
    let live = env.controller.getLiveSnapshot();
    expect(snapshot.effectiveOctaveShift).toBe(12);
    expect(snapshot.justesse.state).toBe('juste');
    expect(live.justesse.shiftedVoiceMidi).toBeCloseTo(60, 3);
    expect(live.justesse.targetMidi).toBe(60);
    expect(snapshot.notes[0]?.midi).toBe(60);
    expect(env.controller.getLaneData().voiceSegments.flat()[0]?.midi).toBeCloseTo(60, 3);

    env.controller.setOctaveMode(0);
    env.transport.position = 2.7;
    env.pipeline.emitRaw(voiceFrame(48, 2.7));
    live = env.controller.getLiveSnapshot();
    expect(live.effectiveOctaveShift).toBe(0);
    expect(live.justesse.targetMidi).toBe(60);
    expect(live.justesse.shiftedVoiceMidi).toBeCloseTo(48, 3);
    expect(live.justesse.cents).toBeCloseTo(-1200, 0);
    env.transport.position = 2.82;
    env.pipeline.emitRaw(voiceFrame(48, 2.82));
    snapshot = env.controller.getSnapshot();
    expect(snapshot.justesse.state).toBe('trop-bas');
    expect(snapshot.notes[0]?.midi).toBe(60);
    expect(env.preferencePatchCalls).toContainEqual({ octaveShift: 12 });
    expect(env.preferencePatchCalls).toContainEqual({ octaveShift: 0 });
    await env.controller.dispose();
  });

  it('choisit automatiquement l’octave après plusieurs trames fiables et reste à 0 sans voix', async () => {
    const env = createEnv();
    await enterPlaying(env);
    env.transport.position = 2.6;
    env.pipeline.emitRaw(silenceFrame(2.6));
    expect(env.controller.getSnapshot().effectiveOctaveShift).toBe(0);

    env.transport.position = 2.65;
    env.pipeline.emitRaw(voiceFrame(48, 2.65));
    expect(env.controller.getSnapshot().effectiveOctaveShift).toBe(0);
    env.transport.position = 2.75;
    env.pipeline.emitRaw(voiceFrame(48, 2.75));
    expect(env.controller.getSnapshot().effectiveOctaveShift).toBe(12);
    expect(env.controller.getSnapshot().justesse.state).toBe('silence');
    env.transport.position = 2.9;
    env.pipeline.emitRaw(voiceFrame(48, 2.9));
    const snapshot = env.controller.getSnapshot();
    expect(snapshot.octaveMode).toBe('auto');
    expect(snapshot.effectiveOctaveShift).toBe(12);
    expect(snapshot.justesse.state).toBe('juste');
    expect(env.controller.getLiveSnapshot().justesse.targetMidi).toBe(60);
    expect(env.controller.getLaneData().voiceSegments.flat().at(-1)?.midi).toBeCloseTo(60, 3);

    env.controller.seek(0);
    expect(env.controller.getSnapshot().effectiveOctaveShift).toBe(0);
    await env.controller.dispose();
  });

  it('signale mauvaise note, trop haut et tolérance réglable sans redémarrage', async () => {
    const env = createEnv();
    await enterPlaying(env);
    env.transport.position = 2.6;
    env.pipeline.emitRaw(voiceFrame(63, 2.6));
    expect(env.controller.getSnapshot().justesse.state).toBe('mauvaise-note');
    env.controller.setToleranceCents(10);
    env.transport.position = 2.7;
    env.pipeline.emitRaw(voiceFrame(60.2, 2.7));
    expect(env.controller.getLiveSnapshot().justesse.rawState).toBe('trop-haut');
    expect(env.controller.getSnapshot().justesse.state).toBe('mauvaise-note');
    env.transport.position = 2.85;
    env.pipeline.emitRaw(voiceFrame(60.2, 2.85));
    expect(env.controller.getSnapshot().justesse.state).toBe('trop-haut');
    expect(env.controller.getSnapshot().toleranceCents).toBe(10);
    expect(env.preferencePatchCalls).toContainEqual({ toleranceCents: 10 });
    await env.controller.dispose();
  });

  it('expose une partition vide et une recherche hors notes sans erreur', async () => {
    const emptyChart: Chart = { ...CHART, notes: [] };
    const env = createEnv({
      loadSong: async () => ({
        id: 'vide',
        title: 'Sans notes',
        duration: 45,
        chart: emptyChart,
        audio: new Blob(['audio']),
        lyrics: [],
        source: 'files',
      }),
    });
    await enterPlaying(env);
    expect(env.controller.getSnapshot().emptyPartition).toBe(true);
    expect(env.controller.getSnapshot().song?.hasNotes).toBe(false);
    expect(env.controller.getSnapshot().song?.hasLyrics).toBe(false);
    env.controller.seek(1);
    expect(env.controller.getSnapshot().activeNote).toBeNull();
    expect(env.controller.getSnapshot().justesse.state).toBe('attente');
    await env.controller.dispose();
  });
});

describe('SessionController — erreurs micro et visibilité', () => {
  it('affiche un message spécifique si le micro est refusé puis permet de réessayer', async () => {
    const env = createEnv();
    await env.controller.initialize();
    env.microphone.startError = new MicrophoneError('PERMISSION_DENIED');
    await env.controller.start();
    const snapshot = env.controller.getSnapshot();
    expect(snapshot.status).toBe('ready');
    expect(snapshot.starting).toBe(false);
    expect(snapshot.microphoneActive).toBe(false);
    expect(snapshot.microphoneError?.message).toContain('refusé');
    expect(snapshot.microphoneError?.recoverable).toBe(true);
    expect(env.pipeline.startCalls).toBe(0);

    env.microphone.startError = null;
    await env.controller.retryMicrophone();
    expect(env.controller.getSnapshot().status).toBe('countdown');
    expect(env.controller.getSnapshot().microphoneError).toBeNull();
    expect(env.microphone.startCalls).toBe(2);
    await env.controller.dispose();
  });

  it('récupère un micro perdu en cours de lecture sans perdre la position', async () => {
    const env = createEnv();
    await enterPlaying(env);
    env.transport.position = 3.4;
    env.pipeline.emitRaw(voiceFrame(60, 3.4));
    env.microphone.emitLost(new MicrophoneError('DEVICE_DISCONNECTED'));
    let snapshot = env.controller.getSnapshot();
    expect(snapshot.status).toBe('paused');
    expect(snapshot.microphoneActive).toBe(false);
    expect(snapshot.microphoneError?.message).toContain('débranché');
    expect(snapshot.position).toBeCloseTo(3.4, 6);
    expect(env.transport.pauseCalls).toBe(1);

    await env.controller.retryMicrophone();
    snapshot = env.controller.getSnapshot();
    expect(snapshot.status).toBe('playing');
    expect(snapshot.position).toBeCloseTo(3.4, 6);
    expect(snapshot.microphoneError).toBeNull();
    expect(env.microphone.startCalls).toBe(2);
    await env.controller.dispose();
  });

  it('suspend la lecture quand l’onglet est masqué et la reprend sans boucle ni doublon', async () => {
    const env = createEnv();
    await enterPlaying(env);
    env.transport.position = 5;
    await env.controller.handleVisibilityChange(true);
    expect(env.controller.getSnapshot().status).toBe('paused');
    expect(env.controller.getSnapshot().position).toBeCloseTo(5, 6);
    await env.controller.handleVisibilityChange(true);
    expect(env.transport.pauseCalls).toBe(1);
    await env.controller.handleVisibilityChange(false);
    expect(env.controller.getSnapshot().status).toBe('playing');
    expect(env.transport.playCalls).toHaveLength(2);
    await env.controller.handleVisibilityChange(false);
    expect(env.transport.playCalls).toHaveLength(2);
    await env.controller.dispose();
  });

  it('suspend et reprend aussi le compte à rebours lors d’un changement d’onglet', async () => {
    const env = createEnv();
    await env.controller.initialize();
    await env.controller.start();
    await vi.advanceTimersByTimeAsync(1000);
    await env.controller.handleVisibilityChange(true);
    expect(env.controller.getSnapshot().status).toBe('paused');
    await vi.advanceTimersByTimeAsync(4000);
    expect(env.controller.getSnapshot().status).toBe('paused');
    await env.controller.handleVisibilityChange(false);
    expect(env.controller.getSnapshot().status).toBe('countdown');
    expect(env.controller.getSnapshot().countdown).toBe(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(env.controller.getSnapshot().status).toBe('playing');
    await env.controller.dispose();
  });
});

describe('SessionController — réglages et fin de vie', () => {
  it('applique immédiatement les préférences externes à la session ouverte', async () => {
    let notify: ((preferences: Preferences) => void) | null = null;
    const env = createEnv({
      preferencesSubscriber: (listener) => {
        notify = listener;
        return () => {
          notify = null;
        };
      },
    });
    await enterPlaying(env);
    expect(notify).not.toBeNull();
    notify!({
      ...DEFAULT_PREFS,
      inputDeviceId: 'mic-usb',
      musicVolume: 0.25,
      micSensitivity: 0.9,
      latencyOffsetMs: 150,
      octaveShift: 12,
      toleranceCents: 20,
      showOriginalPitchCurve: false,
      highContrast: true,
      reducedMotion: true,
    });
    await Promise.resolve();
    await Promise.resolve();
    const snapshot = env.controller.getSnapshot();
    expect(env.transport.volume).toBe(0.25);
    expect(env.tracker.sensitivity).toBe(0.9);
    expect(env.microphone.changeDeviceCalls).toEqual(['mic-usb']);
    expect(snapshot).toMatchObject({
      musicVolume: 0.25,
      micSensitivity: 0.9,
      latencyOffsetMs: 150,
      octaveMode: 12,
      effectiveOctaveShift: 12,
      toleranceCents: 20,
      showOriginalPitchCurve: false,
    });
    expect(env.controller.getLiveSnapshot().justesse.toleranceCents).toBe(20);
    expect(env.preferencePatchCalls).toEqual([]);
    await env.controller.dispose();
    expect(notify).toBeNull();
  });

  it('relit les préférences à la demande et lors du chargement sans redémarrage', async () => {
    const env = createEnv();
    await env.controller.initialize();
    env.setPrefs({
      musicVolume: 0.4,
      micSensitivity: 0.3,
      latencyOffsetMs: -100,
      octaveShift: -12,
      toleranceCents: 15,
      showOriginalPitchCurve: false,
    });
    env.controller.reloadPreferences();
    expect(env.transport.volume).toBe(0.4);
    expect(env.tracker.sensitivity).toBe(0.3);
    expect(env.controller.getSnapshot()).toMatchObject({
      musicVolume: 0.4,
      micSensitivity: 0.3,
      latencyOffsetMs: -100,
      octaveMode: -12,
      toleranceCents: 15,
      showOriginalPitchCurve: false,
    });
    await env.controller.dispose();
  });

  it('persiste les réglages de courbe, octave et tolérance', async () => {
    const env = createEnv();
    await env.controller.initialize();
    env.controller.setShowOriginalPitchCurve(false);
    expect(env.controller.getSnapshot().showOriginalPitchCurve).toBe(false);
    expect(env.preferencePatchCalls).toContainEqual({ showOriginalPitchCurve: false });
    env.controller.setToleranceCents(999);
    expect(env.controller.getSnapshot().toleranceCents).toBe(50);
    expect(env.preferencePatchCalls).toContainEqual({ toleranceCents: 50 });
    env.controller.setOctaveMode(-12);
    expect(env.controller.getSnapshot().octaveMode).toBe(-12);
    expect(env.controller.getSnapshot().effectiveOctaveShift).toBe(-12);
    expect(env.preferencePatchCalls).toContainEqual({ octaveShift: -12 });
    await env.controller.dispose();
  });

  it('libère transport, micro et pipeline au démontage sans réagir aux trames tardives', async () => {
    const env = createEnv();
    await enterPlaying(env);
    await env.controller.dispose();
    expect(env.transport.disposeCalls).toBe(1);
    expect(env.microphone.active).toBe(false);
    expect(env.pipeline.started).toBe(false);
    env.transport.position = 2.6;
    expect(() => env.pipeline.emitRaw(voiceFrame(60, 2.6))).not.toThrow();
    await vi.advanceTimersByTimeAsync(5000);
    expect(env.controller.getSnapshot().status).toBe('playing');
  });
});
