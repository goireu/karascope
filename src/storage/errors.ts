export type StorageErrorCode =
  | 'SONG_NOT_FOUND'
  | 'SONG_ALREADY_EXISTS'
  | 'INVALID_SONG_DATA'
  | 'STORAGE_QUOTA_EXCEEDED'
  | 'STORAGE_UNAVAILABLE'
  | 'STORAGE_CORRUPTED'
  | 'PREFERENCES_UNAVAILABLE';

/** Erreur typée du stockage local, avec un message français prêt à afficher. */
export class KarascopeStorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'KarascopeStorageError';
    this.code = code;
  }
}

export class SongNotFoundError extends KarascopeStorageError {
  readonly songId: string;

  constructor(songId: string) {
    super('SONG_NOT_FOUND', `La chanson « ${songId} » est introuvable dans le stockage local.`);
    this.name = 'SongNotFoundError';
    this.songId = songId;
  }
}

export class SongAlreadyExistsError extends KarascopeStorageError {
  readonly songId: string;

  constructor(songId: string) {
    super('SONG_ALREADY_EXISTS', `Une chanson avec l'identifiant « ${songId} » existe déjà.`);
    this.name = 'SongAlreadyExistsError';
    this.songId = songId;
  }
}

export class InvalidSongDataError extends KarascopeStorageError {
  constructor(message: string) {
    super('INVALID_SONG_DATA', message);
    this.name = 'InvalidSongDataError';
  }
}

export class StorageQuotaError extends KarascopeStorageError {
  constructor(options?: { cause?: unknown }) {
    super(
      'STORAGE_QUOTA_EXCEEDED',
      "L'espace de stockage du navigateur est plein. Supprimez une chanson importée ou nettoyez les fichiers orphelins dans « Gérer le stockage » pour libérer de la place, puis réessayez.",
      options,
    );
    this.name = 'StorageQuotaError';
  }
}

export class StorageUnavailableError extends KarascopeStorageError {
  constructor(
    message = "Le stockage local du navigateur est indisponible. Vérifiez que le stockage n'est pas bloqué, puis réessayez.",
    options?: { cause?: unknown },
  ) {
    super('STORAGE_UNAVAILABLE', message, options);
    this.name = 'StorageUnavailableError';
  }
}

export class StorageCorruptionError extends KarascopeStorageError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('STORAGE_CORRUPTED', message, options);
    this.name = 'StorageCorruptionError';
  }
}

export class PreferencesStorageError extends KarascopeStorageError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('PREFERENCES_UNAVAILABLE', message, options);
    this.name = 'PreferencesStorageError';
  }
}

function errorName(error: unknown): string {
  if (error instanceof Error) return error.name;
  if (typeof error === 'object' && error !== null && 'name' in error) {
    return String((error as { name: unknown }).name);
  }
  return '';
}

export function isQuotaExceededError(error: unknown): boolean {
  const name = errorName(error);
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    return true;
  }
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 22
  );
}

export function isConstraintError(error: unknown): boolean {
  return errorName(error) === 'ConstraintError';
}

/** Convertit une erreur bas niveau (IndexedDB, DOMException) en erreur typée. */
export function mapStorageError(error: unknown): KarascopeStorageError {
  if (error instanceof KarascopeStorageError) return error;
  if (isQuotaExceededError(error)) return new StorageQuotaError({ cause: error });
  return new StorageUnavailableError(undefined, { cause: error });
}
