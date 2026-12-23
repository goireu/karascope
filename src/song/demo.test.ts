import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  createDemoSongDraft,
  DEMO_AUDIO_FILE,
  DEMO_CHART_FILE,
  DEMO_LRC_FILE,
  demoAssetUrl,
  fetchDemoSongDraft,
} from './demo';

function demoPath(name: string): string {
  return resolve(process.cwd(), 'public', 'demo', name);
}

function readDemo(name: string): string {
  return readFileSync(demoPath(name), 'utf8');
}

function fakeResponse(body: { json?: unknown; text?: string; blob?: Blob; status?: number }) {
  const status = body.status ?? 200;
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body.json,
    text: async () => body.text ?? '',
    blob: async () => body.blob ?? new Blob([]),
  } as unknown as Response;
}

describe('createDemoSongDraft', () => {
  it('assemble la démo à partir des fichiers générés', () => {
    const chart = JSON.parse(readDemo(DEMO_CHART_FILE)) as unknown;
    const lrcText = readDemo(DEMO_LRC_FILE);
    const audio = new Blob([readFileSync(demoPath(DEMO_AUDIO_FILE))], {
      type: 'audio/wav',
    });

    const draft = createDemoSongDraft({ chart, lrcText, audio });
    expect(draft.chart.title).toBe('Au clair de la lune');
    expect(draft.audio).toBe(audio);
    expect(draft.audioFileName).toBe(DEMO_AUDIO_FILE);
    expect(draft.lrcText).toBe(lrcText);
  });

  it('rejette une partition invalide', () => {
    expect(() =>
      createDemoSongDraft({
        chart: { schemaVersion: 1, id: 'x', title: 'X', duration: -1, notes: [] },
        lrcText: '',
        audio: new Blob([]),
      }),
    ).toThrowError(/Partition invalide/);
  });

  it('rejette un LRC invalide', () => {
    const chart = JSON.parse(readDemo(DEMO_CHART_FILE)) as unknown;
    expect(() =>
      createDemoSongDraft({
        chart,
        lrcText: '[00:1.00]Cassé',
        audio: new Blob([]),
      }),
    ).toThrowError(/Ligne 1/);
  });
});

describe('fetchDemoSongDraft', () => {
  it('charge les trois fichiers statiques et retourne la chanson démo', async () => {
    const chart = JSON.parse(readDemo(DEMO_CHART_FILE)) as unknown;
    const lrcText = readDemo(DEMO_LRC_FILE);
    const audio = new Blob(['RIFF'], { type: 'audio/wav' });
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(DEMO_CHART_FILE)) return fakeResponse({ json: chart });
      if (url.endsWith(DEMO_LRC_FILE)) return fakeResponse({ text: lrcText });
      if (url.endsWith(DEMO_AUDIO_FILE)) return fakeResponse({ blob: audio });
      return fakeResponse({ status: 404 });
    });

    const draft = await fetchDemoSongDraft(fetchImpl as unknown as typeof fetch);
    expect(draft.chart.id).toBe('demo-au-clair-de-la-lune');
    expect(draft.lrcText).toBe(lrcText);
    expect(draft.audio).toBe(audio);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls.map(([input]) => String(input))).toEqual([
      demoAssetUrl(DEMO_CHART_FILE),
      demoAssetUrl(DEMO_LRC_FILE),
      demoAssetUrl(DEMO_AUDIO_FILE),
    ]);
  });

  it('signale un fichier manquant avec un message français', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(DEMO_AUDIO_FILE)) return fakeResponse({ status: 404 });
      return fakeResponse({});
    });
    await expect(fetchDemoSongDraft(fetchImpl as unknown as typeof fetch)).rejects.toThrowError(
      /Impossible de charger la démo \(audio\) : réponse HTTP 404/,
    );
  });
});
