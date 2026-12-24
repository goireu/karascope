import { parseLrc, type ParsedLrc } from '../song/lrc';
import type { Chart } from '../song/types';
import { validateChart, type ValidationIssue } from '../song/validation';
import { ImportValidationError, MAX_TEXT_BYTES } from './audio';

export interface ImportedChartFile {
  chart: Chart;
  fileName: string;
  size: number;
}

export interface ImportedLrcFile {
  parsed: ParsedLrc;
  text: string;
  fileName: string;
  size: number;
}

const DURATION_TOLERANCE_SECONDS = 0.05;

function ensureTextSize(file: File): void {
  if (file.size > MAX_TEXT_BYTES) {
    throw new ImportValidationError(
      'TEXT_TOO_LARGE',
      `Le fichier « ${file.name} » dépasse la taille maximale autorisée de 2 Mo.`,
    );
  }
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

/** Plus grand horodatage présent dans un LRC analysé (lignes et mots). */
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

/** Vérifie que toutes les paroles LRC tiennent dans la durée de la chanson. */
export function validateLrcDuration(parsed: ParsedLrc, duration: number): void {
  const max = maxLrcTimeSeconds(parsed);
  if (max > duration + DURATION_TOLERANCE_SECONDS) {
    throw new ImportValidationError(
      'LRC_TOO_LONG',
      `Le fichier LRC contient des paroles au-delà de la durée de la chanson (${max.toFixed(2)} s pour une durée de ${duration.toFixed(2)} s). Corrigez le LRC ou la partition.`,
    );
  }
}

/** Lit, analyse et vérifie un fichier LRC optionnel (syntaxe + durée). */
export async function parseLrcFile(file: File, duration: number): Promise<ImportedLrcFile> {
  ensureTextSize(file);
  let text: string;
  try {
    text = await file.text();
  } catch (error) {
    throw new ImportValidationError(
      'LRC_INVALID',
      `Le fichier LRC « ${file.name} » n'a pas pu être lu.`,
      { cause: error },
    );
  }
  let parsed: ParsedLrc;
  try {
    parsed = parseLrc(text);
  } catch (error) {
    const detail = error instanceof Error && error.message.trim() ? ` (${error.message})` : '';
    throw new ImportValidationError(
      'LRC_INVALID',
      `Le fichier LRC « ${file.name} » est invalide${detail}.`,
      { cause: error },
    );
  }
  validateLrcDuration(parsed, duration);
  return { parsed, text, fileName: file.name, size: file.size };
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
