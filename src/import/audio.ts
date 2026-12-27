/** Taille maximale acceptée pour un fichier audio importé : 50 Mo. */
export const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
/** Taille maximale acceptée pour un fichier de paroles LRC/SRT : 2 Mo. */
export const MAX_TEXT_BYTES = 2 * 1024 * 1024;

const ALLOWED_AUDIO_EXTENSIONS = ['.mp3', '.wav', '.ogg'] as const;
const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/ogg',
  'audio/vorbis',
]);

export type ImportErrorCode =
  | 'AUDIO_TOO_LARGE'
  | 'AUDIO_FORMAT'
  | 'AUDIO_UNDECODABLE'
  | 'TEXT_TOO_LARGE'
  | 'LRC_INVALID'
  | 'LRC_TOO_LONG'
  | 'SRT_INVALID'
  | 'SRT_TOO_LONG'
  | 'LYRICS_FORMAT'
  | 'TITLE_REQUIRED'
  | 'FINAL_CHART_INVALID';

/** Erreur d'import avec message français prêt à afficher. */
export class ImportValidationError extends Error {
  readonly code: ImportErrorCode;

  constructor(code: ImportErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ImportValidationError';
    this.code = code;
  }
}

export interface DecodedAudio {
  duration: number;
  /** Échantillons mono -1..1 fournis par le décodeur par défaut (optionnel pour les tests). */
  samples?: Float32Array;
  /** Fréquence d'échantillonnage des échantillons fournis. */
  sampleRate?: number;
}

export type AudioDecoder = (file: Blob) => Promise<DecodedAudio>;

export interface AudioFileInfo {
  name: string;
  size: number;
  mimeType: string;
  duration: number;
  /** Échantillons mono décodés, utilisés par la génération automatique de partition. */
  samples?: Float32Array;
  /** Fréquence d'échantillonnage des échantillons décodés. */
  sampleRate?: number;
}

function extensionOf(fileName: string): string {
  const index = fileName.lastIndexOf('.');
  return index >= 0 ? fileName.slice(index).toLowerCase() : '';
}

/** Vérifie l'extension/type et la taille d'un fichier audio avant décodage. */
export function validateAudioFileBasics(file: { name: string; type: string; size: number }): void {
  if (file.size > MAX_AUDIO_BYTES) {
    throw new ImportValidationError(
      'AUDIO_TOO_LARGE',
      `Le fichier audio « ${file.name} » est trop volumineux (${Math.round(file.size / (1024 * 1024))} Mo). La taille maximale autorisée est de 50 Mo.`,
    );
  }
  if (file.size <= 0) {
    throw new ImportValidationError(
      'AUDIO_FORMAT',
      `Le fichier audio « ${file.name} » est vide. Choisissez un fichier MP3, WAV ou OGG.`,
    );
  }
  const extension = extensionOf(file.name);
  const mime = file.type.trim().toLowerCase();
  const extensionAllowed = ALLOWED_AUDIO_EXTENSIONS.includes(
    extension as (typeof ALLOWED_AUDIO_EXTENSIONS)[number],
  );
  const mimeAllowed = mime.length > 0 && ALLOWED_AUDIO_MIME_TYPES.has(mime);
  if (!extensionAllowed && !mimeAllowed) {
    throw new ImportValidationError(
      'AUDIO_FORMAT',
      `Format audio non pris en charge pour « ${file.name} ». Choisissez un fichier MP3, WAV ou OGG.`,
    );
  }
  if (mime.length > 0 && !mimeAllowed && extensionAllowed) {
    throw new ImportValidationError(
      'AUDIO_FORMAT',
      `Le type de fichier « ${file.type} » ne correspond pas à un format audio MP3, WAV ou OGG lisible.`,
    );
  }
}

async function defaultDecodeAudio(file: Blob): Promise<DecodedAudio> {
  const globalScope = globalThis as typeof globalThis & {
    webkitAudioContext?: typeof AudioContext;
  };
  const Constructor = globalScope.AudioContext ?? globalScope.webkitAudioContext;
  if (!Constructor) {
    throw new Error("Le contexte audio du navigateur n'est pas disponible.");
  }
  const context = new Constructor();
  try {
    const data = await file.arrayBuffer();
    const buffer = await context.decodeAudioData(data);
    const length = Math.max(0, Math.floor(buffer.length));
    const sampleRate = buffer.sampleRate;
    const channels = Math.max(0, Math.floor(buffer.numberOfChannels));
    let samples: Float32Array | undefined;
    if (length > 0 && channels > 0 && Number.isFinite(sampleRate) && sampleRate > 0) {
      const mixed = new Float32Array(length);
      for (let channelIndex = 0; channelIndex < channels; channelIndex += 1) {
        const channel = buffer.getChannelData(channelIndex);
        const count = Math.min(length, channel.length);
        for (let index = 0; index < count; index += 1) {
          mixed[index] = (mixed[index] ?? 0) + (channel[index] ?? 0);
        }
      }
      if (channels > 1) {
        const scale = 1 / channels;
        for (let index = 0; index < length; index += 1) {
          mixed[index] = (mixed[index] ?? 0) * scale;
        }
      }
      samples = mixed;
    }
    return {
      duration: buffer.duration,
      ...(samples ? { samples } : {}),
      ...(samples ? { sampleRate } : {}),
    };
  } finally {
    try {
      await context.close();
    } catch {
      // Fermeture idempotente.
    }
  }
}

/**
 * Valide puis décode un fichier audio dans un AudioContext pour confirmer
 * format et durée réelle. Aucune écriture n'a lieu à cette étape.
 */
export async function decodeAudioFile(
  file: File,
  options: { decode?: AudioDecoder; maxBytes?: number } = {},
): Promise<AudioFileInfo> {
  validateAudioFileBasics(file);
  if (options.maxBytes !== undefined && file.size > options.maxBytes) {
    throw new ImportValidationError(
      'AUDIO_TOO_LARGE',
      `Le fichier audio « ${file.name} » dépasse la taille maximale autorisée.`,
    );
  }
  const decoder = options.decode ?? defaultDecodeAudio;
  let decoded: DecodedAudio;
  try {
    decoded = await decoder(file);
  } catch (error) {
    throw new ImportValidationError(
      'AUDIO_UNDECODABLE',
      `Le fichier audio « ${file.name} » n'a pas pu être décodé. Vérifiez qu'il s'agit d'un fichier MP3, WAV ou OGG valide, puis réessayez.`,
      { cause: error },
    );
  }
  const duration = decoded?.duration;
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    throw new ImportValidationError(
      'AUDIO_UNDECODABLE',
      `Le fichier audio « ${file.name} » ne contient aucune durée lisible. Vérifiez le fichier puis réessayez.`,
    );
  }
  const samples = decoded.samples;
  const sampleRate = decoded.sampleRate;
  const hasSamples =
    samples instanceof Float32Array &&
    samples.length > 0 &&
    typeof sampleRate === 'number' &&
    Number.isFinite(sampleRate) &&
    sampleRate > 0;
  return {
    name: file.name,
    size: file.size,
    mimeType: file.type || 'audio/inconnu',
    duration,
    ...(hasSamples ? { samples, sampleRate } : {}),
  };
}
