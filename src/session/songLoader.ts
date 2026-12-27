import { DEMO_SONG_ID, createDemoSongDraft, fetchDemoSongDraft, parseLrc } from '../song';
import { filterLyricsLines } from '../song/lyricsFilter';
import type { Alignment, Chart, LyricsLine, SongSeparation } from '../song/types';
import { assertValidChart } from '../song/validation';
import { openSongStorage } from '../storage';
import type { SongStorage } from '../storage/songStorage';

export type SessionSongSource = 'storage' | 'files';

export interface LoadedSessionSong {
  id: string;
  title: string;
  artist?: string;
  duration: number;
  chart: Chart;
  /** Audio de lecture en session : stem instrumental s'il existe, sinon le mix. */
  audio: Blob;
  /** Stem voix isolé (partition/paroles) s'il est stocké, sinon undefined. */
  vocal?: Blob;
  /** Stem instrumental distinct s'il est stocké, sinon undefined. */
  instrumental?: Blob;
  /** Statut de séparation voix/instrumental (honnêteté UI). */
  separation?: SongSeparation;
  lrcText?: string;
  /** Paroles à afficher : LRC analysé si présent, sinon `chart.lyrics`. */
  lyrics: LyricsLine[];
  /** Alignement syllabique optionnel présent dans la partition, sinon undefined. */
  alignment?: Alignment;
  source: SessionSongSource;
}

export interface LoadedSongStreams {
  audio: Blob;
  vocal?: Blob;
  instrumental?: Blob;
  separation?: SongSeparation;
}

export interface SessionLoadDependencies {
  /** Fabrique de stockage remplaçable dans les tests. */
  storageFactory?: () => Promise<Pick<SongStorage, 'getSong' | 'close'>>;
  fetchImpl?: typeof fetch;
  demoId?: string;
  /** Identifiant de la chanson à charger ; absent ou démo = démo intégrée. */
  songId?: string | null;
}

/** Erreur de chargement de la session avec message français prêt à afficher. */
export class SessionLoadError extends Error {
  readonly code: 'LOAD_FAILED' | 'INVALID_SONG';

  constructor(
    code: 'LOAD_FAILED' | 'INVALID_SONG',
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'SessionLoadError';
    this.code = code;
  }
}

function buildLoadedSong(
  chart: Chart,
  streams: LoadedSongStreams,
  lrcText: string | undefined,
  source: SessionSongSource,
  lyricsLines?: LyricsLine[],
): LoadedSessionSong {
  const validated = assertValidChart(chart);
  const { audio, vocal, instrumental, separation } = streams;
  if (!(audio instanceof Blob)) {
    throw new SessionLoadError('INVALID_SONG', "L'audio de cette chanson est illisible.");
  }
  if (vocal !== undefined && !(vocal instanceof Blob)) {
    throw new SessionLoadError('INVALID_SONG', 'Le stem voix de cette chanson est illisible.');
  }
  if (instrumental !== undefined && !(instrumental instanceof Blob)) {
    throw new SessionLoadError(
      'INVALID_SONG',
      'Le stem instrumental de cette chanson est illisible.',
    );
  }
  let lyrics: LyricsLine[];
  try {
    if (Array.isArray(lyricsLines) && lyricsLines.length > 0) {
      lyrics = filterLyricsLines(lyricsLines);
    } else if (typeof lrcText === 'string' && lrcText.trim().length > 0) {
      lyrics = parseLrc(lrcText).lines;
    } else {
      lyrics = filterLyricsLines(validated.lyrics ?? []);
    }
  } catch (error) {
    const detail =
      error instanceof Error && error.message.trim().length > 0 ? ` (${error.message})` : '';
    throw new SessionLoadError(
      'INVALID_SONG',
      `Les paroles de cette chanson sont invalides${detail}.`,
      { cause: error },
    );
  }
  if (validated.lyrics && validated.lyrics.length > 0 && lyrics.length === 0) {
    lyrics = filterLyricsLines(validated.lyrics);
  }
  return {
    id: validated.id,
    title: validated.title,
    artist: validated.artist,
    duration: validated.duration,
    chart: validated,
    audio,
    ...(vocal ? { vocal } : {}),
    ...(instrumental ? { instrumental } : {}),
    ...(separation ? { separation } : {}),
    lrcText,
    lyrics,
    ...(validated.alignment ? { alignment: validated.alignment } : {}),
    source,
  };
}

/** Choisit l'audio de lecture : instrumental s'il existe, sinon mix importé. */
export function selectPlaybackAudio(song: { audio: Blob; instrumental?: Blob }): Blob {
  return song.instrumental instanceof Blob ? song.instrumental : song.audio;
}

/**
 * Charge la chanson de la session : d’abord la démo stockée en IndexedDB,
 * sinon les fichiers statiques générés. Aucun service tiers n’est contacté.
 */
export async function loadDemoSessionSong(
  dependencies: SessionLoadDependencies = {},
): Promise<LoadedSessionSong> {
  const demoId = dependencies.demoId ?? DEMO_SONG_ID;
  const storageFactory =
    dependencies.storageFactory ??
    (() => openSongStorage() as Promise<Pick<SongStorage, 'getSong' | 'close'>>);

  let storage: Pick<SongStorage, 'getSong' | 'close'> | null = null;
  try {
    storage = await storageFactory();
    const stored = await storage.getSong(demoId);
    const loaded = buildLoadedSong(
      stored.chart,
      {
        audio: selectPlaybackAudio(stored),
        ...(stored.vocal ? { vocal: stored.vocal } : {}),
        ...(stored.instrumental ? { instrumental: stored.instrumental } : {}),
        ...(stored.separation
          ? {
              separation:
                stored.separation.status === 'separated' &&
                !stored.instrumental &&
                stored.separation.instrumentalSource !== 'imported'
                  ? { ...stored.separation, instrumentalSource: 'source' as const }
                  : stored.separation,
            }
          : {}),
      },
      stored.lrcText,
      'storage',
      stored.lyricsLines,
    );
    return { ...loaded, id: stored.id };
  } catch {
    // Absence en base, IndexedDB indisponible ou enregistrement corrompu :
    // on retombe sur les fichiers statiques de la démo.
  } finally {
    try {
      storage?.close();
    } catch {
      // Fermeture idempotente.
    }
  }

  try {
    const draft = await fetchDemoSongDraft(dependencies.fetchImpl);
    const loaded = buildLoadedSong(
      draft.chart,
      {
        audio: selectPlaybackAudio(draft),
        ...(draft.vocal ? { vocal: draft.vocal } : {}),
        ...(draft.instrumental ? { instrumental: draft.instrumental } : {}),
        ...(draft.separation ? { separation: draft.separation } : {}),
      },
      draft.lrcText,
      'files',
      draft.lyricsLines,
    );
    return loaded;
  } catch (error) {
    if (error instanceof SessionLoadError) throw error;
    if (error instanceof Error && error.message.trim().length > 0) {
      throw new SessionLoadError('LOAD_FAILED', error.message, { cause: error });
    }
    throw new SessionLoadError(
      'LOAD_FAILED',
      'Impossible de charger la chanson de démonstration. Vérifiez les fichiers puis réessayez.',
      { cause: error },
    );
  }
}

/**
 * Charge la chanson demandée pour la session. Sans identifiant ou pour la démo,
 * la démo est lue depuis IndexedDB puis les fichiers statiques. Pour une chanson
 * importée, seule la bibliothèque locale est consultée (aucun repli distant).
 */
export async function loadSessionSong(
  dependencies: SessionLoadDependencies = {},
): Promise<LoadedSessionSong> {
  const requested =
    typeof dependencies.songId === 'string' && dependencies.songId.trim().length > 0
      ? dependencies.songId.trim()
      : null;
  const demoId = dependencies.demoId ?? DEMO_SONG_ID;
  if (requested === null || requested === demoId) {
    return loadDemoSessionSong(dependencies);
  }
  const storageFactory =
    dependencies.storageFactory ??
    (() => openSongStorage() as Promise<Pick<SongStorage, 'getSong' | 'close'>>);
  let storage: Pick<SongStorage, 'getSong' | 'close'> | null = null;
  try {
    storage = await storageFactory();
    const stored = await storage.getSong(requested);
    const loaded = buildLoadedSong(
      stored.chart,
      {
        audio: selectPlaybackAudio(stored),
        ...(stored.vocal ? { vocal: stored.vocal } : {}),
        ...(stored.instrumental ? { instrumental: stored.instrumental } : {}),
        ...(stored.separation
          ? {
              separation:
                stored.separation.status === 'separated' &&
                !stored.instrumental &&
                stored.separation.instrumentalSource !== 'imported'
                  ? { ...stored.separation, instrumentalSource: 'source' as const }
                  : stored.separation,
            }
          : {}),
      },
      stored.lrcText,
      'storage',
      stored.lyricsLines,
    );
    return { ...loaded, id: stored.id };
  } catch (error) {
    if (error instanceof SessionLoadError) throw error;
    if (error instanceof Error && error.message.trim().length > 0) {
      throw new SessionLoadError(
        'LOAD_FAILED',
        `Impossible de charger la chanson « ${requested} » depuis la bibliothèque locale : ${error.message}`,
        { cause: error },
      );
    }
    throw new SessionLoadError(
      'LOAD_FAILED',
      `Impossible de charger la chanson « ${requested} » depuis la bibliothèque locale.`,
      { cause: error },
    );
  } finally {
    try {
      storage?.close();
    } catch {
      // Fermeture idempotente.
    }
  }
}

/** Lit le Blob audio en ArrayBuffer pour le décodage par le transport. */
export async function readAudioBytes(audio: Blob): Promise<ArrayBuffer> {
  try {
    if (typeof audio.arrayBuffer === 'function') {
      return await audio.arrayBuffer();
    }
  } catch {
    // Repli FileReader ci-dessous.
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Le fichier audio n'a pas pu être lu."));
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result);
      else reject(new Error("Le fichier audio n'a pas pu être lu."));
    };
    reader.readAsArrayBuffer(audio);
  });
}

export { createDemoSongDraft };
