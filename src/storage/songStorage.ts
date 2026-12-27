import type {
  Chart,
  LyricsLine,
  Song,
  SongDraft,
  SongPatch,
  SongSeparation,
  SongSummary,
} from '../song/types';
import { assertValidChart, ChartValidationError } from '../song/validation';
import {
  InvalidSongDataError,
  isConstraintError,
  isQuotaExceededError,
  KarascopeStorageError,
  mapStorageError,
  SongAlreadyExistsError,
  SongNotFoundError,
  StorageCorruptionError,
  StorageQuotaError,
  StorageUnavailableError,
} from './errors';

export const DATABASE_NAME = 'karascope';
/**
 * Version 3 : streams voix et instrumental optionnels dans `songFiles`
 * (rétrocompatible v2 : un enregistrement sans stems reste un mix de lecture).
 */
export const DATABASE_VERSION = 3;
export const SONGS_STORE = 'songs';
export const SONG_FILES_STORE = 'songFiles';

interface StoredSong {
  id: string;
  chart: Chart;
  lrcText?: string;
  lyricsLines?: LyricsLine[];
  audioFileName: string;
  audioMimeType: string;
  audioSize: number;
  /** Stem voix isolé (partition/paroles) : taille, type et nom de fichier. */
  vocalFileName?: string;
  vocalMimeType?: string;
  vocalSize?: number;
  /** Stem instrumental (lecture en session) : taille et nom de fichier. */
  instrumentalFileName?: string;
  instrumentalMimeType?: string;
  instrumentalSize?: number;
  /** Statut de séparation voix/instrumental. */
  separation?: SongSeparation;
  createdAt: string;
  updatedAt: string;
}

interface StoredSongFile {
  songId: string;
  /** Audio de lecture (instrumental si présent, sinon mix importé). */
  audio: Blob;
  /** Stem voix isolé optionnel. */
  vocal?: Blob;
  /** Stem instrumental optionnel. */
  instrumental?: Blob;
}

/** Ancien schéma (version 1) : le Blob audio et les paroles vivaient dans l'enregistrement chanson. */
interface LegacySongRecordV1 {
  id: string;
  chart: Chart;
  lrc?: string;
  lrcText?: string;
  audio?: Blob;
  audioFileName?: string;
  audioMimeType?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SongStorageOptions {
  /** Nom de la base IndexedDB (par défaut « karascope »). */
  databaseName?: string;
  /** Fabrique IndexedDB à utiliser (par défaut `globalThis.indexedDB`). */
  indexedDB?: IDBFactory;
  /** Horloge injectable pour des horodatages déterministes. */
  now?: () => Date;
}

export interface OrphanSongFile {
  songId: string;
  size: number;
  mimeType: string;
}

export interface SongStorage {
  readonly databaseName: string;
  createSong(draft: SongDraft): Promise<Song>;
  getSong(id: string): Promise<Song>;
  listSongs(): Promise<SongSummary[]>;
  updateSong(id: string, patch: SongPatch): Promise<Song>;
  deleteSong(id: string): Promise<void>;
  /** Liste les blobs audio présents sans enregistrement de chanson correspondant. */
  listOrphanFiles(): Promise<OrphanSongFile[]>;
  /**
   * Supprime uniquement les blobs orphelins demandés : un blob dont la chanson
   * existe encore n'est jamais supprimé. Retourne le nombre de fichiers effacés.
   */
  deleteOrphanFiles(songIds: readonly string[]): Promise<number>;
  close(): void;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Requête IndexedDB en échec.'));
  });
}

function upgradeDatabase(
  db: IDBDatabase,
  transaction: IDBTransaction | null,
  oldVersion: number,
): void {
  if (oldVersion === 0) {
    if (!db.objectStoreNames.contains(SONGS_STORE)) {
      db.createObjectStore(SONGS_STORE, { keyPath: 'id' });
    }
    if (!db.objectStoreNames.contains(SONG_FILES_STORE)) {
      db.createObjectStore(SONG_FILES_STORE, { keyPath: 'songId' });
    }
    return;
  }

  if (oldVersion === 1 && transaction) {
    const songs = transaction.objectStore(SONGS_STORE);
    const files = db.objectStoreNames.contains(SONG_FILES_STORE)
      ? transaction.objectStore(SONG_FILES_STORE)
      : db.createObjectStore(SONG_FILES_STORE, { keyPath: 'songId' });

    const cursorRequest = songs.openCursor();
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) return;
      const legacy = cursor.value as LegacySongRecordV1;
      const createdAt =
        typeof legacy.createdAt === 'string' ? legacy.createdAt : new Date().toISOString();
      const audio =
        legacy.audio instanceof Blob
          ? legacy.audio
          : new Blob([], { type: 'application/octet-stream' });
      files.put({ songId: legacy.id, audio } satisfies StoredSongFile);

      const migrated: StoredSong = {
        id: legacy.id,
        chart: legacy.chart,
        audioFileName:
          typeof legacy.audioFileName === 'string' && legacy.audioFileName.length > 0
            ? legacy.audioFileName
            : `${legacy.id}.audio`,
        audioMimeType:
          typeof legacy.audioMimeType === 'string' && legacy.audioMimeType.length > 0
            ? legacy.audioMimeType
            : audio.type || 'application/octet-stream',
        audioSize: audio.size,
        createdAt,
        updatedAt: typeof legacy.updatedAt === 'string' ? legacy.updatedAt : createdAt,
      };
      const lrcText =
        typeof legacy.lrcText === 'string'
          ? legacy.lrcText
          : typeof legacy.lrc === 'string'
            ? legacy.lrc
            : undefined;
      if (lrcText !== undefined) migrated.lrcText = lrcText;

      cursor.update(migrated);
      cursor.continue();
    };
    return;
  }

  // v2 → v3 : simple ajout de champs optionnels au sein des enregistrements
  // existants (rétrocompatible, aucune réécriture requise). v1 → v3 passe par
  // la migration v1 → v2 ci-dessus, les champs optionnels restant absents.
  if (oldVersion > DATABASE_VERSION) {
    throw new KarascopeStorageError(
      'STORAGE_UNAVAILABLE',
      'La base locale a été créée par une version plus récente de Karascope. Mettez l’application à jour.',
    );
  }
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(name, DATABASE_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    let settled = false;

    request.onupgradeneeded = (event) => {
      try {
        upgradeDatabase(request.result, request.transaction, event.oldVersion);
      } catch (error) {
        settled = true;
        reject(error);
        try {
          request.transaction?.abort();
        } catch {
          // La transaction est peut-être déjà terminée.
        }
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      if (settled) {
        db.close();
        return;
      }
      settled = true;
      resolve(db);
    };

    request.onerror = () => {
      if (settled) return;
      settled = true;
      reject(request.error ?? new Error('Ouverture de la base IndexedDB impossible.'));
    };

    request.onblocked = () => {
      if (settled) return;
      settled = true;
      reject(
        new StorageUnavailableError(
          'La base locale est utilisée par un autre onglet. Fermez les autres onglets Karascope puis réessayez.',
        ),
      );
    };
  });
}

function runTransaction<T>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  operation: (transaction: IDBTransaction) => Promise<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let transaction: IDBTransaction;
    try {
      transaction = db.transaction(stores, mode);
    } catch (error) {
      reject(error);
      return;
    }
    let result: T;
    let failure: unknown;

    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => {
      reject(failure ?? transaction.error ?? new Error('Transaction IndexedDB interrompue.'));
    };

    Promise.resolve()
      .then(() => operation(transaction))
      .then(
        (value) => {
          result = value;
        },
        (error: unknown) => {
          if (failure === undefined) failure = error;
          try {
            transaction.abort();
          } catch {
            // La transaction est déjà terminée ou en cours d'abandon.
          }
        },
      );
  });
}

function buildSong(record: StoredSong, file: StoredSongFile, chart: Chart): Song {
  const song: Song = {
    id: record.id,
    title: chart.title,
    duration: chart.duration,
    chart,
    audio: file.audio,
    audioFileName: record.audioFileName,
    audioMimeType: file.audio.type || 'application/octet-stream',
    audioSize: file.audio.size,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
  if (chart.artist !== undefined) song.artist = chart.artist;
  if (record.lrcText !== undefined) song.lrcText = record.lrcText;
  if (record.lyricsLines !== undefined) song.lyricsLines = record.lyricsLines;
  if (file.vocal instanceof Blob) {
    song.vocal = file.vocal;
    if (record.vocalFileName !== undefined) song.vocalFileName = record.vocalFileName;
  }
  if (file.instrumental instanceof Blob) {
    song.instrumental = file.instrumental;
    if (record.instrumentalFileName !== undefined)
      song.instrumentalFileName = record.instrumentalFileName;
  }
  if (record.separation !== undefined) song.separation = record.separation;
  return song;
}

function normalizeStemFileName(fileName: string, label: string): string {
  const trimmed = fileName.trim();
  if (trimmed.length === 0) {
    throw new InvalidSongDataError(`Le nom du fichier ${label} ne doit pas être vide.`);
  }
  return trimmed;
}

function buildFileRecord(
  songId: string,
  audio: Blob,
  vocal: Blob | undefined,
  instrumental: Blob | undefined,
): StoredSongFile {
  const record: StoredSongFile = { songId, audio };
  if (vocal !== undefined) record.vocal = vocal;
  if (instrumental !== undefined) record.instrumental = instrumental;
  return record;
}

function normalizeAudioFileName(fileName: string): string {
  const trimmed = fileName.trim();
  if (trimmed.length === 0) {
    throw new InvalidSongDataError('Le nom du fichier audio ne doit pas être vide.');
  }
  return trimmed;
}

async function readSong(db: IDBDatabase, id: string): Promise<Song> {
  return runTransaction(db, [SONGS_STORE, SONG_FILES_STORE], 'readonly', async (transaction) => {
    const songs = transaction.objectStore(SONGS_STORE);
    const files = transaction.objectStore(SONG_FILES_STORE);
    const [record, file] = await Promise.all([
      requestToPromise(songs.get(id) as IDBRequest<StoredSong | undefined>),
      requestToPromise(files.get(id) as IDBRequest<StoredSongFile | undefined>),
    ]);
    if (!record) throw new SongNotFoundError(id);
    if (!file) {
      throw new StorageCorruptionError(
        `Les données audio de la chanson « ${id} » sont absentes du stockage local.`,
      );
    }
    let chart: Chart;
    try {
      chart = assertValidChart(record.chart);
    } catch (error) {
      if (error instanceof ChartValidationError) {
        throw new StorageCorruptionError(
          `La partition stockée pour la chanson « ${id} » est invalide.`,
          { cause: error },
        );
      }
      throw error;
    }
    return buildSong(record, file, chart);
  });
}

/**
 * Ouvre (ou crée) la base locale des chansons.
 * Les migrations connues (v1 → v2) préservent les audios, paroles et partitions existants.
 */
export async function openSongStorage(options: SongStorageOptions = {}): Promise<SongStorage> {
  const databaseName = options.databaseName ?? DATABASE_NAME;
  const factory =
    options.indexedDB ??
    (typeof globalThis.indexedDB !== 'undefined' ? globalThis.indexedDB : undefined);
  if (!factory) {
    throw new StorageUnavailableError(
      "Le stockage local IndexedDB n'est pas disponible dans ce navigateur.",
    );
  }
  const now = options.now ?? (() => new Date());

  let db: IDBDatabase;
  try {
    db = await openDatabase(factory, databaseName);
  } catch (error) {
    throw mapStorageError(error);
  }

  return {
    databaseName,

    async createSong(draft: SongDraft): Promise<Song> {
      const chart = assertValidChart(draft.chart);
      if (!(draft.audio instanceof Blob)) {
        throw new InvalidSongDataError('Le fichier audio de la chanson doit être un objet Blob.');
      }
      if (draft.vocal !== undefined && !(draft.vocal instanceof Blob)) {
        throw new InvalidSongDataError('Le stem voix de la chanson doit être un objet Blob.');
      }
      if (draft.instrumental !== undefined && !(draft.instrumental instanceof Blob)) {
        throw new InvalidSongDataError(
          'Le stem instrumental de la chanson doit être un objet Blob.',
        );
      }
      const audioFileName = normalizeAudioFileName(draft.audioFileName);
      const vocalFileName =
        draft.vocal !== undefined
          ? normalizeStemFileName(draft.vocalFileName ?? `${chart.id}.vocal`, 'du stem voix')
          : undefined;
      const instrumentalFileName =
        draft.instrumental !== undefined
          ? normalizeStemFileName(
              draft.instrumentalFileName ?? `${chart.id}.instrumental`,
              'du stem instrumental',
            )
          : undefined;
      const timestamp = now().toISOString();
      const record: StoredSong = {
        id: chart.id,
        chart,
        audioFileName,
        audioMimeType: draft.audio.type || 'application/octet-stream',
        audioSize: draft.audio.size,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      if (draft.vocal !== undefined) {
        record.vocalFileName = vocalFileName;
        record.vocalMimeType = draft.vocal.type || 'application/octet-stream';
        record.vocalSize = draft.vocal.size;
      }
      if (draft.instrumental !== undefined) {
        record.instrumentalFileName = instrumentalFileName;
        record.instrumentalMimeType = draft.instrumental.type || 'application/octet-stream';
        record.instrumentalSize = draft.instrumental.size;
      }
      if (draft.separation !== undefined) record.separation = draft.separation;
      if (draft.lrcText !== undefined) record.lrcText = draft.lrcText;
      if (draft.lyricsLines !== undefined) record.lyricsLines = draft.lyricsLines;

      try {
        return await runTransaction(
          db,
          [SONGS_STORE, SONG_FILES_STORE],
          'readwrite',
          async (transaction) => {
            const songs = transaction.objectStore(SONGS_STORE);
            const files = transaction.objectStore(SONG_FILES_STORE);
            await requestToPromise(songs.add(record));
            const fileRecord = buildFileRecord(
              chart.id,
              draft.audio,
              draft.vocal,
              draft.instrumental,
            );
            await requestToPromise(files.add(fileRecord));
            return buildSong(record, fileRecord, chart);
          },
        );
      } catch (error) {
        if (error instanceof SongAlreadyExistsError) throw error;
        if (isConstraintError(error)) throw new SongAlreadyExistsError(chart.id);
        if (isQuotaExceededError(error)) throw new StorageQuotaError({ cause: error });
        throw mapStorageError(error);
      }
    },

    async getSong(id: string): Promise<Song> {
      try {
        return await readSong(db, id);
      } catch (error) {
        if (error instanceof KarascopeStorageError) throw error;
        if (isQuotaExceededError(error)) throw new StorageQuotaError({ cause: error });
        throw mapStorageError(error);
      }
    },

    async listSongs(): Promise<SongSummary[]> {
      try {
        const records = await runTransaction(db, [SONGS_STORE], 'readonly', (transaction) =>
          requestToPromise(
            transaction.objectStore(SONGS_STORE).getAll() as IDBRequest<StoredSong[]>,
          ),
        );
        return records
          .map((record): SongSummary => {
            const summary: SongSummary = {
              id: record.id,
              title: record.chart.title,
              duration: record.chart.duration,
              hasLrc: record.lrcText !== undefined,
              audioFileName: record.audioFileName,
              audioMimeType: record.audioMimeType,
              audioSize: record.audioSize,
              createdAt: record.createdAt,
              updatedAt: record.updatedAt,
            };
            if (record.chart.artist !== undefined) summary.artist = record.chart.artist;
            if (record.vocalSize !== undefined && record.vocalSize > 0) {
              summary.hasVocal = true;
              summary.vocalSize = record.vocalSize;
            }
            if (record.instrumentalSize !== undefined && record.instrumentalSize > 0) {
              summary.hasInstrumental = true;
              summary.instrumentalSize = record.instrumentalSize;
            }
            if (record.separation !== undefined) summary.separation = record.separation;
            return summary;
          })
          .sort(
            (a, b) =>
              b.updatedAt.localeCompare(a.updatedAt) ||
              a.title.localeCompare(b.title, 'fr') ||
              a.id.localeCompare(b.id),
          );
      } catch (error) {
        if (error instanceof KarascopeStorageError) throw error;
        throw mapStorageError(error);
      }
    },

    async updateSong(id: string, patch: SongPatch): Promise<Song> {
      let validatedChart: Chart | undefined;
      if (patch.chart !== undefined) {
        validatedChart = assertValidChart(patch.chart);
        if (validatedChart.id !== id) {
          throw new InvalidSongDataError(
            "L'identifiant de la partition ne correspond pas à la chanson modifiée.",
          );
        }
      }
      const requestedFileName =
        patch.audioFileName !== undefined ? normalizeAudioFileName(patch.audioFileName) : undefined;
      if (patch.audio !== undefined && !(patch.audio instanceof Blob)) {
        throw new InvalidSongDataError('Le fichier audio de la chanson doit être un objet Blob.');
      }
      if (patch.vocal !== undefined && patch.vocal !== null && !(patch.vocal instanceof Blob)) {
        throw new InvalidSongDataError('Le stem voix de la chanson doit être un objet Blob.');
      }
      if (
        patch.instrumental !== undefined &&
        patch.instrumental !== null &&
        !(patch.instrumental instanceof Blob)
      ) {
        throw new InvalidSongDataError(
          'Le stem instrumental de la chanson doit être un objet Blob.',
        );
      }
      const requestedVocalFileName =
        patch.vocalFileName !== undefined
          ? normalizeStemFileName(patch.vocalFileName, 'du stem voix')
          : undefined;
      const requestedInstrumentalFileName =
        patch.instrumentalFileName !== undefined
          ? normalizeStemFileName(patch.instrumentalFileName, 'du stem instrumental')
          : undefined;

      try {
        return await runTransaction(
          db,
          [SONGS_STORE, SONG_FILES_STORE],
          'readwrite',
          async (transaction) => {
            const songs = transaction.objectStore(SONGS_STORE);
            const files = transaction.objectStore(SONG_FILES_STORE);
            const [record, file] = await Promise.all([
              requestToPromise(songs.get(id) as IDBRequest<StoredSong | undefined>),
              requestToPromise(files.get(id) as IDBRequest<StoredSongFile | undefined>),
            ]);
            if (!record) throw new SongNotFoundError(id);
            if (!file) {
              throw new StorageCorruptionError(
                `Les données audio de la chanson « ${id} » sont absentes du stockage local.`,
              );
            }

            let nextChart = validatedChart;
            if (!nextChart) {
              try {
                nextChart = assertValidChart(record.chart);
              } catch (error) {
                if (error instanceof ChartValidationError) {
                  throw new StorageCorruptionError(
                    `La partition stockée pour la chanson « ${id} » est invalide.`,
                    { cause: error },
                  );
                }
                throw error;
              }
            }
            const nextAudio = patch.audio ?? file.audio;
            const nextVocal =
              patch.vocal === null
                ? undefined
                : patch.vocal !== undefined
                  ? patch.vocal
                  : file.vocal;
            const nextInstrumental =
              patch.instrumental === null
                ? undefined
                : patch.instrumental !== undefined
                  ? patch.instrumental
                  : file.instrumental;
            const updated: StoredSong = {
              id: record.id,
              chart: nextChart,
              audioFileName: requestedFileName ?? record.audioFileName,
              audioMimeType: nextAudio.type || 'application/octet-stream',
              audioSize: nextAudio.size,
              createdAt: record.createdAt,
              updatedAt: now().toISOString(),
            };
            if (nextVocal instanceof Blob) {
              updated.vocalFileName =
                requestedVocalFileName ?? record.vocalFileName ?? `${id}.vocal`;
              updated.vocalMimeType = nextVocal.type || 'application/octet-stream';
              updated.vocalSize = nextVocal.size;
            }
            if (nextInstrumental instanceof Blob) {
              updated.instrumentalFileName =
                requestedInstrumentalFileName ??
                record.instrumentalFileName ??
                `${id}.instrumental`;
              updated.instrumentalMimeType = nextInstrumental.type || 'application/octet-stream';
              updated.instrumentalSize = nextInstrumental.size;
            }
            if (patch.separation !== undefined) {
              updated.separation = patch.separation;
            } else if (record.separation !== undefined) {
              updated.separation = record.separation;
            }
            const nextLrcText =
              patch.lrcText === null
                ? undefined
                : patch.lrcText !== undefined
                  ? patch.lrcText
                  : record.lrcText;
            if (nextLrcText !== undefined) updated.lrcText = nextLrcText;
            const nextLyricsLines =
              patch.lyricsLines === null
                ? undefined
                : patch.lyricsLines !== undefined
                  ? patch.lyricsLines
                  : patch.lrcText !== undefined
                    ? undefined
                    : record.lyricsLines;
            if (nextLyricsLines !== undefined) updated.lyricsLines = nextLyricsLines;

            await requestToPromise(songs.put(updated));
            if (
              patch.audio !== undefined ||
              patch.vocal !== undefined ||
              patch.instrumental !== undefined
            ) {
              const fileRecord = buildFileRecord(id, nextAudio, nextVocal, nextInstrumental);
              await requestToPromise(files.put(fileRecord));
            }
            const nextFile = buildFileRecord(id, nextAudio, nextVocal, nextInstrumental);
            return buildSong(updated, nextFile, nextChart);
          },
        );
      } catch (error) {
        if (error instanceof KarascopeStorageError) throw error;
        if (isQuotaExceededError(error)) throw new StorageQuotaError({ cause: error });
        throw mapStorageError(error);
      }
    },

    async deleteSong(id: string): Promise<void> {
      try {
        await runTransaction(
          db,
          [SONGS_STORE, SONG_FILES_STORE],
          'readwrite',
          async (transaction) => {
            const songs = transaction.objectStore(SONGS_STORE);
            const files = transaction.objectStore(SONG_FILES_STORE);
            const record = await requestToPromise(
              songs.get(id) as IDBRequest<StoredSong | undefined>,
            );
            if (!record) throw new SongNotFoundError(id);
            await Promise.all([
              requestToPromise(songs.delete(id)),
              requestToPromise(files.delete(id)),
            ]);
          },
        );
      } catch (error) {
        if (error instanceof KarascopeStorageError) throw error;
        if (isQuotaExceededError(error)) throw new StorageQuotaError({ cause: error });
        throw mapStorageError(error);
      }
    },

    async listOrphanFiles(): Promise<OrphanSongFile[]> {
      try {
        return await runTransaction(
          db,
          [SONGS_STORE, SONG_FILES_STORE],
          'readonly',
          async (transaction) => {
            const songs = transaction.objectStore(SONGS_STORE);
            const files = transaction.objectStore(SONG_FILES_STORE);
            const [songKeys, fileRecords] = await Promise.all([
              requestToPromise(songs.getAllKeys()),
              requestToPromise(files.getAll() as IDBRequest<StoredSongFile[]>),
            ]);
            const songIds = new Set(songKeys.map((key) => String(key)));
            return fileRecords
              .filter((file) => !songIds.has(file.songId))
              .map((file): OrphanSongFile => {
                const blobs = [file.audio, file.vocal, file.instrumental].filter(
                  (blob): blob is Blob => blob instanceof Blob,
                );
                const audio = file.audio as Blob | undefined;
                const size = blobs.reduce(
                  (total, blob) => total + (Number.isFinite(blob.size) ? blob.size : 0),
                  0,
                );
                return {
                  songId: file.songId,
                  size,
                  mimeType:
                    audio && typeof audio.type === 'string' && audio.type.length > 0
                      ? audio.type
                      : 'application/octet-stream',
                };
              })
              .sort((a, b) => a.songId.localeCompare(b.songId));
          },
        );
      } catch (error) {
        if (error instanceof KarascopeStorageError) throw error;
        throw mapStorageError(error);
      }
    },

    async deleteOrphanFiles(songIds: readonly string[]): Promise<number> {
      const requested = Array.from(
        new Set(
          (Array.isArray(songIds) ? songIds : [])
            .filter((id): id is string => typeof id === 'string')
            .map((id) => id.trim())
            .filter((id) => id.length > 0),
        ),
      );
      if (requested.length === 0) return 0;
      try {
        return await runTransaction(
          db,
          [SONGS_STORE, SONG_FILES_STORE],
          'readwrite',
          async (transaction) => {
            const songs = transaction.objectStore(SONGS_STORE);
            const files = transaction.objectStore(SONG_FILES_STORE);
            let deleted = 0;
            for (const id of requested) {
              const song = await requestToPromise(
                songs.get(id) as IDBRequest<StoredSong | undefined>,
              );
              // Sécurité : ne jamais supprimer le blob d'une chanson encore valide.
              if (song) continue;
              const file = await requestToPromise(
                files.get(id) as IDBRequest<StoredSongFile | undefined>,
              );
              if (!file) continue;
              await requestToPromise(files.delete(id));
              deleted += 1;
            }
            return deleted;
          },
        );
      } catch (error) {
        if (error instanceof KarascopeStorageError) throw error;
        if (isQuotaExceededError(error)) throw new StorageQuotaError({ cause: error });
        throw mapStorageError(error);
      }
    },

    close(): void {
      db.close();
    },
  };
}

/** Supprime complètement une base Karascope (utile pour les tests et la réinitialisation). */
export function deleteKarascopeDatabase(
  databaseName: string = DATABASE_NAME,
  factory: IDBFactory | undefined = typeof globalThis.indexedDB !== 'undefined'
    ? globalThis.indexedDB
    : undefined,
): Promise<void> {
  if (!factory) {
    return Promise.reject(
      new StorageUnavailableError(
        "Le stockage local IndexedDB n'est pas disponible dans ce navigateur.",
      ),
    );
  }
  return new Promise<void>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.deleteDatabase(databaseName);
    } catch (error) {
      reject(mapStorageError(error));
      return;
    }
    request.onsuccess = () => resolve();
    request.onerror = () => reject(mapStorageError(request.error));
    request.onblocked = () =>
      reject(
        new StorageUnavailableError(
          'La base locale est encore ouverte dans un autre onglet. Fermez-le puis réessayez.',
        ),
      );
  });
}
