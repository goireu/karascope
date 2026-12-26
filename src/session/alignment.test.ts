import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Chart } from '../song/types';
import {
  formatAlignmentSummary,
  getAlignedSyllables,
  getAlignmentLine,
  summarizeAlignment,
} from './alignment';

const fixture = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'tools', 'chart', 'tests', 'fixtures', 'alignment-valid.json'),
    'utf8',
  ),
) as Chart;

describe('résumé d’alignement côté session (#73, #78)', () => {
  it('résume les lignes, syllabes, mélismes, notes et confiance', () => {
    const summary = summarizeAlignment(fixture.alignment);
    expect(summary).toEqual({
      lineCount: 2,
      syllableCount: 5,
      melismaCount: 1,
      alignedSyllableCount: 5,
      emptySyllableCount: 0,
      meanConfidence: 0.87,
    });
    expect(formatAlignmentSummary(fixture.alignment)).toBe(
      '2 ligne(s), 5 syllabe(s), 1 mélisme(s)',
    );
    expect(formatAlignmentSummary(undefined)).toBe('Aucun alignement syllabique');
    expect(summarizeAlignment(undefined)).toEqual({
      lineCount: 0,
      syllableCount: 0,
      melismaCount: 0,
      alignedSyllableCount: 0,
      emptySyllableCount: 0,
      meanConfidence: 0,
    });
  });

  it('retrouve la ligne alignée et ses syllabes par index de paroles', () => {
    const line = getAlignmentLine(fixture.alignment, 1);
    expect(line?.text).toBe("Oh, l'é");
    expect(getAlignedSyllables(fixture.alignment, 1).map((syllable) => syllable.text)).toEqual([
      'Oh,',
      "l'é",
    ]);
    expect(
      getAlignedSyllables(fixture.alignment, 0).map((syllable) => syllable.noteIndices),
    ).toEqual([[0], [1], [2]]);
    expect(getAlignmentLine(fixture.alignment, 99)).toBeUndefined();
    expect(getAlignedSyllables(undefined, 0)).toEqual([]);
  });
});
