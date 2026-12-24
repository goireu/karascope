import { describe, expect, it, vi } from 'vitest';
import type { SongSummary } from '../song/types';
import { DEMO_SONG_ID, DEMO_SONG_TITLE, isDemoSongId } from '../song/demo';
import { DemoDeletionError, deleteLibrarySong, loadLibrary, sessionUrlForSong } from './library';
import {
  formatBytes,
  formatPercent,
  localFilesBytes,
  measureStorageUsage,
} from '../storage/storageUsage';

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

describe('bibliothèque locale — chargement et tri', () => {
  it('épingle la démo et trie les chansons importées par date d’ajout décroissante', async () => {
    const close = vi.fn();
    const listSongs = vi.fn(async () => [
      summary({
        id: DEMO_SONG_ID,
        title: DEMO_SONG_TITLE,
        artist: 'Traditionnel',
        duration: 45,
        createdAt: '2025-12-01T00:00:00.000Z',
      }),
      summary({
        id: 'ancienne',
        title: 'Ancienne',
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-02-01T10:00:00.000Z',
      }),
      summary({
        id: 'recente',
        title: 'Récente',
        createdAt: '2026-03-01T10:00:00.000Z',
        updatedAt: '2026-03-01T10:00:00.000Z',
      }),
    ]);
    const data = await loadLibrary({
      storageFactory: async () => ({ listSongs, deleteSong: vi.fn(), close }),
      storageManager: null,
    });
    expect(data.demo).toMatchObject({ id: DEMO_SONG_ID, isDemo: true, duration: 45 });
    expect(data.imported.map((song) => song.id)).toEqual(['recente', 'ancienne']);
    expect(data.imported.every((song) => !song.isDemo)).toBe(true);
    expect(data.usage.source).toBe('fallback');
    expect(close).toHaveBeenCalled();
  });

  it('affiche la démo de repli quand le stockage est vide', async () => {
    const data = await loadLibrary({
      storageFactory: async () => ({
        listSongs: async () => [],
        deleteSong: vi.fn(),
        close: vi.fn(),
      }),
      storageManager: { estimate: async () => ({ usage: 500, quota: 1000 }) },
    });
    expect(data.demo).toMatchObject({
      id: DEMO_SONG_ID,
      title: 'Au clair de la lune',
      artist: 'Traditionnel',
      duration: 45,
      isDemo: true,
    });
    expect(data.imported).toEqual([]);
    expect(data.usage).toMatchObject({
      source: 'api',
      usedBytes: 500,
      quotaBytes: 1000,
      ratio: 0.5,
    });
  });

  it('refuse la suppression de la démo et transmet les autres suppressions', async () => {
    const deleteSong = vi.fn(async () => undefined);
    const close = vi.fn();
    await expect(
      deleteLibrarySong(DEMO_SONG_ID, {
        storageFactory: async () => ({ listSongs: vi.fn(), deleteSong, close }),
      }),
    ).rejects.toBeInstanceOf(DemoDeletionError);
    expect(deleteSong).not.toHaveBeenCalled();

    expect(isDemoSongId(DEMO_SONG_ID)).toBe(true);
    expect(isDemoSongId('autre')).toBe(false);
    await deleteLibrarySong('chanson-1', {
      storageFactory: async () => ({ listSongs: vi.fn(), deleteSong, close }),
    });
    expect(deleteSong).toHaveBeenCalledWith('chanson-1');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('construit une URL de session encodée pour la chanson choisie', () => {
    expect(sessionUrlForSong('demo-au-clair-de-la-lune')).toBe(
      '/session?song=demo-au-clair-de-la-lune',
    );
    expect(sessionUrlForSong('a b/c')).toBe('/session?song=a%20b%2Fc');
  });
});

describe('estimation du stockage et formats français', () => {
  it('utilise navigator.storage.estimate quand l’API est disponible', async () => {
    const usage = await measureStorageUsage([{ audioSize: 1000 }], {
      storageManager: { estimate: async () => ({ usage: 8000, quota: 40000 }) },
    });
    expect(usage).toMatchObject({
      source: 'api',
      usedBytes: 8000,
      quotaBytes: 40000,
      ratio: 0.2,
      localBytes: 1000,
    });
  });

  it('retombe sur la somme des blobs avec une mention claire sans API', async () => {
    const usage = await measureStorageUsage([{ audioSize: 1500 }, { audioSize: 2500 }], {
      storageManager: null,
      extraBytes: 1000,
    });
    expect(usage).toMatchObject({
      source: 'fallback',
      usedBytes: 5000,
      quotaBytes: null,
      ratio: null,
      localBytes: 5000,
    });
    expect(usage.fallbackReason).toMatch(/API d'estimation.*indisponible/i);

    const failed = await measureStorageUsage([{ audioSize: 42 }], {
      storageManager: {
        estimate: async () => {
          throw new Error('refus');
        },
      },
    });
    expect(failed.source).toBe('fallback');
    expect(failed.usedBytes).toBe(42);
  });

  it('formate les tailles en octets, Ko et Mo et les pourcentages', () => {
    expect(formatBytes(0)).toBe('0 octet');
    expect(formatBytes(1)).toBe('1 octet');
    expect(formatBytes(512)).toBe('512 octets');
    expect(formatBytes(2048)).toBe('2 Ko');
    expect(formatBytes(1536)).toBe('1,5 Ko');
    expect(formatBytes(4.3 * 1024 * 1024)).toMatch(/Mo$/);
    expect(formatBytes(Number.NaN)).toBe('0 octet');
    expect(formatPercent(0.5)).toBe('50 %');
    expect(formatPercent(null)).toBe('—');
    expect(localFilesBytes([{ audioSize: 10 }, { audioSize: -2 }])).toBe(10);
  });
});
