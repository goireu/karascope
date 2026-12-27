import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDemoSongDraft, DEMO_AUDIO_FILE, DEMO_CHART_FILE, DEMO_LRC_FILE } from '../song/demo';
import type { SongDraft } from '../song/types';
import { ChartValidationError } from '../song/validation';
import { validChart, validMinimalChart } from '../song/__fixtures__/charts';
import {
  deleteKarascopeDatabase,
  InvalidSongDataError,
  openSongStorage,
  SONG_FILES_STORE,
  SONGS_STORE,
  SongAlreadyExistsError,
  SongNotFoundError,
  StorageCorruptionError,
  StorageQuotaError,
  type SongStorage,
} from './index';

const openStorages: SongStorage[] = [];
const databaseNames: string[] = [];
let databaseCounter = 0;

function nextDatabaseName(label: string): string {
  databaseCounter += 1;
  const name = `karascope-test-${label}-${databaseCounter}`;
  databaseNames.push(name);
  return name;
}

async function openTestStorage(options: Parameters<typeof openSongStorage>[0] = {}) {
  const databaseName = options.databaseName ?? nextDatabaseName('db');
  if (!databaseNames.includes(databaseName)) databaseNames.push(databaseName);
  const storage = await openSongStorage({ ...options, databaseName });
  openStorages.push(storage);
  return storage;
}

afterEach(async () => {
  while (openStorages.length > 0) {
    openStorages.pop()?.close();
  }
  while (databaseNames.length > 0) {
    const name = databaseNames.pop();
    if (name) await deleteKarascopeDatabase(name, indexedDB);
  }
  vi.restoreAllMocks();
});

function makeDraft(overrides: Partial<SongDraft> = {}): SongDraft {
  return {
    chart: { ...validChart, id: 'chanson-1', title: 'Ma chanson' },
    audio: new Blob(['RIFF-audio-test'], { type: 'audio/wav' }),
    audioFileName: 'ma-chanson.wav',
    lrcText: '[ti:Ma chanson]\n[00:00.50]Bonjour le monde\n',
    ...overrides,
  };
}

function createClock() {
  const stamps = [
    '2026-01-01T10:00:00.000Z',
    '2026-01-02T11:30:00.000Z',
    '2026-01-03T12:45:00.000Z',
  ];
  let index = 0;
  return () => new Date(stamps[Math.min(index++, stamps.length - 1)] ?? stamps[0] ?? 0);
}

async function blobBytes(blob: Blob): Promise<number[]> {
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
}

function openRawDatabase(name: string, version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version);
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

describe('openSongStorage — CRUD', () => {
  it('crée, lit, liste, met à jour et supprime une chanson sans altérer ses fichiers', async () => {
    const clock = createClock();
    const storage = await openTestStorage({ now: clock });
    const draft = makeDraft();

    const created = await storage.createSong(draft);
    expect(created).toMatchObject({
      id: 'chanson-1',
      title: 'Ma chanson',
      artist: 'Artiste test',
      duration: 12.5,
      audioFileName: 'ma-chanson.wav',
      audioMimeType: 'audio/wav',
      audioSize: draft.audio.size,
      lrcText: draft.lrcText,
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-01T10:00:00.000Z',
    });
    expect(created.chart).toEqual(draft.chart);
    expect(await blobBytes(created.audio)).toEqual(await blobBytes(draft.audio));

    const loaded = await storage.getSong('chanson-1');
    expect(loaded.chart).toEqual(draft.chart);
    expect(loaded.lrcText).toBe(draft.lrcText);
    expect(loaded.audio.type).toBe('audio/wav');
    expect(loaded.audio.size).toBe(draft.audio.size);
    expect(await blobBytes(loaded.audio)).toEqual(await blobBytes(draft.audio));

    const list = await storage.listSongs();
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      id: 'chanson-1',
      title: 'Ma chanson',
      artist: 'Artiste test',
      duration: 12.5,
      hasLrc: true,
      audioFileName: 'ma-chanson.wav',
      audioMimeType: 'audio/wav',
      audioSize: draft.audio.size,
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-01T10:00:00.000Z',
    });
    expect('audio' in (list[0] as object)).toBe(false);

    const nextAudio = new Blob(['RIFF-audio-modifie-plus-long'], { type: 'audio/x-wav' });
    const nextChart = { ...draft.chart, title: 'Titre modifié', duration: 15 };
    const updated = await storage.updateSong('chanson-1', {
      chart: nextChart,
      audio: nextAudio,
      audioFileName: 'titre-modifie.wav',
      lrcText: '[00:00.25]Paroles mises à jour',
    });
    expect(updated).toMatchObject({
      title: 'Titre modifié',
      duration: 15,
      audioFileName: 'titre-modifie.wav',
      audioMimeType: 'audio/x-wav',
      audioSize: nextAudio.size,
      lrcText: '[00:00.25]Paroles mises à jour',
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-02T11:30:00.000Z',
    });
    expect(updated.chart).toEqual(nextChart);
    expect(await blobBytes(updated.audio)).toEqual(await blobBytes(nextAudio));

    const withoutLrc = await storage.updateSong('chanson-1', { lrcText: null });
    expect(withoutLrc.lrcText).toBeUndefined();
    expect(withoutLrc.updatedAt).toBe('2026-01-03T12:45:00.000Z');
    expect(withoutLrc.title).toBe('Titre modifié');
    expect(await blobBytes(withoutLrc.audio)).toEqual(await blobBytes(nextAudio));
    const summaries = await storage.listSongs();
    expect(summaries[0]?.hasLrc).toBe(false);

    await storage.deleteSong('chanson-1');
    await expect(storage.getSong('chanson-1')).rejects.toBeInstanceOf(SongNotFoundError);
    expect(await storage.listSongs()).toEqual([]);
  });

  it('refuse un identifiant déjà présent sans écraser la chanson existante', async () => {
    const storage = await openTestStorage();
    const draft = makeDraft();
    await storage.createSong(draft);

    const duplicate = makeDraft({
      chart: { ...draft.chart, title: 'Doublon' },
      audio: new Blob(['autre-audio'], { type: 'audio/wav' }),
    });
    await expect(storage.createSong(duplicate)).rejects.toMatchObject({
      name: 'SongAlreadyExistsError',
      code: 'SONG_ALREADY_EXISTS',
      songId: 'chanson-1',
    });
    await expect(storage.createSong(duplicate)).rejects.toBeInstanceOf(SongAlreadyExistsError);

    const loaded = await storage.getSong('chanson-1');
    expect(loaded.title).toBe('Ma chanson');
    expect(await blobBytes(loaded.audio)).toEqual(await blobBytes(draft.audio));
    expect(await storage.listSongs()).toHaveLength(1);
  });

  it('lève une erreur typée pour une chanson inexistante (lecture, mise à jour, suppression)', async () => {
    const storage = await openTestStorage();

    await expect(storage.getSong('absente')).rejects.toMatchObject({
      name: 'SongNotFoundError',
      code: 'SONG_NOT_FOUND',
      songId: 'absente',
    });
    await expect(storage.deleteSong('absente')).rejects.toBeInstanceOf(SongNotFoundError);
    await expect(
      storage.updateSong('absente', {
        chart: { ...validChart, id: 'absente', title: 'Absente' },
      }),
    ).rejects.toBeInstanceOf(SongNotFoundError);
    expect(await storage.listSongs()).toEqual([]);
  });

  it('liste les chansons de la plus récemment modifiée à la plus ancienne', async () => {
    const clock = createClock();
    const storage = await openTestStorage({ now: clock });
    await storage.createSong(
      makeDraft({
        chart: { ...validChart, id: 'ancienne', title: 'Ancienne' },
        audioFileName: 'ancienne.wav',
      }),
    );
    await storage.createSong(
      makeDraft({
        chart: { ...validMinimalChart, id: 'recente', title: 'Récente' },
        audioFileName: 'recente.wav',
        lrcText: undefined,
      }),
    );
    // Troisième appel à l'horloge pour la mise à jour de la première chanson.
    await storage.updateSong('ancienne', {
      chart: { ...validChart, id: 'ancienne', title: 'Ancienne modifiée' },
    });
    const list = await storage.listSongs();
    expect(list.map((song) => song.id)).toEqual(['ancienne', 'recente']);
    expect(list[0]?.hasLrc).toBe(true);
    expect(list[1]?.hasLrc).toBe(false);
  });

  it('valide les entrées avant d’écrire', async () => {
    const storage = await openTestStorage();
    await expect(
      storage.createSong(
        makeDraft({
          chart: { ...validChart, id: 'invalide', duration: -2 },
        }),
      ),
    ).rejects.toBeInstanceOf(ChartValidationError);
    await expect(storage.createSong(makeDraft({ audioFileName: '   ' }))).rejects.toBeInstanceOf(
      InvalidSongDataError,
    );

    const draft = makeDraft();
    await storage.createSong(draft);
    await expect(
      storage.updateSong('chanson-1', {
        chart: { ...draft.chart, id: 'autre-id' },
      }),
    ).rejects.toBeInstanceOf(InvalidSongDataError);
    await expect(storage.updateSong('chanson-1', { audioFileName: '' })).rejects.toBeInstanceOf(
      InvalidSongDataError,
    );
  });
});

describe('openSongStorage — migration et intégrité', () => {
  it('migre une base v1 (audio inline) vers v2 sans perte', async () => {
    const name = nextDatabaseName('migration');
    const legacyAudio = new Blob(['RIFF-legacy-audio'], { type: 'audio/wav' });
    const legacyChart = { ...validChart, id: 'legacy-1', title: 'Ancienne chanson' };

    const legacyDb = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(SONGS_STORE, { keyPath: 'id' });
        store.put({
          id: 'legacy-1',
          chart: legacyChart,
          lrc: '[ti:Ancienne chanson]\n[00:00.50]Bonjour le monde\n',
          audio: legacyAudio,
          audioFileName: 'legacy.wav',
          audioMimeType: 'audio/wav',
          createdAt: '2025-05-01T08:00:00.000Z',
          updatedAt: '2025-05-02T09:00:00.000Z',
        });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    legacyDb.close();

    const storage = await openTestStorage({ databaseName: name });
    const migrated = await storage.getSong('legacy-1');
    expect(migrated).toMatchObject({
      id: 'legacy-1',
      title: 'Ancienne chanson',
      lrcText: '[ti:Ancienne chanson]\n[00:00.50]Bonjour le monde\n',
      audioFileName: 'legacy.wav',
      audioMimeType: 'audio/wav',
      audioSize: legacyAudio.size,
      createdAt: '2025-05-01T08:00:00.000Z',
      updatedAt: '2025-05-02T09:00:00.000Z',
    });
    expect(migrated.chart).toEqual(legacyChart);
    expect(await blobBytes(migrated.audio)).toEqual(await blobBytes(legacyAudio));
    expect((await storage.listSongs())[0]).toMatchObject({ id: 'legacy-1', hasLrc: true });

    storage.close();
    const raw = await openRawDatabase(name);
    expect(Array.from(raw.objectStoreNames).sort()).toEqual([SONGS_STORE, SONG_FILES_STORE].sort());
    const readTx = raw.transaction([SONGS_STORE, SONG_FILES_STORE], 'readonly');
    const storedRecord = await rawRequest(
      readTx.objectStore(SONGS_STORE).get('legacy-1') as IDBRequest<Record<string, unknown>>,
    );
    const storedFile = await rawRequest(
      readTx.objectStore(SONG_FILES_STORE).get('legacy-1') as IDBRequest<{ audio: Blob }>,
    );
    expect(storedRecord.audio).toBeUndefined();
    expect(storedRecord.lrc).toBeUndefined();
    expect(storedRecord.lrcText).toBe('[ti:Ancienne chanson]\n[00:00.50]Bonjour le monde\n');
    expect(await blobBytes(storedFile.audio)).toEqual(await blobBytes(legacyAudio));
    raw.close();
  });

  it('signale des données audio manquantes comme une corruption du stockage', async () => {
    const name = nextDatabaseName('corruption');
    const storage = await openTestStorage({ databaseName: name });
    await storage.createSong(makeDraft());
    storage.close();

    const raw = await openRawDatabase(name);
    const tx = raw.transaction(SONG_FILES_STORE, 'readwrite');
    tx.objectStore(SONG_FILES_STORE).delete('chanson-1');
    await waitTransaction(tx);
    raw.close();

    const reopened = await openTestStorage({ databaseName: name });
    await expect(reopened.getSong('chanson-1')).rejects.toMatchObject({
      name: 'StorageCorruptionError',
      code: 'STORAGE_CORRUPTED',
    });
    await expect(reopened.getSong('chanson-1')).rejects.toBeInstanceOf(StorageCorruptionError);
  });

  it('signale une partition stockée invalide comme une corruption du stockage', async () => {
    const name = nextDatabaseName('chart-corrompu');
    const storage = await openTestStorage({ databaseName: name });
    await storage.createSong(makeDraft());
    storage.close();

    const raw = await openRawDatabase(name);
    const tx = raw.transaction(SONGS_STORE, 'readwrite');
    const record = (await rawRequest(tx.objectStore(SONGS_STORE).get('chanson-1'))) as Record<
      string,
      unknown
    >;
    await rawRequest(
      tx.objectStore(SONGS_STORE).put({ ...record, chart: { schemaVersion: 1, notes: 'cassé' } }),
    );
    await waitTransaction(tx);
    raw.close();

    const reopened = await openTestStorage({ databaseName: name });
    await expect(reopened.getSong('chanson-1')).rejects.toMatchObject({
      name: 'StorageCorruptionError',
      code: 'STORAGE_CORRUPTED',
    });
    await expect(
      reopened.updateSong('chanson-1', { audioFileName: 'x.wav' }),
    ).rejects.toBeInstanceOf(StorageCorruptionError);
  });
});

describe('openSongStorage — quota', () => {
  it('convertit un dépassement de quota à la création en StorageQuotaError lisible', async () => {
    const storage = await openTestStorage();
    const originalAdd = IDBObjectStore.prototype.add;
    const addSpy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (this.name === SONG_FILES_STORE) {
        throw new DOMException('Quota dépassé', 'QuotaExceededError');
      }
      return Reflect.apply(
        originalAdd,
        this,
        key === undefined ? [value] : [value, key],
      ) as IDBRequest<IDBValidKey>;
    });

    let caught: unknown;
    try {
      await storage.createSong(makeDraft());
    } catch (error) {
      caught = error;
    }
    addSpy.mockRestore();
    expect(caught).toBeInstanceOf(StorageQuotaError);
    expect(caught).toMatchObject({
      name: 'StorageQuotaError',
      code: 'STORAGE_QUOTA_EXCEEDED',
    });
    expect((caught as StorageQuotaError).message).toMatch(/stockage du navigateur est plein/i);
    expect((caught as StorageQuotaError).message).toMatch(/Supprimez une chanson/i);

    // La transaction avortée n'a rien laissé derrière elle.
    expect(await storage.listSongs()).toEqual([]);
    const retried = await storage.createSong(makeDraft());
    expect(retried.id).toBe('chanson-1');
  });

  it('convertit un dépassement de quota à la mise à jour et conserve l’ancienne version', async () => {
    const storage = await openTestStorage();
    const original = makeDraft();
    await storage.createSong(original);
    const originalPut = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (this.name === SONGS_STORE) {
        throw new DOMException('Quota dépassé', 'QuotaExceededError');
      }
      return Reflect.apply(
        originalPut,
        this,
        key === undefined ? [value] : [value, key],
      ) as IDBRequest<IDBValidKey>;
    });

    await expect(
      storage.updateSong('chanson-1', {
        chart: { ...original.chart, title: 'Ne doit pas être enregistré' },
      }),
    ).rejects.toBeInstanceOf(StorageQuotaError);

    vi.restoreAllMocks();
    const loaded = await storage.getSong('chanson-1');
    expect(loaded.title).toBe('Ma chanson');
    expect(await blobBytes(loaded.audio)).toEqual(await blobBytes(original.audio));
  });
});

describe('openSongStorage — démo réelle', () => {
  it('enregistre puis relit la chanson démo générée sans altération', async () => {
    const demoDir = resolve(process.cwd(), 'public', 'demo');
    const chart = JSON.parse(readFileSync(resolve(demoDir, DEMO_CHART_FILE), 'utf8')) as unknown;
    const lrcText = readFileSync(resolve(demoDir, DEMO_LRC_FILE), 'utf8');
    const wavBytes = readFileSync(resolve(demoDir, DEMO_AUDIO_FILE));
    const audio = new Blob([wavBytes], { type: 'audio/wav' });
    const draft = createDemoSongDraft({ chart, lrcText, audio });

    const storage = await openTestStorage();
    const created = await storage.createSong(draft);
    expect(created.id).toBe('demo-au-clair-de-la-lune');
    expect(created.title).toBe('Au clair de la lune');
    expect(created.audioSize).toBe(wavBytes.length);
    expect(created.audioMimeType).toBe('audio/wav');

    const loaded = await storage.getSong(created.id);
    expect(loaded.chart).toEqual(draft.chart);
    expect(loaded.lrcText).toBe(lrcText);
    expect(loaded.audio.size).toBe(wavBytes.length);
    expect(await blobBytes(loaded.audio)).toEqual(Array.from(wavBytes));

    const summaries = await storage.listSongs();
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({
      id: 'demo-au-clair-de-la-lune',
      title: 'Au clair de la lune',
      artist: 'Traditionnel',
      duration: 45,
      hasLrc: true,
      audioFileName: DEMO_AUDIO_FILE,
      audioSize: wavBytes.length,
    });
  });
});

describe('openSongStorage — suppression complète et orphelins (#42)', () => {
  it('supprime métadonnées, audio, LRC et partition dans la même transaction', async () => {
    const databaseName = nextDatabaseName('suppression-complete');
    const storage = await openTestStorage({ databaseName });
    await storage.createSong(makeDraft());

    const before = await openRawDatabase(databaseName);
    const beforeSongs = await rawRequest(
      before.transaction(SONGS_STORE, 'readonly').objectStore(SONGS_STORE).getAll(),
    );
    const beforeFiles = await rawRequest(
      before.transaction(SONG_FILES_STORE, 'readonly').objectStore(SONG_FILES_STORE).getAll(),
    );
    before.close();
    expect(beforeSongs).toHaveLength(1);
    expect(beforeFiles).toHaveLength(1);
    expect((beforeSongs[0] as { lrcText?: string }).lrcText).toBeTruthy();
    expect((beforeSongs[0] as { chart?: unknown }).chart).toBeTruthy();

    await storage.deleteSong('chanson-1');

    const after = await openRawDatabase(databaseName);
    const afterSongs = await rawRequest(
      after.transaction(SONGS_STORE, 'readonly').objectStore(SONGS_STORE).getAll(),
    );
    const afterFiles = await rawRequest(
      after.transaction(SONG_FILES_STORE, 'readonly').objectStore(SONG_FILES_STORE).getAll(),
    );
    after.close();
    expect(afterSongs).toEqual([]);
    expect(afterFiles).toEqual([]);
    expect(await storage.listSongs()).toEqual([]);
  });

  it('liste puis supprime les blobs orphelins sans toucher aux chansons valides', async () => {
    const databaseName = nextDatabaseName('orphelins');
    const storage = await openTestStorage({ databaseName });
    await storage.createSong(
      makeDraft({ chart: { ...validChart, id: 'valide', title: 'Chanson valide' } }),
    );

    const orphanAudio = new Blob(['audio-orphelin-plus-long'], { type: 'audio/ogg' });
    const raw = await openRawDatabase(databaseName);
    const transaction = raw.transaction(SONG_FILES_STORE, 'readwrite');
    transaction.objectStore(SONG_FILES_STORE).put({ songId: 'orphelin-1', audio: orphanAudio });
    await waitTransaction(transaction);
    raw.close();

    const orphans = await storage.listOrphanFiles();
    expect(orphans).toEqual([
      { songId: 'orphelin-1', size: orphanAudio.size, mimeType: 'audio/ogg' },
    ]);

    const deleted = await storage.deleteOrphanFiles([
      'orphelin-1',
      'valide',
      'inconnu',
      'orphelin-1',
    ]);
    expect(deleted).toBe(1);
    expect(await storage.listOrphanFiles()).toEqual([]);
    expect(await storage.deleteOrphanFiles([])).toBe(0);

    const valid = await storage.getSong('valide');
    expect(valid.title).toBe('Chanson valide');
    expect(valid.lrcText).toBeTruthy();
    expect(await storage.listSongs()).toHaveLength(1);

    const check = await openRawDatabase(databaseName);
    const fileKeys = await rawRequest(
      check.transaction(SONG_FILES_STORE, 'readonly').objectStore(SONG_FILES_STORE).getAllKeys(),
    );
    check.close();
    expect(fileKeys).toEqual(['valide']);
  });
});

describe('openSongStorage — stems voix et instrumental (#81)', () => {
  it('stocke et relit les deux streams avec leurs tailles et le statut de séparation', async () => {
    const storage = await openTestStorage();
    const draft = makeDraft({
      vocal: new Blob(['RIFF-vocals'], { type: 'audio/wav' }),
      vocalFileName: 'vocals.wav',
      instrumental: new Blob(['RIFF-instrumental'], { type: 'audio/wav' }),
      instrumentalFileName: 'instrumental.wav',
      separation: {
        status: 'separated',
        engine: 'demucs',
        instrumentalSource: 'sum-accompaniment',
      },
    });
    const created = await storage.createSong(draft);
    expect(created.vocal).toBeInstanceOf(Blob);
    expect(created.instrumental).toBeInstanceOf(Blob);
    expect(created.vocalFileName).toBe('vocals.wav');
    expect(created.instrumentalFileName).toBe('instrumental.wav');
    expect(created.separation).toEqual({
      status: 'separated',
      engine: 'demucs',
      instrumentalSource: 'sum-accompaniment',
    });
    expect(await blobBytes(created.vocal!)).toEqual(await blobBytes(draft.vocal!));
    expect(await blobBytes(created.instrumental!)).toEqual(await blobBytes(draft.instrumental!));

    const loaded = await storage.getSong('chanson-1');
    expect(await blobBytes(loaded.vocal!)).toEqual(await blobBytes(draft.vocal!));
    expect(await blobBytes(loaded.instrumental!)).toEqual(await blobBytes(draft.instrumental!));

    const summary = (await storage.listSongs())[0]!;
    expect(summary).toMatchObject({
      hasVocal: true,
      vocalSize: draft.vocal!.size,
      hasInstrumental: true,
      instrumentalSize: draft.instrumental!.size,
      separation: { status: 'separated' },
    });
  });

  it('conserve le mix sans stems pour une chanson historique (v2) après migration v3', async () => {
    const name = nextDatabaseName('stems-legacy-v2');
    const legacyAudio = new Blob(['RIFF-legacy-mix'], { type: 'audio/wav' });
    const legacyChart = { ...validChart, id: 'legacy-v2', title: 'Chanson v2' };
    const legacyDb = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 2);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(SONGS_STORE, { keyPath: 'id' });
        request.result.createObjectStore(SONG_FILES_STORE, { keyPath: 'songId' });
      };
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction([SONGS_STORE, SONG_FILES_STORE], 'readwrite');
        tx.objectStore(SONGS_STORE).put({
          id: 'legacy-v2',
          chart: legacyChart,
          audioFileName: 'mix-v2.wav',
          audioMimeType: 'audio/wav',
          audioSize: legacyAudio.size,
          lrcText: '[00:01.00]Bonjour\n',
          createdAt: '2025-06-01T08:00:00.000Z',
          updatedAt: '2025-06-01T08:00:00.000Z',
        });
        tx.objectStore(SONG_FILES_STORE).put({ songId: 'legacy-v2', audio: legacyAudio });
        tx.oncomplete = () => resolve(db);
        tx.onerror = () => reject(tx.error);
      };
      request.onerror = () => reject(request.error);
    });
    legacyDb.close();

    const storage = await openTestStorage({ databaseName: name });
    const migrated = await storage.getSong('legacy-v2');
    expect(migrated.vocal).toBeUndefined();
    expect(migrated.instrumental).toBeUndefined();
    expect(migrated.separation).toBeUndefined();
    expect(await blobBytes(migrated.audio)).toEqual(await blobBytes(legacyAudio));
    const summary = (await storage.listSongs())[0]!;
    expect(summary.hasVocal).toBeUndefined();
    expect(summary.hasInstrumental).toBeUndefined();
  });

  it('met à jour ou retire les stems et compte les blobs orphelins avec leurs stems', async () => {
    const storage = await openTestStorage();
    const draft = makeDraft({
      vocal: new Blob(['RIFF-v'], { type: 'audio/wav' }),
      instrumental: new Blob(['RIFF-i'], { type: 'audio/wav' }),
      separation: { status: 'separated' },
    });
    await storage.createSong(draft);
    const updated = await storage.updateSong('chanson-1', {
      vocal: null,
      separation: { status: 'fallback', engine: 'mix' },
    });
    expect(updated.vocal).toBeUndefined();
    expect(updated.instrumental).toBeInstanceOf(Blob);
    expect(updated.separation).toEqual({ status: 'fallback', engine: 'mix' });
    const summary = (await storage.listSongs())[0]!;
    expect(summary.hasVocal).toBeUndefined();
    expect(summary.hasInstrumental).toBe(true);

    // Fichier orphelin contenant plusieurs streams : taille cumulée.
    const raw = await openRawDatabase(storage.databaseName);
    const tx = raw.transaction([SONG_FILES_STORE], 'readwrite');
    tx.objectStore(SONG_FILES_STORE).put({
      songId: 'orphelin',
      audio: new Blob(['a']),
      vocal: new Blob(['vv']),
      instrumental: new Blob(['iii']),
    });
    await waitTransaction(tx);
    raw.close();
    const orphans = await storage.listOrphanFiles();
    expect(orphans.find((orphan) => orphan.songId === 'orphelin')?.size).toBe(6);
    await expect(storage.updateSong('chanson-1', { vocalFileName: '  ' })).rejects.toBeInstanceOf(
      InvalidSongDataError,
    );
  });
});
