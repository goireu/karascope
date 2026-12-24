import { describe, expect, it, vi } from 'vitest';
import {
  AudioPipelineError,
  AudioWorkletPipeline,
  DEFAULT_WORKLET_MODULE_URL,
  toAudioPipelineError,
  type AudioWorkletNodeLike,
  type WorkletNodeOptionsLike,
} from './audioPipeline';
import type { PitchWorkletFrame } from './pitchWorkletCore';

function createFrame(overrides: Partial<PitchWorkletFrame> = {}): PitchWorkletFrame {
  return {
    type: 'frame',
    samples: new Float32Array([0.1, -0.1, 0.2, -0.2]),
    sampleRate: 48000,
    timestamp: 0.02,
    sequence: 1,
    pitch: { hz: 440, clarte: 0.95, rms: 0.2, timestamp: 0.02 },
    ...overrides,
  };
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

interface HarnessOptions {
  context?: Partial<AudioContext>;
  node?: Partial<AudioWorkletNodeLike>;
  createNodeError?: unknown;
}

function createPipelineHarness(options: HarnessOptions = {}) {
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const gain = {
    gain: { value: 1, setValueAtTime: vi.fn() },
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  const destination = { kind: 'destination' };
  const port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: vi.fn(),
    start: vi.fn(),
    close: vi.fn(),
  };
  const node: AudioWorkletNodeLike = {
    port,
    connect: vi.fn(),
    disconnect: vi.fn(),
    ...options.node,
  };
  const context = {
    sampleRate: 48000,
    currentTime: 0,
    destination,
    state: 'running',
    audioWorklet: { addModule: vi.fn(async () => undefined) },
    createMediaStreamSource: vi.fn(() => source),
    createGain: vi.fn(() => gain),
    close: vi.fn(async () => undefined),
    ...options.context,
  } as unknown as AudioContext;
  const createWorkletNode = vi.fn((_context: AudioContext, nodeOptions: WorkletNodeOptionsLike) => {
    if (options.createNodeError) throw options.createNodeError;
    (port as unknown as { nodeOptions?: WorkletNodeOptionsLike }).nodeOptions = nodeOptions;
    return node;
  });
  const audioContextFactory = vi.fn(() => context);
  const pipeline = new AudioWorkletPipeline({
    audioContextFactory,
    createWorkletNode,
    moduleUrl: '/audio/fake-worklet.js',
  });
  const stream = {} as MediaStream;
  return {
    pipeline,
    context,
    source,
    gain,
    destination,
    node,
    port,
    createWorkletNode,
    audioContextFactory,
    stream,
  };
}

describe('AudioWorkletPipeline — graphe et protocole', () => {
  it('charge le worklet, relie le micro au processeur et neutralise toute sortie audible', async () => {
    const harness = createPipelineHarness();
    const frames: PitchWorkletFrame[] = [];
    const unsubscribe = harness.pipeline.subscribe((frame) => frames.push(frame));

    await harness.pipeline.start(harness.stream, {
      audioContext: harness.context,
      hopSize: 512,
      windowSize: 4096,
      minHz: 70,
    });
    expect(harness.pipeline.getStatus()).toBe('running');
    expect(harness.context.audioWorklet?.addModule).toHaveBeenCalledWith('/audio/fake-worklet.js');
    expect(harness.context.createMediaStreamSource).toHaveBeenCalledWith(harness.stream);
    expect(harness.createWorkletNode).toHaveBeenCalledTimes(1);
    const nodeOptions = (harness.port as unknown as { nodeOptions: WorkletNodeOptionsLike })
      .nodeOptions;
    expect(nodeOptions).toMatchObject({
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
      processorOptions: {
        sampleRate: 48000,
        hopSize: 512,
        windowSize: 4096,
        minHz: 70,
      },
    });

    expect(harness.source.connect).toHaveBeenCalledTimes(1);
    expect(harness.source.connect).toHaveBeenCalledWith(harness.node);
    expect(harness.node.connect).toHaveBeenCalledTimes(1);
    expect(harness.node.connect).toHaveBeenCalledWith(harness.gain);
    expect(harness.node.connect).not.toHaveBeenCalledWith(harness.destination);
    expect(harness.gain.gain.value).toBe(0);
    expect(harness.gain.gain.setValueAtTime).toHaveBeenCalledWith(0, 0);
    expect(harness.gain.connect).toHaveBeenCalledWith(harness.destination);
    expect(harness.port.start).toHaveBeenCalled();

    const frame = createFrame();
    harness.port.onmessage?.({ data: frame });
    expect(frames).toEqual([frame]);
    expect(harness.pipeline.getLastFrame()).toEqual(frame);

    unsubscribe();
    harness.port.onmessage?.({ data: createFrame({ timestamp: 0.04, sequence: 2 }) });
    expect(frames).toHaveLength(1);

    await harness.pipeline.stop();
    expect(harness.pipeline.getStatus()).toBe('idle');
    expect(harness.pipeline.getLastFrame()).toBeNull();
    expect(harness.port.postMessage).toHaveBeenCalledWith({ type: 'stop' });
    expect(harness.port.onmessage).toBeNull();
    expect(harness.source.disconnect).toHaveBeenCalled();
    expect(harness.node.disconnect).toHaveBeenCalled();
    expect(harness.gain.disconnect).toHaveBeenCalled();
    // Le contexte fourni par l'appelant n'est pas fermé par le pipeline.
    expect(harness.context.close).not.toHaveBeenCalled();
  });

  it('ignore les trames malformées, non finies ou hors ordre et signale les erreurs du worklet', async () => {
    const harness = createPipelineHarness();
    const frames: PitchWorkletFrame[] = [];
    const errors: AudioPipelineError[] = [];
    const unsubscribeFrames = harness.pipeline.subscribe((frame) => frames.push(frame));
    const unsubscribeErrors = harness.pipeline.onError((error) => errors.push(error));
    await harness.pipeline.start(harness.stream);

    harness.port.onmessage?.({ data: { type: 'frame', samples: [1, 2, 3] } });
    const broken = createFrame({ sequence: 1, timestamp: 0.02 });
    broken.pitch = { ...broken.pitch, hz: Number.NaN };
    harness.port.onmessage?.({ data: broken });
    const valid = createFrame({ sequence: 2, timestamp: 0.04 });
    harness.port.onmessage?.({ data: valid });
    harness.port.onmessage?.({ data: createFrame({ sequence: 3, timestamp: 0.01 }) });
    expect(frames).toEqual([valid]);

    harness.port.onmessage?.({ data: { type: 'error', message: 'boum' } });
    expect(errors).toHaveLength(1);
    expect(errors[0]?.code).toBe('WORKLET_RUNTIME_ERROR');
    expect(errors[0]?.message).toContain('détecteur de hauteur');

    unsubscribeFrames();
    unsubscribeErrors();
    harness.port.onmessage?.({ data: { type: 'error' } });
    harness.port.onmessage?.({ data: createFrame({ sequence: 4, timestamp: 0.06 }) });
    expect(frames).toHaveLength(1);
    expect(errors).toHaveLength(1);
    await harness.pipeline.dispose();
  });
});

describe('AudioWorkletPipeline — repli et libération', () => {
  it('signale clairement l’absence d’AudioWorklet et ferme le contexte possédé', async () => {
    const harness = createPipelineHarness();
    (harness.context as unknown as { audioWorklet?: unknown }).audioWorklet = undefined;
    const listener = vi.fn();
    harness.pipeline.onError(listener);

    await expect(harness.pipeline.start(harness.stream)).rejects.toMatchObject({
      code: 'WORKLET_UNSUPPORTED',
      message: expect.stringContaining('AudioWorklet indisponible'),
    });
    expect(harness.pipeline.getStatus()).toBe('error');
    expect(harness.source.connect).not.toHaveBeenCalled();
    expect(harness.context.close).toHaveBeenCalled();
    expect(harness.audioContextFactory).toHaveBeenCalledTimes(1);
  });

  it('libère tout si le module AudioWorklet échoue au chargement', async () => {
    const harness = createPipelineHarness();
    (harness.context.audioWorklet?.addModule as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('404'),
    );
    await expect(harness.pipeline.start(harness.stream)).rejects.toMatchObject({
      code: 'WORKLET_LOAD_FAILED',
      message: expect.stringContaining("module d'analyse audio"),
    });
    expect(harness.pipeline.getStatus()).toBe('error');
    expect(harness.context.createMediaStreamSource).not.toHaveBeenCalled();
    expect(harness.createWorkletNode).not.toHaveBeenCalled();
    expect(harness.context.close).toHaveBeenCalled();
  });

  it('utilise le contexte fourni sans le fermer en cas d’échec', async () => {
    const harness = createPipelineHarness();
    const external = {
      ...harness.context,
      audioWorklet: undefined,
    } as unknown as AudioContext;
    await expect(
      harness.pipeline.start(harness.stream, { audioContext: external }),
    ).rejects.toMatchObject({ code: 'WORKLET_UNSUPPORTED' });
    expect(harness.context.close).not.toHaveBeenCalled();
  });

  it('nettoie source et gain si la création du nœud échoue', async () => {
    const harness = createPipelineHarness({ createNodeError: new Error('échec nœud') });
    await expect(harness.pipeline.start(harness.stream)).rejects.toMatchObject({
      code: 'NODE_CREATE_FAILED',
    });
    expect(harness.source.disconnect).toHaveBeenCalled();
    expect(harness.gain.disconnect).toHaveBeenCalled();
    expect(harness.context.close).toHaveBeenCalled();
  });

  it('signale l’absence de AudioWorkletNode après chargement du module', async () => {
    const harness = createPipelineHarness();
    const pipeline = new AudioWorkletPipeline({
      audioContextFactory: () => harness.context,
      moduleUrl: '/fake.js',
    });
    await expect(pipeline.start(harness.stream)).rejects.toMatchObject({
      code: 'WORKLET_UNSUPPORTED',
    });
    expect(harness.context.close).toHaveBeenCalled();
  });

  it('ferme le contexte créé par le pipeline à l’arrêt', async () => {
    const harness = createPipelineHarness();
    await harness.pipeline.start(harness.stream);
    expect(harness.audioContextFactory).toHaveBeenCalledTimes(1);
    expect(harness.context.close).not.toHaveBeenCalled();
    await harness.pipeline.stop();
    expect(harness.context.close).toHaveBeenCalledTimes(1);
    expect(harness.pipeline.getStatus()).toBe('idle');
  });

  it('annule un démarrage pendant le chargement du module et libère le contexte', async () => {
    const harness = createPipelineHarness();
    const pending = deferred<void>();
    (harness.context.audioWorklet?.addModule as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      pending.promise,
    );
    const starting = harness.pipeline.start(harness.stream);
    await harness.pipeline.stop();
    pending.resolve();
    await expect(starting).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(harness.context.createMediaStreamSource).not.toHaveBeenCalled();
    expect(harness.context.close).toHaveBeenCalled();
    expect(harness.pipeline.getStatus()).toBe('idle');
  });

  it('expose l’URL du worklet et convertit les erreurs inconnues', () => {
    expect(DEFAULT_WORKLET_MODULE_URL).toContain('karascope-worklet');
    const existing = new AudioPipelineError('CANCELLED');
    expect(toAudioPipelineError(existing)).toBe(existing);
    const converted = toAudioPipelineError(new Error('inconnu'));
    expect(converted.code).toBe('AUDIO_CONTEXT_ERROR');
    expect(converted.message).toContain('moteur audio');
  });
});
