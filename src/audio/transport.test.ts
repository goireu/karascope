import { describe, expect, it, vi } from 'vitest';
import {
  AudioTransport,
  TransportError,
  type TransportAudioBufferLike,
  type TransportAudioContextLike,
  type TransportBufferSourceLike,
  type TransportEvent,
  type TransportGainNodeLike,
} from './transport';

class FakeSource implements TransportBufferSourceLike {
  buffer: TransportAudioBufferLike | null = null;
  onended: (() => void) | null = null;
  connect = vi.fn();
  disconnect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
}

class FakeAudioContext implements TransportAudioContextLike {
  currentTime = 0;
  destination = { kind: 'destination' };
  state = 'running';
  sources: FakeSource[] = [];
  decodeAudioData = vi.fn(async (): Promise<TransportAudioBufferLike> => ({ duration: 10 }));
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);

  createBufferSource(): TransportBufferSourceLike {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
}

function createTransport() {
  const context = new FakeAudioContext();
  const transport = new AudioTransport({ audioContext: context });
  const events: TransportEvent[] = [];
  transport.subscribe((event) => events.push(event));
  return { context, transport, events };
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

function lastSource(context: FakeAudioContext): FakeSource {
  const source = context.sources[context.sources.length - 1];
  if (!source) throw new Error('Aucune source simulée');
  return source;
}

describe('AudioTransport — chargement et erreurs', () => {
  it('passe de loading à ready, expose la durée et précharge un audio', async () => {
    const { context, transport, events } = createTransport();
    context.decodeAudioData.mockResolvedValueOnce({ duration: 42.5 });
    expect(transport.getState()).toBe('idle');
    expect(transport.getDuration()).toBe(0);

    const loading = transport.load(new ArrayBuffer(8));
    expect(transport.getState()).toBe('loading');
    await loading;
    expect(context.decodeAudioData).toHaveBeenCalledWith(expect.any(ArrayBuffer));
    expect(transport.getState()).toBe('ready');
    expect(transport.getDuration()).toBe(42.5);
    expect(transport.getPosition()).toBe(0);
    expect(events.map((event) => event.snapshot.state)).toEqual(['loading', 'ready']);

    context.decodeAudioData.mockResolvedValueOnce({ duration: 3.2 });
    await transport.preload(new ArrayBuffer(4));
    expect(transport.getState()).toBe('ready');
    expect(transport.getDuration()).toBe(3.2);
  });

  it('passe en erreur avec un message français si le décodage échoue', async () => {
    const { context, transport, events } = createTransport();
    context.decodeAudioData.mockRejectedValueOnce(new Error('corrompu'));
    await expect(transport.load(new ArrayBuffer(2))).rejects.toMatchObject({
      code: 'DECODE_FAILED',
      message: expect.stringContaining('décodé'),
    });
    expect(transport.getState()).toBe('error');
    expect(transport.getSnapshot().error?.message).toContain('Vérifiez son format');
    expect(events[events.length - 1]?.snapshot.state).toBe('error');

    context.decodeAudioData.mockResolvedValueOnce({ duration: 0 });
    await expect(transport.load(new ArrayBuffer(2))).rejects.toMatchObject({
      code: 'DECODE_FAILED',
    });
    expect(transport.getState()).toBe('error');
  });

  it('refuse les lectures et recherches dans les états interdits', async () => {
    const { context, transport } = createTransport();
    await expect(transport.play()).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(() => transport.pause()).toThrow(TransportError);
    expect(() => transport.seek(1)).toThrow(TransportError);

    const pending = deferred<TransportAudioBufferLike>();
    context.decodeAudioData.mockReturnValueOnce(pending.promise);
    const loading = transport.load(new ArrayBuffer(1));
    await expect(transport.play()).rejects.toMatchObject({
      code: 'INVALID_STATE',
      message: expect.stringContaining('chargement'),
    });
    expect(() => transport.seek(1)).toThrow(expect.objectContaining({ code: 'INVALID_STATE' }));
    pending.resolve({ duration: 5 });
    await loading;

    await transport.play();
    expect(transport.getState()).toBe('playing');
    await expect(transport.play()).rejects.toMatchObject({
      code: 'INVALID_STATE',
      message: expect.stringContaining('déjà en cours'),
    });
    expect(() => transport.pause()).not.toThrow();
    expect(() => transport.pause()).toThrow(expect.objectContaining({ code: 'INVALID_STATE' }));
    expect(() => transport.seek(Number.NaN)).toThrow(
      expect.objectContaining({ code: 'INVALID_POSITION' }),
    );
    await expect(transport.play(Number.NaN)).rejects.toMatchObject({
      code: 'INVALID_POSITION',
    });
  });

  it('annule un chargement en cours sans fin parasite ni état d’erreur', async () => {
    const { context, transport, events } = createTransport();
    const pending = deferred<TransportAudioBufferLike>();
    context.decodeAudioData.mockReturnValueOnce(pending.promise);
    const loading = transport.load(new ArrayBuffer(1));
    expect(transport.getState()).toBe('loading');
    transport.stop();
    expect(transport.getState()).toBe('idle');
    pending.resolve({ duration: 5 });
    await expect(loading).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(transport.getState()).toBe('idle');
    expect(transport.getDuration()).toBe(0);
    expect(events.map((event) => event.snapshot.state)).toEqual(['loading', 'idle']);
  });
});

describe('AudioTransport — lecture, pause, reprise et position', () => {
  async function loadedTransport(duration = 10) {
    const harness = createTransport();
    harness.context.decodeAudioData.mockResolvedValueOnce({ duration });
    await harness.transport.load(new ArrayBuffer(4));
    return harness;
  }

  it('lit, met en pause et reprend exactement au même point sans dérive', async () => {
    const { context, transport, events } = await loadedTransport(10);
    await transport.play();
    const first = lastSource(context);
    expect(first.start).toHaveBeenCalledWith(0, 0);
    expect(first.connect).toHaveBeenCalledWith(context.destination);
    expect(first.buffer).toEqual({ duration: 10 });

    context.currentTime = 2.25;
    expect(transport.getPosition()).toBe(2.25);
    context.currentTime = 3.5;
    expect(transport.getPosition()).toBe(3.5);

    transport.pause();
    expect(transport.getState()).toBe('paused');
    expect(first.stop).toHaveBeenCalled();
    expect(first.disconnect).toHaveBeenCalled();
    expect(first.onended).toBeNull();
    expect(transport.getPosition()).toBe(3.5);

    context.currentTime = 8; // Le temps continue pendant la pause.
    expect(transport.getPosition()).toBe(3.5);
    expect(transport.getState()).toBe('paused');

    await transport.play();
    const second = lastSource(context);
    expect(second).not.toBe(first);
    expect(second.start).toHaveBeenCalledWith(8, 3.5);
    expect(transport.getPosition()).toBe(3.5);
    context.currentTime = 8.25;
    expect(transport.getPosition()).toBe(3.75);
    expect(context.sources).toHaveLength(2);
    expect(events.filter((event) => event.type === 'statechange').length).toBeGreaterThanOrEqual(4);
  });

  it('borne la position dans [0, durée] et ne dérive pas après plusieurs pauses', async () => {
    const { context, transport } = await loadedTransport(10);
    await transport.play();
    context.currentTime = 1.5;
    transport.pause();
    context.currentTime = 4;
    await transport.play();
    context.currentTime = 4.75;
    transport.pause();
    expect(transport.getPosition()).toBe(2.25);
    context.currentTime = 7;
    await transport.play();
    context.currentTime = 100;
    expect(transport.getPosition()).toBe(10);
  });

  it('remplace la source lors d’une recherche en lecture sans chevauchement', async () => {
    const { context, transport } = await loadedTransport(20);
    await transport.play();
    const first = lastSource(context);
    context.currentTime = 4;
    expect(transport.getPosition()).toBe(4);

    transport.seek(12.5);
    const second = lastSource(context);
    expect(second).not.toBe(first);
    expect(first.stop).toHaveBeenCalled();
    expect(first.disconnect).toHaveBeenCalled();
    expect(first.onended).toBeNull();
    expect(second.start).toHaveBeenCalledWith(4, 12.5);
    expect(transport.getState()).toBe('playing');
    expect(transport.getPosition()).toBe(12.5);
    expect(first.stop.mock.invocationCallOrder[0]).toBeLessThan(
      second.start.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );

    context.currentTime = 5;
    expect(transport.getPosition()).toBe(13.5);
    transport.seek(7);
    expect(transport.getPosition()).toBe(7);
    expect(transport.getState()).toBe('playing');
  });

  it('se déplace à l’arrêt et restaure la lecture depuis la position trouvée', async () => {
    const { context, transport } = await loadedTransport(20);
    transport.seek(5);
    expect(transport.getState()).toBe('ready');
    expect(transport.getPosition()).toBe(5);
    await transport.play();
    expect(lastSource(context).start).toHaveBeenCalledWith(0, 5);

    transport.pause();
    transport.seek(15);
    expect(transport.getState()).toBe('paused');
    expect(transport.getPosition()).toBe(15);
    await transport.play();
    expect(lastSource(context).start).toHaveBeenCalledWith(0, 15);

    transport.seek(999);
    expect(transport.getState()).toBe('ended');
    expect(transport.getPosition()).toBe(20);
    await transport.play(20);
    expect(transport.getState()).toBe('ended');
  });

  it('place la machine en ended une seule fois et ignore les fins parasites', async () => {
    const { context, transport, events } = await loadedTransport(10);
    await transport.play();
    const source = lastSource(context);
    const capturedEnded = source.onended;

    // Fin naturelle.
    context.currentTime = 10;
    capturedEnded?.();
    expect(transport.getState()).toBe('ended');
    expect(transport.getPosition()).toBe(10);
    expect(events.filter((event) => event.type === 'ended')).toHaveLength(1);
    capturedEnded?.();
    expect(events.filter((event) => event.type === 'ended')).toHaveLength(1);

    // Relancer depuis la fin repart du début.
    await transport.play();
    const replay = lastSource(context);
    expect(replay.start).toHaveBeenCalledWith(10, 0);
    expect(transport.getState()).toBe('playing');
    const replayEnded = replay.onended;

    // Une recherche annule l'ancienne source : sa fin tardive est ignorée.
    transport.seek(2);
    expect(transport.getState()).toBe('playing');
    replayEnded?.();
    expect(transport.getState()).toBe('playing');
    expect(events.filter((event) => event.type === 'ended')).toHaveLength(1);

    // Arrêt : la fin tardive de la source courante est ignorée aussi.
    const active = lastSource(context);
    const activeEnded = active.onended;
    transport.stop();
    expect(transport.getState()).toBe('ready');
    expect(transport.getPosition()).toBe(0);
    activeEnded?.();
    expect(transport.getState()).toBe('ready');
    expect(events.filter((event) => event.type === 'ended')).toHaveLength(1);
  });

  it('arrête et libère source, écouteurs et contexte possédé', async () => {
    const context = new FakeAudioContext();
    const transport = new AudioTransport({ audioContextFactory: () => context });
    const listener = vi.fn();
    transport.subscribe(listener);
    context.decodeAudioData.mockResolvedValueOnce({ duration: 4 });
    await transport.load(new ArrayBuffer(2));
    await transport.play();
    const source = lastSource(context);
    listener.mockClear();

    transport.stop();
    expect(source.stop).toHaveBeenCalled();
    expect(source.disconnect).toHaveBeenCalled();
    expect(source.onended).toBeNull();
    expect(transport.getState()).toBe('ready');
    expect(listener).toHaveBeenCalledTimes(1);

    await transport.dispose();
    expect(transport.getState()).toBe('idle');
    expect(context.close).toHaveBeenCalled();
    listener.mockClear();
    // Plus aucun abonné après dispose, et le contexte fermé ne permet plus de charger.
    context.decodeAudioData.mockResolvedValueOnce({ duration: 4 });
    await expect(transport.load(new ArrayBuffer(1))).rejects.toMatchObject({
      code: 'AUDIO_CONTEXT_ERROR',
    });
    expect(listener).not.toHaveBeenCalled();
  });

  it('débloque le contexte sur geste utilisateur et gère l’état interrompu de Safari', async () => {
    const { context, transport } = await loadedTransport(5);
    context.state = 'suspended';
    expect(await transport.unlock()).toBe(true);
    expect(context.resume).toHaveBeenCalledTimes(1);
    expect(transport.getState()).toBe('ready');

    context.state = 'interrupted';
    await transport.play();
    expect(context.resume).toHaveBeenCalledTimes(2);
    expect(transport.getState()).toBe('playing');

    context.state = 'interrupted';
    context.resume.mockRejectedValueOnce(new Error('geste requis'));
    expect(await transport.unlock()).toBe(false);
  });

  it('reprend la lecture après une suspension du contexte et gère son échec', async () => {
    const { context, transport } = await loadedTransport(5);
    context.state = 'suspended';
    await transport.play();
    expect(context.resume).toHaveBeenCalled();
    expect(transport.getState()).toBe('playing');

    transport.stop();
    context.state = 'suspended';
    context.resume.mockRejectedValueOnce(new Error('bloqué'));
    await expect(transport.play()).rejects.toMatchObject({ code: 'AUDIO_CONTEXT_ERROR' });
    expect(transport.getState()).toBe('error');
  });
});

class FakeGain implements TransportGainNodeLike {
  gain = {
    value: 0.8,
    setValueAtTime: vi.fn((value: number) => {
      this.gain.value = value;
    }),
  };
  connect = vi.fn();
  disconnect = vi.fn();
}

class FakeGainContext extends FakeAudioContext {
  gains: FakeGain[] = [];
  createGain = vi.fn((): TransportGainNodeLike => {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  });
}

describe('AudioTransport — volume de la musique (#40)', () => {
  it('applique le volume via un GainNode sans interrompre la lecture', async () => {
    const context = new FakeGainContext();
    const transport = new AudioTransport({ audioContext: context });
    context.decodeAudioData.mockResolvedValueOnce({ duration: 8 });
    await transport.load(new ArrayBuffer(2));
    transport.setVolume(0.35);
    expect(transport.getVolume()).toBe(0.35);
    await transport.play();
    const gain = context.gains[0];
    expect(gain).toBeDefined();
    expect(gain?.gain.value).toBe(0.35);
    expect(gain?.connect).toHaveBeenCalledWith(context.destination);
    expect(lastSource(context).connect).toHaveBeenCalledWith(gain);

    transport.setVolume(0.9);
    expect(gain?.gain.value).toBe(0.9);
    expect(gain?.gain.setValueAtTime).toHaveBeenCalledWith(0.9, 0);

    transport.setVolume(4);
    expect(transport.getVolume()).toBe(1);
    transport.setVolume(-3);
    expect(transport.getVolume()).toBe(0);
    transport.setVolume(Number.NaN);
    expect(transport.getVolume()).toBe(0);

    await transport.dispose();
    expect(gain?.disconnect).toHaveBeenCalled();
  });

  it('reste fonctionnel sans createGain et borne le volume sans GainNode', async () => {
    const { context, transport } = createTransport();
    await transport.load(new ArrayBuffer(2));
    transport.setVolume(0.4);
    expect(transport.getVolume()).toBe(0.4);
    await transport.play();
    expect(lastSource(context).connect).toHaveBeenCalledWith(context.destination);
  });
});
