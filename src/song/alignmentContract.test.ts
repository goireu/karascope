import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadSessionSong } from '../session/songLoader';
import { formatAlignmentSummary } from '../session/alignment';
import { parseLrc } from './lrc';
import type { Alignment, Chart } from './types';
import { validateChart } from './validation';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function createTempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'karascope-alignment-contract-'));
  roots.push(root);
  return root;
}

interface AlignmentExport {
  format: string;
  formatVersion: number;
  alignment: Alignment;
  summary: {
    lineCount: number;
    syllableCount: number;
    melismaCount: number;
    alignedSyllableCount: number;
    emptySyllableCount: number;
    meanConfidence: number;
    lines: { lyricIndex: number; melismaCount: number; noteIndices: number[] }[];
  };
}

function runAutoChart(
  root: string,
  extraArgs: string[] = [],
): { out: string; chart: Chart; alignmentExport: AlignmentExport } {
  const audio = resolve(
    process.cwd(),
    'tools',
    'chart',
    'corpus',
    'audio',
    'melodie-trois-notes.wav',
  );
  const lyrics = join(root, 'paroles.srt');
  writeFileSync(lyrics, '1\n00:00:00,000 --> 00:00:03,000\n<i>Oh</i> là 😀\n', 'utf8');
  const out = join(root, 'sortie');
  execFileSync(
    'python3',
    [
      resolve(process.cwd(), 'tools', 'chart', 'extract.py'),
      'auto-chart',
      audio,
      '--out',
      out,
      '--separation',
      'none',
      '--lyrics',
      lyrics,
      '--title',
      'Contrat alignement',
      '--artist',
      'Synthétique',
      '--credits',
      'Signal synthétique local',
      '--cache-dir',
      join(root, 'cache'),
      ...extraArgs,
    ],
    {
      cwd: process.cwd(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60_000,
    },
  );
  const chart = JSON.parse(readFileSync(join(out, 'chart.json'), 'utf8')) as Chart;
  const alignmentExport = JSON.parse(
    readFileSync(join(out, 'alignment.json'), 'utf8'),
  ) as AlignmentExport;
  return { out, chart, alignmentExport };
}

describe('contrat CLI alignement → validateChart et export (#78)', () => {
  it('produit un chart aligné avec mélisme, exports relisibles et rapport lisible', async () => {
    const root = createTempDir();
    const { out, chart, alignmentExport } = runAutoChart(root);
    const validated = validateChart(chart);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const alignment = validated.value.alignment;
    expect(alignment?.engine).toBe('deterministic-dp-v1');
    expect(alignment?.backend).toBe('deterministic');
    expect(alignment?.fallback).toBe(false);
    expect(validated.value.lyrics).toEqual([{ start: 0, end: 3, text: 'Oh là' }]);
    expect(alignment?.lines[0]?.syllables.map((syllable) => syllable.text)).toEqual(['Oh', 'là']);
    expect(alignment?.lines[0]?.syllables[1]).toMatchObject({
      melisma: true,
      noteIndices: [1, 2],
    });
    expect(formatAlignmentSummary(alignment)).toBe('1 ligne(s), 2 syllabe(s), 1 mélisme(s)');

    expect(alignmentExport.format).toBe('karascope-alignment');
    expect(alignmentExport.formatVersion).toBe(1);
    expect(alignmentExport.alignment).toEqual(alignment);
    expect(alignmentExport.summary.melismaCount).toBe(1);
    expect(alignmentExport.summary.lines[0]?.noteIndices).toEqual([0, 1, 2]);
    expect(alignmentExport.summary.lines[0]?.melismaCount).toBe(1);

    const lrc = parseLrc(readFileSync(join(out, 'lyrics-aligned.lrc'), 'utf8'));
    expect(lrc.metadata.title).toBe('Contrat alignement');
    expect(lrc.metadata.artist).toBe('Synthétique');
    expect(lrc.lines).toHaveLength(1);
    expect(lrc.lines[0]?.text).toBe('Oh là');
    expect(lrc.lines[0]?.words?.map((word) => word.text)).toEqual(['Oh', 'là']);
    expect(lrc.lines[0]?.words?.[0]?.start).toBe(0);
    expect(lrc.lines[0]?.words?.[1]?.start).toBeGreaterThan(0.9);

    const summary = JSON.parse(readFileSync(join(out, 'summary.json'), 'utf8')) as {
      alignmentEnabled: boolean;
      lyricsFormat: string;
      alignment: { summary: { melismaCount: number }; assignedNotes: number };
    };
    expect(summary.alignmentEnabled).toBe(true);
    expect(summary.lyricsFormat).toBe('srt');
    expect(summary.alignment.summary.melismaCount).toBe(1);
    expect(summary.alignment.assignedNotes).toBe(3);

    const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')) as {
      steps: { id: string }[];
      outputs: { kind: string }[];
      options: { alignmentEnabled: boolean; lyricsLanguage: string };
      alignment: { fallback: boolean };
    };
    expect(manifest.steps.map((step) => step.id)).toEqual([
      'separation',
      'f0',
      'quantization',
      'export',
    ]);
    expect(manifest.outputs.map((output) => output.kind)).toEqual(
      expect.arrayContaining(['alignment-json', 'aligned-lrc']),
    );
    expect(manifest.options.alignmentEnabled).toBe(true);
    expect(manifest.alignment.fallback).toBe(false);

    const report = readFileSync(join(out, 'report.md'), 'utf8');
    expect(report).toContain('## Alignement syllabique');
    expect(report).toContain('Mélismes');
    expect(report).toContain('Oh là');
    for (const file of ['alignment.json', 'lyrics-aligned.lrc']) {
      expect(existsSync(join(out, file))).toBe(true);
    }

    // Chargement applicatif simulé depuis le stockage local avec le vrai chart aligné.
    const audioBlob = new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'audio/wav' });
    await expect(
      loadSessionSong({
        songId: validated.value.id,
        storageFactory: async () => ({
          getSong: async (id: string) => ({
            id,
            chart: validated.value,
            audio: audioBlob,
            lrcText: readFileSync(join(out, 'lyrics-aligned.lrc'), 'utf8'),
            audioFileName: 'melodie-trois-notes.wav',
            audioMimeType: 'audio/wav',
            audioSize: audioBlob.size,
            title: validated.value.title,
            duration: validated.value.duration,
            createdAt: '',
            updatedAt: '',
          }),
          close: vi.fn(),
        }),
      }),
    ).resolves.toMatchObject({
      id: validated.value.id,
      alignment: expect.objectContaining({ version: 1 }),
    });
  });

  it('accepte le backend IA local demandé puis retombe explicitement sur le déterministe', async () => {
    const root = createTempDir();
    const { out, chart } = runAutoChart(root, [
      '--alignment-backend',
      'local-ai',
      '--alignment-model',
      join(root, 'modele-absent'),
      '--alignment-device',
      'cpu',
    ]);
    const validated = validateChart(chart);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.value.alignment).toMatchObject({
      engine: 'deterministic-dp-v1',
      backend: 'deterministic',
      fallback: true,
    });
    expect(validated.value.alignment?.fallbackReason).toContain('Modèle IA local introuvable');
    expect(validated.value.alignment?.fallbackReason).not.toContain('IA locale alignée');
    expect(validated.value.alignment?.lines[0]?.syllables[1]?.noteIndices).toEqual([1, 2]);
    const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')) as {
      options: { alignmentBackend: string; alignmentDevice: string; alignmentModel: string };
      alignment: { backend: string; fallback: boolean };
    };
    expect(manifest.options.alignmentBackend).toBe('local-ai');
    expect(manifest.options.alignmentDevice).toBe('cpu');
    expect(manifest.options.alignmentModel).toContain('modele-absent');
    expect(manifest.alignment).toMatchObject({ backend: 'deterministic', fallback: true });
    expect(readFileSync(join(out, 'report.md'), 'utf8')).toContain('Raison du repli');

    const loaded = await loadSessionSong({
      songId: validated.value.id,
      storageFactory: async () => ({
        getSong: async (id: string) => ({
          id,
          chart: validated.value,
          audio: new Blob(['audio'], { type: 'audio/wav' }),
          lrcText: readFileSync(join(out, 'lyrics-aligned.lrc'), 'utf8'),
          audioFileName: 'melodie-trois-notes.wav',
          audioMimeType: 'audio/wav',
          audioSize: 5,
          title: validated.value.title,
          duration: validated.value.duration,
          createdAt: '',
          updatedAt: '',
        }),
        close: vi.fn(),
      }),
    });
    expect(loaded.alignment?.fallback).toBe(true);
    expect(formatAlignmentSummary(loaded.alignment)).toBe('1 ligne(s), 2 syllabe(s), 1 mélisme(s)');
    expect(loaded.lyrics[0]?.text).toBe('Oh là');
  });
});
