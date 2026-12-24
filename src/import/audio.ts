/** Taille maximale acceptée pour un fichier audio importé : 50 Mo. */
export const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
/** Taille maximale acceptée pour un fichier texte (paroles LRC/SRT ou partition) : 2 Mo. */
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
  | 'CHART_INVALID'
  | 'CHART_TOO_LONG'
  | 'LRC_INVALID'
  | 'LRC_TOO_LONG'
  | 'SRT_INVALID'
  | 'SRT_TOO_LONG'
  | 'LYRICS_FORMAT'
  | 'TITLE_REQUIRED';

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
}

export type AudioDecoder = (file: Blob) => Promise<DecodedAudio>;

export interface AudioFileInfo {
  name: string;
  size: number;
  mimeType: string;
  duration: number;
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
    return { duration: buffer.duration };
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
  return {
    name: file.name,
    size: file.size,
    mimeType: file.type || 'audio/inconnu',
    duration,
  };
}
