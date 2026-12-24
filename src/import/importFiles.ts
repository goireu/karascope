import { parseLrc, type ParsedLrc } from '../song/lrc';
import { parseSrt, srtLinesToLrc } from '../song/srt';
import type { Chart } from '../song/types';
import { validateChart, type ValidationIssue } from '../song/validation';
import { ImportValidationError, MAX_TEXT_BYTES } from './audio';

export interface ImportedChartFile {
  chart: Chart;
  fileName: string;
  size: number;
}

export type LyricsFileFormat = 'lrc' | 'srt';

export interface ImportedLrcFile {
  parsed: ParsedLrc;
  /** Texte LRC compatible avec le stockage et `parseLrc` (SRT converti et filtré). */
  text: string;
  fileName: string;
  size: number;
  /** Format détecté ou imposé par l'extension. */
  format: LyricsFileFormat;
}

const DURATION_TOLERANCE_SECONDS = 0.05;
const LYRICS_MIME_TYPES = new Set([
  'text/plain',
  'text/lrc',
  'text/x-lrc',
  'text/srt',
  'text/x-srt',
  'application/x-subrip',
  'application/srt',
  'application/x-srt',
  'application/x-lrc',
  'application/octet-stream',
]);
const SRT_STRONG_PATTERN =
  /^\s*\d{1,3}:[0-5]\d:[0-5]\d[.,]\d{1,3}\s*-->\s*\d{1,3}:[0-5]\d:[0-5]\d[.,]\d{1,3}/m;
const LRC_STRONG_PATTERN =
  /^\s*(?:\[[A-Za-z][A-Za-z0-9_-]*:[^\]]*\]|\[\d{1,3}:[0-5]\d(?:[.:]\d{1,3})?\])/m;

function ensureTextSize(file: File): void {
  if (file.size > MAX_TEXT_BYTES) {
    throw new ImportValidationError(
      'TEXT_TOO_LARGE',
      `Le fichier « ${file.name} » dépasse la taille maximale autorisée de 2 Mo.`,
    );
  }
}

function extensionOf(fileName: string): string {
  const index = fileName.lastIndexOf('.');
  return index >= 0 ? fileName.slice(index).toLowerCase() : '';
}

/**
 * Valide la taille et le type d'un fichier de paroles (`.lrc` ou `.srt`).
 * Retourne le format imposé par une extension reconnue, ou `null` si le
 * contenu doit être détecté (extension neutre + type texte).
 */
function validateLyricsFileBasics(file: File): LyricsFileFormat | null {
  ensureTextSize(file);
  const extension = extensionOf(file.name);
  const mime = file.type.trim().toLowerCase();
  const extensionFormat: LyricsFileFormat | null =
    extension === '.lrc' ? 'lrc' : extension === '.srt' ? 'srt' : null;

  // L'extension reconnue est prioritaire (le type MIME des navigateurs est
  // souvent vide ou générique pour .lrc/.srt). Pour une autre extension, on
  // refuse un type manifestement binaire avant la détection par contenu.
  if (!extensionFormat && mime.length > 0 && !LYRICS_MIME_TYPES.has(mime)) {
    throw new ImportValidationError(
      'LYRICS_FORMAT',
      `Format de paroles non pris en charge pour « ${file.name} » (type « ${file.type} »). Choisissez un fichier .lrc ou .srt.`,
    );
  }
  return extensionFormat;
}

/** Détection de contenu utilisée uniquement quand l'extension est neutre. */
export function detectLyricsFormat(text: string): LyricsFileFormat | null {
  if (typeof text !== 'string') return null;
  const source = text.replace(/^\uFEFF/, '');
  if (SRT_STRONG_PATTERN.test(source)) return 'srt';
  if (LRC_STRONG_PATTERN.test(source)) return 'lrc';
  return null;
}

function formatIssues(issues: readonly ValidationIssue[]): string {
  return issues
    .slice(0, 5)
    .map((issue) => issue.message)
    .join(' ; ');
}

/** Lit et valide un fichier chart.json sans rien écrire dans le stockage. */
export async function parseChartFile(file: File): Promise<ImportedChartFile> {
  ensureTextSize(file);
  let raw: unknown;
  try {
    const text = await file.text();
    raw = JSON.parse(text) as unknown;
  } catch (error) {
    throw new ImportValidationError(
      'CHART_INVALID',
      `Le fichier de partition « ${file.name} » n'est pas un JSON valide. Vérifiez le contenu du fichier chart.json.`,
      { cause: error },
    );
  }
  const result = validateChart(raw);
  if (!result.ok) {
    throw new ImportValidationError(
      'CHART_INVALID',
      `La partition « ${file.name} » est invalide : ${formatIssues(result.errors)}`,
    );
  }
  return { chart: result.value, fileName: file.name, size: file.size };
}

/** Vérifie que la durée déclarée de la partition ne dépasse pas l'audio décodé. */
export function validateChartDuration(chart: Chart, audioDuration: number): void {
  if (!Number.isFinite(audioDuration) || audioDuration <= 0) {
    throw new ImportValidationError(
      'AUDIO_UNDECODABLE',
      "La durée de l'audio n'est pas exploitable pour vérifier la partition.",
    );
  }
  if (chart.duration > audioDuration + DURATION_TOLERANCE_SECONDS) {
    throw new ImportValidationError(
      'CHART_TOO_LONG',
      `La partition annonce une durée de ${chart.duration} s alors que l'audio décodé ne dure que ${audioDuration.toFixed(2)} s. Corrigez la durée de la partition ou choisissez le bon audio.`,
    );
  }
}

/** Plus grand horodatage présent dans des paroles analysées (lignes, fins et mots). */
export function maxLrcTimeSeconds(parsed: ParsedLrc): number {
  let max = 0;
  for (const line of parsed.lines) {
    if (Number.isFinite(line.start)) max = Math.max(max, line.start);
    if (line.end !== undefined && Number.isFinite(line.end)) max = Math.max(max, line.end);
    for (const word of line.words ?? []) {
      if (Number.isFinite(word.start)) max = Math.max(max, word.start);
      if (word.end !== undefined && Number.isFinite(word.end)) max = Math.max(max, word.end);
    }
  }
  return max;
}

/** Vérifie que toutes les paroles tiennent dans la durée de la chanson. */
export function validateLyricsDuration(
  parsed: ParsedLrc,
  duration: number,
  format: LyricsFileFormat = 'lrc',
): void {
  const max = maxLrcTimeSeconds(parsed);
  if (max > duration + DURATION_TOLERANCE_SECONDS) {
    const label = format === 'srt' ? 'SRT' : 'LRC';
    throw new ImportValidationError(
      format === 'srt' ? 'SRT_TOO_LONG' : 'LRC_TOO_LONG',
      `Le fichier ${label} contient des paroles au-delà de la durée de la chanson (${max.toFixed(2)} s pour une durée de ${duration.toFixed(2)} s). Corrigez le ${label} ou la partition.`,
    );
  }
}

/** Vérifie que toutes les paroles LRC tiennent dans la durée de la chanson. */
export function validateLrcDuration(parsed: ParsedLrc, duration: number): void {
  validateLyricsDuration(parsed, duration, 'lrc');
}

/** Vérifie que toutes les paroles SRT tiennent dans la durée de la chanson. */
export function validateSrtDuration(parsed: ParsedLrc, duration: number): void {
  validateLyricsDuration(parsed, duration, 'srt');
}

async function readTextFile(file: File): Promise<string> {
  try {
    return await file.text();
  } catch (error) {
    throw new ImportValidationError(
      'LYRICS_FORMAT',
      `Le fichier de paroles « ${file.name} » n'a pas pu être lu.`,
      { cause: error },
    );
  }
}

function parseLyricsText(
  text: string,
  fileName: string,
  size: number,
  format: LyricsFileFormat,
  duration: number,
): ImportedLrcFile {
  if (format === 'srt') {
    let lines;
    try {
      lines = parseSrt(text).lines;
    } catch (error) {
      const message = error instanceof Error ? error.message.trim().replace(/\.$/, '') : '';
      const detail = message ? ` : ${message}` : '';
      throw new ImportValidationError(
        'SRT_INVALID',
        `Le fichier SRT « ${fileName} » est invalide${detail}.`,
        { cause: error },
      );
    }
    const parsed: ParsedLrc = {
      metadata: { offsetMs: 0, extra: {} },
      lines,
    };
    validateSrtDuration(parsed, duration);
    return {
      parsed,
      text: srtLinesToLrc(lines),
      fileName,
      size,
      format: 'srt',
    };
  }

  let parsed: ParsedLrc;
  try {
    parsed = parseLrc(text);
  } catch (error) {
    const detail = error instanceof Error && error.message.trim() ? ` (${error.message})` : '';
    throw new ImportValidationError(
      'LRC_INVALID',
      `Le fichier LRC « ${fileName} » est invalide${detail}.`,
      { cause: error },
    );
  }
  validateLrcDuration(parsed, duration);
  return { parsed, text, fileName, size, format: 'lrc' };
}

/** Lit, analyse et vérifie un fichier LRC optionnel (syntaxe + durée). */
export async function parseLrcFile(file: File, duration: number): Promise<ImportedLrcFile> {
  return parseLyricsFile(file, duration);
}

/** Lit, analyse et vérifie un fichier SRT (syntaxe + durée). */
export async function parseSrtFile(file: File, duration: number): Promise<ImportedLrcFile> {
  const extensionFormat = validateLyricsFileBasics(file);
  if (extensionFormat === 'lrc') {
    throw new ImportValidationError(
      'LYRICS_FORMAT',
      `Le fichier « ${file.name} » porte l’extension .lrc : utilisez le format LRC ou renommez-le en .srt.`,
    );
  }
  const text = await readTextFile(file);
  return parseLyricsText(text, file.name, file.size, 'srt', duration);
}

/**
 * Lit, analyse et vérifie un fichier de paroles `.lrc` ou `.srt`.
 * L'extension `.lrc`/`.srt` est prioritaire ; pour toute autre extension
 * (par exemple `.txt` ou absente) avec un type texte, le contenu est détecté
 * (horodatage SRT `-->` puis crochets LRC). Un contenu non reconnu produit une
 * erreur française claire.
 */
export async function parseLyricsFile(file: File, duration: number): Promise<ImportedLrcFile> {
  const extensionFormat = validateLyricsFileBasics(file);
  const text = await readTextFile(file);
  let format = extensionFormat;
  if (!format) {
    format = detectLyricsFormat(text);
    if (!format) {
      throw new ImportValidationError(
        'LYRICS_FORMAT',
        `Le format du fichier de paroles « ${file.name} » n'est pas reconnu. Choisissez un fichier .lrc ou .srt valide.`,
      );
    }
  }
  return parseLyricsText(text, file.name, file.size, format, duration);
}

/** Construit la partition finale en appliquant titre et artiste saisis, puis la revalide. */
export function buildFinalChart(chart: Chart, fields: { title: string; artist: string }): Chart {
  const title = fields.title.trim();
  if (title.length === 0) {
    throw new ImportValidationError('TITLE_REQUIRED', 'Le titre de la chanson est obligatoire.');
  }
  const artist = fields.artist.trim();
  const candidate: Record<string, unknown> = {
    ...chart,
    title,
  };
  if (artist.length > 0) candidate.artist = artist;
  else delete candidate.artist;
  const result = validateChart(candidate);
  if (!result.ok) {
    throw new ImportValidationError(
      'CHART_INVALID',
      `La partition finale est invalide : ${formatIssues(result.errors)}`,
    );
  }
  return result.value;
}
