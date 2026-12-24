import { filterLyricsText, stripLyricsStyleTags } from './lyricsFilter';
import type { LyricsLine, LyricWord } from './types';

/** Erreur de syntaxe LRC, localisée sur une ligne précise. */
export class LrcParseError extends Error {
  /** Numéro de ligne (1-based) dans le fichier source. */
  readonly line: number;
  /** Extrait fautif (la ligne nettoyée). */
  readonly excerpt: string;

  constructor(line: number, excerpt: string, reason: string) {
    super(`Ligne ${line} : ${reason} — extrait : « ${excerpt} »`);
    this.name = 'LrcParseError';
    this.line = line;
    this.excerpt = excerpt;
  }
}

export interface LrcMetadata {
  title?: string;
  artist?: string;
  album?: string;
  /** Décalage global en millisecondes, ajouté aux horodatages (positif = plus tard). */
  offsetMs: number;
  /** Autres tags `[clé:valeur]` reconnus comme métadonnées, conservés tels quels. */
  extra: Record<string, string>;
}

export interface ParsedLrc {
  metadata: LrcMetadata;
  lines: LyricsLine[];
}

const TIMESTAMP_RE = /^(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?$/;
const META_TAG_RE = /^([A-Za-z][A-Za-z0-9_-]*):(.*)$/s;
const WORD_TAG_RE = /<([^<>]*)>/g;
const INTEGER_RE = /^[+-]?\d+$/;

interface InternalWord {
  start: number;
  text: string;
}

interface InternalEntry {
  start: number;
  text: string;
  words: InternalWord[] | null;
  order: number;
}

function parseTimestampContent(content: string, line: number, excerpt: string): number {
  const match = TIMESTAMP_RE.exec(content);
  if (!match) {
    throw new LrcParseError(line, excerpt, 'horodatage invalide (attendu [mm:ss.xx])');
  }
  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  const fractionText = match[3] ?? '';
  const fraction = fractionText.length > 0 ? Number(fractionText) / 10 ** fractionText.length : 0;
  return minutes * 60 + seconds + fraction;
}

function applyMetadata(
  metadata: LrcMetadata,
  content: string,
  line: number,
  excerpt: string,
): void {
  const match = META_TAG_RE.exec(content);
  if (!match) {
    throw new LrcParseError(line, excerpt, 'tag de métadonnée invalide');
  }
  const rawKey = match[1] ?? '';
  const value = (match[2] ?? '').trim();
  switch (rawKey.toLowerCase()) {
    case 'ti':
      if (value.length > 0) metadata.title = value;
      break;
    case 'ar':
      if (value.length > 0) metadata.artist = value;
      break;
    case 'al':
      if (value.length > 0) metadata.album = value;
      break;
    case 'offset':
      if (!INTEGER_RE.test(value)) {
        throw new LrcParseError(line, excerpt, 'offset invalide (entier de millisecondes attendu)');
      }
      metadata.offsetMs = Number(value);
      break;
    default:
      metadata.extra[rawKey] = value;
      break;
  }
}

interface ParsedText {
  text: string;
  words: InternalWord[] | null;
}

function parseLineText(
  textPart: string,
  lineStart: number,
  line: number,
  excerpt: string,
): ParsedText | null {
  // Les balises de style SRT/LRC (HTML, ASS) sont retirées avant l'analyse des
  // mots horodatés afin de ne pas les confondre avec des balises `<mm:ss.xx>`.
  const cleanedPart = stripLyricsStyleTags(textPart, { keepWordTimestamps: true });

  if (!/<\d/.test(cleanedPart)) {
    const text = filterLyricsText(cleanedPart);
    return text.length > 0 ? { text, words: null } : null;
  }

  const words: InternalWord[] = [];
  let currentStart = lineStart;
  let cursor = 0;
  WORD_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WORD_TAG_RE.exec(cleanedPart)) !== null) {
    const chunk = filterLyricsText(cleanedPart.slice(cursor, match.index));
    if (chunk.length > 0) {
      words.push({ start: currentStart, text: chunk });
    }
    const tag = match[1] ?? '';
    if (!TIMESTAMP_RE.test(tag)) {
      throw new LrcParseError(line, excerpt, 'horodatage de mot invalide (attendu <mm:ss.xx>)');
    }
    currentStart = parseTimestampContent(tag, line, excerpt);
    cursor = match.index + match[0].length;
  }

  const tail = cleanedPart.slice(cursor);
  if (tail.includes('<')) {
    throw new LrcParseError(line, excerpt, 'balise de mot non fermée');
  }
  const tailText = filterLyricsText(tail);
  if (tailText.length > 0) {
    words.push({ start: currentStart, text: tailText });
  }
  if (words.length === 0) return null;

  const ordered = [...words].sort((a, b) => a.start - b.start);
  return { text: ordered.map((word) => word.text).join(' '), words: ordered };
}

/**
 * Analyse un texte LRC standard ou enrichi.
 * - Les temps sont convertis en secondes flottantes.
 * - L'offset global (ms) est ajouté aux horodatages, sans jamais rendre un temps négatif.
 * - Lève `LrcParseError` (numéro de ligne + extrait) dès la première erreur de format.
 */
export function parseLrc(input: string): ParsedLrc {
  if (typeof input !== 'string') {
    throw new TypeError('Le contenu LRC doit être une chaîne de caractères.');
  }
  const source = input.replace(/^\uFEFF/, '');
  const rawLines = source.split(/\r\n|\n|\r/);
  const metadata: LrcMetadata = { offsetMs: 0, extra: {} };
  const entries: InternalEntry[] = [];
  let order = 0;

  for (let index = 0; index < rawLines.length; index += 1) {
    const lineNumber = index + 1;
    const line = (rawLines[index] ?? '').trim();
    if (line.length === 0 || line.startsWith('#') || line.startsWith('//')) {
      continue;
    }
    const excerpt = line;
    let rest = line;
    const timestamps: number[] = [];
    let sawMetadata = false;

    while (rest.startsWith('[')) {
      const close = rest.indexOf(']');
      if (close === -1) {
        throw new LrcParseError(lineNumber, excerpt, 'crochet fermant manquant');
      }
      const content = rest.slice(1, close);

      if (META_TAG_RE.test(content)) {
        if (timestamps.length > 0) {
          throw new LrcParseError(
            lineNumber,
            excerpt,
            'tag de métadonnée placé après un horodatage',
          );
        }
        applyMetadata(metadata, content, lineNumber, excerpt);
        sawMetadata = true;
        rest = rest.slice(close + 1).trimStart();
        continue;
      }

      if (TIMESTAMP_RE.test(content)) {
        timestamps.push(parseTimestampContent(content, lineNumber, excerpt));
        rest = rest.slice(close + 1).trimStart();
        continue;
      }

      if (/^[\d\s]/.test(content)) {
        throw new LrcParseError(lineNumber, excerpt, 'horodatage invalide (attendu [mm:ss.xx])');
      }
      throw new LrcParseError(lineNumber, excerpt, 'tag non reconnu');
    }

    if (sawMetadata && timestamps.length > 0) {
      throw new LrcParseError(lineNumber, excerpt, 'tag de métadonnée combiné à des paroles');
    }

    if (timestamps.length === 0) {
      if (sawMetadata) {
        if (rest.trim().length > 0) {
          throw new LrcParseError(lineNumber, excerpt, 'texte sans horodatage');
        }
        continue;
      }
      throw new LrcParseError(lineNumber, excerpt, 'horodatage manquant (attendu [mm:ss.xx])');
    }

    const firstTimestamp = timestamps[0];
    if (firstTimestamp === undefined) continue;
    const parsedText = parseLineText(rest.trim(), firstTimestamp, lineNumber, excerpt);
    if (!parsedText) continue;

    for (const timestamp of timestamps) {
      const shift = timestamp - firstTimestamp;
      const words = parsedText.words
        ? parsedText.words.map((word) => ({ start: word.start + shift, text: word.text }))
        : null;
      entries.push({
        start: timestamp,
        text: parsedText.text,
        words,
        order,
      });
      order += 1;
    }
  }

  entries.sort((a, b) => a.start - b.start || a.order - b.order);
  const offsetSeconds = metadata.offsetMs / 1000;
  const lines: LyricsLine[] = entries.map((entry) => {
    const line: LyricsLine = {
      start: Math.max(0, entry.start + offsetSeconds),
      text: entry.text,
    };
    if (entry.words) {
      const words: LyricWord[] = entry.words.map((word) => ({
        start: Math.max(0, word.start + offsetSeconds),
        text: word.text,
      }));
      line.words = words.sort((a, b) => a.start - b.start);
    }
    return line;
  });

  return { metadata, lines };
}
