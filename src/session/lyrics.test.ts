import { describe, expect, it } from 'vitest';
import type { LyricsLine } from '../song/types';
import {
  findActiveWordIndex,
  findCurrentLineIndex,
  getLyricsView,
  sortLyricsLines,
} from './lyrics';

const LINES: LyricsLine[] = [
  { start: 2.5, end: 7.5, text: 'Au clair de la lune,' },
  { start: 7.5, end: 12.5, text: 'Mon ami Pierrot,' },
  { start: 12.5, end: 17.5, text: 'Prête-moi ta plume,' },
];

const WORD_LINES: LyricsLine[] = [
  {
    start: 1,
    end: 4,
    text: 'Bonjour le monde',
    words: [
      { start: 1, end: 1.8, text: 'Bonjour' },
      { start: 2, end: 2.8, text: 'le' },
      { start: 3, end: 3.8, text: 'monde' },
    ],
  },
  {
    start: 5,
    text: 'Encore ici',
    words: [
      { start: 5, end: 6, text: 'Encore' },
      { start: 6.2, text: 'ici' },
    ],
  },
];

describe('paroles synchronisées — sélection', () => {
  it('trouve la ligne courante et la suivante aux temps du LRC', () => {
    expect(getLyricsView(LINES, 0)).toMatchObject({
      current: null,
      next: LINES[0],
      beforeFirstLine: true,
    });
    expect(getLyricsView(LINES, 2.49).current).toBeNull();
    const atStart = getLyricsView(LINES, 2.5);
    expect(atStart.current).toBe(LINES[0]);
    expect(atStart.next).toBe(LINES[1]);
    expect(atStart.currentIndex).toBe(0);
    expect(atStart.nextIndex).toBe(1);
    expect(atStart.beforeFirstLine).toBe(false);
    expect(getLyricsView(LINES, 7.5).current).toBe(LINES[1]);
    expect(getLyricsView(LINES, 12.51).current).toBe(LINES[2]);
    expect(getLyricsView(LINES, 12.51).next).toBeNull();
  });

  it('garde la première ligne en aperçu avant son début, pas en ligne courante', () => {
    const view = getLyricsView(LINES, 1.2);
    expect(view.current).toBeNull();
    expect(view.next?.text).toBe('Au clair de la lune,');
    expect(view.activeWordIndex).toBeNull();
    expect(view.beforeFirstLine).toBe(true);
  });

  it('sélectionne le mot actif quand les mots sont horodatés', () => {
    expect(findActiveWordIndex(WORD_LINES[0] ?? null, 0.9)).toBeNull();
    expect(findActiveWordIndex(WORD_LINES[0] ?? null, 1)).toBe(0);
    expect(findActiveWordIndex(WORD_LINES[0] ?? null, 1.85)).toBeNull();
    expect(findActiveWordIndex(WORD_LINES[0] ?? null, 2.1)).toBe(1);
    expect(findActiveWordIndex(WORD_LINES[0] ?? null, 3.2)).toBe(2);
    const view = getLyricsView(WORD_LINES, 2.2);
    expect(view.currentIndex).toBe(0);
    expect(view.activeWordIndex).toBe(1);
    const secondLine = getLyricsView(WORD_LINES, 6.5);
    expect(secondLine.currentIndex).toBe(1);
    expect(secondLine.activeWordIndex).toBe(1);
    expect(secondLine.next).toBeNull();
  });

  it('accepte des lignes non triées, des mots sans fin et des valeurs invalides', () => {
    const unsorted = [LINES[2]!, LINES[0]!, LINES[1]!];
    const sorted = sortLyricsLines(unsorted);
    expect(sorted.map((line) => line.start)).toEqual([2.5, 7.5, 12.5]);
    expect(unsorted.map((line) => line.start)).toEqual([12.5, 2.5, 7.5]);
    expect(findCurrentLineIndex(sorted, Number.NaN)).toBe(-1);
    expect(findCurrentLineIndex(sorted, -10)).toBe(-1);
    expect(getLyricsView([], 4)).toMatchObject({
      current: null,
      next: null,
      currentIndex: -1,
      nextIndex: -1,
      activeWordIndex: null,
    });
    expect(getLyricsView(undefined, 4).current).toBeNull();
    expect(findActiveWordIndex({ start: 1, text: 'Sans mots' }, 2)).toBeNull();
    expect(
      findActiveWordIndex({ start: 1, text: 'x', words: [{ start: Number.NaN, text: 'x' }] }, 2),
    ).toBeNull();
  });
});
