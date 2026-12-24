/**
 * Capture micro : permissions, choix du périphérique, niveau d'entrée et libération
 * des ressources. Aucun accès au micro n'est demandé avant un appel explicite à `start()`.
 */

import {
  getAudioContextConstructor,
  isAudioContextSuspended,
  resumeAudioContext,
} from './audioContext';

export type MicrophoneErrorCode =
  | 'INSECURE_CONTEXT'
  | 'UNSUPPORTED'
  | 'PERMISSION_DENIED'
  | 'NO_DEVICE'
  | 'DEVICE_BUSY'
  | 'CONSTRAINTS_UNSATISFIED'
  | 'DEVICE_DISCONNECTED'
  | 'AUDIO_CONTEXT_ERROR'
  | 'AUDIO_INTERRUPTED'
  | 'UNKNOWN';

const ERROR_MESSAGES: Record<MicrophoneErrorCode, string> = {
  INSECURE_CONTEXT:
    "L'accès au micro nécessite une page sécurisée (HTTPS ou localhost). Ouvrez Karascope en HTTPS puis réessayez.",
  UNSUPPORTED:
    "La capture micro n'est pas prise en charge par ce navigateur. Utilisez un navigateur récent ou vérifiez les réglages de confidentialité.",
  PERMISSION_DENIED:
    "L'accès au micro a été refusé. Autorisez le micro dans les réglages du navigateur, puis réessayez.",
  NO_DEVICE: "Aucun micro n'a été trouvé sur cet appareil. Branchez un micro, puis réessayez.",
  DEVICE_BUSY:
    'Le micro est indisponible : il est peut-être utilisé par une autre application. Fermez cette application, puis réessayez.',
  CONSTRAINTS_UNSATISFIED:
    "Le micro sélectionné n'est pas disponible. Choisissez un autre périphérique, puis réessayez.",
  DEVICE_DISCONNECTED:
    'Le micro a été débranché pendant la capture. Rebranchez-le, puis redémarrez le micro.',
  AUDIO_CONTEXT_ERROR:
    "Le moteur audio du navigateur n'a pas pu démarrer. Rechargez la page, puis réessayez.",
  AUDIO_INTERRUPTED:
    "L'audio a été interrompu par le système. Touchez l'écran pour reprendre ou relancez le micro.",
  UNKNOWN: 'Impossible de démarrer le micro pour une raison inconnue. Réessayez.',
};

/** Erreur de capture micro avec un code stable et un message français prêt à afficher. */
export class MicrophoneError extends Error {
  readonly code: MicrophoneErrorCode;

  constructor(code: MicrophoneErrorCode, message?: string, options?: { cause?: unknown }) {
    super(message ?? ERROR_MESSAGES[code], options);
    this.name = 'MicrophoneError';
    this.code = code;
  }
}

export type MicrophoneStatus = 'idle' | 'requesting' | 'active' | 'error';
export type MicrophonePermissionState = 'granted' | 'denied' | 'prompt' | 'unknown';

export interface AudioInputDevice {
  deviceId: string;
  label: string;
  isDefault: boolean;
}

export interface MicrophoneSnapshot {
  status: MicrophoneStatus;
  error: MicrophoneError | null;
  deviceId: string | null;
  level: number;
  permission: MicrophonePermissionState;
  devices: AudioInputDevice[];
}

export type MicrophoneListener = (snapshot: MicrophoneSnapshot) => void;

/** Contraintes imposées à `getUserMedia` pour ne pas altérer la voix. */
export const MICROPHONE_AUDIO_CONSTRAINTS = Object.freeze({
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
});

export interface PermissionStatusLike {
  readonly state?: string;
  addEventListener?(type: 'change', listener: () => void): void;
  removeEventListener?(type: 'change', listener: () => void): void;
}

export interface MicrophoneDependencies {
  mediaDevices?: Pick<MediaDevices, 'getUserMedia' | 'enumerateDevices'> &
    Partial<Pick<MediaDevices, 'addEventListener' | 'removeEventListener'>>;
  audioContextFactory?: () => AudioContext;
  isSecureContext?: boolean;
  permissions?: {
    query(descriptor: { name: PermissionName }): Promise<PermissionStatusLike>;
  };
}

/** Calcule la valeur RMS d'un échantillon (0 si aucune valeur exploitable). */
export function computeRms(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sumSquares = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index];
    const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    sumSquares += safe * safe;
  }
  return Math.sqrt(sumSquares / samples.length);
}

/**
 * Convertit un RMS en niveau normalisé dans [0, 1].
 * Un sinus pleine échelle (RMS ≈ 0,707) donne un niveau de 1.
 */
export function normalizeRmsLevel(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0) return 0;
  return Math.min(1, Math.max(0, rms * Math.SQRT2));
}

/** Niveau normalisé [0, 1] directement à partir d'échantillons temporels. */
export function computeRmsLevel(samples: ArrayLike<number>): number {
  return normalizeRmsLevel(computeRms(samples));
}

function defaultIsSecureContext(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.isSecureContext === 'boolean') return window.isSecureContext;
  const { protocol, hostname } = window.location;
  return (
    protocol === 'https:' ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]'
  );
}

function defaultAudioContextFactory(): AudioContext {
  const Constructor = getAudioContextConstructor();
  if (!Constructor) {
    throw new MicrophoneError('UNSUPPORTED');
  }
  return new Constructor();
}

function defaultMediaDevices(): MicrophoneDependencies['mediaDevices'] {
  if (typeof navigator === 'undefined') return undefined;
  return navigator.mediaDevices;
}

function errorName(error: unknown): string {
  if (error instanceof Error) return error.name;
  if (typeof error === 'object' && error !== null && 'name' in error) {
    return String((error as { name: unknown }).name);
  }
  return '';
}

function permissionStateFrom(value: unknown): MicrophonePermissionState {
  return value === 'granted' || value === 'denied' || value === 'prompt' ? value : 'unknown';
}

/** Convertit une erreur de `getUserMedia` en `MicrophoneError` française. */
export function mapMicrophoneError(error: unknown): MicrophoneError {
  if (error instanceof MicrophoneError) return error;
  const name = errorName(error);
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return new MicrophoneError('PERMISSION_DENIED', undefined, { cause: error });
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return new MicrophoneError('NO_DEVICE', undefined, { cause: error });
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return new MicrophoneError('CONSTRAINTS_UNSATISFIED', undefined, { cause: error });
    case 'NotReadableError':
    case 'TrackStartError':
      return new MicrophoneError('DEVICE_BUSY', undefined, { cause: error });
    default:
      return new MicrophoneError('UNKNOWN', undefined, { cause: error });
  }
}

function describeDevice(device: MediaDeviceInfo, index: number): AudioInputDevice {
  const label = device.label.trim();
  const isDefault = device.deviceId === 'default';
  return {
    deviceId: device.deviceId || `micro-${index + 1}`,
    label: label.length > 0 ? label : `Micro ${index + 1}`,
    isDefault,
  };
}

/**
 * Service de capture micro.
 * - Demande l'autorisation uniquement lors de `start()`.
 * - Coupe tout traitement automatique de la voix.
 * - Ne relie le micro à aucune sortie audio.
 */
export class MicrophoneCapture {
  private readonly dependencies: MicrophoneDependencies;
  private status: MicrophoneStatus = 'idle';
  private error: MicrophoneError | null = null;
  private stream: MediaStream | null = null;
  private tracks: MediaStreamTrack[] = [];
  private context: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private levelBuffer: Float32Array<ArrayBuffer> | null = null;
  private deviceId: string | null = null;
  private permission: MicrophonePermissionState = 'unknown';
  private devices: AudioInputDevice[] = [];
  private readonly listeners = new Set<MicrophoneListener>();
  private operationToken = 0;
  private listeningDeviceChange = false;
  private cleaningUp = false;
  private contextListener: AudioContext | null = null;
  private contextStateListener: (() => void) | null = null;
  private permissionStatus: PermissionStatusLike | null = null;
  private readonly onTrackEnded = (): void => {
    if (this.status !== 'active' && this.status !== 'requesting') return;
    this.error = new MicrophoneError('DEVICE_DISCONNECTED');
    this.status = 'error';
    this.level = 0;
    this.emit();
    void this.cleanupResources();
  };
  private readonly onDeviceChange = (): void => {
    void this.refreshDevices();
  };
  private readonly onContextStateChange = (context: AudioContext): void => {
    if (this.cleaningUp || this.context !== context) return;
    if (this.status !== 'active' && this.status !== 'requesting') return;
    const state = context.state;
    if (state === 'closed') {
      this.failWhileActive(new MicrophoneError('AUDIO_INTERRUPTED'));
      return;
    }
    if (isAudioContextSuspended(state)) {
      void resumeAudioContext(context).then((resumed) => {
        if (!resumed && this.context === context && !this.cleaningUp) {
          this.failWhileActive(new MicrophoneError('AUDIO_INTERRUPTED'));
        }
      });
    }
  };
  private readonly onPermissionChange = (): void => {
    void this.syncPermissionChange();
  };

  private level = 0;

  constructor(dependencies: MicrophoneDependencies = {}) {
    this.dependencies = dependencies;
  }

  /** Flux actif, disponible uniquement pendant la capture (sinon null). */
  getStream(): MediaStream | null {
    return this.status === 'active' ? this.stream : null;
  }

  /** AudioContext actif, partagé avec le pipeline d'analyse tant que le micro tourne. */
  getAudioContext(): AudioContext | null {
    return this.status === 'active' ? this.context : null;
  }

  getSnapshot(): MicrophoneSnapshot {
    return {
      status: this.status,
      error: this.error,
      deviceId: this.deviceId,
      level: this.status === 'active' ? this.level : 0,
      permission: this.permission,
      devices: this.devices,
    };
  }

  subscribe(listener: MicrophoneListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) listener(snapshot);
  }

  private resolveMediaDevices(): MicrophoneDependencies['mediaDevices'] {
    return this.dependencies.mediaDevices ?? defaultMediaDevices();
  }

  private resolveIsSecureContext(): boolean {
    return this.dependencies.isSecureContext ?? defaultIsSecureContext();
  }

  private resolveAudioContext(): AudioContext {
    const factory = this.dependencies.audioContextFactory ?? defaultAudioContextFactory;
    try {
      return factory();
    } catch (error) {
      if (error instanceof MicrophoneError) throw error;
      throw new MicrophoneError('AUDIO_CONTEXT_ERROR', undefined, { cause: error });
    }
  }

  private failWhileActive(error: MicrophoneError): void {
    if (this.status !== 'active' && this.status !== 'requesting') return;
    this.error = error;
    this.status = 'error';
    this.level = 0;
    this.emit();
    void this.cleanupResources();
  }

  private async syncPermissionChange(): Promise<void> {
    const state = await this.refreshPermissionState();
    if (state === 'denied' && (this.status === 'active' || this.status === 'requesting')) {
      this.failWhileActive(new MicrophoneError('PERMISSION_DENIED'));
    }
  }

  private async addDeviceChangeListener(): Promise<void> {
    const mediaDevices = this.resolveMediaDevices();
    if (this.listeningDeviceChange || !mediaDevices?.addEventListener) return;
    mediaDevices.addEventListener('devicechange', this.onDeviceChange);
    this.listeningDeviceChange = true;
  }

  private removeDeviceChangeListener(): void {
    if (!this.listeningDeviceChange) return;
    this.resolveMediaDevices()?.removeEventListener?.('devicechange', this.onDeviceChange);
    this.listeningDeviceChange = false;
  }

  private async addPermissionChangeListener(): Promise<void> {
    const permissions = this.dependencies.permissions;
    if (this.permissionStatus || !permissions?.query) return;
    try {
      const result = await permissions.query({ name: 'microphone' as PermissionName });
      if (this.cleaningUp || !this.context) return;
      this.permissionStatus = result;
      result.addEventListener?.('change', this.onPermissionChange);
    } catch {
      this.permissionStatus = null;
    }
  }

  private removePermissionChangeListener(): void {
    const status = this.permissionStatus;
    this.permissionStatus = null;
    if (!status) return;
    try {
      status.removeEventListener?.('change', this.onPermissionChange);
    } catch {
      // API Permissions partiellement implémentée.
    }
  }

  private addContextStateListener(context: AudioContext): void {
    this.removeContextStateListener();
    try {
      const target = context as AudioContext & {
        addEventListener?: (type: string, listener: () => void) => void;
        removeEventListener?: (type: string, listener: () => void) => void;
      };
      const listener = () => this.onContextStateChange(context);
      target.addEventListener?.('statechange', listener);
      this.contextListener = context;
      this.contextStateListener = listener;
    } catch {
      // Certains contextes simulés n'exposent pas d'écouteur d'événements.
    }
  }

  private removeContextStateListener(): void {
    const context = this.contextListener;
    const listener = this.contextStateListener;
    this.contextListener = null;
    this.contextStateListener = null;
    if (!context || !listener) return;
    try {
      const target = context as AudioContext & {
        removeEventListener?: (type: string, listener: () => void) => void;
      };
      target.removeEventListener?.('statechange', listener);
    } catch {
      // Déjà libéré.
    }
  }

  /** Interroge l'API Permissions si elle est disponible, sans jamais lever d'exception. */
  async refreshPermissionState(): Promise<MicrophonePermissionState> {
    const permissions = this.dependencies.permissions;
    if (!permissions?.query) {
      this.emit();
      return this.permission;
    }
    try {
      const result = await permissions.query({ name: 'microphone' as PermissionName });
      this.permission = permissionStateFrom(result.state);
    } catch {
      this.permission = 'unknown';
    }
    this.emit();
    return this.permission;
  }

  /** Liste les entrées audio disponibles ; les libellés peuvent rester génériques avant autorisation. */
  async refreshDevices(): Promise<AudioInputDevice[]> {
    const mediaDevices = this.resolveMediaDevices();
    if (!mediaDevices?.enumerateDevices) {
      this.devices = [];
      this.emit();
      return [];
    }
    try {
      const all = await mediaDevices.enumerateDevices();
      const inputs = all.filter((device) => device.kind === 'audioinput');
      this.devices = inputs.map(describeDevice);
    } catch {
      this.devices = [];
    }
    this.emit();
    return this.devices;
  }

  /**
   * Demande l'accès au micro et démarre la mesure de niveau.
   * Refuse avant tout appel si le contexte n'est pas sécurisé ou si l'API manque.
   */
  async start(deviceId?: string): Promise<void> {
    if (this.status === 'active' || this.status === 'requesting') {
      await this.stop();
    }

    const mediaDevices = this.resolveMediaDevices();
    if (!this.resolveIsSecureContext()) {
      this.permission = 'unknown';
      throw this.fail(new MicrophoneError('INSECURE_CONTEXT'));
    }
    if (!mediaDevices?.getUserMedia) {
      throw this.fail(new MicrophoneError('UNSUPPORTED'));
    }

    const token = ++this.operationToken;
    this.status = 'requesting';
    this.error = null;
    this.permission = 'prompt';
    this.emit();

    let acquiredStream: MediaStream | null = null;
    try {
      await this.addDeviceChangeListener();
      // Safari desktop/iOS : créer et reprendre le contexte pendant le geste utilisateur,
      // avant d'attendre l'autorisation du micro.
      const context = this.resolveAudioContext();
      this.context = context;
      this.addContextStateListener(context);
      void resumeAudioContext(context);
      void this.addPermissionChangeListener();
      const audioConstraints: MediaTrackConstraints = {
        ...MICROPHONE_AUDIO_CONSTRAINTS,
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      };
      const constraints: MediaStreamConstraints = { audio: audioConstraints, video: false };

      let stream: MediaStream;
      try {
        stream = await mediaDevices.getUserMedia(constraints);
      } catch (error) {
        const mapped = mapMicrophoneError(error);
        if (mapped.code === 'PERMISSION_DENIED') this.permission = 'denied';
        throw mapped;
      }
      acquiredStream = stream;

      // Un `stop()` a pu être demandé pendant l'attente de l'autorisation.
      if (token !== this.operationToken) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        throw new MicrophoneError('NO_DEVICE');
      }
      const track = audioTracks[0];
      if (!track) throw new MicrophoneError('NO_DEVICE');
      this.stream = stream;
      this.tracks = stream.getTracks();
      track.addEventListener?.('ended', this.onTrackEnded);

      try {
        if (isAudioContextSuspended(context.state)) {
          const resumed = await resumeAudioContext(context);
          if (!resumed) {
            throw new MicrophoneError('AUDIO_INTERRUPTED');
          }
        }
        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 1024;
        if ('smoothingTimeConstant' in analyser) analyser.smoothingTimeConstant = 0;
        source.connect(analyser);
        this.source = source;
        this.analyser = analyser;
        this.levelBuffer = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      } catch (error) {
        throw new MicrophoneError('AUDIO_CONTEXT_ERROR', undefined, { cause: error });
      }

      this.deviceId =
        deviceId ??
        (typeof track.getSettings === 'function' ? (track.getSettings().deviceId ?? null) : null);
      this.permission = 'granted';
      this.level = 0;
      this.status = 'active';
      this.error = null;
      const currentDeviceId = this.deviceId;
      if (currentDeviceId === null) {
        this.deviceId = this.devices.find((device) => device.isDefault)?.deviceId ?? null;
      }
      this.emit();
      void this.refreshDevices();
    } catch (error) {
      const mapped = mapMicrophoneError(error);
      acquiredStream = acquiredStream ?? this.stream;
      await this.cleanupResources();
      if (acquiredStream) {
        for (const track of acquiredStream.getTracks()) track.stop();
      }
      if (token === this.operationToken) {
        this.status = 'error';
        this.error = mapped;
        this.permission = mapped.code === 'PERMISSION_DENIED' ? 'denied' : this.permission;
        this.emit();
      }
      throw mapped;
    }
  }

  private fail(error: MicrophoneError): MicrophoneError {
    this.status = 'error';
    this.error = error;
    this.level = 0;
    this.emit();
    return error;
  }

  /** Change de micro : l'ancienne piste est toujours arrêtée avant d'ouvrir la nouvelle. */
  async changeDevice(deviceId?: string): Promise<void> {
    await this.stop();
    await this.start(deviceId);
  }

  /** Lit le niveau RMS courant du micro et retourne une valeur normalisée [0, 1]. */
  getLevel(): number {
    if (this.status !== 'active' || !this.analyser || !this.levelBuffer) return 0;
    try {
      this.analyser.getFloatTimeDomainData(this.levelBuffer);
      this.level = computeRmsLevel(this.levelBuffer);
      return this.level;
    } catch {
      this.level = 0;
      return 0;
    }
  }

  private async cleanupResources(): Promise<void> {
    this.cleaningUp = true;
    const tracks = this.tracks;
    const stream = this.stream;
    const context = this.context;
    const source = this.source;
    const analyser = this.analyser;

    this.stream = null;
    this.tracks = [];
    this.context = null;
    this.source = null;
    this.analyser = null;
    this.levelBuffer = null;
    this.deviceId = null;
    this.level = 0;
    this.removeDeviceChangeListener();
    this.removePermissionChangeListener();
    this.removeContextStateListener();

    for (const track of tracks) {
      try {
        track.removeEventListener?.('ended', this.onTrackEnded);
      } catch {
        // Piste déjà libérée.
      }
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Piste déjà arrêtée.
        }
      }
    }
    try {
      source?.disconnect();
    } catch {
      // Déjà déconnectée.
    }
    try {
      analyser?.disconnect();
    } catch {
      // Déjà déconnectée.
    }
    if (context) {
      try {
        await context.close();
      } catch {
        // Le contexte est peut-être déjà fermé.
      }
    }
    this.cleaningUp = false;
  }

  /** Arrête toutes les pistes, libère l'AudioContext et remet le niveau à zéro. */
  async stop(): Promise<void> {
    this.operationToken += 1;
    await this.cleanupResources();
    this.status = 'idle';
    this.error = null;
    this.level = 0;
    this.deviceId = null;
    this.emit();
  }
}

/** Fabrique un service de capture micro avec les dépendances navigateur par défaut. */
export function createMicrophoneCapture(
  dependencies: MicrophoneDependencies = {},
): MicrophoneCapture {
  return new MicrophoneCapture(dependencies);
}
