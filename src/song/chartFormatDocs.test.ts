import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseLrc } from './lrc';
import { parseSrt } from './srt';
import { validateChart } from './validation';

const DOC_PATH = resolve(process.cwd(), 'docs', 'chart-format.md');
const DOC = readFileSync(DOC_PATH, 'utf8');

function extractFences(language: string): string[] {
  const escaped = language.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp('```' + escaped + '\\n([\\s\\S]*?)\\n```', 'g');
  const blocks: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(DOC)) !== null) {
    if (match[1]) blocks.push(match[1]);
  }
  return blocks;
}

describe('documentation des formats chart.json et LRC (#49)', () => {
  it('fournit exactement trois exemples JSON complets et valides', () => {
    const blocks = extractFences('json');
    expect(blocks).toHaveLength(3);
    for (const block of blocks) {
      const parsed: unknown = JSON.parse(block);
      const result = validateChart(parsed);
      expect(result, block).toMatchObject({ ok: true });
    }
    const enriched = validateChart(JSON.parse(blocks[1] ?? '{}'));
    if (enriched.ok) {
      expect(enriched.value.lyrics?.[0]?.words?.length).toBeGreaterThan(0);
      expect(enriched.value.pitchCurve?.length).toBeGreaterThan(0);
    }
    const aligned = validateChart(JSON.parse(blocks[2] ?? '{}'));
    if (aligned.ok) {
      expect(aligned.value.alignment?.version).toBe(1);
      expect(aligned.value.alignment?.lines[1]?.syllables[1]?.melisma).toBe(true);
      expect(aligned.value.alignment?.lines[1]?.syllables[1]?.noteIndices).toEqual([5, 6]);
    }
  });

  it('fournit des exemples LRC standard et enrichi analysables', () => {
    const blocks = extractFences('lrc');
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    const parsed = blocks.map((block) => parseLrc(block));
    expect(parsed[0]?.metadata.title).toBe('Ma chanson');
    expect(parsed[0]?.lines.some((line) => line.text === 'Refrain répété')).toBe(true);
    expect(parsed[0]?.lines.filter((line) => line.text === 'Refrain répété')).toHaveLength(2);
    expect(parsed[1]?.metadata.offsetMs).toBe(250);
    expect(parsed[1]?.lines[0]?.start).toBe(1.25);
    expect(parsed[1]?.lines[0]?.words?.[0]?.start).toBe(1.25);
    expect(parsed[1]?.lines[0]?.words?.[4]?.start).toBe(3.25);
  });

  it('fournit un exemple SRT analysable avec filtrage', () => {
    const blocks = extractFences('srt');
    expect(blocks).toHaveLength(1);
    const parsed = parseSrt(blocks[0] ?? '');
    expect(parsed.lines).toEqual([
      { start: 1.25, end: 3.5, text: 'Première ligne filtrée' },
      { start: 4, end: 6, text: 'Deuxième ligne & suite' },
    ]);
  });

  it('relie le format depuis le README et documente les erreurs françaises', () => {
    const readme = readFileSync(resolve(process.cwd(), 'README.md'), 'utf8');
    expect(readme).toContain('docs/chart-format.md');
    expect(readme).toContain('docs/import-srt-filtrage.md');
    expect(DOC).toContain('secondes flottantes');
    expect(DOC).toContain('clé inconnue');
    expect(DOC).toContain('confidence');
    expect(DOC).toContain('Ligne N');
    expect(DOC).toContain('alignment.version');
    expect(DOC).toContain('noteIndices');
    expect(DOC).toContain('mélisme');
    expect(DOC).toContain('schemaVersion` reste `1');
  });
});
