import type { TargetNote } from '../song/types';

/** Fenêtre temporelle visible du couloir, en secondes. */
export const LANE_WINDOW_SECONDS = 5;
/** Fraction de la largeur où se trouve la tête de lecture (35 %). */
export const LANE_PLAYHEAD_RATIO = 0.35;
/** Plafond du devicePixelRatio pour le canvas sur ordinateur. */
export const MAX_LANE_DPR = 2;
/** Plafond du devicePixelRatio sur mobile (vue compacte), documenté dans docs/mobile-performance.md. */
export const MOBILE_MAX_LANE_DPR = 1.5;
export const LANE_VERTICAL_PADDING = 16;

export interface PitchRange {
  minMidi: number;
  maxMidi: number;
}

export interface LaneViewport {
  /** Largeur CSS du canvas. */
  width: number;
  /** Hauteur CSS du canvas. */
  height: number;
  /** DPR effectif (plafonné à 2). */
  dpr: number;
  windowSeconds: number;
  playheadRatio: number;
  position: number;
  range: PitchRange;
  paddingTop: number;
  paddingBottom: number;
}

export interface CanvasDimensions {
  cssWidth: number;
  cssHeight: number;
  dpr: number;
  pixelWidth: number;
  pixelHeight: number;
}

export interface NoteRect {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Borne réelle de fin en pixels (jamais dépassée). */
  endX: number;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Plage verticale de la tessiture : inclut toutes les notes valides avec une marge
 * d’au moins un demi-ton de chaque côté, bornée à [0, 127]. Sans note, renvoie Do4–La4.
 */
export function computePitchRange(notes: readonly TargetNote[], marginSemitones = 1): PitchRange {
  const margin = Math.max(
    0.5,
    typeof marginSemitones === 'number' && Number.isFinite(marginSemitones) ? marginSemitones : 1,
  );
  const midis = notes
    .map((note) => note.midi)
    .filter(
      (midi) => typeof midi === 'number' && Number.isFinite(midi) && midi >= 0 && midi <= 127,
    );
  if (midis.length === 0) return { minMidi: 60, maxMidi: 72 };
  const lowest = Math.min(...midis);
  const highest = Math.max(...midis);
  const minMidi = clamp(lowest - margin, 0, 127);
  const maxMidi = clamp(highest + margin, 0, 127);
  return maxMidi > minMidi ? { minMidi, maxMidi } : { minMidi, maxMidi: minMidi + 1 };
}

/**
 * Calcule les dimensions physiques du canvas en plafonnant le DPR au plafond
 * fourni (2 sur ordinateur, 1,5 sur mobile).
 */
export function computeCanvasDimensions(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
  maxDpr: number = MAX_LANE_DPR,
): CanvasDimensions {
  const width = Math.max(0, finiteOr(cssWidth, 0));
  const height = Math.max(0, finiteOr(cssHeight, 0));
  const rawDpr = finiteOr(devicePixelRatio, 1);
  const cap = Number.isFinite(maxDpr) && maxDpr >= 1 ? maxDpr : MAX_LANE_DPR;
  const dpr = clamp(rawDpr, 1, cap);
  return {
    cssWidth: width,
    cssHeight: height,
    dpr,
    pixelWidth: Math.max(1, Math.round(width * dpr)),
    pixelHeight: Math.max(1, Math.round(height * dpr)),
  };
}

/** Crée un viewport de couloir à partir des dimensions et de la position courante. */
export function createLaneViewport(input: {
  width: number;
  height: number;
  dpr?: number;
  position: number;
  range: PitchRange;
  windowSeconds?: number;
  playheadRatio?: number;
  paddingTop?: number;
  paddingBottom?: number;
}): LaneViewport {
  const width = Math.max(1, finiteOr(input.width, 1));
  const height = Math.max(1, finiteOr(input.height, 1));
  const dpr = clamp(finiteOr(input.dpr, 1), 1, MAX_LANE_DPR);
  const windowSeconds =
    finiteOr(input.windowSeconds, LANE_WINDOW_SECONDS) > 0
      ? finiteOr(input.windowSeconds, LANE_WINDOW_SECONDS)
      : LANE_WINDOW_SECONDS;
  const playheadRatio = clamp(finiteOr(input.playheadRatio, LANE_PLAYHEAD_RATIO), 0.05, 0.95);
  const range =
    Number.isFinite(input.range.minMidi) &&
    Number.isFinite(input.range.maxMidi) &&
    input.range.maxMidi > input.range.minMidi
      ? input.range
      : { minMidi: 60, maxMidi: 72 };
  const paddingTop = Math.max(0, finiteOr(input.paddingTop, LANE_VERTICAL_PADDING));
  const paddingBottom = Math.max(0, finiteOr(input.paddingBottom, LANE_VERTICAL_PADDING));
  return {
    width,
    height,
    dpr,
    windowSeconds,
    playheadRatio,
    position: finiteOr(input.position, 0),
    range,
    paddingTop,
    paddingBottom,
  };
}

/** Instant (secondes) au bord gauche du couloir. */
export function laneStartTime(viewport: LaneViewport): number {
  return viewport.position - viewport.windowSeconds * viewport.playheadRatio;
}

/** Instant (secondes) au bord droit du couloir. */
export function laneEndTime(viewport: LaneViewport): number {
  return laneStartTime(viewport) + viewport.windowSeconds;
}

/** Convertit un instant (secondes) en abscisse CSS dans le couloir. */
export function timeToX(timeSeconds: number, viewport: LaneViewport): number {
  const time = finiteOr(timeSeconds, viewport.position);
  return ((time - laneStartTime(viewport)) / viewport.windowSeconds) * viewport.width;
}

/** Convertit une abscisse CSS en instant (secondes). */
export function xToTime(x: number, viewport: LaneViewport): number {
  const xValue = finiteOr(x, 0);
  return laneStartTime(viewport) + (xValue / viewport.width) * viewport.windowSeconds;
}

/** Abscisse de la tête de lecture (≈ 35 % de la largeur). */
export function playheadX(viewport: LaneViewport): number {
  return viewport.width * viewport.playheadRatio;
}

/** Convertit un MIDI en ordonnée CSS (haut = aigu). */
export function midiToY(midi: number, viewport: LaneViewport): number {
  const value = finiteOr(midi, viewport.range.minMidi);
  const plotHeight = Math.max(1, viewport.height - viewport.paddingTop - viewport.paddingBottom);
  const ratio =
    (value - viewport.range.minMidi) / (viewport.range.maxMidi - viewport.range.minMidi);
  return viewport.paddingTop + (1 - clamp(ratio, 0, 1)) * plotHeight;
}

/** Convertit une ordonnée CSS en MIDI. */
export function yToMidi(y: number, viewport: LaneViewport): number {
  const plotHeight = Math.max(1, viewport.height - viewport.paddingTop - viewport.paddingBottom);
  const ratio = 1 - (finiteOr(y, viewport.paddingTop) - viewport.paddingTop) / plotHeight;
  return (
    viewport.range.minMidi + clamp(ratio, 0, 1) * (viewport.range.maxMidi - viewport.range.minMidi)
  );
}

/** Hauteur en pixels d’un demi-ton. */
export function semitoneHeight(viewport: LaneViewport): number {
  const plotHeight = Math.max(1, viewport.height - viewport.paddingTop - viewport.paddingBottom);
  return plotHeight / (viewport.range.maxMidi - viewport.range.minMidi);
}

/**
 * Rectangle visuel d’une note cible. Une note très courte reste visible avec une largeur
 * minimale ancrée sur sa borne de fin réelle (jamais dépassée).
 */
export function noteRect(
  note: TargetNote,
  viewport: LaneViewport,
  minimumWidthPx = 5,
): NoteRect | null {
  if (!note || !Number.isFinite(note.start) || !Number.isFinite(note.end)) return null;
  if (note.end <= note.start || !Number.isFinite(note.midi)) return null;
  const startX = timeToX(note.start, viewport);
  const endX = timeToX(note.end, viewport);
  const realWidth = Math.max(0, endX - startX);
  if (realWidth <= 0) return null;
  const minWidth = Math.max(1, finiteOr(minimumWidthPx, 5));
  const width = Math.max(realWidth, Math.min(minWidth, 1e9));
  const x = width > realWidth ? endX - width : startX;
  const unit = semitoneHeight(viewport);
  const height = Math.max(2, unit * 0.72);
  const centerY = midiToY(note.midi, viewport);
  const y = centerY - height / 2;
  return { x, y, width, height, endX };
}

/** Indique si une note est hors de la plage MIDI valide [0, 127]. */
export function isNoteOutOfRange(note: TargetNote): boolean {
  return (
    !Number.isFinite(note.midi) ||
    note.midi < 0 ||
    note.midi > 127 ||
    !Number.isFinite(note.start) ||
    !Number.isFinite(note.end) ||
    note.end <= note.start
  );
}

/** Retourne les index des notes dont l’intervalle chevauche la fenêtre visible. */
export function visibleNoteIndexes(notes: readonly TargetNote[], viewport: LaneViewport): number[] {
  const start = laneStartTime(viewport);
  const end = laneEndTime(viewport);
  const result: number[] = [];
  for (let index = 0; index < notes.length; index += 1) {
    const note = notes[index];
    if (!note) continue;
    if (note.end >= start && note.start <= end) result.push(index);
  }
  return result;
}
