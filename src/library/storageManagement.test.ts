import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SongSummary } from '../song/types';
import { DEMO_SONG_ID } from '../song/demo';
import {
  deleteKarascopeDatabase,
  openSongStorage,
  SONG_FILES_STORE,
  SONGS_STORE,
  StorageQuotaError,
} from '../storage';
import { DemoDeletionError } from './library';
import {
  cleanupOrphanFiles,
  isQuotaStorageError,
  loadStorageOverview,
  removeStoredSong,
  storageErrorMessage,
} from './storageManagement';

function summary(overrides: Partial<SongSummary> = {}): SongSummary {
  return {
    id: 'chanson-1',
    title: 'Ma chanson',
    artist: 'Moi',
    duration: 42,
    hasLrc: true,
    audioFileName: 'ma-chanson.wav',
    audioMimeType: 'audio/wav',
    audioSize: 2048,
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

function openRawDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function rawRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function waitTransaction(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

afterEach(async () => {
  vi.restoreAllMocks();
});

describe('gestion du stockage — vue, suppression et orphelins (#42)', () => {
  it('charge tailles, orphelins, tri et repli sans API, et refuse la démo', async () => {
    const deleteSong = vi.fn(async () => undefined);
    const deleteOrphanFiles = vi.fn(async () => 1);
    const close = vi.fn();
    const storageFactory = vi.fn(async () => ({
      listSongs: async () => [
        summary({
          id: DEMO_SONG_ID,
          title: 'Au clair de la lune',
          audioSize: 1024,
          createdAt: '2025-12-01T00:00:00.000Z',
        }),
        summary({
          id: 'ancienne',
          title: 'Ancienne',
          audioSize: 1000,
          createdAt: '2026-01-01T10:00:00.000Z',
        }),
        summary({
          id: 'recente',
          title: 'Récente',
          audioSize: 2000,
          createdAt: '2026-03-01T10:00:00.000Z',
        }),
      ],
      deleteSong,
      listOrphanFiles: async () => [{ songId: 'orphelin-1', size: 3000, mimeType: 'audio/wav' }],
      deleteOrphanFiles,
      close,
    }));

    const overview = await loadStorageOverview({ storageFactory, storageManager: null });
    expect(overview.demo).toMatchObject({ id: DEMO_SONG_ID, isDemo: true, audioSize: 1024 });
    expect(overview.imported.map((song) => song.id)).toEqual(['recente', 'ancienne']);
    expect(overview.orphans).toEqual([{ songId: 'orphelin-1', size: 3000, mimeType: 'audio/wav' }]);
    expect(overview.usage).toMatchObject({
      source: 'fallback',
      usedBytes: 1024 + 1000 + 2000 + 3000,
      localBytes: 1024 + 1000 + 2000 + 3000,
      quotaBytes: null,
    });
    expect(overview.usage.fallbackReason).toMatch(/API d'estimation.*indisponible/i);
    expect(close).toHaveBeenCalledTimes(1);

    await expect(removeStoredSong(DEMO_SONG_ID, { storageFactory })).rejects.toBeInstanceOf(
      DemoDeletionError,
    );
    expect(deleteSong).not.toHaveBeenCalled();

    await removeStoredSong('recente', { storageFactory });
    expect(deleteSong).toHaveBeenCalledWith('recente');
    expect(close).toHaveBeenCalledTimes(2);

    expect(await cleanupOrphanFiles(['orphelin-1', 'orphelin-1'], { storageFactory })).toBe(1);
    expect(deleteOrphanFiles).toHaveBeenCalledWith(['orphelin-1']);
    expect(await cleanupOrphanFiles([], { storageFactory })).toBe(0);
    expect(deleteOrphanFiles).toHaveBeenCalledTimes(1);
  });

  it('produit un message français de quota expliquant comment libérer de l’espace', () => {
    const quota = new StorageQuotaError();
    expect(isQuotaStorageError(quota)).toBe(true);
    const message = storageErrorMessage(quota, 'repli');
    expect(message).toMatch(/espace de stockage du navigateur est plein/i);
    expect(message).toMatch(/supprimez une chanson importée/i);
    expect(message).toMatch(/fichiers orphelins/i);
    expect(message).toMatch(/libérer de l.espace/i);

    const domQuota = new DOMException('Quota dépassé', 'QuotaExceededError');
    expect(isQuotaStorageError(domQuota)).toBe(true);
    expect(storageErrorMessage(domQuota, 'repli')).toMatch(/libérer de l.espace/i);
    expect(storageErrorMessage(new Error('IndexedDB bloqué.'), 'repli')).toBe('IndexedDB bloqué.');
    expect(storageErrorMessage(null, 'Message de repli.')).toBe('Message de repli.');
  });

  it('supprime réellement une chanson et nettoie les orphelins avec fake-indexeddb', async () => {
    const databaseName = `karascope-storage-management-${Date.now()}`;
    const storage = await openSongStorage({ databaseName });
    const validAudio = new Blob(['audio-valide'], { type: 'audio/wav' });
    const removedAudio = new Blob(['audio-a-supprimer-plus-long'], { type: 'audio/wav' });
    await storage.createSong({
      chart: {
        schemaVersion: 1,
        id: 'valide',
        title: 'Valide',
        duration: 3,
        notes: [{ start: 0, end: 1, midi: 60 }],
      },
      audio: validAudio,
      audioFileName: 'valide.wav',
      lrcText: '[00:00.50]Valide',
    });
    await storage.createSong({
      chart: {
        schemaVersion: 1,
        id: 'a-supprimer',
        title: 'À supprimer',
        duration: 3,
        notes: [{ start: 0, end: 1, midi: 62 }],
      },
      audio: removedAudio,
      audioFileName: 'a-supprimer.wav',
      lrcText: '[00:00.50]À supprimer',
    });
    storage.close();

    const orphanAudio = new Blob(['audio-orphelin'], { type: 'audio/ogg' });
    const raw = await openRawDatabase(databaseName);
    const transaction = raw.transaction(SONG_FILES_STORE, 'readwrite');
    transaction.objectStore(SONG_FILES_STORE).put({ songId: 'orphelin-1', audio: orphanAudio });
    await waitTransaction(transaction);
    raw.close();

    const options = {
      storageFactory: () => openSongStorage({ databaseName }),
      storageManager: null,
    };
    const overview = await loadStorageOverview(options);
    expect(overview.imported.map((song) => song.id).sort()).toEqual(['a-supprimer', 'valide']);
    expect(overview.imported.find((song) => song.id === 'valide')?.audioSize).toBe(validAudio.size);
    expect(overview.orphans).toEqual([
      { songId: 'orphelin-1', size: orphanAudio.size, mimeType: 'audio/ogg' },
    ]);
    expect(overview.usage.usedBytes).toBe(validAudio.size + removedAudio.size + orphanAudio.size);

    await removeStoredSong('a-supprimer', options);
    let check = await openRawDatabase(databaseName);
    let songKeys = await rawRequest(
      check.transaction(SONGS_STORE, 'readonly').objectStore(SONGS_STORE).getAllKeys(),
    );
    let fileKeys = await rawRequest(
      check.transaction(SONG_FILES_STORE, 'readonly').objectStore(SONG_FILES_STORE).getAllKeys(),
    );
    check.close();
    expect(songKeys).toEqual(['valide']);
    expect(fileKeys.sort()).toEqual(['orphelin-1', 'valide']);

    expect(await cleanupOrphanFiles(['orphelin-1'], options)).toBe(1);
    check = await openRawDatabase(databaseName);
    songKeys = await rawRequest(
      check.transaction(SONGS_STORE, 'readonly').objectStore(SONGS_STORE).getAllKeys(),
    );
    fileKeys = await rawRequest(
      check.transaction(SONG_FILES_STORE, 'readonly').objectStore(SONG_FILES_STORE).getAllKeys(),
    );
    check.close();
    expect(songKeys).toEqual(['valide']);
    expect(fileKeys).toEqual(['valide']);
    expect((await loadStorageOverview(options)).orphans).toEqual([]);

    const reopened = await openSongStorage({ databaseName });
    const valid = await reopened.getSong('valide');
    expect(valid.title).toBe('Valide');
    expect(valid.lrcText).toBe('[00:00.50]Valide');
    expect(valid.chart.notes).toHaveLength(1);
    expect(await valid.audio.text()).toBe('audio-valide');
    reopened.close();
    await deleteKarascopeDatabase(databaseName);
  });
});
