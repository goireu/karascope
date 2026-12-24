import {
  getAudioContextConstructor,
  isAudioContextSuspended,
  resumeAudioContext,
} from './audioContext';
import workletModuleUrl from './worklet/karascope-worklet.ts?worker&url';
import type { PitchDetectorOptions, RawPitchFrame } from './pitchDetector';
import type { PitchWorkletCoreOptions, PitchWorkletFrame } from './pitchWorkletCore';

export type AudioPipelineErrorCode =
  | 'WORKLET_UNSUPPORTED'
  | 'WORKLET_LOAD_FAILED'
  | 'AUDIO_CONTEXT_ERROR'
  | 'NODE_CREATE_FAILED'
  | 'WORKLET_RUNTIME_ERROR'
  | 'CANCELLED';

const PIPELINE_ERROR_MESSAGES: Record<AudioPipelineErrorCode, string> = {
  WORKLET_UNSUPPORTED:
    "La détection de hauteur en temps réel n'est pas prise en charge par ce navigateur (AudioWorklet indisponible). Utilisez un navigateur récent (Chrome, Edge, Firefox ou Safari) en HTTPS ou sur localhost.",
  WORKLET_LOAD_FAILED:
    "Le module d'analyse audio n'a pas pu être chargé. Rechargez la page ou vérifiez que les fichiers statiques de l'application sont accessibles.",
  AUDIO_CONTEXT_ERROR:
    "Le moteur audio du navigateur n'a pas pu démarrer. Rechargez la page, puis réessayez.",
  NODE_CREATE_FAILED:
    "Le processeur d'analyse audio n'a pas pu être créé. Rechargez la page, puis réessayez.",
  WORKLET_RUNTIME_ERROR:
    "Le détecteur de hauteur a rencontré une erreur en cours d'analyse. Arrêtez le micro puis redémarrez-le.",
  CANCELLED: 'Le démarrage du moteur audio a été annulé.',
};

/** Erreur du pipeline audio avec code stable et message français prêt à afficher. */
export class AudioPipelineError extends Error {
  readonly code: AudioPipelineErrorCode;

  constructor(code: AudioPipelineErrorCode, message?: string, options?: { cause?: unknown }) {
    super(message ?? PIPELINE_ERROR_MESSAGES[code], options);
    this.name = 'AudioPipelineError';
    this.code = code;
  }
}

export interface WorkletPortLike {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  start?: () => void;
  close?: () => void;
}

export interface AudioWorkletNodeLike {
  readonly port: WorkletPortLike;
  connect(destination: unknown, output?: number, input?: number): unknown;
  disconnect(): void;
}

export interface WorkletNodeOptionsLike {
  numberOfInputs: number;
  numberOfOutputs: number;
  outputChannelCount: number[];
  channelCount: number;
  channelCountMode: ChannelCountMode;
  channelInterpretation: ChannelInterpretation;
  processorOptions: PitchWorkletCoreOptions;
}

export interface AudioPipelineDependencies {
  audioContextFactory?: () => AudioContext;
  createWorkletNode?: (
    context: AudioContext,
    options: WorkletNodeOptionsLike,
  ) => AudioWorkletNodeLike;
  /** URL du module AudioWorklet ; les tests peuvent la remplacer. */
  moduleUrl?: string;
}

export type AudioPipelineStatus = 'idle' | 'starting' | 'running' | 'error';

export interface AudioPipelineFrame extends PitchWorkletFrame {
  pitch: RawPitchFrame;
}

export interface AudioPipelineStartOptions extends PitchWorkletCoreOptions {
  /** Contexte existant (par exemple celui de la capture micro) à ne pas fermer. */
  audioContext?: AudioContext;
}

export type AudioPipelineFrameListener = (frame: AudioPipelineFrame) => void;
export type AudioPipelineErrorListener = (error: AudioPipelineError) => void;

const PROCESSOR_NAME = 'karascope-pitch-processor';
export const DEFAULT_WORKLET_MODULE_URL = workletModuleUrl;

function isWorkletFrame(value: unknown): value is AudioPipelineFrame {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<AudioPipelineFrame>;
  if (candidate.type !== 'frame') return false;
  if (!(candidate.samples instanceof Float32Array)) return false;
  if (!Number.isFinite(candidate.timestamp) || !Number.isFinite(candidate.sampleRate)) return false;
  if (!Number.isInteger(candidate.sequence)) return false;
  const pitch = candidate.pitch;
  if (typeof pitch !== 'object' || pitch === null) return false;
  return (
    typeof pitch.hz === 'number' &&
    Number.isFinite(pitch.hz) &&
    typeof pitch.clarte === 'number' &&
    Number.isFinite(pitch.clarte) &&
    typeof pitch.rms === 'number' &&
    Number.isFinite(pitch.rms) &&
    typeof pitch.timestamp === 'number' &&
    Number.isFinite(pitch.timestamp)
  );
}

function defaultAudioContextFactory(): AudioContext {
  const Constructor = getAudioContextConstructor();
  if (!Constructor) throw new AudioPipelineError('AUDIO_CONTEXT_ERROR');
  return new Constructor();
}

function defaultCreateWorkletNode(
  context: AudioContext,
  options: WorkletNodeOptionsLike,
): AudioWorkletNodeLike {
  const Constructor = (
    globalThis as typeof globalThis & { AudioWorkletNode?: typeof AudioWorkletNode }
  ).AudioWorkletNode;
  if (!Constructor) throw new AudioPipelineError('WORKLET_UNSUPPORTED');
  return new Constructor(context, PROCESSOR_NAME, options) as unknown as AudioWorkletNodeLike;
}

/**
 * Pipeline micro → AudioWorkletNode → sortie muette (gain 0).
 * Le flux n'est jamais renvoyé audiblement dans les haut-parleurs : la sortie
 * du processeur reste silencieuse et un gain à zéro empêche tout larsen.
 */
export class AudioWorkletPipeline {
  private readonly dependencies: AudioPipelineDependencies;
  private status: AudioPipelineStatus = 'idle';
  private context: AudioContext | null = null;
  private ownsContext = false;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNodeLike | null = null;
  private muteGain: GainNode | null = null;
  private lastFrame: AudioPipelineFrame | null = null;
  private operationToken = 0;
  private readonly frameListeners = new Set<AudioPipelineFrameListener>();
  private readonly errorListeners = new Set<AudioPipelineErrorListener>();

  constructor(dependencies: AudioPipelineDependencies = {}) {
    this.dependencies = dependencies;
  }

  getStatus(): AudioPipelineStatus {
    return this.status;
  }

  getLastFrame(): AudioPipelineFrame | null {
    return this.lastFrame;
  }

  subscribe(listener: AudioPipelineFrameListener): () => void {
    this.frameListeners.add(listener);
    return () => {
      this.frameListeners.delete(listener);
    };
  }

  onError(listener: AudioPipelineErrorListener): () => void {
    this.errorListeners.add(listener);
    return () => {
      this.errorListeners.delete(listener);
    };
  }

  /**
   * Charge l'AudioWorklet, relie le flux micro au processeur et démarre
   * l'envoi des trames. En cas d'échec, toutes les ressources sont libérées.
   */
  async start(stream: MediaStream, options: AudioPipelineStartOptions = {}): Promise<void> {
    if (this.status === 'starting' || this.status === 'running') {
      await this.stop();
    }
    const token = ++this.operationToken;
    this.status = 'starting';

    let context: AudioContext | null = null;
    let ownsContext = false;
    let source: MediaStreamAudioSourceNode | null = null;
    let node: AudioWorkletNodeLike | null = null;
    let muteGain: GainNode | null = null;

    try {
      if (options.audioContext) {
        context = options.audioContext;
      } else {
        const factory = this.dependencies.audioContextFactory ?? defaultAudioContextFactory;
        try {
          context = factory();
        } catch (error) {
          if (error instanceof AudioPipelineError) throw error;
          throw new AudioPipelineError('AUDIO_CONTEXT_ERROR', undefined, { cause: error });
        }
        ownsContext = true;
      }

      if (isAudioContextSuspended(context.state)) {
        const resumed = await resumeAudioContext(context);
        if (!resumed) {
          throw new AudioPipelineError('AUDIO_CONTEXT_ERROR');
        }
      }
      const audioWorklet = context.audioWorklet;
      if (!audioWorklet || typeof audioWorklet.addModule !== 'function') {
        throw new AudioPipelineError('WORKLET_UNSUPPORTED');
      }
      const moduleUrl = this.dependencies.moduleUrl ?? DEFAULT_WORKLET_MODULE_URL;
      try {
        await audioWorklet.addModule(moduleUrl);
      } catch (error) {
        throw new AudioPipelineError('WORKLET_LOAD_FAILED', undefined, { cause: error });
      }
      if (token !== this.operationToken) {
        throw new AudioPipelineError('CANCELLED');
      }

      try {
        source = context.createMediaStreamSource(stream);
      } catch (error) {
        throw new AudioPipelineError('AUDIO_CONTEXT_ERROR', undefined, { cause: error });
      }

      try {
        muteGain = context.createGain();
        muteGain.gain.value = 0;
        if (typeof muteGain.gain.setValueAtTime === 'function') {
          muteGain.gain.setValueAtTime(0, context.currentTime ?? 0);
        }
      } catch (error) {
        throw new AudioPipelineError('AUDIO_CONTEXT_ERROR', undefined, { cause: error });
      }

      const processorOptions: PitchWorkletCoreOptions = {
        hopSize: options.hopSize,
        windowSize: options.windowSize,
        minHz: options.minHz,
        maxHz: options.maxHz,
        threshold: options.threshold,
        minClarity: options.minClarity,
        minRms: options.minRms,
        sampleRate: context.sampleRate,
      };
      const nodeOptions: WorkletNodeOptionsLike = {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
        processorOptions,
      };
      const factory = this.dependencies.createWorkletNode ?? defaultCreateWorkletNode;
      try {
        node = factory(context, nodeOptions);
      } catch (error) {
        if (error instanceof AudioPipelineError) {
          if (error.code === 'WORKLET_UNSUPPORTED') throw error;
          throw new AudioPipelineError('NODE_CREATE_FAILED', undefined, { cause: error });
        }
        throw new AudioPipelineError('NODE_CREATE_FAILED', undefined, { cause: error });
      }

      source.connect(node as unknown as AudioNode);
      node.connect(muteGain);
      muteGain.connect(context.destination);
      node.port.onmessage = (event) => this.handlePortMessage(event.data);
      if (typeof node.port.start === 'function') node.port.start();

      if (token !== this.operationToken) {
        throw new AudioPipelineError('CANCELLED');
      }

      this.context = context;
      this.ownsContext = ownsContext;
      this.source = source;
      this.node = node;
      this.muteGain = muteGain;
      this.lastFrame = null;
      this.status = 'running';
    } catch (error) {
      const pipelineError =
        error instanceof AudioPipelineError
          ? error
          : new AudioPipelineError('AUDIO_CONTEXT_ERROR', undefined, { cause: error });
      if (node) {
        try {
          if (node.port.onmessage) node.port.onmessage = null;
          node.disconnect();
        } catch {
          // Ressource déjà libérée.
        }
      }
      if (source) {
        try {
          source.disconnect();
        } catch {
          // Ressource déjà libérée.
        }
      }
      if (muteGain) {
        try {
          muteGain.disconnect();
        } catch {
          // Ressource déjà libérée.
        }
      }
      if (ownsContext && context) {
        try {
          await context.close();
        } catch {
          // Le contexte est peut-être déjà fermé.
        }
      }
      this.status = pipelineError.code === 'CANCELLED' ? 'idle' : 'error';
      throw pipelineError;
    }
  }

  private handlePortMessage(data: unknown): void {
    if (this.status !== 'running') return;
    if (typeof data === 'object' && data !== null && 'type' in data) {
      const type = (data as { type?: unknown }).type;
      if (type === 'error') {
        const error = new AudioPipelineError('WORKLET_RUNTIME_ERROR');
        for (const listener of this.errorListeners) listener(error);
        return;
      }
    }
    if (!isWorkletFrame(data)) return;
    if (this.lastFrame && data.timestamp < this.lastFrame.timestamp) return;
    this.lastFrame = data;
    for (const listener of this.frameListeners) {
      listener(data);
    }
  }

  /**
   * Arrête le pipeline, déconnecte le graphe, vide les tampons et libère
   * l'AudioContext s'il appartient au pipeline. Le contexte fourni par le micro
   * reste ouvert et doit être fermé par son propriétaire.
   */
  async stop(): Promise<void> {
    this.operationToken += 1;
    const node = this.node;
    const source = this.source;
    const muteGain = this.muteGain;
    const context = this.context;
    const ownsContext = this.ownsContext;

    this.node = null;
    this.source = null;
    this.muteGain = null;
    this.context = null;
    this.ownsContext = false;
    this.lastFrame = null;
    this.status = 'idle';

    if (node) {
      try {
        if (node.port.onmessage) {
          node.port.postMessage({ type: 'stop' });
          node.port.onmessage = null;
        }
      } catch {
        // Port déjà fermé.
      }
      try {
        node.disconnect();
      } catch {
        // Déjà déconnecté.
      }
    }
    if (source) {
      try {
        source.disconnect();
      } catch {
        // Déjà déconnecté.
      }
    }
    if (muteGain) {
      try {
        muteGain.disconnect();
      } catch {
        // Déjà déconnecté.
      }
    }
    if (ownsContext && context) {
      try {
        await context.close();
      } catch {
        // Contexte déjà fermé.
      }
    }
  }

  /** Arrête le pipeline et retire tous les abonnés. */
  async dispose(): Promise<void> {
    await this.stop();
    this.frameListeners.clear();
    this.errorListeners.clear();
  }
}

/** Convertit un message inconnu en erreur de pipeline française. */
export function toAudioPipelineError(error: unknown): AudioPipelineError {
  if (error instanceof AudioPipelineError) return error;
  return new AudioPipelineError('AUDIO_CONTEXT_ERROR', undefined, { cause: error });
}

/** Réexport pratique pour les tests et les appelants. */
export type { PitchDetectorOptions, PitchWorkletFrame };
