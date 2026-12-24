import { describe, expect, it, vi } from 'vitest';
import type { AudioPipelineFrame, AudioPipelineStartOptions } from './audioPipeline';
import { AudioPipelineError } from './audioPipeline';
import {
  MicrophoneError,
  type AudioInputDevice,
  type MicrophonePermissionState,
  type MicrophoneSnapshot,
} from './micCapture';
import { DEFAULT_PREFERENCES, type Preferences } from '../storage/preferences';
import type { RawPitchFrame } from './pitchDetector';
import {
  TunerEngine,
  TUNER_HISTORY_WINDOW_MS,
  type TunerMicrophoneLike,
  type TunerPipelineLike,
  type TunerSnapshot,
} from './tunerEngine';

class FakeMicrophone implements TunerMicrophoneLike {
  snapshot: MicrophoneSnapshot = {
    status: 'idle',
    error: null,
    deviceId: null,
    level: 0,
    permission: 'unknown',
    devices: [],
  };
  listeners = new Set<(snapshot: MicrophoneSnapshot) => void>();
  events: string[] = [];
  startCalls: Array<string | undefined> = [];
  changeDeviceCalls: Array<string | undefined> = [];
  startError: unknown = null;
  pendingStart: { promise: Promise<void>; resolve: () => void } | null = null;
  streams = new Map<string, MediaStream>();
  context = { id: 'fake-context' } as unknown as AudioContext;
  currentStream: MediaStream | null = null;
  stop = vi.fn(async () => {
    this.events.push('mic.stop');
    this.currentStream = null;
    this.snapshot = { ...this.snapshot, status: 'idle', deviceId: null, level: 0, error: null };
    this.emit();
  });
  changeDevice = vi.fn(async (deviceId?: string) => {
    this.events.push(`mic.change:${deviceId ?? 'default'}`);
    this.changeDeviceCalls.push(deviceId);
    await this.stop();
    await this.start(deviceId);
  });
  refreshDevices = vi.fn(async (): Promise<AudioInputDevice[]> => this.snapshot.devices);
  refreshPermissionState = vi.fn(async (): Promise<MicrophonePermissionState> => {
    this.snapshot = { ...this.snapshot, permission: 'prompt' };
    this.emit();
    return 'prompt';
  });

  subscribe(listener: (snapshot: MicrophoneSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(): void {
    for (const listener of [...this.listeners]) listener({ ...this.snapshot });
  }

  setDevices(devices: AudioInputDevice[]): void {
    this.snapshot = { ...this.snapshot, devices };
    this.emit();
  }

  getSnapshot(): MicrophoneSnapshot {
    return { ...this.snapshot, devices: [...this.snapshot.devices] };
  }

  getStream(): MediaStream | null {
    return this.currentStream;
  }

  getAudioContext(): AudioContext | null {
    return this.snapshot.status === 'active' ? this.context : null;
  }

  async start(deviceId?: string): Promise<void> {
    this.events.push(`mic.start:${deviceId ?? 'default'}`);
    this.startCalls.push(deviceId);
    if (this.startError) {
      const error = this.startError;
      this.startError = null;
      this.snapshot = {
        ...this.snapshot,
        status: 'error',
        error: error instanceof MicrophoneError ? error : null,
      };
      this.emit();
      throw error;
    }
    if (this.pendingStart) {
      const pending = this.pendingStart;
      this.pendingStart = null;
      await pending.promise;
    }
    const resolvedId = deviceId ?? 'default';
    const stream =
      this.streams.get(resolvedId) ?? ({ id: `stream-${resolvedId}` } as unknown as MediaStream);
    this.currentStream = stream;
    this.snapshot = {
      ...this.snapshot,
      status: 'active',
      error: null,
      deviceId: resolvedId,
      permission: 'granted',
      level: 0,
    };
    this.emit();
  }

  simulateDisconnect(): void {
    this.currentStream = null;
    this.snapshot = {
      ...this.snapshot,
      status: 'error',
      deviceId: null,
      level: 0,
      error: new MicrophoneError('DEVICE_DISCONNECTED'),
    };
    this.emit();
  }
}

class FakePipeline implements TunerPipelineLike {
  frameListeners = new Set<(frame: AudioPipelineFrame) => void>();
  errorListeners = new Set<(error: AudioPipelineError) => void>();
  events: string[] = [];
  starts: Array<{ stream: MediaStream; options?: AudioPipelineStartOptions }> = [];
  startError: unknown = null;
  stop = vi.fn(async () => {
    this.events.push('pipeline.stop');
  });
  dispose = vi.fn(async () => undefined);
  start = vi.fn(async (stream: MediaStream, options?: AudioPipelineStartOptions) => {
    this.events.push('pipeline.start');
    if (this.startError) {
      const error = this.startError;
      this.startError = null;
      throw error;
    }
    this.starts.push({ stream, options });
  });

  subscribe(listener: (frame: AudioPipelineFrame) => void): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  onError(listener: (error: AudioPipelineError) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  emitFrame(frame: AudioPipelineFrame): void {
    for (const listener of [...this.frameListeners]) listener(frame);
  }

  emitError(error: AudioPipelineError): void {
    for (const listener of [...this.errorListeners]) listener(error);
  }
}

function createFrame(
  timestamp: number,
  pitch: Partial<RawPitchFrame> = {},
  sequence = 1,
): AudioPipelineFrame {
  return {
    type: 'frame',
    samples: new Float32Array(1024),
    sampleRate: 48000,
    timestamp,
    sequence,
    pitch: {
      hz: 440,
      clarte: 0.95,
      rms: 0.2,
      timestamp,
      ...pitch,
    },
  };
}

function createHarness(
  preferences: Partial<Preferences> = {},
  options: { subscribe?: boolean } = {},
) {
  const microphone = new FakeMicrophone();
  microphone.setDevices([
    { deviceId: 'default', label: 'Micro par défaut', isDefault: true },
    { deviceId: 'mic-usb', label: 'Micro USB', isDefault: false },
  ]);
  const pipeline = new FakePipeline();
  let currentPreferences: Preferences = { ...DEFAULT_PREFERENCES, ...preferences };
  let notify: ((preferences: Preferences) => void) | null = null;
  const engine = new TunerEngine({
    microphone,
    pipeline,
    preferencesLoader: () => currentPreferences,
    ...(options.subscribe
      ? {
          preferencesSubscriber: (listener: (preferences: Preferences) => void) => {
            notify = listener;
            return () => {
              notify = null;
            };
          },
        }
      : {}),
  });
  const emitPreferences = (patch: Partial<Preferences>) => {
    currentPreferences = { ...currentPreferences, ...patch };
    notify?.(currentPreferences);
  };
  const snapshots: TunerSnapshot[] = [];
  engine.subscribe((snapshot) => snapshots.push(snapshot));
  return { microphone, pipeline, engine, snapshots, emitPreferences };
}

describe('TunerEngine — initialisation et démarrage explicite', () => {
  it('initialise permissions, périphériques et sensibilité sans ouvrir le micro', async () => {
    const { microphone, pipeline, engine } = createHarness({ micSensitivity: 0.8 });
    await engine.initialize();
    expect(microphone.startCalls).toEqual([]);
    expect(pipeline.start).not.toHaveBeenCalled();
    expect(microphone.refreshDevices).toHaveBeenCalled();
    expect(microphone.refreshPermissionState).toHaveBeenCalled();
    const snapshot = engine.getSnapshot();
    expect(snapshot.status).toBe('idle');
    expect(snapshot.devices).toHaveLength(2);
    expect(snapshot.permission).toBe('prompt');
    expect(snapshot.sensitivity).toBe(0.8);
    expect(snapshot.history).toEqual([]);
  });

  it('démarre le micro puis le pipeline après action explicite et expose la note', async () => {
    const { microphone, pipeline, engine } = createHarness();
    await engine.initialize();
    expect(microphone.startCalls).toEqual([]);
    await engine.start();
    expect(microphone.events).toEqual(['mic.start:default']);
    expect(microphone.startCalls).toEqual([undefined]);
    expect(pipeline.start).toHaveBeenCalledTimes(1);
    expect(pipeline.starts[0]?.stream).toBe(microphone.currentStream);
    expect(pipeline.starts[0]?.options?.audioContext).toBe(microphone.context);
    expect(engine.getSnapshot()).toMatchObject({
      status: 'listening',
      error: null,
      level: 0,
      pitch: null,
      history: [],
    });

    pipeline.emitFrame(createFrame(0.02));
    const voice = engine.getSnapshot();
    expect(voice.status).toBe('listening');
    expect(voice.pitch).toMatchObject({
      state: 'voice',
      midi: 69,
      label: 'La4',
      octave: 4,
      note: 'La',
      held: false,
    });
    expect(voice.pitch?.cents ?? 1).toBeCloseTo(0, 3);
    expect(voice.level).toBeGreaterThan(0.25);
    expect(voice.clarity).toBeGreaterThan(0.9);
    expect(voice.history).toHaveLength(1);
    expect(voice.history[0]).toMatchObject({ timeMs: 20, midi: 69, state: 'voice' });
  });

  it('maintient la note pendant une courte pause puis affiche le silence', async () => {
    const { pipeline, engine } = createHarness();
    await engine.start();
    for (let index = 1; index <= 8; index += 1) {
      pipeline.emitFrame(createFrame(index * 0.02));
    }
    pipeline.emitFrame(createFrame(0.18, { hz: 0, clarte: 0, rms: 0 }));
    let snapshot = engine.getSnapshot();
    expect(snapshot.pitch).toMatchObject({ state: 'voice', label: 'La4', held: true });
    pipeline.emitFrame(createFrame(0.5, { hz: 0, clarte: 0, rms: 0 }));
    snapshot = engine.getSnapshot();
    expect(snapshot.pitch).toMatchObject({ state: 'silence', midi: null, held: false });
    expect(snapshot.level).toBe(0);
    expect(snapshot.history.some((point) => point.state === 'silence')).toBe(true);
  });

  it('conserve cinq secondes d’historique et retire les points plus anciens', async () => {
    const { pipeline, engine } = createHarness();
    await engine.start();
    for (let index = 1; index <= 305; index += 1) {
      pipeline.emitFrame(createFrame(index * 0.02));
    }
    const snapshot = engine.getSnapshot();
    const latest = snapshot.history[snapshot.history.length - 1]?.timeMs ?? 0;
    const oldest = snapshot.history[0]?.timeMs ?? 0;
    expect(latest).toBeCloseTo(6100, 6);
    expect(latest - oldest).toBeLessThanOrEqual(TUNER_HISTORY_WINDOW_MS + 1e-6);
    expect(latest - oldest).toBeGreaterThan(4900);
    expect(snapshot.history.length).toBeGreaterThanOrEqual(245);
    expect(snapshot.history.length).toBeLessThanOrEqual(251);
  });

  it('arrête le pipeline puis le micro et vide tout à l’arrêt', async () => {
    const { microphone, pipeline, engine } = createHarness();
    await engine.start();
    pipeline.emitFrame(createFrame(0.02));
    expect(engine.getSnapshot().history).toHaveLength(1);
    pipeline.events.length = 0;
    await engine.stop();
    expect(pipeline.events).toEqual(['pipeline.stop']);
    expect(microphone.events).toEqual(['mic.start:default', 'mic.stop']);
    expect(pipeline.stop).toHaveBeenCalled();
    expect(microphone.stop).toHaveBeenCalled();
    expect(engine.getSnapshot()).toMatchObject({
      status: 'idle',
      error: null,
      level: 0,
      clarity: 0,
      pitch: null,
      history: [],
    });
  });

  it('relit la sensibilité enregistrée au démarrage', async () => {
    const { engine } = createHarness({ micSensitivity: 0.2 });
    const tracker = (engine as unknown as { tracker: { getSensitivity(): number } }).tracker;
    await engine.initialize();
    expect(tracker.getSensitivity()).toBe(0.2);
    expect(engine.getSnapshot().sensitivity).toBe(0.2);
  });
});

describe('TunerEngine — erreurs, reprise et périphériques', () => {
  it('affiche l’erreur française de permission et permet une reprise', async () => {
    const { microphone, pipeline, engine } = createHarness();
    const denied = new MicrophoneError('PERMISSION_DENIED');
    microphone.startError = denied;
    await engine.start();
    expect(engine.getSnapshot()).toMatchObject({
      status: 'error',
      error: { code: 'PERMISSION_DENIED', message: expect.stringContaining('refusé') },
      pitch: null,
      history: [],
    });
    expect(pipeline.start).not.toHaveBeenCalled();
    expect(microphone.stop).toHaveBeenCalled();

    await engine.start();
    expect(engine.getSnapshot()).toMatchObject({ status: 'listening', error: null });
    expect(pipeline.start).toHaveBeenCalledTimes(1);
  });

  it('nettoie le micro si le pipeline AudioWorklet échoue au démarrage', async () => {
    const { microphone, pipeline, engine } = createHarness();
    pipeline.startError = new AudioPipelineError('WORKLET_UNSUPPORTED');
    await engine.start();
    expect(engine.getSnapshot()).toMatchObject({
      status: 'error',
      error: { code: 'WORKLET_UNSUPPORTED', message: expect.stringContaining('AudioWorklet') },
    });
    expect(pipeline.stop).toHaveBeenCalled();
    expect(microphone.stop).toHaveBeenCalled();
    expect(engine.getSnapshot().history).toEqual([]);
  });

  it('passe en erreur sans exception non gérée quand le micro est débranché', async () => {
    const { microphone, pipeline, engine } = createHarness();
    await engine.start();
    pipeline.emitFrame(createFrame(0.02));
    microphone.simulateDisconnect();
    expect(engine.getSnapshot()).toMatchObject({
      status: 'error',
      error: { code: 'DEVICE_DISCONNECTED' },
      pitch: null,
      level: 0,
      history: [],
    });
    await vi.waitFor(() => expect(pipeline.stop).toHaveBeenCalled());
  });

  it('passe en erreur si le worklet signale une erreur en cours d’analyse', async () => {
    const { microphone, pipeline, engine } = createHarness();
    await engine.start();
    pipeline.emitError(new AudioPipelineError('WORKLET_RUNTIME_ERROR'));
    expect(engine.getSnapshot()).toMatchObject({
      status: 'error',
      error: { code: 'WORKLET_RUNTIME_ERROR' },
      history: [],
    });
    expect(pipeline.stop).toHaveBeenCalled();
    expect(microphone.stop).toHaveBeenCalled();
  });

  it('change de périphérique au repos sans ouvrir le micro', async () => {
    const { microphone, pipeline, engine } = createHarness();
    await engine.selectDevice('mic-usb');
    expect(engine.getSnapshot().selectedDeviceId).toBe('mic-usb');
    expect(microphone.changeDevice).not.toHaveBeenCalled();
    await engine.start();
    expect(microphone.startCalls).toEqual(['mic-usb']);
    expect(pipeline.start).toHaveBeenCalled();
  });

  it('change de périphérique pendant l’écoute en redémarrant proprement le flux', async () => {
    const { microphone, pipeline, engine } = createHarness();
    microphone.streams.set('mic-usb', { id: 'stream-usb' } as unknown as MediaStream);
    await engine.start();
    pipeline.emitFrame(createFrame(0.02));
    pipeline.events.length = 0;
    microphone.events.length = 0;

    await engine.selectDevice('mic-usb');
    expect(engine.getSnapshot()).toMatchObject({
      status: 'listening',
      error: null,
      selectedDeviceId: 'mic-usb',
      history: [],
      pitch: null,
    });
    expect(pipeline.events[0]).toBe('pipeline.stop');
    expect(microphone.changeDeviceCalls).toEqual(['mic-usb']);
    expect(pipeline.start).toHaveBeenCalledTimes(2);
    expect(pipeline.starts[1]?.stream).toEqual({ id: 'stream-usb' });
    expect(microphone.snapshot.deviceId).toBe('mic-usb');

    await engine.selectDevice(null);
    expect(microphone.changeDeviceCalls).toEqual(['mic-usb', undefined]);
    expect(microphone.snapshot.deviceId).toBe('default');
  });

  it('annule proprement un démarrage en cours si stop est demandé', async () => {
    const { microphone, pipeline, engine } = createHarness();
    let resolveStart!: () => void;
    microphone.pendingStart = {
      promise: new Promise<void>((resolve) => {
        resolveStart = resolve;
      }),
      resolve: () => resolveStart(),
    };
    const starting = engine.start();
    await Promise.resolve();
    expect(engine.getSnapshot().status).toBe('starting');
    const stopping = engine.stop();
    resolveStart();
    await Promise.all([starting, stopping]);
    expect(engine.getSnapshot().status).toBe('idle');
    expect(pipeline.start).not.toHaveBeenCalled();
  });

  it('applique immédiatement la sensibilité et le périphérique des préférences externes', async () => {
    const { engine, microphone, emitPreferences } = createHarness({}, { subscribe: true });
    await engine.initialize();
    expect(engine.getSnapshot().selectedDeviceId).toBeNull();

    emitPreferences({ micSensitivity: 0.85, inputDeviceId: 'mic-usb' });
    await Promise.resolve();
    expect(engine.getSnapshot().sensitivity).toBe(0.85);
    expect(engine.getSnapshot().selectedDeviceId).toBe('mic-usb');
    const tracker = (engine as unknown as { tracker: { getSensitivity(): number } }).tracker;
    expect(tracker.getSensitivity()).toBe(0.85);

    await engine.start();
    expect(microphone.startCalls).toEqual(['mic-usb']);

    emitPreferences({ micSensitivity: 0.25, inputDeviceId: 'mic-usb' });
    expect(engine.getSnapshot().sensitivity).toBe(0.25);
    expect(tracker.getSensitivity()).toBe(0.25);
    await engine.dispose();
  });

  it('enregistre le périphérique choisi dans les préférences de l’appareil', async () => {
    const updates: Partial<Preferences>[] = [];
    const microphone = new FakeMicrophone();
    const pipeline = new FakePipeline();
    const engine = new TunerEngine({
      microphone,
      pipeline,
      preferencesLoader: () => ({ ...DEFAULT_PREFERENCES }),
      preferencesUpdater: (patch) => {
        updates.push(patch);
        return { ...DEFAULT_PREFERENCES, ...patch };
      },
    });
    await engine.selectDevice('mic-usb');
    expect(updates).toEqual([{ inputDeviceId: 'mic-usb' }]);
    await engine.selectDevice('mic-usb');
    expect(updates).toHaveLength(1);
    await engine.selectDevice(null);
    expect(updates).toEqual([{ inputDeviceId: 'mic-usb' }, { inputDeviceId: null }]);
    await engine.dispose();
  });

  it('libère tous les abonnements et ressources au dispose', async () => {
    const { microphone, pipeline, engine } = createHarness();
    await engine.start();
    pipeline.emitFrame(createFrame(0.02));
    const listener = vi.fn();
    engine.subscribe(listener);
    listener.mockClear();
    await engine.dispose();
    expect(pipeline.stop).toHaveBeenCalled();
    expect(microphone.stop).toHaveBeenCalled();
    expect(pipeline.dispose).toHaveBeenCalled();
    pipeline.emitFrame(createFrame(0.04));
    pipeline.emitError(new AudioPipelineError('WORKLET_RUNTIME_ERROR'));
    microphone.setDevices([]);
    expect(listener).not.toHaveBeenCalled();
    expect(engine.getSnapshot().status).toBe('idle');
  });
});
