import type {
  Alignment,
  AlignmentLine,
  AlignmentSyllable,
  LyricsLine,
  LyricWord,
} from '../song/types';

export interface LyricsViewOptions {
  /**
   * Comportement d’une ligne sans fin explicite (LRC simple) quand aucune
   * ligne suivante n’existe : `'open'` (défaut) la garde active jusqu’à la
   * fin du morceau, `'strict'` la termine à son dernier mot/dernière syllabe.
   * Les lignes avec fin explicite (SRT, LRC enrichi) sont toujours bornées.
   */
  implicitEnd?: 'open' | 'strict';
}

export interface LyricsView {
  /** Index de la ligne courante dans la liste triée, ou -1 si aucune ligne n’est active. */
  currentIndex: number;
  /** Index de la ligne suivante (ou en aperçu avant la première), ou -1 s’il n’y en a plus. */
  nextIndex: number;
  current: LyricsLine | null;
  next: LyricsLine | null;
  /** Index du mot actif dans la ligne courante (si mots horodatés), sinon null. */
  activeWordIndex: number | null;
  /** Index de la syllabe alignée active dans la ligne courante, sinon null. */
  activeSyllableIndex: number | null;
  /** Bornes de la syllabe active (rendu non coloré), sinon null. */
  activeSyllable: {
    readonly start: number;
    readonly end: number;
    readonly melisma: boolean;
  } | null;
  /** Bornes du mot actif (pour la barre de progression), sinon null. */
  activeWord: { readonly index: number; readonly start: number; readonly end: number } | null;
  /** Vrai si la position précède la première ligne active : celle-ci est seulement en aperçu. */
  beforeFirstLine: boolean;
  /** Vrai si la position est après la fin de la dernière ligne. */
  afterLastLine: boolean;
  /** Vrai si une ligne est en cours de chant à la position courante. */
  active: boolean;
  /** Vrai si la position tombe dans un silence entre deux lignes (aucune ligne active). */
  betweenLines: boolean;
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

interface LineWindow {
  readonly start: number;
  /** Fin réelle de la ligne (inclusive), ou +Infinity si la ligne s’étend jusqu’à la suivante. */
  readonly end: number;
  /** Fin de la fenêtre « ligne affichée comme courante » (incluse). */
  readonly displayEnd: number;
}

function wordEnd(word: LyricWord | undefined): number | undefined {
  if (!word) return undefined;
  if (typeof word.end === 'number' && Number.isFinite(word.end) && word.end > word.start) {
    return word.end;
  }
  return undefined;
}

/**
 * Fenêtres de chant de chaque ligne (même ordre que la liste triée) :
 * - si la ligne a une fin explicite (`line.end`, SRT, LRC enrichi), elle est active
 *   jusqu’à cette fin ; au-delà, silence jusqu’à la ligne suivante ;
 * - sinon, si ses mots ont des fins horodatées, elle est active jusqu’à la
 *   dernière fin de mot, puis silence jusqu’à la ligne suivante ;
 * - sinon (LRC simple), elle reste active jusqu’au début de la ligne suivante ;
 * - la dernière ligne sans fin reste active jusqu’à la fin de la chanson.
 */
function computeLineWindows(
  lines: readonly LyricsLine[],
  implicitEnd: 'open' | 'strict',
): LineWindow[] {
  return lines.map((line, index) => {
    const next = lines[index + 1];
    const nextStart =
      next && Number.isFinite(next.start) && next.start > line.start ? next.start : null;
    let realEnd: number | null = null;
    if (typeof line.end === 'number' && Number.isFinite(line.end) && line.end > line.start) {
      realEnd = line.end;
    } else if (line.words && line.words.length > 0) {
      // Seule la fin explicite du DERNIER mot borne la ligne : des mots
      // partiellement horodatés (fin absente sur le dernier) restent ouverts.
      const words = line.words;
      const lastWord = words[words.length - 1];
      const lastEnd = wordEnd(lastWord);
      if (lastEnd !== undefined && lastEnd > line.start) realEnd = lastEnd;
    }
    if (realEnd === null) {
      // Ligne simple LRC : active jusqu’au début de la suivante ; la dernière
      // ligne reste active jusqu’à la fin du morceau sauf mode strict.
      const openEnd = nextStart ?? (implicitEnd === 'open' ? Number.POSITIVE_INFINITY : line.start);
      return {
        start: line.start,
        end: Number.POSITIVE_INFINITY,
        displayEnd: openEnd,
      };
    }
    // Une fin implicite ne doit pas dépasser le début de la ligne suivante.
    const end = nextStart !== null ? Math.min(realEnd, nextStart) : realEnd;
    return { start: line.start, end, displayEnd: end };
  });
}

/** Retourne l’index du mot actif pour une ligne à une position donnée. */
export interface ActiveWord {
  readonly index: number;
  readonly start: number;
  readonly end: number;
}

/** Bornes du mot actif, ou null si aucun mot n'est actif à cette position. */
export function findActiveWord(line: LyricsLine | null, position: number): ActiveWord | null {
  const index = findActiveWordIndex(line, position);
  if (index === null || !line || !line.words) return null;
  const word = line.words[index];
  if (!word) return null;
  const end =
    wordEnd(word) ??
    // Mot sans fin : il reste actif jusqu'au début du suivant (ou fin de ligne).
    line.words[index + 1]?.start ??
    (typeof line.end === 'number' && Number.isFinite(line.end) ? line.end : word.start);
  return { index, start: word.start, end: Math.max(word.start, end) };
}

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
  const end = wordEnd(activeWord);
  if (activeWord && end !== undefined && end <= target) {
    const nextWord = words[active + 1];
    if (!nextWord || nextWord.start > target) return null;
  }
  return active;
}

function findSyllableIndex(syllables: readonly AlignmentSyllable[], position: number): number {
  const target = finitePosition(position);
  let low = 0;
  let high = syllables.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const syllable = syllables[middle];
    if (!syllable) break;
    if (syllable.start <= target) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

export interface ActiveSyllable {
  readonly index: number;
  readonly start: number;
  readonly end: number;
  readonly melisma: boolean;
}

/**
 * Calcule la syllabe active d’une ligne alignée à une position de lecture.
 * La syllabe reste active entre son début et sa fin (inclusivement) ; dans un
 * silence entre deux syllabes, aucune syllabe n’est active. Un mélisme est
 * couvert par la durée de sa syllabe (bornes de l’alignement).
 */
export function findActiveSyllable(
  line: AlignmentLine | null | undefined,
  position: number,
): ActiveSyllable | null {
  if (!line || line.syllables.length === 0) return null;
  const target = finitePosition(position);
  if (target < line.start) return null;
  const index = findSyllableIndex(line.syllables, target);
  if (index < 0) return null;
  const syllable = line.syllables[index];
  if (!syllable) return null;
  if (target > syllable.end + 1e-6) return null;
  return {
    index,
    start: syllable.start,
    end: syllable.end,
    melisma: syllable.melisma,
  };
}

/** Ligne alignée correspondant à l’index d’une ligne de paroles triée (`lyricIndex`). */
export function alignmentLineFor(
  alignment: Alignment | undefined,
  lyricIndex: number,
): AlignmentLine | null {
  if (!alignment || alignment.lines.length === 0) return null;
  return alignment.lines.find((line) => line.lyricIndex === lyricIndex) ?? null;
}

function emptyView(): LyricsView {
  return {
    currentIndex: -1,
    nextIndex: -1,
    current: null,
    next: null,
    activeWordIndex: null,
    activeWord: null,
    activeSyllableIndex: null,
    activeSyllable: null,
    beforeFirstLine: true,
    afterLastLine: false,
    active: false,
    betweenLines: false,
  };
}

/**
 * Sélectionne ligne courante, ligne suivante, mot et syllabe actifs à une
 * position de lecture. Les bornes de fin (SRT/LRC enrichi, dernier mot, sinon
 * début de la ligne suivante) sont respectées : dans un silence entre deux
 * lignes ou après la dernière ligne, aucune ligne n’est active ; la ligne
 * suivante est alors affichée en aperçu (« À venir »).
 */
export function getLyricsView(
  lines: readonly LyricsLine[] | undefined,
  position: number,
  alignment?: Alignment,
  options: LyricsViewOptions = {},
): LyricsView {
  const sorted = sortLyricsLines(lines ?? []);
  if (sorted.length === 0) return emptyView();
  const windows = computeLineWindows(sorted, options.implicitEnd ?? 'open');
  const target = finitePosition(position);
  const candidate = findCurrentLineIndex(sorted, target);

  let activeIndex = -1;
  if (candidate >= 0) {
    const window = windows[candidate];
    // Une ligne bornée reste active jusqu’à sa fin ; une ligne simple cède la
    // place dès que la ligne suivante commence (déjà choisie par la dichotomie).
    if (window && target <= window.displayEnd + 1e-6) activeIndex = candidate;
  }

  if (activeIndex >= 0) {
    const current = sorted[activeIndex] ?? null;
    const nextIndex = activeIndex + 1 < sorted.length ? activeIndex + 1 : -1;
    const aligned = alignmentLineFor(alignment, activeIndex);
    const syllable = findActiveSyllable(aligned, target);
    const activeWord = findActiveWord(current, target);
    return {
      currentIndex: activeIndex,
      nextIndex,
      current,
      next: nextIndex >= 0 ? (sorted[nextIndex] ?? null) : null,
      activeWordIndex: activeWord ? activeWord.index : null,
      activeWord,
      activeSyllableIndex: syllable ? syllable.index : null,
      activeSyllable: syllable
        ? { start: syllable.start, end: syllable.end, melisma: syllable.melisma }
        : null,
      beforeFirstLine: false,
      afterLastLine: false,
      active: true,
      betweenLines: false,
    };
  }

  const nextIndex = candidate < 0 ? 0 : candidate + 1 < sorted.length ? candidate + 1 : -1;
  const next = nextIndex >= 0 ? (sorted[nextIndex] ?? null) : null;
  const beforeFirstLine = candidate < 0;
  const afterLastLine = !beforeFirstLine && next === null;
  return {
    currentIndex: -1,
    nextIndex,
    current: null,
    next,
    activeWordIndex: null,
    activeWord: null,
    activeSyllableIndex: null,
    activeSyllable: null,
    beforeFirstLine,
    afterLastLine,
    active: false,
    betweenLines: !beforeFirstLine && next !== null,
  };
}
