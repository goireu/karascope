import { describe, expect, it, vi } from 'vitest';
import {
  computeRms,
  computeRmsLevel,
  createMicrophoneCapture,
  mapMicrophoneError,
  MicrophoneError,
  MICROPHONE_AUDIO_CONSTRAINTS,
  normalizeRmsLevel,
  type AudioInputDevice,
  type MicrophoneDependencies,
} from './micCapture';

type EndedListener = () => void;

function createTrack(deviceId = 'mic-1', label = 'Micro intégré') {
  const listeners = new Map<string, Set<EndedListener>>();
  const track = {
    kind: 'audio',
    id: `track-${deviceId}`,
    label,
    readyState: 'live',
    enabled: true,
    stop: vi.fn(function (this: { readyState: string }) {
      this.readyState = 'ended';
    }),
    getSettings: vi.fn(() => ({ deviceId, sampleRate: 48000, channelCount: 1 })),
    addEventListener: vi.fn((type: string, listener: EndedListener) => {
      const set = listeners.get(type) ?? new Set<EndedListener>();
      set.add(listener);
      listeners.set(type, set);
    }),
    removeEventListener: vi.fn((type: string, listener: EndedListener) => {
      listeners.get(type)?.delete(listener);
    }),
    emitEnded: () => {
      for (const listener of listeners.get('ended') ?? []) listener();
    },
  };
  return track;
}

function createStream(tracks = [createTrack()]) {
  const stream = {
    id: 'stream-1',
    active: true,
    getTracks: vi.fn(() => tracks),
    getAudioTracks: vi.fn(() => tracks),
    getVideoTracks: vi.fn(() => []),
  };
  return { stream: stream as unknown as MediaStream, tracks };
}

function createAudioContextMock() {
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const analyser = {
    fftSize: 2048,
    smoothingTimeConstant: 0.8,
    connect: vi.fn(),
    disconnect: vi.fn(),
    getFloatTimeDomainData: vi.fn(),
  };
  const context = {
    state: 'running',
    resume: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    createMediaStreamSource: vi.fn(() => source),
    createAnalyser: vi.fn(() => analyser),
  };
  return { context: context as unknown as AudioContext, raw: context, source, analyser };
}

function createHarness() {
  const contexts: ReturnType<typeof createAudioContextMock>[] = [];
  const tracksByCall: ReturnType<typeof createTrack>[][] = [];
  const mediaDevices = {
    getUserMedia: vi.fn(),
    enumerateDevices: vi.fn(async () => [
      { kind: 'audioinput', deviceId: 'default', label: 'Micro par défaut', groupId: 'g1' },
      { kind: 'audioinput', deviceId: 'mic-usb', label: ' Micro USB ', groupId: 'g2' },
      { kind: 'audioinput', deviceId: '', label: '', groupId: 'g3' },
      { kind: 'audiooutput', deviceId: 'spk', label: 'Haut-parleur', groupId: 'g4' },
    ]),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  const dependencies: MicrophoneDependencies = {
    mediaDevices: mediaDevices as unknown as MicrophoneDependencies['mediaDevices'],
    isSecureContext: true,
    audioContextFactory: () => {
      const mock = createAudioContextMock();
      contexts.push(mock);
      return mock.context;
    },
  };
  return { dependencies, mediaDevices, contexts, tracksByCall };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('capture micro — niveau et erreurs', () => {
  it('normalise le niveau RMS entre 0 et 1 sans jamais produire de NaN', () => {
    expect(computeRms([])).toBe(0);
    expect(computeRms([0, 0, 0])).toBe(0);
    expect(normalizeRmsLevel(-1)).toBe(0);
    expect(normalizeRmsLevel(Number.NaN)).toBe(0);
    expect(normalizeRmsLevel(2)).toBe(1);
    expect(computeRmsLevel([Number.NaN, 0, 0])).toBe(0);

    const samples = new Float32Array(1024);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = 0.5 * Math.sin((2 * Math.PI * 440 * index) / 48000);
    }
    const level = computeRmsLevel(samples);
    expect(level).toBeGreaterThan(0.49);
    expect(level).toBeLessThan(0.51);
    expect(computeRms(samples)).toBeCloseTo(0.5 / Math.SQRT2, 2);
  });

  it('mappe chaque erreur navigateur vers un code et un message français distinct', () => {
    const denied = mapMicrophoneError(new DOMException('refus', 'NotAllowedError'));
    const missing = mapMicrophoneError(new DOMException('absent', 'NotFoundError'));
    const busy = mapMicrophoneError(new DOMException('occupé', 'NotReadableError'));
    const constraints = mapMicrophoneError(new DOMException('bornes', 'OverconstrainedError'));

    expect(denied.code).toBe('PERMISSION_DENIED');
    expect(denied.message).toContain('refusé');
    expect(missing.code).toBe('NO_DEVICE');
    expect(missing.message).toContain('Aucun micro');
    expect(busy.code).toBe('DEVICE_BUSY');
    expect(busy.message).toContain('indisponible');
    expect(constraints.code).toBe('CONSTRAINTS_UNSATISFIED');
    expect(new Set([denied.message, missing.message, busy.message])).toHaveProperty('size', 3);
    expect(mapMicrophoneError(denied)).toBe(denied);
    expect(new MicrophoneError('UNKNOWN').message).toContain('Impossible');
  });
});

describe('capture micro — autorisation et contraintes', () => {
  it('ne demande jamais le micro avant start et transmet les trois contraintes à false', async () => {
    const { dependencies, mediaDevices, contexts } = createHarness();
    const firstTrack = createTrack('default');
    const first = createStream([firstTrack]);
    mediaDevices.getUserMedia.mockResolvedValueOnce(first.stream);
    const capture = createMicrophoneCapture(dependencies);

    await capture.refreshDevices();
    expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(capture.getSnapshot().devices).toEqual<AudioInputDevice[]>([
      { deviceId: 'default', label: 'Micro par défaut', isDefault: true },
      { deviceId: 'mic-usb', label: 'Micro USB', isDefault: false },
      { deviceId: 'micro-3', label: 'Micro 3', isDefault: false },
    ]);

    await capture.start();
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    const constraints = mediaDevices.getUserMedia.mock.calls[0]?.[0] as MediaStreamConstraints;
    expect(constraints.video).toBe(false);
    expect(constraints.audio).toMatchObject({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    });
    expect(constraints.audio).not.toHaveProperty('deviceId');
    expect(MICROPHONE_AUDIO_CONSTRAINTS).toEqual({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    });

    expect(capture.getSnapshot()).toMatchObject({
      status: 'active',
      error: null,
      deviceId: 'default',
      permission: 'granted',
      level: 0,
    });
    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.raw.createMediaStreamSource).toHaveBeenCalledWith(first.stream);
    expect(contexts[0]?.source.connect).toHaveBeenCalledTimes(1);
    expect(contexts[0]?.source.connect).toHaveBeenCalledWith(contexts[0]?.analyser);
    expect(contexts[0]?.analyser.connect).not.toHaveBeenCalled();
    expect(mediaDevices.addEventListener).toHaveBeenCalledWith(
      'devicechange',
      expect.any(Function),
    );
  });

  it('transmet le périphérique choisi sous forme de contrainte exacte', async () => {
    const { dependencies, mediaDevices } = createHarness();
    const track = createTrack('mic-usb');
    mediaDevices.getUserMedia.mockResolvedValueOnce(createStream([track]).stream);
    const capture = createMicrophoneCapture(dependencies);

    await capture.start('mic-usb');
    const constraints = mediaDevices.getUserMedia.mock.calls[0]?.[0] as MediaStreamConstraints;
    expect(constraints.audio).toMatchObject({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      deviceId: { exact: 'mic-usb' },
    });
    expect(capture.getSnapshot().deviceId).toBe('mic-usb');
  });

  it('refuse un contexte non sécurisé avec un message dédié', async () => {
    const { dependencies, mediaDevices } = createHarness();
    dependencies.isSecureContext = false;
    const capture = createMicrophoneCapture(dependencies);

    await expect(capture.start()).rejects.toMatchObject({
      code: 'INSECURE_CONTEXT',
      message: expect.stringContaining('sécurisée'),
    });
    expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(capture.getSnapshot()).toMatchObject({ status: 'error', permission: 'unknown' });
    expect(capture.getSnapshot().error?.message).toContain('HTTPS');
  });

  it('distingue le refus de permission et l’absence de micro', async () => {
    const { dependencies, mediaDevices } = createHarness();
    const capture = createMicrophoneCapture(dependencies);

    mediaDevices.getUserMedia.mockRejectedValueOnce(
      new DOMException('Permission refusée', 'NotAllowedError'),
    );
    await expect(capture.start()).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(capture.getSnapshot()).toMatchObject({
      status: 'error',
      permission: 'denied',
      deviceId: null,
      level: 0,
    });
    expect(capture.getSnapshot().error?.message).toContain('Autorisez le micro');

    mediaDevices.getUserMedia.mockRejectedValueOnce(new DOMException('Absent', 'NotFoundError'));
    await expect(capture.start()).rejects.toMatchObject({ code: 'NO_DEVICE' });
    expect(capture.getSnapshot().error?.message).toContain('Aucun micro');
    expect(capture.getSnapshot().error?.code).not.toBe('PERMISSION_DENIED');
  });

  it('signale le manque d’API getUserMedia sans exception non gérée', async () => {
    const capture = createMicrophoneCapture({
      mediaDevices: { getUserMedia: undefined, enumerateDevices: undefined } as never,
      isSecureContext: true,
    });
    await expect(capture.start()).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    expect(await capture.refreshDevices()).toEqual([]);
  });
});

describe('capture micro — changement de périphérique et débranchement', () => {
  it('arrête l’ancienne piste avant d’ouvrir la nouvelle lors d’un changement', async () => {
    const { dependencies, mediaDevices, contexts } = createHarness();
    const oldTrack = createTrack('mic-1');
    const newTrack = createTrack('mic-2');
    const oldStream = createStream([oldTrack]);
    const newStream = createStream([newTrack]);
    const pending = deferred<MediaStream>();
    mediaDevices.getUserMedia
      .mockResolvedValueOnce(oldStream.stream)
      .mockReturnValueOnce(pending.promise);

    const capture = createMicrophoneCapture(dependencies);
    await capture.start('mic-1');
    expect(capture.getSnapshot().deviceId).toBe('mic-1');

    const changing = capture.changeDevice('mic-2');
    await vi.waitFor(() => {
      expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(2);
    });
    expect(oldTrack.stop).toHaveBeenCalledTimes(1);
    expect(contexts[0]?.raw.close).toHaveBeenCalledTimes(1);
    expect(contexts[0]?.source.disconnect).toHaveBeenCalled();
    expect(contexts[0]?.analyser.disconnect).toHaveBeenCalled();
    expect(capture.getSnapshot()).toMatchObject({ status: 'requesting', deviceId: null });

    pending.resolve(newStream.stream);
    await changing;
    expect(capture.getSnapshot()).toMatchObject({ status: 'active', deviceId: 'mic-2' });
    expect(newTrack.stop).not.toHaveBeenCalled();
    expect(oldTrack.stop.mock.invocationCallOrder[0]).toBeLessThan(
      mediaDevices.getUserMedia.mock.invocationCallOrder[1] ?? Number.POSITIVE_INFINITY,
    );
  });

  it('passe en erreur sans exception non gérée quand la piste est débranchée', async () => {
    const { dependencies, mediaDevices, contexts } = createHarness();
    const track = createTrack();
    mediaDevices.getUserMedia.mockResolvedValueOnce(createStream([track]).stream);
    const capture = createMicrophoneCapture(dependencies);
    const listener = vi.fn();
    capture.subscribe(listener);
    await capture.start();
    listener.mockClear();

    expect(() => track.emitEnded()).not.toThrow();
    expect(capture.getSnapshot()).toMatchObject({
      status: 'error',
      level: 0,
      deviceId: null,
      error: expect.objectContaining({ code: 'DEVICE_DISCONNECTED' }),
    });
    expect(capture.getSnapshot().error?.message).toContain('débranché');
    await vi.waitFor(() => {
      expect(track.stop).toHaveBeenCalled();
      expect(contexts[0]?.raw.close).toHaveBeenCalled();
    });
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'error', error: expect.any(MicrophoneError) }),
    );
  });

  it('oublie une autorisation obtenue après un stop pendant l’attente', async () => {
    const { dependencies, mediaDevices } = createHarness();
    const pending = deferred<MediaStream>();
    mediaDevices.getUserMedia.mockReturnValueOnce(pending.promise);
    const capture = createMicrophoneCapture(dependencies);
    const starting = capture.start();
    const stopping = capture.stop();
    const track = createTrack();
    pending.resolve(createStream([track]).stream);
    await Promise.all([starting, stopping]);

    expect(track.stop).toHaveBeenCalled();
    expect(capture.getSnapshot()).toMatchObject({ status: 'idle', deviceId: null, level: 0 });
  });
});

describe('capture micro — niveau et libération des ressources', () => {
  it('lit le niveau RMS du micro et le borne entre 0 et 1', async () => {
    const { dependencies, mediaDevices, contexts } = createHarness();
    mediaDevices.getUserMedia.mockResolvedValueOnce(createStream().stream);
    contexts.length = 0;
    const analyserMock = {
      fftSize: 2048,
      smoothingTimeConstant: 0.8,
      connect: vi.fn(),
      disconnect: vi.fn(),
      getFloatTimeDomainData: vi.fn((buffer: Float32Array) => {
        for (let index = 0; index < buffer.length; index += 1) {
          buffer[index] = 1;
        }
      }),
    };
    const capture = createMicrophoneCapture({
      ...dependencies,
      audioContextFactory: () =>
        ({
          state: 'running',
          resume: vi.fn(async () => undefined),
          close: vi.fn(async () => undefined),
          createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
          createAnalyser: () => analyserMock,
        }) as unknown as AudioContext,
    });
    await capture.start();
    expect(capture.getLevel()).toBe(1);
    expect(analyserMock.getFloatTimeDomainData).toHaveBeenCalled();
    expect(capture.getSnapshot().level).toBe(1);
  });

  it('stop arrête toutes les pistes, libère l’AudioContext et remet le niveau à zéro', async () => {
    const { dependencies, mediaDevices, contexts } = createHarness();
    const tracks = [createTrack('mic-1'), createTrack('mic-1')];
    mediaDevices.getUserMedia.mockResolvedValueOnce(createStream(tracks).stream);
    const capture = createMicrophoneCapture(dependencies);
    await capture.start();
    await capture.stop();

    for (const track of tracks) {
      expect(track.stop).toHaveBeenCalled();
      expect(track.removeEventListener).toHaveBeenCalledWith('ended', expect.any(Function));
    }
    expect(contexts[0]?.raw.close).toHaveBeenCalledTimes(1);
    expect(contexts[0]?.source.disconnect).toHaveBeenCalled();
    expect(contexts[0]?.analyser.disconnect).toHaveBeenCalled();
    expect(mediaDevices.removeEventListener).toHaveBeenCalledWith(
      'devicechange',
      expect.any(Function),
    );
    expect(capture.getSnapshot()).toMatchObject({
      status: 'idle',
      error: null,
      deviceId: null,
      level: 0,
    });
    expect(capture.getLevel()).toBe(0);
  });

  it('interroge l’API Permissions sans lever d’exception', async () => {
    const query = vi.fn();
    const capture = createMicrophoneCapture({
      permissions: { query } as unknown as Permissions,
      mediaDevices: { getUserMedia: vi.fn(), enumerateDevices: vi.fn() } as never,
    });
    query.mockResolvedValueOnce({ state: 'prompt' });
    expect(await capture.refreshPermissionState()).toBe('prompt');
    query.mockResolvedValueOnce({ state: 'granted' });
    expect(await capture.refreshPermissionState()).toBe('granted');
    query.mockRejectedValueOnce(new Error('non supporté'));
    expect(await capture.refreshPermissionState()).toBe('unknown');

    const withoutPermissions = createMicrophoneCapture({
      mediaDevices: { getUserMedia: vi.fn(), enumerateDevices: vi.fn() } as never,
    });
    expect(await withoutPermissions.refreshPermissionState()).toBe('unknown');
  });
});
