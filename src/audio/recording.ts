/**
 * Enregistrement local de la performance (#64).
 *
 * - Utilise MediaRecorder sur le flux micro déjà autorisé (voix seule).
 * - Aucune donnée n'est envoyée sur le réseau ni écrite dans IndexedDB.
 * - Les URL Blob sont créées localement puis révoquées à l'effacement,
 *   au rejeu ou à la libération de la session.
 */

export const RECORDING_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/mp4',
] as const;

export interface MediaRecorderLike {
  readonly state: string;
  readonly mimeType?: string;
  ondataavailable: ((event: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: ((event: { error?: unknown }) => void) | null;
  start(timeslice?: number): void;
  stop(): void;
}

export interface RecordingResult {
  blob: Blob;
  url: string;
  mimeType: string;
  extension: string;
  fileName: string;
  size: number;
  durationSeconds: number;
  createdAt: number;
}

export interface RecordingResultInfo {
  url: string;
  mimeType: string;
  fileName: string;
  size: number;
  durationSeconds: number;
  createdAt: number;
}

interface MediaRecorderConstructorLike {
  new (stream: MediaStream, options?: MediaRecorderOptions): MediaRecorderLike;
  isTypeSupported?: (type: string) => boolean;
}

function getMediaRecorderConstructor(): MediaRecorderConstructorLike | null {
  const candidate = (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
  return typeof candidate === 'function' ? (candidate as MediaRecorderConstructorLike) : null;
}

/** Indique si ce navigateur expose MediaRecorder. */
export function isRecordingSupported(): boolean {
  return getMediaRecorderConstructor() !== null;
}

/** Choisit le premier type MIME audio accepté par le MediaRecorder du navigateur. */
export function pickRecordingMimeType(): string {
  const Constructor = getMediaRecorderConstructor();
  if (!Constructor) return '';
  if (typeof Constructor.isTypeSupported !== 'function') return '';
  for (const candidate of RECORDING_MIME_CANDIDATES) {
    try {
      if (Constructor.isTypeSupported(candidate)) return candidate;
    } catch {
      // Essaye le format suivant.
    }
  }
  return '';
}

/** Extension de fichier lisible associée au type MIME effectivement produit. */
export function recordingExtensionForMimeType(mimeType: string): string {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes('webm')) return 'webm';
  if (normalized.includes('ogg') || normalized.includes('opus')) return 'ogg';
  if (normalized.includes('mp4') || normalized.includes('m4a')) return 'm4a';
  if (normalized.includes('wav')) return 'wav';
  return 'webm';
}

/** Crée un MediaRecorder en repliant sur les options par défaut si le type MIME échoue. */
export function createMediaRecorder(stream: MediaStream, mimeType: string): MediaRecorderLike {
  const Constructor = getMediaRecorderConstructor();
  if (!Constructor) {
    throw new Error('L’enregistrement local n’est pas pris en charge par ce navigateur.');
  }
  if (mimeType) {
    try {
      return new Constructor(stream, { mimeType });
    } catch {
      // Certains navigateurs annoncent un type mais refusent sa construction.
    }
  }
  return new Constructor(stream);
}

function safeCreateObjectUrl(blob: Blob): string {
  try {
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      return URL.createObjectURL(blob);
    }
  } catch {
    // URL locale indisponible.
  }
  return '';
}

export function revokeRecordingUrl(url: string | null | undefined): void {
  if (!url) return;
  try {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  } catch {
    // Déjà révoquée.
  }
}

export interface LocalPerformanceRecorderOptions {
  now?: () => number;
  createObjectURL?: (blob: Blob) => string;
}

/**
 * Enveloppe locale de MediaRecorder : collecte les fragments, arrête proprement
 * et retourne null plutôt qu'un fichier vide si aucune donnée n'a été capturée.
 */
export class LocalPerformanceRecorder {
  private readonly recorder: MediaRecorderLike;
  private readonly mimeType: string;
  private readonly now: () => number;
  private readonly createObjectUrl: (blob: Blob) => string;
  private readonly startedAt: number;
  private chunks: Blob[] = [];
  private discard = false;
  private finished = false;
  private stopPromise: Promise<RecordingResult | null> | null = null;
  private error: unknown = null;

  constructor(stream: MediaStream, options: LocalPerformanceRecorderOptions = {}) {
    const mimeType = pickRecordingMimeType();
    this.recorder = createMediaRecorder(stream, mimeType);
    this.mimeType = this.recorder.mimeType || mimeType || 'audio/webm';
    this.now =
      options.now ??
      (() =>
        typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : Date.now());
    this.createObjectUrl = options.createObjectURL ?? safeCreateObjectUrl;
    this.startedAt = this.now();
    this.recorder.ondataavailable = (event) => {
      if (this.discard) return;
      const data = event?.data;
      if (data && typeof data.size === 'number' && data.size > 0) {
        this.chunks.push(data);
      }
    };
    this.recorder.onerror = (event) => {
      this.error = event?.error ?? new Error('Erreur MediaRecorder');
    };
  }

  start(): void {
    this.recorder.start(250);
  }

  /** Arrête l'enregistrement et résout avec le résultat, ou null si vide/annulé. */
  stop(): Promise<RecordingResult | null> {
    if (this.stopPromise) return this.stopPromise;
    this.stopPromise = new Promise<RecordingResult | null>((resolve) => {
      const finish = () => {
        if (this.finished) return;
        this.finished = true;
        resolve(this.buildResult());
      };
      this.recorder.onstop = finish;
      const previousError = this.recorder.onerror;
      this.recorder.onerror = (event) => {
        previousError?.(event);
        finish();
      };
      if (this.recorder.state === 'inactive') {
        finish();
        return;
      }
      try {
        this.recorder.stop();
      } catch {
        finish();
      }
    });
    return this.stopPromise;
  }

  /** Annule sans créer de fichier ni d'URL Blob. */
  cancel(): void {
    this.discard = true;
    this.chunks = [];
    this.recorder.onstop = null;
    this.recorder.ondataavailable = null;
    if (this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop();
      } catch {
        // Déjà arrêté.
      }
    }
  }

  private buildResult(): RecordingResult | null {
    if (this.discard) {
      this.chunks = [];
      return null;
    }
    const type = this.mimeType;
    let blob: Blob;
    try {
      blob = new Blob(this.chunks, { type });
    } catch {
      this.chunks = [];
      return null;
    }
    this.chunks = [];
    if (this.error || blob.size <= 0) return null;
    const createdAt = Date.now();
    const extension = recordingExtensionForMimeType(type);
    const durationSeconds = Math.max(0, (this.now() - this.startedAt) / 1000);
    return {
      blob,
      url: this.createObjectUrl(blob),
      mimeType: type,
      extension,
      fileName: `performance-karascope-${createdAt}.${extension}`,
      size: blob.size,
      durationSeconds,
      createdAt,
    };
  }
}
