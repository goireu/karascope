/**
 * Transport audio fondé sur AudioBufferSourceNode.
 * Aucune source n'est mise en pause : chaque reprise ou recherche crée une
 * nouvelle source depuis l'offset courant et libère l'ancienne.
 */

import {
  getAudioContextConstructor,
  isAudioContextSuspended,
  resumeAudioContext,
} from './audioContext';
import {
  TRANSPOSE_MAX_BUFFER_BYTES,
  clampTransposeSemitones,
  estimateTransposeWorkBytes,
  isTransposableBuffer,
  pitchShiftChannels,
} from './pitchShift';

export type TransportState =
  'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'ended' | 'error';

export type TransportErrorCode =
  | 'INVALID_STATE'
  | 'INVALID_POSITION'
  | 'DECODE_FAILED'
  | 'AUDIO_CONTEXT_ERROR'
  | 'CANCELLED'
  | 'TRANSPOSE_UNSUPPORTED'
  | 'TRANSPOSE_FAILED';

const TRANSPORT_ERROR_MESSAGES: Record<TransportErrorCode, string> = {
  INVALID_STATE: "Cette action n'est pas possible dans l'état actuel du lecteur audio.",
  INVALID_POSITION: 'La position de lecture demandée est invalide.',
  DECODE_FAILED: "Le fichier audio n'a pas pu être décodé. Vérifiez son format puis réessayez.",
  AUDIO_CONTEXT_ERROR:
    "Le moteur audio du navigateur n'a pas pu démarrer la lecture. Rechargez la page, puis réessayez.",
  CANCELLED: "Le chargement de l'audio a été annulé.",
  TRANSPOSE_UNSUPPORTED:
    "La transposition audio n'est pas prise en charge par ce navigateur ou ce fichier. La session reste jouable à la tonalité d'origine.",
  TRANSPOSE_FAILED:
    'La transposition audio a échoué. La session reste jouable à la tonalité précédente.',
};

/** Erreur du transport audio avec code stable et message français. */
export class TransportError extends Error {
  readonly code: TransportErrorCode;

  constructor(code: TransportErrorCode, message?: string, options?: { cause?: unknown }) {
    super(message ?? TRANSPORT_ERROR_MESSAGES[code], options);
    this.name = 'TransportError';
    this.code = code;
  }
}

export interface TransportAudioBufferLike {
  readonly duration: number;
  readonly sampleRate?: number;
  readonly length?: number;
  readonly numberOfChannels?: number;
  getChannelData?(channel: number): Float32Array;
}

export interface TransportBufferSourceLike {
  buffer: TransportAudioBufferLike | null;
  onended: (() => void) | null;
  connect(destination: unknown): unknown;
  disconnect(): void;
  start(when?: number, offset?: number): void;
  stop(when?: number): void;
}

export interface TransportGainNodeLike {
  readonly gain: {
    value: number;
    setValueAtTime?(value: number, startTime: number): void;
    linearRampToValueAtTime?(value: number, endTime: number): void;
    cancelScheduledValues?(startTime: number): void;
  };
  connect(destination: unknown): unknown;
  disconnect(): void;
}

export interface TransportAudioContextLike {
  readonly currentTime: number;
  readonly destination?: unknown;
  readonly state?: string;
  createBufferSource(): TransportBufferSourceLike;
  createGain?(): TransportGainNodeLike;
  createBuffer?(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): TransportAudioBufferLike;
  decodeAudioData(data: ArrayBuffer): Promise<TransportAudioBufferLike>;
  resume?(): Promise<void>;
  close?(): Promise<void>;
}

export interface TransportSnapshot {
  state: TransportState;
  position: number;
  duration: number;
  error: TransportError | null;
}

export interface TransportTransposeInfo {
  semitones: number;
  supported: boolean;
  processingMs: number;
  addedLatencyMs: number;
}

export type TransportEvent =
  | { type: 'statechange'; snapshot: TransportSnapshot }
  | { type: 'ended'; snapshot: TransportSnapshot };

export type TransportListener = (event: TransportEvent) => void;

export interface AudioTransportOptions {
  /** Contexte audio réel ou simulé ; par défaut un `AudioContext` navigateur. */
  audioContext?: TransportAudioContextLike;
  /** Fabrique de contexte, prioritaire sur `audioContext` si fournie. */
  audioContextFactory?: () => TransportAudioContextLike;
}

function defaultAudioContextFactory(): TransportAudioContextLike {
  const Constructor = getAudioContextConstructor();
  if (!Constructor) {
    throw new TransportError('AUDIO_CONTEXT_ERROR');
  }
  return new Constructor() as unknown as TransportAudioContextLike;
}

function finiteFadeMs(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(120, value)
    : 0;
}

function clampPosition(value: number, duration: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(0, value), Math.max(0, duration));
}

/**
 * Machine à états de lecture audio.
 * États : idle → loading → ready → playing ⇄ paused → ended, avec erreur et arrêt.
 */
export class AudioTransport {
  private context: TransportAudioContextLike | null;
  private readonly ownsContext: boolean;
  private state: TransportState = 'idle';
  private buffer: TransportAudioBufferLike | null = null;
  private lastError: TransportError | null = null;
  private source: TransportBufferSourceLike | null = null;
  private sourceFadeGain: TransportGainNodeLike | null = null;
  private gainNode: TransportGainNodeLike | null = null;
  private originalBuffer: TransportAudioBufferLike | null = null;
  private transposeSemitones = 0;
  private transposeCache = new Map<number, TransportAudioBufferLike>();
  private transposeProcessingMs = 0;
  private volume = 0.8;
  private offsetSeconds = 0;
  private startedAtContextTime = 0;
  private sourceGeneration = 0;
  private loadToken = 0;
  private readonly listeners = new Set<TransportListener>();

  constructor(options: AudioTransportOptions = {}) {
    if (options.audioContextFactory) {
      this.context = options.audioContextFactory();
      this.ownsContext = true;
    } else if (options.audioContext) {
      this.context = options.audioContext;
      this.ownsContext = false;
    } else {
      this.context = defaultAudioContextFactory();
      this.ownsContext = true;
    }
  }

  getState(): TransportState {
    return this.state;
  }

  getDuration(): number {
    return this.buffer?.duration ?? 0;
  }

  /** Indique si le tampon décodé expose des échantillons transposables. */
  isTransposeSupported(): boolean {
    return isTransposableBuffer(this.originalBuffer ?? this.buffer);
  }

  getTransposeInfo(): TransportTransposeInfo {
    return {
      semitones: this.transposeSemitones,
      supported: this.isTransposeSupported(),
      processingMs: this.transposeProcessingMs,
      addedLatencyMs: 0,
    };
  }

  private createShiftedBuffer(
    semitones: number,
    original: TransportAudioBufferLike,
  ): TransportAudioBufferLike {
    if (!isTransposableBuffer(original)) {
      throw new TransportError('TRANSPOSE_UNSUPPORTED');
    }
    const sampleRate = original.sampleRate!;
    const channelCount = original.numberOfChannels!;
    const length = original.length!;
    if (estimateTransposeWorkBytes(length, channelCount) > TRANSPOSE_MAX_BUFFER_BYTES) {
      throw new TransportError(
        'TRANSPOSE_FAILED',
        'La transposition audio est désactivée : ce fichier est trop long pour être traité localement sans saturer la mémoire. La session reste jouable à la tonalité d’origine.',
      );
    }
    if (
      typeof this.context?.createBuffer !== 'function' &&
      typeof (globalThis as { AudioBuffer?: unknown }).AudioBuffer !== 'function'
    ) {
      throw new TransportError('TRANSPOSE_UNSUPPORTED');
    }
    try {
      const channels: Float32Array[] = [];
      for (let channel = 0; channel < channelCount; channel += 1) {
        const data = original.getChannelData!(channel);
        if (!(data instanceof Float32Array)) {
          throw new TransportError('TRANSPOSE_UNSUPPORTED');
        }
        channels.push(data);
      }
      const shifted = pitchShiftChannels(channels, sampleRate, semitones);
      let nextBuffer: TransportAudioBufferLike;
      if (typeof this.context?.createBuffer === 'function') {
        nextBuffer = this.context.createBuffer(
          shifted.channels.length,
          shifted.length,
          shifted.sampleRate,
        );
      } else {
        const Constructor = (
          globalThis as { AudioBuffer: new (options: AudioBufferOptions) => AudioBuffer }
        ).AudioBuffer;
        nextBuffer = new Constructor({
          numberOfChannels: shifted.channels.length,
          length: shifted.length,
          sampleRate: shifted.sampleRate,
        }) as unknown as TransportAudioBufferLike;
      }
      if (typeof nextBuffer.getChannelData !== 'function') {
        throw new TransportError('TRANSPOSE_FAILED');
      }
      for (let channel = 0; channel < shifted.channels.length; channel += 1) {
        const target = nextBuffer.getChannelData(channel);
        if (!target || target.length < shifted.length) {
          throw new TransportError('TRANSPOSE_FAILED');
        }
        target.set(shifted.channels[channel]!.subarray(0, shifted.length));
      }
      return nextBuffer;
    } catch (error) {
      if (error instanceof TransportError) throw error;
      throw new TransportError('TRANSPOSE_FAILED', undefined, { cause: error });
    }
  }

  /**
   * Transpose l'audio de ±6 demi-tons sans changer le tempo ni la durée (#61).
   * Le calcul est hors ligne ; si la lecture est en cours, l'ancienne source est
   * arrêtée avant de démarrer la nouvelle à la même position (aucune lecture double).
   */
  async setTranspose(semitones: number): Promise<TransportTransposeInfo> {
    if (this.state === 'loading' || this.state === 'idle') {
      throw new TransportError('INVALID_STATE');
    }
    const shift = clampTransposeSemitones(semitones);
    const original = this.originalBuffer ?? this.buffer;
    if (!original) throw new TransportError('INVALID_STATE');

    if (shift !== this.transposeSemitones || !this.buffer) {
      const wasPlaying = this.state === 'playing';
      const position = this.getPosition();
      let nextBuffer: TransportAudioBufferLike;
      let processingMs = 0;
      if (shift === 0) {
        nextBuffer = original;
      } else {
        const cached = this.transposeCache.get(shift);
        if (cached) {
          nextBuffer = cached;
          processingMs = this.transposeProcessingMs;
        } else {
          const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
          nextBuffer = this.createShiftedBuffer(shift, original);
          const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
          processingMs = Math.max(0, endedAt - startedAt);
          this.transposeCache.set(shift, nextBuffer);
        }
      }
      if (wasPlaying) {
        this.releaseSource();
      }
      this.transposeSemitones = shift;
      this.buffer = nextBuffer;
      this.transposeProcessingMs = processingMs;
      if (wasPlaying) {
        const duration = this.getDuration();
        if (position >= duration) {
          this.offsetSeconds = duration;
          this.state = 'ended';
          this.emit('statechange');
        } else {
          const source = this.createAndStartSource(position, 12);
          this.source = source;
          this.offsetSeconds = position;
          this.startedAtContextTime = this.context?.currentTime ?? 0;
          this.state = 'playing';
          this.emit('statechange');
        }
      } else {
        this.emit('statechange');
      }
    }
    return this.getTransposeInfo();
  }

  /**
   * Débloque le contexte audio sur un geste utilisateur (Safari desktop/iOS).
   * Peut être appelé avant la lecture, sans changer l'état du transport.
   */
  async unlock(): Promise<boolean> {
    if (!this.context) return false;
    return resumeAudioContext(this.context);
  }

  /** Volume de la musique dans [0, 1] ; s'applique immédiatement si un GainNode existe. */
  getVolume(): number {
    return this.volume;
  }

  setVolume(value: number): void {
    if (typeof value !== 'number' || !Number.isFinite(value)) return;
    this.volume = Math.min(1, Math.max(0, value));
    if (!this.gainNode) return;
    try {
      this.gainNode.gain.value = this.volume;
      if (
        typeof this.gainNode.gain.setValueAtTime === 'function' &&
        this.context &&
        Number.isFinite(this.context.currentTime)
      ) {
        this.gainNode.gain.setValueAtTime(this.volume, this.context.currentTime);
      }
    } catch {
      // Certains contextes simulés n'exposent pas de paramètre audio modifiable.
    }
  }

  private ensureGainNode(): TransportGainNodeLike | null {
    if (this.gainNode) return this.gainNode;
    if (!this.context || typeof this.context.createGain !== 'function') return null;
    let gain: TransportGainNodeLike | null = null;
    try {
      gain = this.context.createGain();
      gain.gain.value = this.volume;
      if (this.context.destination !== undefined) {
        gain.connect(this.context.destination);
      }
    } catch {
      try {
        gain?.disconnect();
      } catch {
        // Aucune connexion à libérer.
      }
      return null;
    }
    this.gainNode = gain;
    return gain;
  }

  /** Position courante en secondes, calculée depuis `AudioContext.currentTime`. */
  getPosition(): number {
    const duration = this.getDuration();
    if (this.state === 'playing' && this.context) {
      const elapsed = Math.max(0, this.context.currentTime - this.startedAtContextTime);
      return Math.min(duration, Math.max(0, this.offsetSeconds + elapsed));
    }
    if (this.state === 'ended') return duration;
    if (this.state === 'ready' || this.state === 'paused') {
      return clampPosition(this.offsetSeconds, duration);
    }
    return 0;
  }

  getSnapshot(): TransportSnapshot {
    return {
      state: this.state,
      position: this.getPosition(),
      duration: this.getDuration(),
      error: this.lastError,
    };
  }

  subscribe(listener: TransportListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(type: TransportEvent['type']): void {
    const snapshot = this.getSnapshot();
    const event: TransportEvent =
      type === 'ended' ? { type: 'ended', snapshot } : { type: 'statechange', snapshot };
    for (const listener of [...this.listeners]) listener(event);
  }

  private setError(error: TransportError): void {
    this.lastError = error;
    this.state = 'error';
    this.emit('statechange');
  }

  /**
   * Décode un fichier audio et le prépare pour la lecture.
   * L'état passe par `loading` puis `ready` ; en cas d'échec, `error`.
   */
  async load(data: ArrayBuffer): Promise<void> {
    if (!this.context) {
      const error = new TransportError('AUDIO_CONTEXT_ERROR');
      this.setError(error);
      throw error;
    }
    this.releaseSource();
    this.buffer = null;
    this.offsetSeconds = 0;
    this.lastError = null;
    this.state = 'loading';
    const token = ++this.loadToken;
    this.emit('statechange');

    try {
      const decoded = await this.context.decodeAudioData(data);
      if (token !== this.loadToken) {
        throw new TransportError('CANCELLED');
      }
      const duration = decoded?.duration;
      if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
        throw new TransportError('DECODE_FAILED');
      }
      this.buffer = decoded;
      this.originalBuffer = decoded;
      this.transposeCache.clear();
      this.transposeSemitones = 0;
      this.transposeProcessingMs = 0;
      this.offsetSeconds = 0;
      this.state = 'ready';
      this.emit('statechange');
    } catch (error) {
      if (token !== this.loadToken) {
        throw error instanceof TransportError && error.code === 'CANCELLED'
          ? error
          : new TransportError('CANCELLED');
      }
      const transportError =
        error instanceof TransportError && error.code === 'DECODE_FAILED'
          ? error
          : new TransportError('DECODE_FAILED', undefined, { cause: error });
      this.setError(transportError);
      throw transportError;
    }
  }

  /** Précharge un tampon audio déjà décodé ou à décoder (alias explicite de `load`). */
  async preload(data: ArrayBuffer): Promise<void> {
    await this.load(data);
  }

  /** Démarre ou reprend la lecture depuis un offset optionnel, en secondes. */
  async play(offset?: number, options?: { fadeMs?: number }): Promise<void> {
    if (this.state === 'playing' || this.state === 'loading') {
      throw new TransportError(
        'INVALID_STATE',
        this.state === 'playing'
          ? 'La lecture est déjà en cours.'
          : 'Le chargement est en cours : attendez la fin du décodage.',
      );
    }
    if (this.state !== 'ready' && this.state !== 'paused' && this.state !== 'ended') {
      throw new TransportError(
        'INVALID_STATE',
        "Aucun audio n'est prêt à être lu. Chargez d'abord un fichier audio.",
      );
    }
    if (!this.context || !this.buffer) {
      throw new TransportError('INVALID_STATE');
    }
    if (offset !== undefined && (typeof offset !== 'number' || !Number.isFinite(offset))) {
      throw new TransportError('INVALID_POSITION');
    }

    const duration = this.getDuration();
    let startOffset: number;
    if (offset !== undefined) {
      startOffset = clampPosition(offset, duration);
    } else if (this.state === 'ended') {
      startOffset = 0;
    } else {
      startOffset = clampPosition(this.offsetSeconds, duration);
    }

    if (isAudioContextSuspended(this.context.state)) {
      const resumed = await resumeAudioContext(this.context);
      if (!resumed) {
        const contextError = new TransportError('AUDIO_CONTEXT_ERROR');
        this.setError(contextError);
        throw contextError;
      }
    }

    if (startOffset >= duration) {
      this.offsetSeconds = duration;
      this.releaseSource();
      this.state = 'ended';
      this.emit('statechange');
      this.emit('ended');
      return;
    }

    this.releaseSource();
    const fadeMs = options?.fadeMs;
    const source = this.createAndStartSource(startOffset, fadeMs);
    this.source = source;
    this.offsetSeconds = startOffset;
    this.state = 'playing';
    this.emit('statechange');
  }

  private createAndStartSource(offsetSeconds: number, fadeMs = 0): TransportBufferSourceLike {
    if (!this.context || !this.buffer) {
      throw new TransportError('INVALID_STATE');
    }
    let source: TransportBufferSourceLike;
    try {
      source = this.context.createBufferSource();
    } catch (error) {
      throw new TransportError('AUDIO_CONTEXT_ERROR', undefined, { cause: error });
    }
    source.buffer = this.buffer;
    const generation = ++this.sourceGeneration;
    source.onended = () => this.handleSourceEnded(source, generation);
    const gain = this.ensureGainNode();
    const destination = gain ?? this.context.destination;
    let fadeGain: TransportGainNodeLike | null = null;
    const fadeSeconds = finiteFadeMs(fadeMs);
    if (
      fadeSeconds > 0 &&
      typeof this.context.createGain === 'function' &&
      destination !== undefined
    ) {
      try {
        fadeGain = this.context.createGain();
        fadeGain.gain.value = 0;
        if (typeof fadeGain.gain.setValueAtTime === 'function') {
          const now = this.context.currentTime;
          fadeGain.gain.setValueAtTime(0, now);
          if (typeof fadeGain.gain.linearRampToValueAtTime === 'function') {
            fadeGain.gain.linearRampToValueAtTime(1, now + fadeSeconds / 1000);
          } else {
            fadeGain.gain.value = 1;
          }
        } else {
          fadeGain.gain.value = 1;
        }
        fadeGain.connect(destination);
        this.sourceFadeGain = fadeGain;
      } catch {
        fadeGain = null;
        this.sourceFadeGain = null;
      }
    }
    const effectiveDestination = fadeGain ?? destination;
    if (effectiveDestination !== undefined) {
      try {
        source.connect(effectiveDestination);
      } catch {
        // Une sortie optionnelle absente en test ne bloque pas la lecture.
      }
    }
    const startedAt = this.context.currentTime;
    try {
      source.start(startedAt, offsetSeconds);
    } catch (error) {
      source.onended = null;
      try {
        source.disconnect();
      } catch {
        // Déjà déconnectée.
      }
      throw new TransportError('AUDIO_CONTEXT_ERROR', undefined, { cause: error });
    }
    this.startedAtContextTime = startedAt;
    return source;
  }

  /** Met en pause sans dériver : la reprise repart exactement de la position calculée. */
  pause(): void {
    if (this.state !== 'playing') {
      throw new TransportError('INVALID_STATE', "La lecture n'est pas en cours.");
    }
    const position = this.getPosition();
    this.releaseSource();
    this.offsetSeconds = position;
    this.state = 'paused';
    this.emit('statechange');
  }

  /**
   * Se déplace dans l'audio. En lecture, l'ancienne source est arrêtée avant
   * de démarrer la nouvelle : aucun chevauchement audible.
   */
  seek(seconds: number, options?: { fadeMs?: number }): void {
    if (
      this.state !== 'ready' &&
      this.state !== 'paused' &&
      this.state !== 'playing' &&
      this.state !== 'ended'
    ) {
      throw new TransportError(
        'INVALID_STATE',
        "Impossible de se déplacer : aucun audio n'est chargé ou prêt.",
      );
    }
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
      throw new TransportError('INVALID_POSITION');
    }
    const target = clampPosition(seconds, this.getDuration());
    const wasPlaying = this.state === 'playing';

    if (wasPlaying) {
      const fadeMs = options?.fadeMs;
      this.releaseSource(fadeMs);
      // Un offset exactement à la fin termine proprement la lecture.
      if (target >= this.getDuration()) {
        this.offsetSeconds = this.getDuration();
        this.state = 'ended';
        this.emit('statechange');
        return;
      }
      const source = this.createAndStartSource(target, fadeMs);
      this.source = source;
      this.offsetSeconds = target;
      this.state = 'playing';
      this.emit('statechange');
      return;
    }

    this.offsetSeconds = target;
    if (this.state === 'ended' && target < this.getDuration()) {
      this.state = 'paused';
    } else if (this.state === 'ended' && target >= this.getDuration()) {
      this.state = 'ended';
    }
    this.emit('statechange');
  }

  /**
   * Arrête la lecture et libère la source. Un audio chargé redevient prêt à
   * être lu depuis le début ; un chargement en cours est annulé.
   */
  stop(): void {
    this.loadToken += 1;
    this.releaseSource();
    this.offsetSeconds = 0;
    this.lastError = null;
    if (this.buffer) {
      this.state = 'ready';
      this.emit('statechange');
    } else if (this.state !== 'idle') {
      this.state = 'idle';
      this.emit('statechange');
    }
  }

  /** Décharge l'audio et remet le transport à l'état initial. */
  unload(): void {
    this.loadToken += 1;
    this.releaseSource();
    this.buffer = null;
    this.originalBuffer = null;
    this.transposeCache.clear();
    this.transposeSemitones = 0;
    this.transposeProcessingMs = 0;
    this.offsetSeconds = 0;
    this.lastError = null;
    const changed = this.state !== 'idle' || this.getDuration() !== 0;
    this.state = 'idle';
    if (changed) this.emit('statechange');
  }

  /** Retire tous les abonnés et libère les ressources, y compris le contexte possédé. */
  async dispose(): Promise<void> {
    this.unload();
    this.listeners.clear();
    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // Déjà déconnecté.
      }
      this.gainNode = null;
    }
    const context = this.context;
    this.context = null;
    if (this.ownsContext && context?.close) {
      try {
        await context.close();
      } catch {
        // Contexte déjà fermé.
      }
    }
  }

  private releaseSource(fadeMs = 0): void {
    const source = this.source;
    this.source = null;
    this.sourceGeneration += 1;
    const fadeGain = this.sourceFadeGain;
    this.sourceFadeGain = null;
    const fadeSeconds = finiteFadeMs(fadeMs);
    if (source) {
      source.onended = null;
      if (
        fadeSeconds > 0 &&
        fadeGain &&
        this.context &&
        typeof fadeGain.gain.linearRampToValueAtTime === 'function'
      ) {
        try {
          const now = this.context.currentTime;
          const current = Number.isFinite(fadeGain.gain.value) ? fadeGain.gain.value : 1;
          if (typeof fadeGain.gain.cancelScheduledValues === 'function') {
            fadeGain.gain.cancelScheduledValues(now);
          }
          if (typeof fadeGain.gain.setValueAtTime === 'function') {
            fadeGain.gain.setValueAtTime(current, now);
          }
          fadeGain.gain.linearRampToValueAtTime(0, now + fadeSeconds / 1000);
          source.stop(now + fadeSeconds / 1000 + 0.005);
          source.onended = () => {
            try {
              source.disconnect();
            } catch {
              // Déjà déconnectée.
            }
            try {
              fadeGain.disconnect();
            } catch {
              // Déjà déconnectée.
            }
          };
          return;
        } catch {
          // Repli sur une libération immédiate.
          source.onended = null;
        }
      }
      try {
        source.stop();
      } catch {
        // La source est peut-être déjà arrêtée ou terminée.
      }
      try {
        source.disconnect();
      } catch {
        // Déjà déconnectée.
      }
    }
    if (fadeGain) {
      try {
        fadeGain.disconnect();
      } catch {
        // Déjà déconnectée.
      }
    }
  }

  private handleSourceEnded(source: TransportBufferSourceLike, generation: number): void {
    if (
      this.state !== 'playing' ||
      this.source !== source ||
      generation !== this.sourceGeneration
    ) {
      return;
    }
    this.source = null;
    this.sourceGeneration += 1;
    source.onended = null;
    try {
      source.disconnect();
    } catch {
      // Déjà déconnectée.
    }
    if (this.sourceFadeGain) {
      try {
        this.sourceFadeGain.disconnect();
      } catch {
        // Déjà déconnectée.
      }
      this.sourceFadeGain = null;
    }
    this.offsetSeconds = this.getDuration();
    this.state = 'ended';
    this.emit('statechange');
    this.emit('ended');
  }
}
