import { describe, expect, it } from 'vitest';
import type { TargetNote } from '../song/types';
import {
  computeCanvasDimensions,
  computePitchRange,
  createLaneViewport,
  laneEndTime,
  laneStartTime,
  midiToY,
  noteRect,
  playheadX,
  timeToX,
  visibleNoteIndexes,
  xToTime,
  yToMidi,
  MAX_LANE_DPR,
  LANE_WINDOW_SECONDS,
} from './laneGeometry';

const NOTES: TargetNote[] = [
  { start: 2.5, end: 3.125, midi: 60 },
  { start: 3.125, end: 3.75, midi: 64 },
  { start: 3.75, end: 4.375, midi: 67 },
];

function viewport(position = 3, width = 1000, height = 300) {
  return createLaneViewport({
    width,
    height,
    dpr: 1,
    position,
    range: computePitchRange(NOTES),
  });
}

describe('couloir — dimensions et DPR', () => {
  it('plafonne le DPR à 2 et calcule les pixels physiques', () => {
    expect(MAX_LANE_DPR).toBe(2);
    expect(computeCanvasDimensions(800, 300, 1)).toEqual({
      cssWidth: 800,
      cssHeight: 300,
      dpr: 1,
      pixelWidth: 800,
      pixelHeight: 300,
    });
    expect(computeCanvasDimensions(800, 300, 2)).toEqual({
      cssWidth: 800,
      cssHeight: 300,
      dpr: 2,
      pixelWidth: 1600,
      pixelHeight: 600,
    });
    expect(computeCanvasDimensions(800, 300, 3)).toEqual({
      cssWidth: 800,
      cssHeight: 300,
      dpr: 2,
      pixelWidth: 1600,
      pixelHeight: 600,
    });
    expect(computeCanvasDimensions(Number.NaN, -5, Number.NaN)).toEqual({
      cssWidth: 0,
      cssHeight: 0,
      dpr: 1,
      pixelWidth: 1,
      pixelHeight: 1,
    });
  });
});

describe('couloir — fenêtre, tête de lecture et conversions', () => {
  it('couvre 5 secondes avec la tête de lecture à 35 % de la largeur', () => {
    const v = viewport(10);
    expect(v.windowSeconds).toBe(LANE_WINDOW_SECONDS);
    expect(playheadX(v)).toBeCloseTo(350, 6);
    expect(timeToX(10, v)).toBeCloseTo(350, 6);
    expect(laneStartTime(v)).toBeCloseTo(8.25, 6);
    expect(laneEndTime(v)).toBeCloseTo(13.25, 6);
    expect(timeToX(laneStartTime(v), v)).toBeCloseTo(0, 6);
    expect(timeToX(laneEndTime(v), v)).toBeCloseTo(1000, 6);
  });

  it('convertit temps ↔ x et MIDI ↔ y de façon réversible', () => {
    const v = viewport(3);
    expect(timeToX(laneStartTime(v) + 2.5, v)).toBeCloseTo(500, 6);
    expect(xToTime(500, v)).toBeCloseTo(laneStartTime(v) + 2.5, 6);
    expect(xToTime(timeToX(4.2, v), v)).toBeCloseTo(4.2, 6);
    expect(yToMidi(midiToY(60, v), v)).toBeCloseTo(60, 6);
    expect(yToMidi(midiToY(67, v), v)).toBeCloseTo(67, 6);
    expect(midiToY(67, v)).toBeLessThan(midiToY(60, v));
    // Les valeurs non finies ne produisent jamais NaN.
    expect(Number.isFinite(midiToY(Number.NaN, v))).toBe(true);
    expect(Number.isFinite(timeToX(Number.NaN, v))).toBe(true);
  });

  it('ajuste la plage à la tessiture avec au moins un demi-ton de marge', () => {
    const range = computePitchRange(NOTES, 1);
    expect(range.minMidi).toBeLessThanOrEqual(59);
    expect(range.maxMidi).toBeGreaterThanOrEqual(68);
    const zeroMargin = computePitchRange([{ start: 0, end: 1, midi: 69 }], 0);
    expect(zeroMargin.minMidi).toBeLessThanOrEqual(68.5);
    expect(zeroMargin.maxMidi).toBeGreaterThanOrEqual(69.5);
    expect(computePitchRange([])).toEqual({ minMidi: 60, maxMidi: 72 });
    const extreme = computePitchRange([{ start: 0, end: 1, midi: 0 }]);
    expect(extreme.minMidi).toBe(0);
    expect(extreme.maxMidi).toBeGreaterThanOrEqual(1);
  });
});

describe('couloir — rectangles de notes', () => {
  it('place une note à la bonne position et hauteur', () => {
    const v = viewport(3);
    const rect = noteRect(NOTES[0]!, v);
    expect(rect).not.toBeNull();
    if (!rect) return;
    expect(rect.x).toBeCloseTo(timeToX(2.5, v), 6);
    expect(rect.endX).toBeCloseTo(timeToX(3.125, v), 6);
    expect(rect.width).toBeCloseTo(rect.endX - rect.x, 6);
    expect(rect.height).toBeGreaterThan(0);
    const center = rect.y + rect.height / 2;
    expect(center).toBeCloseTo(midiToY(60, v), 6);
  });

  it('garde une note très courte visible sans dépasser sa borne de fin réelle', () => {
    const v = viewport(3);
    const shortNote: TargetNote = { start: 3, end: 3.02, midi: 62 };
    const rect = noteRect(shortNote, v, 12);
    expect(rect).not.toBeNull();
    if (!rect) return;
    expect(rect.width).toBe(12);
    expect(rect.endX).toBeCloseTo(timeToX(3.02, v), 6);
    expect(rect.x + rect.width).toBeCloseTo(rect.endX, 6);
    expect(rect.x).toBeLessThan(timeToX(3, v));
  });

  it('rejette les notes invalides et filtre la fenêtre visible', () => {
    const v = viewport(3);
    expect(noteRect({ start: 2, end: 2, midi: 60 }, v)).toBeNull();
    expect(noteRect({ start: 2, end: 3, midi: Number.NaN }, v)).toBeNull();
    const notes: TargetNote[] = [
      { start: 0, end: 1, midi: 60 },
      { start: 2.5, end: 3.125, midi: 60 },
      { start: 4, end: 5, midi: 62 },
      { start: 20, end: 21, midi: 64 },
    ];
    expect(visibleNoteIndexes(notes, v)).toEqual([1, 2]);
  });
});
