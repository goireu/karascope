import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateChart } from './validation';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function createTempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'karascope-extraction-contract-'));
  roots.push(root);
  return root;
}

function writeSineWav(path: string, frequency = 440, durationSeconds = 0.8): void {
  const sampleRate = 16000;
  const frames = Math.round(sampleRate * durationSeconds);
  const dataSize = frames * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  for (let index = 0; index < frames; index += 1) {
    const sample = Math.round(
      Math.sin((2 * Math.PI * frequency * index) / sampleRate) * 0.5 * 32767,
    );
    buffer.writeInt16LE(sample, 44 + index * 2);
  }
  writeFileSync(path, buffer);
}

function runExtract(args: string[]): string {
  const script = resolve(process.cwd(), 'tools/chart/extract.py');
  return execFileSync('python3', [script, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
  });
}

describe('contrat extraction CLI → validateur applicatif (#55)', () => {
  it('produit un chart.json accepté par validateChart, avec résumé et courbe optionnelle', () => {
    const root = createTempDir();
    const audio = join(root, 'contrat.wav');
    writeSineWav(audio);
    const out = join(root, 'sortie');
    const stdout = runExtract([
      audio,
      '--out',
      out,
      '--separation',
      'none',
      '--backend',
      'crepe',
      '--include-pitch-curve',
    ]);
    expect(stdout).toContain('Résumé : 1 note(s)');
    expect(stdout).toContain('durée 0.800 s');

    const chart = JSON.parse(readFileSync(join(out, 'chart.json'), 'utf8')) as unknown;
    const validated = validateChart(chart);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.value.notes).toHaveLength(1);
    expect(validated.value.notes[0]?.midi).toBe(69);
    expect(validated.value.pitchCurve?.length).toBeGreaterThan(10);
    const times = validated.value.pitchCurve?.map((point) => point.t) ?? [];
    expect(times).toEqual([...times].sort((a, b) => a - b));
    for (const point of validated.value.pitchCurve ?? []) {
      expect(Number.isFinite(point.t)).toBe(true);
      expect(Number.isFinite(point.hz)).toBe(true);
      expect(point.hz).toBeGreaterThan(0);
    }

    const summary = JSON.parse(readFileSync(join(out, 'summary.json'), 'utf8')) as {
      notesCount: number;
      duration: number;
      parameters: { minVoicing: number; minNoteMs: number };
    };
    expect(summary.notesCount).toBe(1);
    expect(summary.duration).toBeCloseTo(0.8, 6);
    expect(summary.parameters.minVoicing).toBe(0.5);
    expect(summary.parameters.minNoteMs).toBe(80);
  });

  it('produit un chart auto-chart avec notes confiantes accepté par validateChart (#69)', () => {
    const root = createTempDir();
    const audio = join(root, 'auto-chart.wav');
    writeSineWav(audio, 440, 0.8);
    const out = join(root, 'sortie-auto-chart');
    runExtract([
      'auto-chart',
      audio,
      '--out',
      out,
      '--separation',
      'auto',
      '--device',
      'cpu',
      '--backend',
      'crepe',
      '--title',
      'Contrat auto-chart',
      '--artist',
      'Synthétique',
    ]);
    const chart = JSON.parse(readFileSync(join(out, 'chart.json'), 'utf8')) as unknown;
    const validated = validateChart(chart);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.value.title).toBe('Contrat auto-chart');
    expect(validated.value.notes).toHaveLength(1);
    expect(validated.value.notes[0]?.midi).toBe(69);
    const confidence = validated.value.notes[0]?.confidence ?? 0;
    expect(confidence).toBeGreaterThan(0);
    expect(confidence).toBeLessThanOrEqual(1);
    const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')) as {
      command: string;
      f0: { hopMs: number; engine: string };
      separation: { engine: string };
      outputs: { kind: string }[];
    };
    expect(manifest.command).toBe('auto-chart');
    expect(manifest.f0.hopMs).toBe(25);
    expect(manifest.f0.engine).toBe('crepe-reference');
    expect(manifest.separation.engine).toBe('simulated');
    expect(manifest.outputs.map((output) => output.kind)).toEqual(
      expect.arrayContaining([
        'chart-json',
        'f0-csv',
        'summary-json',
        'report-markdown',
        'manifest-json',
      ]),
    );
    expect(readFileSync(join(out, 'report.md'), 'utf8')).toContain('Rapport auto-chart');
  });

  it('omet pitchCurve par défaut et reste valide avec des paroles LRC', () => {
    const root = createTempDir();
    const audio = join(root, 'sans-courbe.wav');
    writeSineWav(audio, 440, 0.5);
    const lyrics = join(root, 'paroles.lrc');
    writeFileSync(lyrics, '[00:00.10]Test\n', 'utf8');
    const out = join(root, 'sortie');
    runExtract([
      audio,
      '--out',
      out,
      '--separation',
      'none',
      '--backend',
      'pyin',
      '--lyrics',
      lyrics,
    ]);
    const chart = JSON.parse(readFileSync(join(out, 'chart.json'), 'utf8')) as unknown;
    const validated = validateChart(chart);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.value.pitchCurve).toBeUndefined();
    expect(validated.value.lyrics?.[0]?.text).toBe('Test');
  });
});
