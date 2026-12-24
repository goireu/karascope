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

export type TransportState =
  'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'ended' | 'error';

export type TransportErrorCode =
  'INVALID_STATE' | 'INVALID_POSITION' | 'DECODE_FAILED' | 'AUDIO_CONTEXT_ERROR' | 'CANCELLED';

const TRANSPORT_ERROR_MESSAGES: Record<TransportErrorCode, string> = {
  INVALID_STATE: "Cette action n'est pas possible dans l'état actuel du lecteur audio.",
  INVALID_POSITION: 'La position de lecture demandée est invalide.',
  DECODE_FAILED: "Le fichier audio n'a pas pu être décodé. Vérifiez son format puis réessayez.",
  AUDIO_CONTEXT_ERROR:
    "Le moteur audio du navigateur n'a pas pu démarrer la lecture. Rechargez la page, puis réessayez.",
  CANCELLED: "Le chargement de l'audio a été annulé.",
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
  private gainNode: TransportGainNodeLike | null = null;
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
  async play(offset?: number): Promise<void> {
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
    const source = this.createAndStartSource(startOffset);
    this.source = source;
    this.offsetSeconds = startOffset;
    this.state = 'playing';
    this.emit('statechange');
  }

  private createAndStartSource(offsetSeconds: number): TransportBufferSourceLike {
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
    if (destination !== undefined) {
      try {
        source.connect(destination);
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
  seek(seconds: number): void {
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
      this.releaseSource();
      // Un offset exactement à la fin termine proprement la lecture.
      if (target >= this.getDuration()) {
        this.offsetSeconds = this.getDuration();
        this.state = 'ended';
        this.emit('statechange');
        return;
      }
      const source = this.createAndStartSource(target);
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

  private releaseSource(): void {
    const source = this.source;
    this.source = null;
    this.sourceGeneration += 1;
    if (!source) return;
    source.onended = null;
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
    this.offsetSeconds = this.getDuration();
    this.state = 'ended';
    this.emit('statechange');
    this.emit('ended');
  }
}
