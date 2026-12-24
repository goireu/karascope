import { filterLyricsText } from './lyricsFilter';
import type { LyricsLine } from './types';

/** Erreur de syntaxe SRT, localisée sur une ligne précise lorsque c'est possible. */
export class SrtParseError extends Error {
  /** Numéro de ligne (1-based) dans le fichier source, ou null pour une erreur globale. */
  readonly line: number | null;
  /** Extrait fautif (la ligne nettoyée). */
  readonly excerpt: string;

  constructor(reason: string, line: number | null = null, excerpt = '') {
    super(
      line === null
        ? reason
        : `Ligne ${line} : ${reason}${excerpt.length > 0 ? ` — extrait : « ${excerpt} »` : ''}`,
    );
    this.name = 'SrtParseError';
    this.line = line;
    this.excerpt = excerpt;
  }
}

export interface ParsedSrt {
  /** Lignes de paroles triées par début croissant, texte nettoyé, fin conservée. */
  lines: LyricsLine[];
}

const SRT_TIMESTAMP_RE = /^(\d{1,3}):([0-5]\d):([0-5]\d)[.,](\d{1,3})$/;
const SRT_TIMING_LINE_RE =
  /^\s*\d{1,3}:[0-5]\d:[0-5]\d[.,]\d{1,3}\s*-->\s*\d{1,3}:[0-5]\d:[0-5]\d[.,]\d{1,3}(?:\s+.*)?$/;

function isTimingLine(line: string): boolean {
  return SRT_TIMING_LINE_RE.test(line);
}

function parseSrtTimestamp(value: string, line: number, excerpt: string): number {
  const trimmed = value.trim();
  const match = SRT_TIMESTAMP_RE.exec(trimmed);
  if (!match) {
    throw new SrtParseError(
      'horodatage invalide (attendu HH:MM:SS,mmm ou HH:MM:SS.mmm)',
      line,
      excerpt,
    );
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const fractionText = match[4] ?? '0';
  const milliseconds = Number(fractionText.padEnd(3, '0'));
  return hours * 3600 + minutes * 60 + seconds + milliseconds / 1000;
}

interface ParsedTiming {
  start: number;
  end: number;
}

function parseTimingLine(line: string, lineNumber: number, excerpt: string): ParsedTiming {
  const arrow = line.indexOf('-->');
  if (arrow === -1) {
    throw new SrtParseError(
      'horodatage SRT attendu (format HH:MM:SS,mmm --> HH:MM:SS,mmm)',
      lineNumber,
      excerpt,
    );
  }
  const left = line.slice(0, arrow).trim();
  const right = line.slice(arrow + 3).trim();
  const endToken = right.split(/\s+/)[0] ?? '';
  if (left.length === 0 || endToken.length === 0) {
    throw new SrtParseError(
      'horodatage SRT complet attendu des deux côtés de la flèche',
      lineNumber,
      excerpt,
    );
  }
  const start = parseSrtTimestamp(left, lineNumber, excerpt);
  const end = parseSrtTimestamp(endToken, lineNumber, excerpt);
  if (end <= start) {
    throw new SrtParseError(
      'la fin du cue doit être strictement postérieure au début',
      lineNumber,
      excerpt,
    );
  }
  return { start, end };
}

interface InternalCue {
  start: number;
  end: number;
  text: string;
  order: number;
}

/**
 * Analyse un fichier de sous-titres SRT.
 *
 * Format accepté : numéros de séquence optionnels, horodatages
 * `HH:MM:SS,mmm` ou `HH:MM:SS.mmm`, lignes de réglage après la flèche
 * ignorées, texte multi-lignes, entrées vides, BOM/CRLF/CR/LF et fichier sans
 * saut de ligne final. Chaque cue devient une ligne de paroles (fin conservée)
 * lorsque son texte nettoyé n'est pas vide. Un SRT vide, sans cue ou avec un
 * horodatage invalide lève une `SrtParseError` explicite.
 */
export function parseSrt(input: string): ParsedSrt {
  if (typeof input !== 'string') {
    throw new TypeError('Le contenu SRT doit être une chaîne de caractères.');
  }
  const source = input.replace(/^\uFEFF/, '');
  if (source.trim().length === 0) {
    throw new SrtParseError('Le fichier SRT est vide.');
  }
  const rawLines = source.split(/\r\n|\n|\r/);
  const cues: InternalCue[] = [];
  let index = 0;
  let order = 0;

  while (index < rawLines.length) {
    let line = rawLines[index] ?? '';
    if (line.trim().length === 0) {
      index += 1;
      continue;
    }

    // Numéro de séquence optionnel : ligne numérique immédiatement suivie d'un horodatage.
    if (/^\d+$/.test(line.trim())) {
      const nextLine = rawLines[index + 1];
      if (nextLine === undefined || !nextLine.includes('-->')) {
        throw new SrtParseError(
          'horodatage SRT attendu après le numéro de séquence',
          index + 1,
          line.trim(),
        );
      }
      index += 1;
      line = nextLine;
    }

    const excerpt = line.trim();
    if (!excerpt.includes('-->')) {
      throw new SrtParseError(
        'horodatage SRT attendu (format HH:MM:SS,mmm --> HH:MM:SS,mmm)',
        index + 1,
        excerpt,
      );
    }
    const timingLineNumber = index + 1;
    const timing = parseTimingLine(excerpt, timingLineNumber, excerpt);
    index += 1;

    const textParts: string[] = [];
    while (index < rawLines.length) {
      const current = rawLines[index] ?? '';
      if (current.trim().length === 0) {
        index += 1;
        break;
      }
      // Tolérance : cue suivant collé sans ligne vide (avec ou sans numéro).
      if (
        isTimingLine(current) ||
        (/^\d+$/.test(current.trim()) &&
          index + 1 < rawLines.length &&
          isTimingLine(rawLines[index + 1] ?? ''))
      ) {
        break;
      }
      const cleanedPart = filterLyricsText(current);
      if (cleanedPart.length > 0) textParts.push(cleanedPart);
      index += 1;
    }

    const text = textParts.join(' ').trim();
    if (text.length === 0) continue;
    cues.push({ start: timing.start, end: timing.end, text, order });
    order += 1;
  }

  if (cues.length === 0) {
    throw new SrtParseError(
      'aucun cue exploitable : le fichier SRT ne contient aucune parole après nettoyage.',
    );
  }

  cues.sort((a, b) => a.start - b.start || a.order - b.order);
  const lines: LyricsLine[] = cues.map((cue) => ({
    start: cue.start,
    end: cue.end,
    text: cue.text,
  }));
  return { lines };
}

function formatLrcTimeSeconds(seconds: number): string {
  const totalMs = Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000));
  const minutes = Math.floor(totalMs / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const millis = totalMs % 1000;
  return `[${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(millis).padStart(3, '0')}]`;
}

/**
 * Convertit des lignes issues d'un SRT en texte LRC compatible avec le
 * stockage et `parseLrc` (les fins de cue restent disponibles séparément dans
 * `LyricsLine.end`). Les horodatages de début sont conservés à la milliseconde.
 */
export function srtLinesToLrc(lines: readonly LyricsLine[]): string {
  if (!Array.isArray(lines) || lines.length === 0) return '';
  const output: string[] = [];
  for (const line of lines) {
    const text = filterLyricsText(line.text);
    if (text.length === 0) continue;
    output.push(`${formatLrcTimeSeconds(line.start)} ${text}`);
  }
  return output.length > 0 ? `${output.join('\n')}\n` : '';
}
