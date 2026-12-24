import { hzToMidi, noteNameForMidi } from '../audio/pitchPostprocess';
import type { PitchPoint, TargetNote } from '../song/types';
import {
  createLaneViewport,
  isNoteOutOfRange,
  laneStartTime,
  midiToY,
  noteRect,
  playheadX,
  semitoneHeight,
  timeToX,
  visibleNoteIndexes,
  type LaneViewport,
  type PitchRange,
} from './laneGeometry';
import type { VoiceTracePoint } from './voiceTrace';

export interface NoteActivation {
  activeIndex: number;
  nextIndex: number;
}

/** Retourne l’index de la note active (start ≤ position < end) et de la suivante. */
export function findActiveNote(notes: readonly TargetNote[], position: number): NoteActivation {
  const safePosition = Number.isFinite(position) ? position : 0;
  let activeIndex = -1;
  let nextIndex = -1;
  for (let index = 0; index < notes.length; index += 1) {
    const note = notes[index];
    if (!note) continue;
    if (note.start <= safePosition && safePosition < note.end) {
      activeIndex = index;
      break;
    }
  }
  for (let index = 0; index < notes.length; index += 1) {
    const note = notes[index];
    if (!note) continue;
    const startsAfter = activeIndex >= 0 ? index > activeIndex : note.start > safePosition;
    if (startsAfter) {
      nextIndex = index;
      break;
    }
  }
  return { activeIndex, nextIndex };
}

export type NoteEmphasis = 'normal' | 'active' | 'next';

export interface NoteEmphasisStyle {
  emphasis: NoteEmphasis;
  lineWidth: number;
  dash: readonly number[];
  marker: 'triangle' | 'chevron' | 'none';
  fillStyle: string;
  strokeStyle: string;
}

/** Style visuel d’une note cible : la note active et la suivante diffèrent aussi par la forme. */
export function noteEmphasisStyle(emphasis: NoteEmphasis, highContrast = false): NoteEmphasisStyle {
  if (emphasis === 'active') {
    return {
      emphasis,
      lineWidth: 2.5,
      dash: [],
      marker: 'triangle',
      fillStyle: highContrast ? 'rgba(255, 194, 102, 0.85)' : 'rgba(255, 194, 102, 0.55)',
      strokeStyle: highContrast ? '#ffffff' : '#f3f6ff',
    };
  }
  if (emphasis === 'next') {
    return {
      emphasis,
      lineWidth: 1.5,
      dash: [4, 3],
      marker: 'chevron',
      fillStyle: highContrast ? 'rgba(142, 166, 255, 0.42)' : 'rgba(142, 166, 255, 0.2)',
      strokeStyle: '#8ea6ff',
    };
  }
  return {
    emphasis,
    lineWidth: 1,
    dash: [],
    marker: 'none',
    fillStyle: highContrast ? 'rgba(142, 166, 255, 0.45)' : 'rgba(142, 166, 255, 0.28)',
    strokeStyle: '#8ea6ff',
  };
}

export function emphasisForNote(index: number, activation: NoteActivation): NoteEmphasis {
  if (index === activation.activeIndex) return 'active';
  if (index === activation.nextIndex) return 'next';
  return 'normal';
}

export interface LaneRenderData {
  viewport: LaneViewport;
  notes: readonly TargetNote[];
  pitchCurve?: readonly PitchPoint[];
  showOriginalPitchCurve: boolean;
  voiceSegments: readonly VoiceTracePoint[][];
  voiceSample?: VoiceTracePoint | null;
  /** Position de lecture en secondes (source : transport). */
  position: number;
  reducedMotion?: boolean;
  highContrast?: boolean;
  activeIndex?: number;
  nextIndex?: number;
  /** Marqueurs de boucle A-B (#63), dessinés avec des formes et lettres distinctes. */
  loopA?: number | null;
  loopB?: number | null;
  loopActive?: boolean;
}

export const LANE_EMPTY_MESSAGE = 'Aucune note cible dans cette chanson.';
export const LANE_OUT_OF_RANGE_LABEL = 'Hors plage';

function safeNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clearCanvas(ctx: CanvasRenderingContext2D, viewport: LaneViewport): void {
  ctx.clearRect(0, 0, viewport.width, viewport.height);
  ctx.fillStyle = '#081020';
  ctx.fillRect(0, 0, viewport.width, viewport.height);
}

/** Dessine la grille : lignes verticales de temps et lignes d’octaves avec noms français. */
export function drawLaneGrid(ctx: CanvasRenderingContext2D, viewport: LaneViewport): void {
  const { width, height } = viewport;
  ctx.save();
  ctx.lineWidth = 1;

  // Lignes verticales chaque seconde.
  const start = laneStartTime(viewport);
  const firstSecond = Math.ceil(start - 1e-9);
  const end = start + viewport.windowSeconds;
  ctx.strokeStyle = 'rgba(142, 166, 255, 0.12)';
  ctx.setLineDash([]);
  for (let second = firstSecond; second <= end + 1e-9; second += 1) {
    const x = timeToX(second, viewport);
    if (!Number.isFinite(x) || x < 0 || x > width) continue;
    ctx.beginPath();
    ctx.moveTo(x, viewport.paddingTop * 0.5);
    ctx.lineTo(x, height - viewport.paddingBottom * 0.5);
    ctx.stroke();
  }

  // Lignes d’octaves (Do) et noms français.
  const firstC = Math.floor(viewport.range.minMidi / 12) * 12;
  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  for (let midi = firstC; midi <= viewport.range.maxMidi; midi += 12) {
    if (midi < viewport.range.minMidi) continue;
    const y = midiToY(midi, viewport);
    if (!Number.isFinite(y)) continue;
    const name = noteNameForMidi(midi) ?? 'Do';
    const octave = Math.floor(midi / 12) - 1;
    ctx.strokeStyle = 'rgba(142, 166, 255, 0.2)';
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
    ctx.fillStyle = 'rgba(185, 196, 226, 0.85)';
    ctx.fillText(`${name}${octave}`, 6, Math.max(10, Math.min(height - 10, y - 8)));
  }

  // Repère du La4 (440 Hz) s’il est dans la plage.
  if (viewport.range.minMidi <= 69 && viewport.range.maxMidi >= 69) {
    const y = midiToY(69, viewport);
    ctx.strokeStyle = 'rgba(255, 194, 102, 0.35)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

interface CurveSegment {
  points: { x: number; y: number }[];
}

/** Prépare les segments de la courbe F0 d’origine, en coupant sur les trous et valeurs invalides. */
export function prepareOriginalCurveSegments(
  curve: readonly PitchPoint[] | undefined,
  viewport: LaneViewport,
  maxGapSeconds = 0.35,
): CurveSegment[] {
  if (!curve || curve.length === 0) return [];
  const points = curve
    .filter(
      (point) =>
        point &&
        Number.isFinite(point.t) &&
        Number.isFinite(point.hz) &&
        point.hz > 0 &&
        (point.confidence === undefined || Number.isFinite(point.confidence)),
    )
    .sort((a, b) => a.t - b.t);
  const segments: CurveSegment[] = [];
  let current: CurveSegment['points'] = [];
  let previousTime: number | null = null;
  for (const point of points) {
    const midi = hzToMidi(point.hz);
    if (midi === null || !Number.isFinite(midi)) {
      if (current.length > 0) segments.push({ points: current });
      current = [];
      previousTime = null;
      continue;
    }
    if (previousTime !== null && point.t - previousTime > maxGapSeconds) {
      if (current.length > 0) segments.push({ points: current });
      current = [];
    }
    const x = timeToX(point.t, viewport);
    const y = midiToY(midi, viewport);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      current.push({ x, y });
    }
    previousTime = point.t;
  }
  if (current.length > 0) segments.push({ points: current });
  return segments;
}

/** Dessine la courbe F0 d’origine en pointillés fins et opacité réduite. */
export function drawOriginalCurve(
  ctx: CanvasRenderingContext2D,
  viewport: LaneViewport,
  curve: readonly PitchPoint[] | undefined,
  visible: boolean,
): number {
  if (!visible || !curve || curve.length === 0) return 0;
  const segments = prepareOriginalCurveSegments(curve, viewport);
  if (segments.length === 0) return 0;
  ctx.save();
  ctx.strokeStyle = 'rgba(185, 196, 226, 0.42)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([3, 4]);
  ctx.lineCap = 'round';
  let drawn = 0;
  for (const segment of segments) {
    if (segment.points.length < 2) continue;
    ctx.beginPath();
    const first = segment.points[0]!;
    ctx.moveTo(first.x, first.y);
    for (let index = 1; index < segment.points.length; index += 1) {
      const point = segment.points[index]!;
      ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();
    drawn += 1;
  }
  ctx.setLineDash([]);
  ctx.restore();
  return drawn;
}

function drawNoteMarker(
  ctx: CanvasRenderingContext2D,
  marker: 'triangle' | 'chevron' | 'none',
  rect: { x: number; y: number; width: number; height: number },
): void {
  if (marker === 'none') return;
  const centerX = rect.x + rect.width / 2;
  ctx.save();
  ctx.setLineDash([]);
  ctx.beginPath();
  if (marker === 'triangle') {
    const top = Math.max(4, rect.y - 7);
    ctx.moveTo(centerX, top - 3);
    ctx.lineTo(centerX - 5, top + 4);
    ctx.lineTo(centerX + 5, top + 4);
    ctx.closePath();
    ctx.fillStyle = '#f3f6ff';
    ctx.fill();
  } else {
    const top = Math.max(4, rect.y - 7);
    ctx.moveTo(centerX - 5, top + 3);
    ctx.lineTo(centerX, top - 2);
    ctx.lineTo(centerX + 5, top + 3);
    ctx.strokeStyle = '#8ea6ff';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  ctx.restore();
}

/** Dessine les notes cibles visibles dans la fenêtre, avec activation et hors-plage. */
export function drawTargetNotes(
  ctx: CanvasRenderingContext2D,
  data: LaneRenderData,
  activation: NoteActivation,
): number {
  const { viewport, notes } = data;
  if (notes.length === 0) {
    ctx.save();
    ctx.fillStyle = 'rgba(243, 246, 255, 0.9)';
    ctx.font = '600 15px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(LANE_EMPTY_MESSAGE, viewport.width / 2, viewport.height / 2);
    ctx.restore();
    return 0;
  }

  const indexes = visibleNoteIndexes(notes, viewport);
  const unit = semitoneHeight(viewport);
  let drawn = 0;
  for (const index of indexes) {
    const note = notes[index];
    if (!note) continue;
    if (isNoteOutOfRange(note)) {
      const above = note.midi > viewport.range.maxMidi || note.midi > 127;
      const x = Math.max(6, Math.min(viewport.width - 6, timeToX(note.start, viewport)));
      const y = above ? viewport.paddingTop + 8 : viewport.height - viewport.paddingBottom - 8;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        ctx.save();
        ctx.fillStyle = '#ff9292';
        ctx.font = '700 10px "Inter", system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${LANE_OUT_OF_RANGE_LABEL} ↕`, Math.min(x, viewport.width - 80), y);
        ctx.beginPath();
        ctx.moveTo(x, y - 4);
        ctx.lineTo(x - 4, y + 3);
        ctx.lineTo(x + 4, y + 3);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      continue;
    }
    const rect = noteRect(note, viewport);
    if (!rect) continue;
    if (rect.endX < 0 || rect.x > viewport.width) continue;
    const emphasis = emphasisForNote(index, activation);
    const style = noteEmphasisStyle(emphasis, Boolean(data.highContrast));
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.fillStyle = style.fillStyle;
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    ctx.strokeStyle = style.strokeStyle;
    ctx.lineWidth = style.lineWidth;
    ctx.setLineDash([...style.dash]);
    ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    if (emphasis === 'active') {
      // Indice non coloré : double barre interne pour la note active.
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(rect.x + 2, rect.y + rect.height / 2);
      ctx.lineTo(rect.x + rect.width - 2, rect.y + rect.height / 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    drawNoteMarker(ctx, style.marker, rect);
    ctx.restore();
    drawn += 1;
  }
  // La hauteur d’un demi-ton est utilisée pour garder l’échelle cohérente entre calques.
  void unit;
  return drawn;
}

/** Dessine la trace de voix par segments, avec contour foncé et traînée estompée. */
export function drawVoiceTrace(ctx: CanvasRenderingContext2D, data: LaneRenderData): number {
  const { viewport } = data;
  const segments: VoiceTracePoint[][] = [];
  for (const segment of data.voiceSegments) {
    if (!segment || segment.length === 0) continue;
    const valid = segment.filter(
      (point) =>
        point &&
        Number.isFinite(point.timeSeconds) &&
        Number.isFinite(point.midi) &&
        Number.isFinite(point.clarity) &&
        Number.isFinite(point.opacity),
    );
    if (valid.length > 0) segments.push(valid);
  }
  if (
    data.voiceSample &&
    Number.isFinite(data.voiceSample.timeSeconds) &&
    Number.isFinite(data.voiceSample.midi)
  ) {
    const last = segments[segments.length - 1];
    const lastPoint = last?.[last.length - 1];
    if (last && lastPoint && data.voiceSample.timeSeconds > lastPoint.timeSeconds + 1e-6) {
      last.push(data.voiceSample);
    } else if (
      last &&
      lastPoint &&
      Math.abs(data.voiceSample.timeSeconds - lastPoint.timeSeconds) <= 1e-6
    ) {
      // Échantillon déjà présent dans le dernier segment : pas de doublon.
    } else if (!last || data.voiceSample.timeSeconds - (lastPoint?.timeSeconds ?? -1) <= 0.06) {
      segments.push([data.voiceSample]);
    }
  }

  let drawn = 0;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const segment of segments) {
    if (segment.length === 1) {
      const point = segment[0]!;
      const x = timeToX(point.timeSeconds, viewport);
      const y = midiToY(point.midi, viewport);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const alpha = Math.max(0, Math.min(1, point.opacity));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#ffc266';
      ctx.fillRect(x - 2, y - 2, 4, 4);
      ctx.restore();
      drawn += 1;
      continue;
    }
    for (let index = 0; index < segment.length - 1; index += 1) {
      const left = segment[index]!;
      const right = segment[index + 1]!;
      const x1 = timeToX(left.timeSeconds, viewport);
      const y1 = midiToY(left.midi, viewport);
      const x2 = timeToX(right.timeSeconds, viewport);
      const y2 = midiToY(right.midi, viewport);
      if (![x1, y1, x2, y2].every(Number.isFinite)) continue;
      const alpha = Math.max(0, Math.min(1, (left.opacity + right.opacity) / 2));
      if (alpha <= 0) continue;
      // Contour foncé épais pour détacher la trace des barres de notes.
      ctx.save();
      ctx.setLineDash([]);
      ctx.globalAlpha = alpha * 0.85;
      ctx.strokeStyle = '#081020';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#ffc266';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
      drawn += 1;
    }
  }
  ctx.restore();
  return drawn;
}

/** Dessine la tête de lecture à 35 % de la largeur. */
export function drawPlayhead(ctx: CanvasRenderingContext2D, viewport: LaneViewport): void {
  const x = playheadX(viewport);
  if (!Number.isFinite(x)) return;
  ctx.save();
  ctx.setLineDash([]);
  ctx.strokeStyle = '#ffc266';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, 0);
  ctx.lineTo(x, viewport.height);
  ctx.stroke();
  ctx.fillStyle = '#ffc266';
  ctx.beginPath();
  ctx.moveTo(x - 6, 0);
  ctx.lineTo(x + 6, 0);
  ctx.lineTo(x, 9);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Dessine les marqueurs A et B avec lettres, formes et styles de trait distincts. */
export function drawLoopMarkers(
  ctx: CanvasRenderingContext2D,
  viewport: LaneViewport,
  loopA?: number | null,
  loopB?: number | null,
  active = false,
): void {
  const entries: Array<{ label: 'A' | 'B'; time: number | null | undefined }> = [
    { label: 'A', time: loopA },
    { label: 'B', time: loopB },
  ];
  ctx.save();
  ctx.lineWidth = active ? 2 : 1.5;
  ctx.strokeStyle = '#f3f6ff';
  ctx.fillStyle = '#f3f6ff';
  ctx.font = '700 11px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  for (const entry of entries) {
    if (typeof entry.time !== 'number' || !Number.isFinite(entry.time)) continue;
    const x = timeToX(entry.time, viewport);
    if (!Number.isFinite(x) || x < 0 || x > viewport.width) continue;
    ctx.setLineDash(entry.label === 'A' ? [] : [5, 4]);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, viewport.height);
    ctx.stroke();
    ctx.setLineDash([]);
    if (entry.label === 'A') {
      ctx.beginPath();
      ctx.moveTo(x - 5, 10);
      ctx.lineTo(x + 5, 10);
      ctx.lineTo(x, 2);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillRect(x - 4, 2, 8, 8);
    }
    ctx.fillText(entry.label, Math.min(viewport.width - 12, x + 7), 3);
  }
  ctx.restore();
}

export interface LaneRenderStats {
  activeIndex: number;
  nextIndex: number;
  notesDrawn: number;
  voicePointsDrawn: number;
  voiceSegmentsDrawn: number;
  originalCurveSegments: number;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Dessine le couloir complet dans l’ordre : fond, grille, courbe d’origine,
 * notes cibles, trace de voix, tête de lecture. Toutes les coordonnées sont finies.
 */
export function renderPitchLane(
  ctx: CanvasRenderingContext2D,
  data: LaneRenderData,
): LaneRenderStats {
  const activation =
    Number.isInteger(data.activeIndex) && Number.isInteger(data.nextIndex)
      ? { activeIndex: data.activeIndex!, nextIndex: data.nextIndex! }
      : findActiveNote(data.notes, data.position);
  const viewport = data.viewport;
  clearCanvas(ctx, viewport);
  drawLaneGrid(ctx, viewport);
  const originalCurveSegments = drawOriginalCurve(
    ctx,
    viewport,
    data.pitchCurve,
    data.showOriginalPitchCurve,
  );
  const notesDrawn = drawTargetNotes(ctx, { ...data, ...activation }, activation);
  let voicePointsDrawn = 0;
  let voiceSegmentsDrawn = 0;
  for (const segment of data.voiceSegments) {
    if (!segment) continue;
    let validCount = 0;
    for (const point of segment) {
      if (
        point &&
        finiteNumber(point.timeSeconds) &&
        finiteNumber(point.midi) &&
        finiteNumber(point.clarity) &&
        finiteNumber(point.opacity)
      ) {
        validCount += 1;
      }
    }
    if (validCount > 0) {
      voicePointsDrawn += validCount;
      voiceSegmentsDrawn += 1;
    }
  }
  if (
    data.voiceSample &&
    finiteNumber(data.voiceSample.timeSeconds) &&
    finiteNumber(data.voiceSample.midi)
  ) {
    const duplicate = data.voiceSegments.some(
      (segment) =>
        Array.isArray(segment) &&
        segment.some(
          (point) =>
            finiteNumber(point?.timeSeconds) &&
            Math.abs(point.timeSeconds - data.voiceSample!.timeSeconds) <= 1e-6,
        ),
    );
    if (!duplicate) voicePointsDrawn += 1;
  }
  const drawnSegments = drawVoiceTrace(ctx, data);
  drawLoopMarkers(ctx, viewport, data.loopA, data.loopB, Boolean(data.loopActive));
  drawPlayhead(ctx, viewport);
  return {
    activeIndex: activation.activeIndex,
    nextIndex: activation.nextIndex,
    notesDrawn,
    voicePointsDrawn,
    voiceSegmentsDrawn: Math.max(voiceSegmentsDrawn, drawnSegments > 0 ? 1 : 0),
    originalCurveSegments,
  };
}

/** Crée un viewport prêt à dessiner à partir de la largeur, la hauteur et la tessiture. */
export function createRenderViewport(
  width: number,
  height: number,
  dpr: number,
  position: number,
  range: PitchRange,
): LaneViewport {
  return createLaneViewport({ width, height, dpr, position, range });
}

export { safeNumber };
