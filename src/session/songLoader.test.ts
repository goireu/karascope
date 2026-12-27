import { describe, expect, it, vi } from 'vitest';
import type { Chart } from '../song/types';
import { DEMO_AUDIO_FILE, DEMO_CHART_FILE, DEMO_LRC_FILE, DEMO_SONG_ID } from '../song/demo';
import {
  loadDemoSessionSong,
  loadSessionSong,
  readAudioBytes,
  SessionLoadError,
} from './songLoader';

const CHART: Chart = {
  schemaVersion: 1,
  id: DEMO_SONG_ID,
  title: 'Au clair de la lune',
  artist: 'Traditionnel',
  duration: 45,
  notes: [{ start: 2.5, end: 3.125, midi: 60 }],
  lyrics: [{ start: 2.5, text: 'Paroles de secours' }],
};

const LRC = '[00:02.50]Au clair de la lune,\n[00:07.50]Mon ami Pierrot,\n';

function response(body: { json?: unknown; text?: string; blob?: Blob; status?: number }) {
  const status = body.status ?? 200;
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body.json,
    text: async () => body.text ?? '',
    blob: async () => body.blob ?? new Blob([]),
  } as unknown as Response;
}

function fakeFetch(overrides: { fail?: string } = {}) {
  const audio = new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'audio/wav' });
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (overrides.fail && url.endsWith(overrides.fail)) return response({ status: 404 });
    if (url.endsWith(DEMO_CHART_FILE)) return response({ json: CHART });
    if (url.endsWith(DEMO_LRC_FILE)) return response({ text: LRC });
    if (url.endsWith(DEMO_AUDIO_FILE)) return response({ blob: audio });
    return response({ status: 404 });
  }) as unknown as typeof fetch;
}

function failingStorage() {
  return vi.fn(async () => ({
    getSong: vi.fn(async () => {
      throw new Error('introuvable');
    }),
    close: vi.fn(),
  }));
}

describe('chargement de la chanson de session', () => {
  it('utilise les fichiers statiques quand la démo est absente du stockage', async () => {
    const storageFactory = failingStorage();
    const fetchImpl = fakeFetch();
    const loaded = await loadDemoSessionSong({ storageFactory, fetchImpl });
    expect(storageFactory).toHaveBeenCalledTimes(1);
    expect(loaded.source).toBe('files');
    expect(loaded.id).toBe(DEMO_SONG_ID);
    expect(loaded.title).toBe('Au clair de la lune');
    expect(loaded.artist).toBe('Traditionnel');
    expect(loaded.duration).toBe(45);
    expect(loaded.chart.notes).toHaveLength(1);
    expect(loaded.lyrics.map((line) => line.text)).toEqual([
      'Au clair de la lune,',
      'Mon ami Pierrot,',
    ]);
  });

  it('préfère la chanson stockée en IndexedDB quand elle existe', async () => {
    const storedAudio = new Blob(['audio-stocke'], { type: 'audio/wav' });
    const close = vi.fn();
    const storageFactory = vi.fn(async () => ({
      getSong: vi.fn(async () => ({
        id: DEMO_SONG_ID,
        chart: CHART,
        audio: storedAudio,
        lrcText: '[00:01.00]Depuis le stockage',
        audioFileName: DEMO_AUDIO_FILE,
        audioMimeType: 'audio/wav',
        audioSize: storedAudio.size,
        title: CHART.title,
        duration: 45,
        createdAt: '',
        updatedAt: '',
      })),
      close,
    }));
    const fetchImpl = fakeFetch();
    const loaded = await loadDemoSessionSong({ storageFactory, fetchImpl });
    expect(loaded.source).toBe('storage');
    expect(loaded.audio).toBe(storedAudio);
    expect(loaded.lyrics[0]?.text).toBe('Depuis le stockage');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
  });

  it('joue le stem instrumental et expose le stem voix séparément (#81)', async () => {
    const mixAudio = new Blob(['mix'], { type: 'audio/wav' });
    const vocal = new Blob(['vocals'], { type: 'audio/wav' });
    const instrumental = new Blob(['instrumental'], { type: 'audio/wav' });
    const getSong = vi.fn(async () => ({
      id: 'chanson-separee',
      chart: { ...CHART, id: 'chanson-separee' },
      audio: mixAudio,
      vocal,
      instrumental,
      separation: { status: 'separated' as const, engine: 'demucs' },
      lrcText: LRC,
      audioFileName: 'mix.wav',
      audioMimeType: 'audio/wav',
      audioSize: mixAudio.size,
      title: CHART.title,
      duration: 45,
      createdAt: '',
      updatedAt: '',
    }));
    const loaded = await loadSessionSong({
      songId: 'chanson-separee',
      storageFactory: async () => ({ getSong, close: vi.fn() }),
    });
    // La lecture en session utilise l'instrumental, jamais le mix ni la voix.
    expect(loaded.audio).toBe(instrumental);
    expect(loaded.vocal).toBe(vocal);
    expect(loaded.instrumental).toBe(instrumental);
    expect(loaded.separation).toEqual({ status: 'separated', engine: 'demucs' });
  });

  it('retombe sur le mix si aucun stem instrumental n’est stocké (#81)', async () => {
    const mixAudio = new Blob(['mix'], { type: 'audio/wav' });
    const vocal = new Blob(['vocals'], { type: 'audio/wav' });
    const loaded = await loadSessionSong({
      songId: 'chanson-voix',
      storageFactory: async () => ({
        getSong: vi.fn(async () => ({
          id: 'chanson-voix',
          chart: { ...CHART, id: 'chanson-voix' },
          audio: mixAudio,
          vocal,
          separation: { status: 'separated' as const },
          lrcText: LRC,
          audioFileName: 'mix.wav',
          audioMimeType: 'audio/wav',
          audioSize: mixAudio.size,
          title: CHART.title,
          duration: 45,
          createdAt: '',
          updatedAt: '',
        })),
        close: vi.fn(),
      }),
    });
    expect(loaded.audio).toBe(mixAudio);
    expect(loaded.vocal).toBe(vocal);
    expect(loaded.instrumental).toBeUndefined();
  });

  it('retombe sur les paroles de la partition si le LRC est absent', async () => {
    const storageFactory = vi.fn(async () => ({
      getSong: vi.fn(async () => ({
        id: DEMO_SONG_ID,
        chart: CHART,
        audio: new Blob(['x'], { type: 'audio/wav' }),
        audioFileName: DEMO_AUDIO_FILE,
        audioMimeType: 'audio/wav',
        audioSize: 1,
        title: CHART.title,
        duration: 45,
        createdAt: '',
        updatedAt: '',
      })),
      close: vi.fn(),
    }));
    const loaded = await loadDemoSessionSong({ storageFactory, fetchImpl: fakeFetch() });
    expect(loaded.lrcText).toBeUndefined();
    expect(loaded.lyrics[0]?.text).toBe('Paroles de secours');
  });

  it('signale un fichier manquant avec un message français', async () => {
    await expect(
      loadDemoSessionSong({
        storageFactory: failingStorage(),
        fetchImpl: fakeFetch({ fail: DEMO_AUDIO_FILE }),
      }),
    ).rejects.toMatchObject({
      name: 'SessionLoadError',
      code: 'LOAD_FAILED',
      message: expect.stringContaining('Impossible de charger la démo (audio)'),
    });
    await expect(
      loadDemoSessionSong({
        storageFactory: failingStorage(),
        fetchImpl: vi.fn(async () =>
          response({ json: { schemaVersion: 1, id: 'x' } }),
        ) as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(SessionLoadError);
  });

  it('lit les octets audio d’un Blob', async () => {
    const bytes = await readAudioBytes(new Blob([new Uint8Array([1, 2, 3])]));
    expect(Array.from(new Uint8Array(bytes))).toEqual([1, 2, 3]);
  });
});

describe('chargement d’une chanson choisie dans la bibliothèque', () => {
  it('charge la chanson demandée depuis IndexedDB sans repli sur la démo', async () => {
    const storedAudio = new Blob(['audio-local'], { type: 'audio/wav' });
    const storageFactory = vi.fn(async () => ({
      getSong: vi.fn(async (id: string) => ({
        id,
        chart: {
          schemaVersion: 1 as const,
          id,
          title: 'Chanson importée',
          artist: 'Artiste local',
          duration: 12.5,
          notes: [{ start: 0.5, end: 1.5, midi: 64 }],
        },
        audio: storedAudio,
        lrcText: '[00:00.50]Bonjour',
        audioFileName: 'locale.wav',
        audioMimeType: 'audio/wav',
        audioSize: storedAudio.size,
        title: 'Chanson importée',
        duration: 12.5,
        createdAt: '',
        updatedAt: '',
      })),
      close: vi.fn(),
    }));
    const fetchImpl = fakeFetch();
    const loaded = await loadSessionSong({
      songId: 'chanson-locale',
      storageFactory,
      fetchImpl,
    });
    expect(loaded).toMatchObject({
      id: 'chanson-locale',
      title: 'Chanson importée',
      artist: 'Artiste local',
      duration: 12.5,
      source: 'storage',
    });
    expect(loaded.lyrics[0]?.text).toBe('Bonjour');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('signale en français une chanson introuvable sans charger la démo', async () => {
    const fetchImpl = fakeFetch();
    await expect(
      loadSessionSong({
        songId: 'inconnue',
        storageFactory: async () => ({
          getSong: async () => {
            throw new Error('introuvable');
          },
          close: vi.fn(),
        }),
        fetchImpl,
      }),
    ).rejects.toMatchObject({
      name: 'SessionLoadError',
      code: 'LOAD_FAILED',
      message: expect.stringContaining('inconnue'),
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('utilise la démo pour un identifiant absent ou égal à la démo', async () => {
    const loaded = await loadSessionSong({
      songId: DEMO_SONG_ID,
      storageFactory: failingStorage(),
      fetchImpl: fakeFetch(),
    });
    expect(loaded.id).toBe(DEMO_SONG_ID);
    expect(loaded.source).toBe('files');
  });
});

describe('filtrage des paroles au chargement de la session', () => {
  it('préfère les lignes SRT stockées (avec fin) et filtre emojis/balises', async () => {
    const storedAudio = new Blob(['audio-srt'], { type: 'audio/wav' });
    const storageFactory = vi.fn(async () => ({
      getSong: vi.fn(async (id: string) => ({
        id,
        chart: {
          schemaVersion: 1 as const,
          id,
          title: 'Chanson SRT',
          duration: 12.5,
          notes: [{ start: 0.5, end: 1.5, midi: 60 }],
        },
        audio: storedAudio,
        lrcText: '[00:00.500] Bonjour le monde\n',
        lyricsLines: [
          { start: 0.5, end: 2, text: '<i>Bonjour</i> 😀 le monde' },
          { start: 3, end: 4, text: '🎉' },
          { start: 4, end: 6, text: 'Encore &amp; une ligne' },
        ],
        audioFileName: 'srt.wav',
        audioMimeType: 'audio/wav',
        audioSize: storedAudio.size,
        title: 'Chanson SRT',
        duration: 12.5,
        createdAt: '',
        updatedAt: '',
      })),
      close: vi.fn(),
    }));
    const loaded = await loadSessionSong({ songId: 'srt-locale', storageFactory });
    expect(loaded.lyrics).toEqual([
      { start: 0.5, end: 2, text: 'Bonjour le monde' },
      { start: 4, end: 6, text: 'Encore & une ligne' },
    ]);
  });

  it('filtre aussi les paroles intégrées à la partition quand aucun LRC n’est présent', async () => {
    const storedAudio = new Blob(['audio-chart'], { type: 'audio/wav' });
    const storageFactory = vi.fn(async () => ({
      getSong: vi.fn(async (id: string) => ({
        id,
        chart: {
          ...CHART,
          id,
          lyrics: [
            { start: 1, end: 2, text: '<i>Paroles</i> 😀 de secours' },
            { start: 3, text: '🎉' },
          ],
        },
        audio: storedAudio,
        audioFileName: 'chart.wav',
        audioMimeType: 'audio/wav',
        audioSize: storedAudio.size,
        title: CHART.title,
        duration: 45,
        createdAt: '',
        updatedAt: '',
      })),
      close: vi.fn(),
    }));
    const loaded = await loadSessionSong({ songId: 'chart-secours', storageFactory });
    expect(loaded.lyrics).toEqual([{ start: 1, end: 2, text: 'Paroles de secours' }]);
  });
});

describe('chargement d’un alignement syllabique (#73)', () => {
  it('expose l’alignement présent dans la partition et reste compatible sans alignement', async () => {
    const storedAudio = new Blob(['audio-aligné'], { type: 'audio/wav' });
    const chart: Chart = {
      schemaVersion: 1,
      id: 'chanson-alignee',
      title: 'Chanson alignée',
      duration: 4,
      lyrics: [{ start: 0, end: 2, text: 'La la' }],
      notes: [
        { start: 0, end: 1, midi: 60 },
        { start: 1, end: 2, midi: 62 },
      ],
      alignment: {
        version: 1,
        engine: 'deterministic-dp-v1',
        backend: 'deterministic',
        lines: [
          {
            lyricIndex: 0,
            text: 'La la',
            start: 0,
            end: 2,
            syllables: [
              {
                text: 'La',
                start: 0,
                end: 1,
                noteIndices: [0],
                melisma: false,
                confidence: 0.9,
                textStart: 0,
                textEnd: 2,
              },
              {
                text: 'la',
                start: 1,
                end: 2,
                noteIndices: [1],
                melisma: false,
                confidence: 0.9,
                textStart: 3,
                textEnd: 5,
              },
            ],
          },
        ],
      },
    };
    const storageFactory = async () => ({
      getSong: async (id: string) => ({
        id,
        chart,
        audio: storedAudio,
        lrcText: '[00:00.00]La la\n',
        audioFileName: 'aligne.wav',
        audioMimeType: 'audio/wav',
        audioSize: storedAudio.size,
        title: chart.title,
        duration: chart.duration,
        createdAt: '',
        updatedAt: '',
      }),
      close: vi.fn(),
    });
    const loaded = await loadSessionSong({ songId: 'chanson-alignee', storageFactory });
    expect(loaded.alignment?.lines[0]?.syllables.map((syllable) => syllable.text)).toEqual([
      'La',
      'la',
    ]);

    const withoutAlignment = await loadSessionSong({
      songId: DEMO_SONG_ID,
      storageFactory: failingStorage(),
      fetchImpl: fakeFetch(),
    });
    expect(withoutAlignment.alignment).toBeUndefined();
  });
});
