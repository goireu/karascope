import { PitchWorkletCore, type PitchWorkletCoreOptions } from '../pitchWorkletCore';

interface WorkletPort {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

interface WorkletProcessorOptions {
  processorOptions?: PitchWorkletCoreOptions;
}

declare const sampleRate: number;

declare abstract class AudioWorkletProcessor {
  readonly port: WorkletPort;
  abstract process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}

declare function registerProcessor(
  name: string,
  processorCtor: new (options?: WorkletProcessorOptions) => AudioWorkletProcessor,
): void;

export const PITCH_PROCESSOR_NAME = 'karascope-pitch-processor';

function mixToMono(channels: Float32Array[]): Float32Array | null {
  const first = channels[0];
  if (!first || first.length === 0) return null;
  if (channels.length === 1) return first;
  const mono = new Float32Array(first.length);
  for (const channel of channels) {
    const length = Math.min(first.length, channel.length);
    for (let index = 0; index < length; index += 1) {
      mono[index] = (mono[index] ?? 0) + (channel[index] ?? 0) / channels.length;
    }
  }
  return mono;
}

class KarascopePitchProcessor extends AudioWorkletProcessor {
  private readonly core: PitchWorkletCore;
  private active = true;

  constructor(options?: WorkletProcessorOptions) {
    super();
    const processorOptions = options?.processorOptions ?? {};
    this.core = new PitchWorkletCore({
      ...processorOptions,
      sampleRate: typeof sampleRate === 'number' ? sampleRate : processorOptions.sampleRate,
    });
    this.port.onmessage = (event) => {
      const data = event.data as { type?: string } | null;
      if (data?.type === 'stop' || data?.type === 'reset') {
        this.core.reset();
        if (data.type === 'stop') {
          this.active = false;
          this.port.postMessage({ type: 'stopped' });
        }
      }
    };
  }

  process(inputs: Float32Array[][]): boolean {
    if (!this.active) return false;
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const mono = mixToMono(input);
    if (!mono) return true;
    try {
      const frames = this.core.push(mono);
      for (const frame of frames) {
        const transferable = frame.samples.buffer as ArrayBuffer;
        this.port.postMessage(frame, [transferable]);
      }
    } catch (error) {
      this.port.postMessage({
        type: 'error',
        message:
          error instanceof Error ? error.message : 'Erreur inconnue du détecteur de hauteur.',
      });
    }
    return true;
  }
}

registerProcessor(PITCH_PROCESSOR_NAME, KarascopePitchProcessor);
