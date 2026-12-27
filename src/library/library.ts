import {
  DEMO_SONG_ARTIST,
  DEMO_SONG_DURATION,
  DEMO_SONG_FILE_NAME,
  DEMO_SONG_ID,
  DEMO_SONG_TITLE,
  isDemoSongId,
} from '../song/demo';
import { openSongStorage, type SongStorage } from '../storage';
import type { SongSeparation } from '../song/types';
import {
  measureStorageUsage,
  type StorageManagerLike,
  type StorageUsage,
} from '../storage/storageUsage';

export interface LibrarySongCard {
  id: string;
  title: string;
  artist?: string;
  duration: number;
  isDemo: boolean;
  hasLrc: boolean;
  audioFileName: string;
  audioSize: number;
  /** Vrai si un stem voix isolé est stocké (partition/paroles). */
  hasVocal?: boolean;
  vocalSize?: number;
  /** Vrai si un stem instrumental distinct est stocké (lecture en session). */
  hasInstrumental?: boolean;
  instrumentalSize?: number;
  /** Statut de séparation voix/instrumental. */
  separation?: SongSeparation;
  createdAt?: string;
  updatedAt?: string;
}

export interface LibraryData {
  demo: LibrarySongCard;
  imported: LibrarySongCard[];
  usage: StorageUsage;
}

type LibraryStorage = Pick<SongStorage, 'listSongs' | 'deleteSong' | 'close'>;

export interface LibraryOptions {
  storageFactory?: () => Promise<LibraryStorage>;
  storageManager?: StorageManagerLike | null;
}

export class DemoDeletionError extends Error {
  constructor() {
    super('La chanson de démonstration est épinglée et ne peut pas être supprimée.');
    this.name = 'DemoDeletionError';
  }
}

/** Carte de repli de la démo, utilisée avant chargement ou si IndexedDB échoue. */
export function demoLibraryCard(): LibrarySongCard {
  return {
    id: DEMO_SONG_ID,
    title: DEMO_SONG_TITLE,
    artist: DEMO_SONG_ARTIST,
    duration: DEMO_SONG_DURATION,
    isDemo: true,
    hasLrc: true,
    audioFileName: DEMO_SONG_FILE_NAME,
    audioSize: 0,
    separation: { status: 'mix' },
  };
}

async function defaultStorageFactory(): Promise<LibraryStorage> {
  return openSongStorage();
}

/**
 * Charge uniquement les métadonnées de la bibliothèque : la démo épinglée
 * (depuis le stockage si présente, sinon ses métadonnées statiques) et les
 * chansons importées triées par date d'ajout décroissante.
 */
export async function loadLibrary(options: LibraryOptions = {}): Promise<LibraryData> {
  const factory = options.storageFactory ?? defaultStorageFactory;
  let storage: LibraryStorage | null = null;
  try {
    storage = await factory();
    const summaries = await storage.listSongs();
    const demoSummary = summaries.find((song) => song.id === DEMO_SONG_ID);
    const demo: LibrarySongCard = demoSummary
      ? {
          id: demoSummary.id,
          title: demoSummary.title,
          ...(demoSummary.artist !== undefined ? { artist: demoSummary.artist } : {}),
          duration: demoSummary.duration,
          isDemo: true,
          hasLrc: demoSummary.hasLrc,
          audioFileName: demoSummary.audioFileName,
          audioSize: demoSummary.audioSize,
          ...(demoSummary.hasVocal
            ? { hasVocal: true, vocalSize: demoSummary.vocalSize ?? 0 }
            : {}),
          ...(demoSummary.hasInstrumental
            ? { hasInstrumental: true, instrumentalSize: demoSummary.instrumentalSize ?? 0 }
            : {}),
          ...(demoSummary.separation ? { separation: demoSummary.separation } : {}),
          createdAt: demoSummary.createdAt,
          updatedAt: demoSummary.updatedAt,
        }
      : { ...demoLibraryCard(), separation: { status: 'mix' } };
    const imported = summaries
      .filter((song) => !isDemoSongId(song.id))
      .map((song): LibrarySongCard => ({
        id: song.id,
        title: song.title,
        ...(song.artist !== undefined ? { artist: song.artist } : {}),
        duration: song.duration,
        isDemo: false,
        hasLrc: song.hasLrc,
        audioFileName: song.audioFileName,
        audioSize: song.audioSize,
        ...(song.hasVocal ? { hasVocal: true, vocalSize: song.vocalSize ?? 0 } : {}),
        ...(song.hasInstrumental
          ? { hasInstrumental: true, instrumentalSize: song.instrumentalSize ?? 0 }
          : {}),
        ...(song.separation ? { separation: song.separation } : {}),
        createdAt: song.createdAt,
        updatedAt: song.updatedAt,
      }))
      .sort(
        (a, b) =>
          (b.createdAt ?? '').localeCompare(a.createdAt ?? '') ||
          a.title.localeCompare(b.title, 'fr') ||
          a.id.localeCompare(b.id),
      );
    const usage = await measureStorageUsage(summaries, {
      storageManager: options.storageManager,
    });
    return { demo, imported, usage };
  } finally {
    try {
      storage?.close();
    } catch {
      // Fermeture idempotente.
    }
  }
}

/** Supprime une chanson importée ; la démo épinglée est refusée explicitement. */
export async function deleteLibrarySong(
  songId: string,
  options: Pick<LibraryOptions, 'storageFactory'> = {},
): Promise<void> {
  if (isDemoSongId(songId)) throw new DemoDeletionError();
  const factory = options.storageFactory ?? defaultStorageFactory;
  let storage: LibraryStorage | null = null;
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

/** Construit l'URL de session pour chanter une chanson précise de la bibliothèque. */
export function sessionUrlForSong(songId: string): string {
  return `/session?song=${encodeURIComponent(songId)}`;
}
