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

describe('paroles synchronisées — bornes et alignement (#82)', () => {
  it('respecte la borne de fin : silence entre deux lignes et après la dernière', () => {
    const bounded: LyricsLine[] = [
      { start: 1, end: 2, text: 'Première' },
      { start: 4, end: 5, text: 'Deuxième' },
    ];
    // Avant la première : aperçu.
    expect(getLyricsView(bounded, 0.5)).toMatchObject({
      currentIndex: -1,
      nextIndex: 0,
      beforeFirstLine: true,
      active: false,
    });
    // Pendant la première.
    expect(getLyricsView(bounded, 1.5)).toMatchObject({ currentIndex: 0, active: true });
    expect(getLyricsView(bounded, 2)).toMatchObject({ currentIndex: 0, active: true });
    // Silence entre les deux : aucune ligne active, la suivante est en aperçu.
    const between = getLyricsView(bounded, 3);
    expect(between).toMatchObject({
      currentIndex: -1,
      nextIndex: 1,
      active: false,
      betweenLines: true,
      beforeFirstLine: false,
      afterLastLine: false,
    });
    expect(between.current).toBeNull();
    expect(between.next?.text).toBe('Deuxième');
    // Pendant la deuxième.
    expect(getLyricsView(bounded, 4.5)).toMatchObject({ currentIndex: 1, active: true });
    // Après la dernière : plus rien d'actif, plus de suivant.
    const after = getLyricsView(bounded, 5.5);
    expect(after).toMatchObject({
      currentIndex: -1,
      nextIndex: -1,
      active: false,
      afterLastLine: true,
      beforeFirstLine: false,
      betweenLines: false,
    });
    expect(after.current).toBeNull();
    expect(after.next).toBeNull();
  });

  it('borne une ligne au dernier mot horodaté quand sa fin est explicite', () => {
    const line: LyricsLine[] = [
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
    ];
    // Mot en cours, entre deux mots (silence) : aucun mot actif mais ligne active.
    expect(getLyricsView(line, 2.2)).toMatchObject({ activeWordIndex: 1, active: true });
    expect(getLyricsView(line, 2.9)).toMatchObject({ activeWordIndex: null, active: true });
    expect(getLyricsView(line, 2.2).activeWord).toEqual({ index: 1, start: 2, end: 2.8 });
    expect(getLyricsView(line, 3.9)).toMatchObject({ activeWordIndex: null, active: true });
    // Fin de ligne : plus active.
    expect(getLyricsView(line, 4.1)).toMatchObject({ active: false, afterLastLine: true });
  });

  it('suit la syllabe alignée active et les mélismes, avec silence entre syllabes', () => {
    const lines: LyricsLine[] = [
      { start: 0, end: 3, text: 'Oh là' },
      { start: 5, end: 6, text: 'Fin' },
    ];
    const alignment = {
      version: 1 as const,
      engine: 'deterministic-dp-v1',
      lines: [
        {
          lyricIndex: 0,
          text: 'Oh là',
          start: 0,
          end: 3,
          syllables: [
            {
              text: 'Oh',
              start: 0,
              end: 0.8125,
              noteIndices: [0],
              melisma: false,
              confidence: 1,
              textStart: 0,
              textEnd: 2,
            },
            {
              text: 'là',
              start: 0.9875,
              end: 2.8125,
              noteIndices: [1, 2],
              melisma: true,
              confidence: 1,
              textStart: 3,
              textEnd: 5,
            },
          ],
        },
      ],
    };
    expect(getLyricsView(lines, 0.4, alignment)).toMatchObject({
      currentIndex: 0,
      activeSyllableIndex: 0,
      activeSyllable: { start: 0, end: 0.8125, melisma: false },
    });
    // Silence entre les syllabes : la ligne reste active, aucune syllabe active.
    expect(getLyricsView(lines, 0.9, alignment)).toMatchObject({
      currentIndex: 0,
      active: true,
      activeSyllableIndex: null,
      activeSyllable: null,
    });
    // Mélisme en cours.
    expect(getLyricsView(lines, 2.0, alignment)).toMatchObject({
      activeSyllableIndex: 1,
      activeSyllable: { start: 0.9875, end: 2.8125, melisma: true },
    });
    // Après la fin de la syllabe mais avant la fin de la ligne.
    expect(getLyricsView(lines, 2.9, alignment).activeSyllableIndex).toBeNull();
    // Ligne suivante sans alignement : aucune syllabe.
    expect(getLyricsView(lines, 5.2, alignment).activeSyllableIndex).toBeNull();
    expect(getLyricsView(lines, 5.2)).toMatchObject({ currentIndex: 1, active: true });
  });

  it('ignore un alignement sur une ligne non active ou une position antérieure', () => {
    const lines: LyricsLine[] = [{ start: 2, end: 4, text: 'Là' }];
    const alignment = {
      version: 1 as const,
      engine: 'x',
      lines: [
        {
          lyricIndex: 0,
          text: 'Là',
          start: 2,
          end: 4,
          syllables: [
            { text: 'Là', start: 2, end: 4, noteIndices: [0], melisma: false, confidence: 1 },
          ],
        },
      ],
    };
    expect(getLyricsView(lines, 1, alignment).activeSyllableIndex).toBeNull();
    expect(getLyricsView(lines, 3, alignment).activeSyllableIndex).toBe(0);
    expect(getLyricsView(lines, 4.5, alignment)).toMatchObject({
      active: false,
      activeSyllableIndex: null,
      afterLastLine: true,
    });
  });
});
