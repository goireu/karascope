import type { LyricsLine } from '../song/types';

export interface LyricsView {
  /** Index de la ligne courante dans la liste triée, ou -1 avant la première ligne. */
  currentIndex: number;
  /** Index de la ligne suivante, ou -1 s’il n’y en a plus. */
  nextIndex: number;
  current: LyricsLine | null;
  next: LyricsLine | null;
  /** Index du mot actif dans la ligne courante (si mots horodatés), sinon null. */
  activeWordIndex: number | null;
  /** Vrai si la position précède la première ligne : celle-ci est seulement en aperçu. */
  beforeFirstLine: boolean;
}

function finitePosition(position: number): number {
  return typeof position === 'number' && Number.isFinite(position) ? Math.max(0, position) : 0;
}

/** Trie une copie des lignes par instant de début, sans modifier l’entrée. */
export function sortLyricsLines(lines: readonly LyricsLine[]): LyricsLine[] {
  return [...lines].filter((line) => Number.isFinite(line.start)).sort((a, b) => a.start - b.start);
}

/** Recherche dichotomique de la dernière ligne dont le début est ≤ position. */
export function findCurrentLineIndex(lines: readonly LyricsLine[], position: number): number {
  const target = finitePosition(position);
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const line = lines[middle];
    if (!line) break;
    if (line.start <= target) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/** Retourne l’index du mot actif pour une ligne à une position donnée. */
export function findActiveWordIndex(line: LyricsLine | null, position: number): number | null {
  if (!line || !line.words || line.words.length === 0) return null;
  const target = finitePosition(position);
  if (target < line.start) return null;
  const words = line.words;
  let active: number | null = null;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (!word || !Number.isFinite(word.start)) continue;
    if (word.start <= target) {
      active = index;
    } else {
      break;
    }
  }
  if (active === null) return null;
  const activeWord = words[active];
  if (activeWord && typeof activeWord.end === 'number' && activeWord.end <= target) {
    const nextWord = words[active + 1];
    if (!nextWord || nextWord.start > target) return null;
  }
  return active;
}

/** Sélectionne ligne courante, ligne suivante et mot actif à une position de lecture. */
export function getLyricsView(
  lines: readonly LyricsLine[] | undefined,
  position: number,
): LyricsView {
  const sorted = sortLyricsLines(lines ?? []);
  if (sorted.length === 0) {
    return {
      currentIndex: -1,
      nextIndex: -1,
      current: null,
      next: null,
      activeWordIndex: null,
      beforeFirstLine: true,
    };
  }
  const index = findCurrentLineIndex(sorted, position);
  if (index < 0) {
    const first = sorted[0] ?? null;
    return {
      currentIndex: -1,
      nextIndex: 0,
      current: null,
      next: first,
      activeWordIndex: null,
      beforeFirstLine: true,
    };
  }
  const current = sorted[index] ?? null;
  const nextIndex = index + 1 < sorted.length ? index + 1 : -1;
  return {
    currentIndex: index,
    nextIndex,
    current,
    next: nextIndex >= 0 ? (sorted[nextIndex] ?? null) : null,
    activeWordIndex: findActiveWordIndex(current, position),
    beforeFirstLine: false,
  };
}
