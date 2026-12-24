import { parseLrc } from './lrc';
import type { SongDraft } from './types';
import { assertValidChart } from './validation';

export const DEMO_SONG_ID = 'demo-au-clair-de-la-lune';
export const DEMO_AUDIO_FILE = 'au-clair-de-la-lune.wav';
export const DEMO_LRC_FILE = 'au-clair-de-la-lune.lrc';
export const DEMO_CHART_FILE = 'au-clair-de-la-lune.chart.json';
export const DEMO_DIRECTORY = 'demo';
export const DEMO_SONG_TITLE = 'Au clair de la lune';
export const DEMO_SONG_ARTIST = 'Traditionnel';
export const DEMO_SONG_DURATION = 45;
export const DEMO_SONG_FILE_NAME = DEMO_AUDIO_FILE;

/** Vrai pour la chanson de démonstration intégrée, qui n'est pas supprimable dans la bibliothèque. */
export function isDemoSongId(id: string): boolean {
  return id === DEMO_SONG_ID;
}

export interface DemoSourceAssets {
  chart: unknown;
  lrcText: string;
  audio: Blob;
}

/**
 * Assemble la chanson démo à partir de ses trois fichiers (partition, LRC, audio).
 * La partition est validée et le LRC est analysé pour échouer tôt si un fichier est corrompu.
 */
export function createDemoSongDraft(assets: DemoSourceAssets): SongDraft {
  const chart = assertValidChart(assets.chart);
  parseLrc(assets.lrcText);
  return {
    chart,
    audio: assets.audio,
    audioFileName: DEMO_AUDIO_FILE,
    lrcText: assets.lrcText,
  };
}

export function demoAssetUrl(fileName: string): string {
  const base = import.meta.env.BASE_URL;
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}${DEMO_DIRECTORY}/${fileName}`;
}

/**
 * Charge la chanson démo depuis les fichiers statiques de l'application.
 * Aucun appel réseau n'est fait vers un service tiers : seuls les fichiers du site sont lus.
 */
export async function fetchDemoSongDraft(fetchImpl: typeof fetch = fetch): Promise<SongDraft> {
  const [chartResponse, lrcResponse, audioResponse] = await Promise.all([
    fetchImpl(demoAssetUrl(DEMO_CHART_FILE)),
    fetchImpl(demoAssetUrl(DEMO_LRC_FILE)),
    fetchImpl(demoAssetUrl(DEMO_AUDIO_FILE)),
  ]);

  const responses: Array<[string, Response]> = [
    ['partition', chartResponse],
    ['paroles LRC', lrcResponse],
    ['audio', audioResponse],
  ];
  for (const [label, response] of responses) {
    if (!response.ok) {
      throw new Error(
        `Impossible de charger la démo (${label}) : réponse HTTP ${response.status}.`,
      );
    }
  }

  const [chart, lrcText, audio] = await Promise.all([
    chartResponse.json() as Promise<unknown>,
    lrcResponse.text(),
    audioResponse.blob(),
  ]);

  return createDemoSongDraft({ chart, lrcText, audio });
}
