import { DEMO_SONG_ID, isDemoSongId } from '../song/demo';
import type { SongSummary } from '../song/types';
import {
  isQuotaExceededError,
  openSongStorage,
  type OrphanSongFile,
  type SongStorage,
} from '../storage';
import {
  measureStorageUsage,
  type StorageManagerLike,
  type StorageUsage,
} from '../storage/storageUsage';
import { DemoDeletionError, demoLibraryCard, type LibrarySongCard } from './library';

type StorageManagementStorage = Pick<
  SongStorage,
  'listSongs' | 'deleteSong' | 'listOrphanFiles' | 'deleteOrphanFiles' | 'close'
>;

export interface StorageManagementOptions {
  /** Fabrique de stockage remplaçable dans les tests. */
  storageFactory?: () => Promise<StorageManagementStorage>;
  /** API d'estimation remplaçable dans les tests. */
  storageManager?: StorageManagerLike | null;
}

export interface StorageOverview {
  demo: LibrarySongCard;
  imported: LibrarySongCard[];
  usage: StorageUsage;
  orphans: OrphanSongFile[];
}

function toCard(summary: SongSummary, isDemo: boolean): LibrarySongCard {
  const card: LibrarySongCard = {
    id: summary.id,
    title: summary.title,
    duration: summary.duration,
    isDemo,
    hasLrc: summary.hasLrc,
    audioFileName: summary.audioFileName,
    audioSize: summary.audioSize,
    createdAt: summary.createdAt,
    updatedAt: summary.updatedAt,
  };
  if (summary.artist !== undefined) card.artist = summary.artist;
  if (summary.hasVocal) {
    card.hasVocal = true;
    card.vocalSize = summary.vocalSize ?? 0;
  }
  if (summary.hasInstrumental) {
    card.hasInstrumental = true;
    card.instrumentalSize = summary.instrumentalSize ?? 0;
  }
  if (summary.separation !== undefined) card.separation = summary.separation;
  return card;
}

function defaultStorageFactory(): Promise<StorageManagementStorage> {
  return openSongStorage();
}

function errorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  if (!('code' in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/** Vrai pour une erreur de quota quelle que soit sa provenance (IndexedDB, DOMException). */
export function isQuotaStorageError(error: unknown): boolean {
  return isQuotaExceededError(error) || errorCode(error) === 'STORAGE_QUOTA_EXCEEDED';
}

/**
 * Message français prêt à afficher pour une erreur de stockage. En cas de quota
 * dépassé, explique explicitement comment libérer de l'espace sur cette page.
 */
export function storageErrorMessage(error: unknown, fallback: string): string {
  if (isQuotaStorageError(error)) {
    return "L'espace de stockage du navigateur est plein. Pour libérer de l'espace, supprimez une chanson importée inutilisée ou nettoyez les fichiers orphelins ci-dessous, puis réessayez.";
  }
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return fallback;
}

/**
 * Charge vue complète du stockage : démo épinglée, chansons importées avec leur
 * taille, orphelins éventuels et estimation de l'espace (API navigateur ou repli
 * sur les blobs, orphelins inclus dans le repli).
 */
export async function loadStorageOverview(
  options: StorageManagementOptions = {},
): Promise<StorageOverview> {
  const factory = options.storageFactory ?? defaultStorageFactory;
  let storage: StorageManagementStorage | null = null;
  try {
    storage = await factory();
    const summaries = await storage.listSongs();
    const orphans = await storage.listOrphanFiles();
    const orphanBytes = orphans.reduce((total, orphan) => total + orphan.size, 0);
    const demoSummary = summaries.find((song) => song.id === DEMO_SONG_ID);
    const demo = demoSummary ? toCard(demoSummary, true) : demoLibraryCard();
    const imported = summaries
      .filter((song) => !isDemoSongId(song.id))
      .map((song) => toCard(song, false))
      .sort(
        (a, b) =>
          (b.createdAt ?? '').localeCompare(a.createdAt ?? '') ||
          a.title.localeCompare(b.title, 'fr') ||
          a.id.localeCompare(b.id),
      );
    const usage = await measureStorageUsage(summaries, {
      storageManager: options.storageManager,
      extraBytes: orphanBytes,
    });
    return { demo, imported, usage, orphans };
  } finally {
    try {
      storage?.close();
    } catch {
      // Fermeture idempotente.
    }
  }
}

/** Supprime une chanson importée (métadonnées et audio) ; refuse la démo épinglée. */
export async function removeStoredSong(
  songId: string,
  options: Pick<StorageManagementOptions, 'storageFactory'> = {},
): Promise<void> {
  if (isDemoSongId(songId)) throw new DemoDeletionError();
  const factory = options.storageFactory ?? defaultStorageFactory;
  let storage: StorageManagementStorage | null = null;
  try {
    storage = await factory();
    await storage.deleteSong(songId);
  } finally {
    try {
      storage?.close();
    } catch {
      // Fermeture idempotente.
    }
  }
}

/** Supprime les blobs orphelins confirmés sans toucher aux chansons valides. */
export async function cleanupOrphanFiles(
  songIds: readonly string[],
  options: Pick<StorageManagementOptions, 'storageFactory'> = {},
): Promise<number> {
  const uniqueIds = Array.from(new Set(songIds.filter((id) => typeof id === 'string')));
  if (uniqueIds.length === 0) return 0;
  const factory = options.storageFactory ?? defaultStorageFactory;
  let storage: StorageManagementStorage | null = null;
  try {
    storage = await factory();
    return await storage.deleteOrphanFiles(uniqueIds);
  } finally {
    try {
      storage?.close();
    } catch {
      // Fermeture idempotente.
    }
  }
}
