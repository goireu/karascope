import { filterLyricsText } from './lyricsFilter';

/**
 * Moteur pur de l'assistant LRC tap-to-sync (#62).
 *
 * Toutes les horloges sont exprimées en secondes de lecture. Les horodatages
 * sont quantifiés aux centièmes pour être exportés en `[mm:ss.xx]` et restent
 * strictement croissants entre deux lignes (pas minimal documenté : 0,05 s),
 * sans jamais dépasser la durée de l'audio.
 */

export const LRC_TAP_MIN_GAP_SECONDS = 0.05;
export const LRC_FINE_STEP_SECONDS = 0.05;

export interface LrcSyncLine {
  /** Texte affiché de la ligne. */
  text: string;
  /** Horodatage en secondes, ou null tant que la ligne n'est pas tapée. */
  time: number | null;
}

export interface LrcExportMetadata {
  title?: string;
  artist?: string;
  album?: string;
}

function finiteNonNegative(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, value);
}

function quantizeCentis(seconds: number, duration: number): number {
  const max = finiteNonNegative(duration);
  const clamped = Math.min(max, finiteNonNegative(seconds));
  return Math.round(clamped * 100) / 100;
}

/**
 * Transforme un texte collé en lignes ordonnées non vides.
 * - Les lignes vides sont ignorées.
 * - Un éventuel préfixe d'horodatage `[mm:ss.xx]` déjà présent est retiré.
 * - Les tags de métadonnées `[ti:...]`, `[ar:...]` sont ignorés.
 */
export function parseSyncLines(input: string): LrcSyncLine[] {
  if (typeof input !== 'string') return [];
  const lines: LrcSyncLine[] = [];
  for (const raw of input.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)) {
    let line = raw.trim();
    if (line.length === 0) continue;
    if (/^\[[A-Za-z][A-Za-z0-9_-]*:[^\]]*\]$/.test(line)) continue;
    let previous = '';
    while (line.startsWith('[') && line !== previous) {
      previous = line;
      line = line.replace(/^\[\d{1,3}:[0-5]\d(?:[.:]\d{1,3})?\]\s*/, '').trim();
    }
    const text = filterLyricsText(line);
    if (text.length > 0) lines.push({ text, time: null });
  }
  return lines;
}

/** Nombre de lignes restant à horodater. */
export function remainingSyncLines(lines: readonly LrcSyncLine[]): number {
  return lines.reduce((count, line) => count + (line.time === null ? 1 : 0), 0);
}

export interface TapResult {
  lines: LrcSyncLine[];
  /** Index de la ligne horodatée, ou -1 si aucune ligne n'était disponible. */
  stampedIndex: number;
  time: number | null;
}

/**
 * Horodate la première ligne sans temps avec l'horloge de lecture.
 * Les taps rapides sont acceptés : un espace minimal de 0,05 s est appliqué
 * sans bloquer, et les temps restent dans [0, durée].
 */
export function tapNextLine(
  lines: readonly LrcSyncLine[],
  clockSeconds: number,
  duration: number,
): TapResult {
  const index = lines.findIndex((line) => line.time === null);
  if (index === -1) return { lines: [...lines], stampedIndex: -1, time: null };
  const maxTime = finiteNonNegative(duration);
  const clock = Math.min(maxTime, finiteNonNegative(clockSeconds));
  const previousTime = index > 0 ? lines[index - 1]?.time : null;
  const minimum =
    typeof previousTime === 'number' && Number.isFinite(previousTime)
      ? Math.min(maxTime, previousTime + LRC_TAP_MIN_GAP_SECONDS)
      : 0;
  const time = quantizeCentis(Math.max(clock, minimum), maxTime);
  const next = lines.map((line, lineIndex) =>
    lineIndex === index ? { ...line, time } : { ...line },
  );
  return { lines: next, stampedIndex: index, time };
}

/**
 * Ajuste finement une ligne déjà horodatée (pas par défaut : 0,05 s) sans
 * casser l'ordre : le temps reste borné par la ligne précédente et la suivante.
 */
export function adjustLineTime(
  lines: readonly LrcSyncLine[],
  index: number,
  deltaSeconds: number,
  duration: number,
  stepSeconds = LRC_FINE_STEP_SECONDS,
): LrcSyncLine[] {
  const line = lines[index];
  if (!line || line.time === null) return lines.map((item) => ({ ...item }));
  const safeDuration = finiteNonNegative(duration);
  const safeDelta =
    typeof deltaSeconds === 'number' && Number.isFinite(deltaSeconds)
      ? deltaSeconds
      : typeof stepSeconds === 'number' && Number.isFinite(stepSeconds)
        ? stepSeconds
        : LRC_FINE_STEP_SECONDS;
  const previousTime = index > 0 ? lines[index - 1]?.time : null;
  const nextTime = index + 1 < lines.length ? lines[index + 1]?.time : null;
  const lower =
    typeof previousTime === 'number' && Number.isFinite(previousTime) ? previousTime : 0;
  const upper = typeof nextTime === 'number' && Number.isFinite(nextTime) ? nextTime : safeDuration;
  const target = Math.min(
    Math.max(line.time + safeDelta, lower),
    Math.max(lower, upper),
    safeDuration,
  );
  const time = quantizeCentis(target, safeDuration);
  return lines.map((item, lineIndex) => (lineIndex === index ? { ...item, time } : { ...item }));
}

/** Index de la ligne active à une position de lecture (dernier temps <= position). */
export function previewSyncIndex(lines: readonly LrcSyncLine[], positionSeconds: number): number {
  const position = finiteNonNegative(positionSeconds);
  let active = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const time = lines[index]?.time;
    if (typeof time === 'number' && time <= position) active = index;
  }
  return active;
}

/** Formate un temps en `[mm:ss.xx]` (centièmes, arrondi au plus proche). */
export function formatLrcTimestamp(seconds: number): string {
  const centis = Math.max(0, Math.round(finiteNonNegative(seconds) * 100));
  const minutes = Math.floor(centis / 6000);
  const remaining = centis % 6000;
  const secs = Math.floor(remaining / 100);
  const fraction = remaining % 100;
  return `[${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(fraction).padStart(2, '0')}]`;
}

/** Indique si toutes les lignes sont horodatées et au moins une existe. */
export function isSyncComplete(lines: readonly LrcSyncLine[]): boolean {
  return lines.length > 0 && lines.every((line) => line.time !== null);
}

/**
 * Produit le texte LRC final. Refuse les lignes non horodatées (aucun oubli)
 * et conserve l'ordre non décroissant des temps.
 */
export function exportSyncLrc(
  lines: readonly LrcSyncLine[],
  metadata: LrcExportMetadata = {},
): string {
  if (lines.length === 0) {
    throw new Error('Aucune parole à exporter : collez au moins une ligne.');
  }
  const missing = remainingSyncLines(lines);
  if (missing > 0) {
    throw new Error(
      `${missing} ligne${missing > 1 ? 's' : ''} sans horodatage : tapez chaque ligne avant d’exporter.`,
    );
  }
  const output: string[] = [];
  const title = metadata.title ? filterLyricsText(metadata.title) : '';
  const artist = metadata.artist ? filterLyricsText(metadata.artist) : '';
  const album = metadata.album ? filterLyricsText(metadata.album) : '';
  if (title) output.push(`[ti:${title}]`);
  if (artist) output.push(`[ar:${artist}]`);
  if (album) output.push(`[al:${album}]`);
  let exported = 0;
  for (const line of lines) {
    const text = filterLyricsText(line.text);
    if (text.length === 0) continue;
    output.push(`${formatLrcTimestamp(line.time ?? 0)} ${text}`);
    exported += 1;
  }
  if (exported === 0) {
    throw new Error('Aucune parole à exporter : les lignes ne contiennent aucun texte conservé.');
  }
  return `${output.join('\n')}\n`;
}
