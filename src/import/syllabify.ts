/**
 * Syllabisation multilingue déterministe des paroles (port TypeScript de
 * `tools/chart/karascope_chart/syllabify.py`).
 *
 * Le découpage conserve l'ordre, le texte exact (accents, apostrophes,
 * ponctuation attachée) et les bornes `start`/`end` dans la chaîne d'origine.
 */

export const SYLLABIFIER_VERSION = 'syllabify-v1';
export const SUPPORTED_LANGUAGES = ['auto', 'fr', 'en', 'es', 'it', 'ja', 'zh', 'ar'] as const;
export type SyllabifyLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export interface Syllable {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly wordIndex: number;
}

const APOSTROPHES = new Set(["'", '’', 'ʼ', '`', '´'].map((char) => char.codePointAt(0) ?? 0));
const HYPHENS = new Set(['-', '‐', '‑', '‒', '–', '—'].map((char) => char.codePointAt(0) ?? 0));
const ELISION_PREFIXES = new Set(['l', 'd', 'j', 'n', 'm', 't', 's', 'c', 'qu']);

const FRENCH_VOWELS = new Set(Array.from('aàâäeéèêëiîïoôöuùûüyÿœæ'));
const FRENCH_GROUPS = [
  'eau',
  'oeu',
  'œu',
  'oui',
  'ou',
  'au',
  'oi',
  'oî',
  'où',
  'ai',
  'aî',
  'ei',
  'eî',
  'eu',
  'eû',
  'ui',
  'ay',
  'oy',
  'uy',
].sort((a, b) => b.length - a.length);
const FRENCH_ONSETS = new Set([
  'bl',
  'br',
  'cl',
  'cr',
  'dr',
  'fl',
  'fr',
  'gl',
  'gr',
  'pl',
  'pr',
  'tr',
  'vr',
  'ch',
  'ph',
  'th',
  'gn',
  'qu',
  'gu',
]);

const ENGLISH_VOWELS = new Set(Array.from('aeiouy'));
const ENGLISH_GROUPS = [
  'eigh',
  'ough',
  'igh',
  'air',
  'ear',
  'ee',
  'ea',
  'ai',
  'ay',
  'oo',
  'ou',
  'ow',
  'oa',
  'oi',
  'oy',
  'au',
  'aw',
  'ew',
  'ie',
  'ei',
  'ue',
  'ui',
  'ey',
].sort((a, b) => b.length - a.length);
const ENGLISH_ONSETS = new Set([
  'th',
  'ch',
  'sh',
  'ph',
  'wh',
  'qu',
  'tr',
  'dr',
  'br',
  'cr',
  'fr',
  'gr',
  'pr',
  'pl',
  'cl',
  'bl',
  'fl',
  'sl',
  'sp',
  'st',
  'sk',
  'sm',
  'sn',
  'sw',
  'tw',
  'dw',
  'wr',
  'kn',
  'gn',
]);

const SPANISH_VOWELS = new Set(Array.from('aeiouáéíóúü'));
const SPANISH_GROUPS = [
  'ue',
  'ie',
  'ia',
  'ió',
  'io',
  'iu',
  'ua',
  'uo',
  'ui',
  'ei',
  'ai',
  'oy',
  'uy',
  'au',
  'eu',
  'oi',
].sort((a, b) => b.length - a.length);
const SPANISH_ONSETS = new Set([
  'ch',
  'll',
  'rr',
  'qu',
  'gu',
  'br',
  'cr',
  'dr',
  'fr',
  'gr',
  'pr',
  'tr',
  'pl',
  'cl',
  'fl',
  'gl',
]);

const ITALIAN_VOWELS = new Set(Array.from('aeiouàèéìòóù'));
const ITALIAN_GROUPS = [
  'ie',
  'iù',
  'ia',
  'io',
  'iu',
  'uo',
  'ua',
  'ue',
  'ui',
  'ai',
  'ei',
  'oi',
  'au',
  'eu',
].sort((a, b) => b.length - a.length);
const ITALIAN_ONSETS = new Set([
  'ch',
  'gh',
  'gn',
  'gl',
  'sc',
  'zz',
  'br',
  'cr',
  'dr',
  'fr',
  'gr',
  'pr',
  'tr',
  'pl',
  'cl',
  'fl',
  'bl',
]);

interface LanguageRules {
  readonly vowels: ReadonlySet<string>;
  readonly groups: readonly string[];
  readonly onsets: ReadonlySet<string>;
  readonly silentFinalE: boolean;
  readonly keepSyllabicLeRe: boolean;
}

const FRENCH_RULES: LanguageRules = {
  vowels: FRENCH_VOWELS,
  groups: FRENCH_GROUPS,
  onsets: FRENCH_ONSETS,
  silentFinalE: true,
  keepSyllabicLeRe: false,
};

const LANGUAGE_RULES: Readonly<Record<string, LanguageRules>> = {
  fr: FRENCH_RULES,
  en: {
    vowels: ENGLISH_VOWELS,
    groups: ENGLISH_GROUPS,
    onsets: ENGLISH_ONSETS,
    silentFinalE: true,
    keepSyllabicLeRe: true,
  },
  es: {
    vowels: SPANISH_VOWELS,
    groups: SPANISH_GROUPS,
    onsets: SPANISH_ONSETS,
    silentFinalE: false,
    keepSyllabicLeRe: false,
  },
  it: {
    vowels: ITALIAN_VOWELS,
    groups: ITALIAN_GROUPS,
    onsets: ITALIAN_ONSETS,
    silentFinalE: false,
    keepSyllabicLeRe: false,
  },
};

const LETTER_RE = /^\p{L}$/u;
const MARK_RE = /^\p{M}$/u;
const LATIN_LETTER_RE = /^\p{Script=Latin}$/u;

function isCombining(char: string): boolean {
  return MARK_RE.test(char);
}

function isLetter(char: string): boolean {
  return LETTER_RE.test(char);
}

function foldChar(char: string): string {
  const lowered = char.toLowerCase();
  return lowered.length === 1 ? lowered : char;
}

function detectScript(token: string): string {
  if (/[\u3040-\u30ff]/u.test(token)) return 'ja';
  if (/[\u4e00-\u9fff\u3400-\u4dbf]/u.test(token)) return 'zh';
  if (/[\u0600-\u06ff\u0750-\u077f]/u.test(token)) return 'ar';
  let hasLatinLetter = false;
  let hasAnyLetter = false;
  for (const char of token) {
    if (!isLetter(char)) continue;
    hasAnyLetter = true;
    if (LATIN_LETTER_RE.test(char)) hasLatinLetter = true;
  }
  if (hasLatinLetter) return 'latin';
  return hasAnyLetter ? 'fallback' : 'neutral';
}

function resolveLanguage(token: string, language: string): string {
  const script = detectScript(token);
  if (script === 'ja' || script === 'zh' || script === 'ar') return script;
  if (language === 'ja' || language === 'zh' || language === 'ar') {
    return script === 'ja' || script === 'zh' || script === 'ar' ? script : 'fallback';
  }
  if (language !== 'auto') return script === 'latin' ? language : 'fallback';
  return script === 'latin' ? 'fr' : 'fallback';
}

function findNuclei(chunk: string, rules: LanguageRules): Array<[number, number]> {
  const nuclei: Array<[number, number]> = [];
  let index = 0;
  const length = chunk.length;
  while (index < length) {
    const char = foldChar(chunk[index] ?? '');
    if (!rules.vowels.has(char)) {
      index += 1;
      continue;
    }
    let end = index + 1;
    for (const group of rules.groups) {
      if (
        group.length > end - index &&
        chunk.slice(index, index + group.length).toLowerCase() === group
      ) {
        end = index + group.length;
        break;
      }
    }
    while (end < length && isCombining(chunk[end] ?? '')) end += 1;
    nuclei.push([index, end]);
    index = end;
  }
  return nuclei;
}

function coreEnd(chunk: string): number {
  let end = chunk.length;
  while (end > 0 && !isLetter(chunk[end - 1] ?? '')) end -= 1;
  return end;
}

function applySilentFinalE(
  chunk: string,
  nuclei: Array<[number, number]>,
  rules: LanguageRules,
): Array<[number, number]> {
  if (!rules.silentFinalE || nuclei.length < 2) return nuclei;
  const end = coreEnd(chunk);
  const core = chunk.slice(0, end).toLowerCase();
  if (!core) return nuclei;
  let finalEIndex: number | null = null;
  if (core.endsWith('e')) finalEIndex = core.length - 1;
  else if (core.endsWith('es') && core.length >= 2) finalEIndex = core.length - 2;
  if (finalEIndex === null) return nuclei;
  const last = nuclei[nuclei.length - 1];
  if (!last) return nuclei;
  const [lastStart, lastEnd] = last;
  if (chunk.slice(lastStart, lastEnd).toLowerCase() !== 'e') return nuclei;
  if (lastStart !== finalEIndex) return nuclei;
  if (rules.keepSyllabicLeRe && finalEIndex >= 2) {
    const suffix = core.slice(finalEIndex - 1, finalEIndex + 1);
    const before = core[finalEIndex - 2] ?? '';
    if ((suffix === 'le' || suffix === 're') && !rules.vowels.has(before)) return nuclei;
  }
  return nuclei.slice(0, -1);
}

function splitIndex(
  chunk: string,
  previousEnd: number,
  nextStart: number,
  rules: LanguageRules,
): number {
  const consonants = chunk.slice(previousEnd, nextStart);
  const letterPositions: number[] = [];
  for (let index = 0; index < consonants.length; index += 1) {
    if (isLetter(consonants[index] ?? '')) letterPositions.push(index);
  }
  if (letterPositions.length === 0) return nextStart;
  if (letterPositions.length === 1) return previousEnd + (letterPositions[0] ?? 0);
  const pairStart = letterPositions[letterPositions.length - 2] ?? 0;
  const pairEnd = letterPositions[letterPositions.length - 1] ?? 0;
  const tail = consonants.slice(pairStart, pairEnd + 1).toLowerCase();
  if (rules.onsets.has(tail)) return previousEnd + pairStart;
  return previousEnd + pairEnd;
}

type LocalPiece = readonly [start: number, end: number, text: string];

function syllabifyLatinChunk(chunk: string, rules: LanguageRules): LocalPiece[] {
  if (!chunk) return [];
  if (!Array.from(chunk).some((char) => isLetter(char))) return [[0, chunk.length, chunk]];
  let nuclei = findNuclei(chunk, rules);
  nuclei = applySilentFinalE(chunk, nuclei, rules);
  if (nuclei.length === 0) return [[0, chunk.length, chunk]];
  const pieces: LocalPiece[] = [];
  nuclei.forEach((nucleus, index) => {
    const [nucleusStart, nucleusEnd] = nucleus;
    let start = 0;
    if (index > 0) {
      const previous = nuclei[index - 1];
      if (previous) start = splitIndex(chunk, previous[1], nucleusStart, rules);
    }
    let end = chunk.length;
    if (index + 1 < nuclei.length) {
      const following = nuclei[index + 1];
      if (following) end = splitIndex(chunk, nucleusEnd, following[0], rules);
    }
    if (end > start) pieces.push([start, end, chunk.slice(start, end)]);
  });
  if (pieces.length === 0) return [[0, chunk.length, chunk]];
  const first = pieces[0];
  if (first && first[0] !== 0) pieces[0] = [0, first[1], chunk.slice(0, first[1])];
  const last = pieces[pieces.length - 1];
  if (last && last[1] !== chunk.length) {
    pieces[pieces.length - 1] = [last[0], chunk.length, chunk.slice(last[0])];
  }
  return pieces;
}

function syllabifyByClusters(token: string): LocalPiece[] {
  if (!token) return [];
  const clusters: Array<[number, number]> = [];
  let index = 0;
  const length = token.length;
  while (index < length) {
    const char = token[index] ?? '';
    if (isLetter(char)) {
      const start = index;
      index += 1;
      while (index < length && isCombining(token[index] ?? '')) index += 1;
      clusters.push([start, index]);
      continue;
    }
    if (isCombining(char)) {
      index += 1;
      continue;
    }
    const lastCluster = clusters[clusters.length - 1];
    if (lastCluster) {
      index += 1;
      clusters[clusters.length - 1] = [lastCluster[0], index];
      continue;
    }
    const start = index;
    index += 1;
    while (index < length && !isLetter(token[index] ?? '')) index += 1;
    clusters.push([start, index]);
  }
  if (clusters.length === 0) return [[0, token.length, token]];
  const pieces: LocalPiece[] = [];
  let cursor = 0;
  for (const [start, end] of clusters) {
    const adjustedStart = pieces.length === 0 ? start : Math.min(start, cursor);
    const adjustedEnd = end;
    if (adjustedEnd > adjustedStart) {
      pieces.push([adjustedStart, adjustedEnd, token.slice(adjustedStart, adjustedEnd)]);
    }
    cursor = adjustedEnd;
  }
  const lastPiece = pieces[pieces.length - 1];
  if (lastPiece && lastPiece[1] < token.length) {
    pieces[pieces.length - 1] = [lastPiece[0], token.length, token.slice(lastPiece[0])];
  }
  const firstPiece = pieces[0];
  if (firstPiece && firstPiece[0] > 0) {
    pieces[0] = [0, firstPiece[1], token.slice(0, firstPiece[1])];
  }
  return pieces.length > 0 ? pieces : [[0, token.length, token]];
}

function syllabifySegment(segment: string, rules: LanguageRules): LocalPiece[] {
  if (!segment) return [];
  if (!Array.from(segment).some((char) => isLetter(char))) return [[0, segment.length, segment]];
  return syllabifyLatinChunk(segment, rules);
}

interface SeparatorSegment {
  readonly sepStart: number;
  readonly sepEnd: number;
  readonly separator: string;
  readonly segStart: number;
  readonly segEnd: number;
}

function splitSeparators(token: string): SeparatorSegment[] {
  const segments: SeparatorSegment[] = [];
  let separator = '';
  let sepStart = 0;
  let currentStart = 0;
  for (let index = 0; index < token.length; index += 1) {
    const code = token.codePointAt(index) ?? 0;
    if (APOSTROPHES.has(code) || HYPHENS.has(code)) {
      segments.push({
        sepStart,
        sepEnd: sepStart + separator.length,
        separator,
        segStart: currentStart,
        segEnd: index,
      });
      separator = token[index] ?? '';
      sepStart = index;
      currentStart = index + 1;
    }
  }
  segments.push({
    sepStart,
    sepEnd: sepStart + separator.length,
    separator,
    segStart: currentStart,
    segEnd: token.length,
  });
  return segments;
}

function lettersOnly(text: string): string {
  let result = '';
  for (const char of text) {
    if (isLetter(char)) result += foldChar(char);
  }
  return result;
}

function startsWithVowel(segment: string, rules: LanguageRules): boolean {
  for (let index = 0; index < segment.length; index += 1) {
    const char = segment[index] ?? '';
    if (!isLetter(char)) continue;
    const folded = foldChar(char);
    if (rules.vowels.has(folded)) return true;
    if (rules === FRENCH_RULES && folded === 'h') {
      for (let followingIndex = index + 1; followingIndex < segment.length; followingIndex += 1) {
        const following = segment[followingIndex] ?? '';
        if (isLetter(following)) return rules.vowels.has(foldChar(following));
      }
      return false;
    }
    return false;
  }
  return false;
}

function isElisionPrefix(prefixText: string): boolean {
  return ELISION_PREFIXES.has(lettersOnly(prefixText));
}

interface Piece {
  start: number;
  end: number;
  text: string;
  segmentIndex: number;
}

interface PendingPrefix {
  start: number;
  end: number;
  text: string;
}

function extendPendingPrefix(
  pending: PendingPrefix | null,
  sepStart: number,
  sepEnd: number,
  separator: string,
): PendingPrefix {
  if (pending === null) return { start: sepStart, end: sepEnd, text: separator };
  return { start: pending.start, end: sepEnd, text: `${pending.text}${separator}` };
}

function syllabifyLatinToken(
  token: string,
  tokenStart: number,
  wordIndex: number,
  rules: LanguageRules,
): Syllable[] {
  const segments = splitSeparators(token);
  const pieces: Piece[] = [];
  let previousSegmentPieces: number[] = [];
  let pendingPrefix: PendingPrefix | null = null;

  const appendPiece = (
    startRaw: number,
    end: number,
    text: string,
    segmentIndex: number,
  ): number => {
    let start = startRaw;
    const previous = pieces[pieces.length - 1];
    if (previous && start < previous.end) start = previous.end;
    pieces.push({ start, end, text, segmentIndex });
    return pieces.length - 1;
  };

  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
    const segmentInfo = segments[segmentIndex];
    if (!segmentInfo) continue;
    const { sepStart, sepEnd, separator, segStart, segEnd } = segmentInfo;
    const segment = token.slice(segStart, segEnd);
    let localPieces = syllabifySegment(segment, rules);

    if (separator) {
      const lastPiece = pieces[pieces.length - 1];
      if (HYPHENS.has(separator.codePointAt(0) ?? 0)) {
        if (lastPiece) {
          lastPiece.end = sepEnd;
          lastPiece.text = `${lastPiece.text}${separator}`;
        } else {
          pendingPrefix = extendPendingPrefix(pendingPrefix, sepStart, sepEnd, separator);
        }
      } else if (APOSTROPHES.has(separator.codePointAt(0) ?? 0)) {
        const canElide =
          previousSegmentPieces.length === 1 &&
          Boolean(lastPiece) &&
          isElisionPrefix(lastPiece?.text ?? '') &&
          segment.length > 0 &&
          startsWithVowel(segment, rules);
        const firstLocal = localPieces[0];
        if (canElide && lastPiece && firstLocal) {
          const mergedStart = lastPiece.start;
          const firstGlobalEnd = segStart + firstLocal[1];
          const mergedText = `${lastPiece.text}${separator}${firstLocal[2]}`;
          const lastIndex = pieces.length - 1;
          pieces[lastIndex] = {
            start: mergedStart,
            end: firstGlobalEnd,
            text: mergedText,
            segmentIndex,
          };
          localPieces = localPieces.slice(1);
        } else {
          if (lastPiece) {
            lastPiece.end = sepEnd;
            lastPiece.text = `${lastPiece.text}${separator}`;
          } else {
            pendingPrefix = extendPendingPrefix(pendingPrefix, sepStart, sepEnd, separator);
          }
        }
      } else {
        if (lastPiece) {
          lastPiece.end = sepEnd;
          lastPiece.text = `${lastPiece.text}${separator}`;
        } else {
          pendingPrefix = extendPendingPrefix(pendingPrefix, sepStart, sepEnd, separator);
        }
      }
    }

    if (localPieces.length > 0) {
      const segmentPieceIndices: number[] = [];
      localPieces.forEach((localPiece, position) => {
        const [localStart, localEnd, localText] = localPiece;
        const globalStart = segStart + localStart;
        const globalEnd = segStart + localEnd;
        let pieceIndex: number;
        if (position === 0 && pendingPrefix !== null) {
          const prefix = pendingPrefix;
          const mergedText = `${prefix.text}${localText}`;
          pieceIndex = appendPiece(prefix.start, globalEnd, mergedText, segmentIndex);
          pendingPrefix = null;
        } else {
          pieceIndex = appendPiece(globalStart, globalEnd, localText, segmentIndex);
        }
        segmentPieceIndices.push(pieceIndex);
      });
      if (
        APOSTROPHES.has(separator.codePointAt(0) ?? 0) &&
        segments.length > 1 &&
        segmentIndex > 0
      ) {
        previousSegmentPieces =
          segmentPieceIndices.length === 1
            ? [segmentPieceIndices[segmentPieceIndices.length - 1] ?? 0]
            : [];
      } else if (!separator) {
        previousSegmentPieces =
          segmentPieceIndices.length === 1
            ? [segmentPieceIndices[segmentPieceIndices.length - 1] ?? 0]
            : [];
      } else {
        previousSegmentPieces = [];
      }
    } else {
      previousSegmentPieces = [];
    }
  }

  if (pendingPrefix !== null) {
    const prefix = pendingPrefix;
    const lastPiece = pieces[pieces.length - 1];
    if (lastPiece) {
      lastPiece.text = `${lastPiece.text}${prefix.text}`;
      lastPiece.end = prefix.end;
    } else {
      pieces.push({ start: prefix.start, end: prefix.end, text: prefix.text, segmentIndex: 0 });
    }
  }

  const result: Syllable[] = [];
  for (const piece of pieces) {
    if (!piece.text) continue;
    result.push({
      text: piece.text,
      start: tokenStart + piece.start,
      end: tokenStart + piece.end,
      wordIndex,
    });
  }
  return result.length > 0
    ? result
    : [{ text: token, start: tokenStart, end: tokenStart + token.length, wordIndex }];
}

function syllabifyClusterToken(token: string, tokenStart: number, wordIndex: number): Syllable[] {
  return syllabifyByClusters(token).map(([start, end, text]) => ({
    text,
    start: tokenStart + start,
    end: tokenStart + end,
    wordIndex,
  }));
}

function syllabifyToken(
  token: string,
  tokenStart: number,
  wordIndex: number,
  language: string,
): Syllable[] {
  if (!Array.from(token).some((char) => isLetter(char))) {
    return [{ text: token, start: tokenStart, end: tokenStart + token.length, wordIndex }];
  }
  const resolved = resolveLanguage(token, language);
  const rules = LANGUAGE_RULES[resolved];
  if (rules) return syllabifyLatinToken(token, tokenStart, wordIndex, rules);
  if (resolved === 'ja' || resolved === 'zh' || resolved === 'ar') {
    return syllabifyClusterToken(token, tokenStart, wordIndex);
  }
  return [{ text: token, start: tokenStart, end: tokenStart + token.length, wordIndex }];
}

/** Découpe une ligne en syllabes déterministes avec offsets dans `text`. */
export function syllabifyText(
  text: string,
  options: { language?: SyllabifyLanguage } = {},
): Syllable[] {
  const language = options.language ?? 'auto';
  if (!SUPPORTED_LANGUAGES.includes(language)) {
    throw new Error(`Langue de syllabisation inconnue : « ${String(language)} ».`);
  }
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new Error('Le texte à syllabiser ne doit pas être vide.');
  }
  const syllables: Syllable[] = [];
  const regex = /\S+/g;
  let match: RegExpExecArray | null;
  let wordIndex = 0;
  while ((match = regex.exec(text)) !== null) {
    const token = match[0];
    syllables.push(...syllabifyToken(token, match.index, wordIndex, language));
    wordIndex += 1;
  }
  if (syllables.length === 0) {
    throw new Error('Le texte à syllabiser ne doit pas être vide.');
  }
  return syllables;
}
