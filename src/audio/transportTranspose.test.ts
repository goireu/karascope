import { describe, expect, it, vi } from 'vitest';
import {
  AudioTransport,
  type TransportAudioBufferLike,
  type TransportAudioContextLike,
  type TransportBufferSourceLike,
  type TransportGainNodeLike,
} from './transport';

class SampleBuffer implements TransportAudioBufferLike {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly duration: number;
  readonly channels: Float32Array[];

  constructor(channels: Float32Array[], sampleRate: number) {
    this.channels = channels;
    this.numberOfChannels = channels.length;
    this.length = channels[0]?.length ?? 0;
    this.sampleRate = sampleRate;
    this.duration = this.length / sampleRate;
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel]!;
  }
}

class TransposeSource implements TransportBufferSourceLike {
  buffer: TransportAudioBufferLike | null = null;
  onended: (() => void) | null = null;
  connect = vi.fn();
  disconnect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
}

class TransposeGain implements TransportGainNodeLike {
  gain = {
    value: 1,
    setValueAtTime: vi.fn((value: number) => {
      this.gain.value = value;
    }),
    linearRampToValueAtTime: vi.fn((value: number) => {
      this.gain.value = value;
    }),
    cancelScheduledValues: vi.fn(),
  };
  connect = vi.fn();
  disconnect = vi.fn();
}

class TransposeContext implements TransportAudioContextLike {
  currentTime = 0;
  destination = { kind: 'destination' };
  state = 'running';
  sources: TransposeSource[] = [];
  gains: TransposeGain[] = [];
  decoded: TransportAudioBufferLike = new SampleBuffer([new Float32Array(4800)], 48000);
  decodeAudioData = vi.fn(async (): Promise<TransportAudioBufferLike> => this.decoded);
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);

  createBufferSource(): TransportBufferSourceLike {
    const source = new TransposeSource();
    this.sources.push(source);
    return source;
  }

  createGain(): TransportGainNodeLike {
    const gain = new TransposeGain();
    this.gains.push(gain);
    return gain;
  }

  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): TransportAudioBufferLike {
    const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    return new SampleBuffer(channels, sampleRate);
  }
}

function makeBuffer(sampleRate = 48000, seconds = 0.2): SampleBuffer {
  const length = Math.round(sampleRate * seconds);
  const data = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    data[index] = 0.4 * Math.sin((2 * Math.PI * 440 * index) / sampleRate);
  }
  return new SampleBuffer([data], sampleRate);
}

async function setup() {
  const context = new TransposeContext();
  context.decoded = makeBuffer();
  const transport = new AudioTransport({ audioContext: context });
  await transport.load(new ArrayBuffer(8));
  return { context, transport };
}

describe('AudioTransport — transposition sans changement de tempo (#61)', () => {
  it('transpose le tampon, conserve durée et fréquence, puis revient à l’original', async () => {
    const { context, transport } = await setup();
    const original = transport.getDuration();
    expect(transport.isTransposeSupported()).toBe(true);

    const info = await transport.setTranspose(2);
    expect(info).toMatchObject({ semitones: 2, supported: true, addedLatencyMs: 0 });
    expect(Number.isFinite(info.processingMs)).toBe(true);
    expect(transport.getDuration()).toBeCloseTo(original, 8);
    expect(transport.getTransposeInfo().semitones).toBe(2);
    expect(context.decodeAudioData).toHaveBeenCalledTimes(1);

    const back = await transport.setTranspose(0);
    expect(back.semitones).toBe(0);
    expect(transport.getDuration()).toBeCloseTo(original, 8);
  });

  it('change de transposition pendant la lecture sans double source et à position constante', async () => {
    const { context, transport } = await setup();
    await transport.play();
    const first = context.sources[0]!;
    context.currentTime = 0.05;
    expect(transport.getPosition()).toBeCloseTo(0.05, 6);

    await transport.setTranspose(-3);
    const second = context.sources[1]!;
    expect(context.sources).toHaveLength(2);
    expect(first.stop).toHaveBeenCalled();
    expect(first.onended).toBeNull();
    expect(second.start).toHaveBeenCalledWith(0.05, 0.05);
    expect(first.stop.mock.invocationCallOrder[0]).toBeLessThan(
      second.start.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    expect(transport.getState()).toBe('playing');
    expect(transport.getPosition()).toBeCloseTo(0.05, 6);
    context.currentTime = 0.1;
    expect(transport.getPosition()).toBeCloseTo(0.1, 6);
    // Fondu d'entrée bref sur la nouvelle source (branche GainNode dédiée).
    expect(second.connect).toHaveBeenCalledWith(
      expect.objectContaining({ gain: expect.anything() }),
    );
    const fadeGain = context.gains.at(-1);
    expect(fadeGain?.gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, 0.05 + 0.012);

    transport.pause();
    expect(second.stop).toHaveBeenCalled();
    expect(fadeGain?.disconnect).toHaveBeenCalled();
  });

  it('refuse proprement un tampon sans échantillons et laisse la lecture jouable', async () => {
    const context = new TransposeContext();
    context.decoded = { duration: 10 };
    const transport = new AudioTransport({ audioContext: context });
    await transport.load(new ArrayBuffer(2));
    await transport.play();
    const source = context.sources[0]!;
    expect(transport.isTransposeSupported()).toBe(false);
    await expect(transport.setTranspose(2)).rejects.toMatchObject({
      code: 'TRANSPOSE_UNSUPPORTED',
      message: expect.stringContaining('session reste jouable'),
    });
    expect(transport.getState()).toBe('playing');
    expect(context.sources).toHaveLength(1);
    expect(source.stop).not.toHaveBeenCalled();
    expect(transport.getPosition()).toBe(0);
  });

  it('signale un échec de création de tampon sans interrompre la lecture', async () => {
    const { context, transport } = await setup();
    await transport.play();
    const source = context.sources[0]!;
    context.createBuffer = () => {
      throw new Error('mémoire insuffisante');
    };
    await expect(transport.setTranspose(3)).rejects.toMatchObject({
      code: 'TRANSPOSE_FAILED',
      message: expect.stringContaining('échoué'),
    });
    expect(transport.getState()).toBe('playing');
    expect(source.stop).not.toHaveBeenCalled();
    expect(context.sources).toHaveLength(1);
  });
});
