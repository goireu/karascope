import { describe, expect, it } from 'vitest';
import type { PitchPoint, TargetNote } from '../song/types';
import {
  LANE_EMPTY_MESSAGE,
  LANE_OUT_OF_RANGE_LABEL,
  drawOriginalCurve,
  drawPlayhead,
  drawTargetNotes,
  drawVoiceTrace,
  emphasisForNote,
  findActiveNote,
  noteEmphasisStyle,
  prepareOriginalCurveSegments,
  renderPitchLane,
  type LaneRenderData,
} from './pitchLaneRenderer';
import { computePitchRange, createLaneViewport } from './laneGeometry';
import type { VoiceTracePoint } from './voiceTrace';

interface MockCall {
  method: string;
  args: unknown[];
  fillStyle?: string;
  strokeStyle?: string;
  lineWidth?: number;
  lineDash?: number[];
  font?: string;
}

function createMockContext() {
  const calls: MockCall[] = [];
  const state = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineDash: [] as number[],
    font: '',
    globalAlpha: 1,
    lineCap: '',
    lineJoin: '',
    textAlign: '',
    textBaseline: '',
  };
  const record = (method: string, args: unknown[]) => {
    calls.push({
      method,
      args,
      fillStyle: state.fillStyle,
      strokeStyle: state.strokeStyle,
      lineWidth: state.lineWidth,
      lineDash: [...state.lineDash],
      font: state.font,
    });
  };
  const context = {
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(value: string) {
      state.fillStyle = value;
    },
    get strokeStyle() {
      return state.strokeStyle;
    },
    set strokeStyle(value: string) {
      state.strokeStyle = value;
    },
    get lineWidth() {
      return state.lineWidth;
    },
    set lineWidth(value: number) {
      state.lineWidth = value;
    },
    get font() {
      return state.font;
    },
    set font(value: string) {
      state.font = value;
    },
    get globalAlpha() {
      return state.globalAlpha;
    },
    set globalAlpha(value: number) {
      state.globalAlpha = value;
    },
    get lineCap() {
      return state.lineCap;
    },
    set lineCap(value: string) {
      state.lineCap = value;
    },
    get lineJoin() {
      return state.lineJoin;
    },
    set lineJoin(value: string) {
      state.lineJoin = value;
    },
    get textAlign() {
      return state.textAlign;
    },
    set textAlign(value: string) {
      state.textAlign = value;
    },
    get textBaseline() {
      return state.textBaseline;
    },
    set textBaseline(value: string) {
      state.textBaseline = value;
    },
    save: () => record('save', []),
    restore: () => record('restore', []),
    clearRect: (...args: number[]) => record('clearRect', args),
    fillRect: (...args: number[]) => record('fillRect', args),
    strokeRect: (...args: number[]) => record('strokeRect', args),
    beginPath: () => record('beginPath', []),
    closePath: () => record('closePath', []),
    moveTo: (...args: number[]) => record('moveTo', args),
    lineTo: (...args: number[]) => record('lineTo', args),
    stroke: () => record('stroke', []),
    fill: () => record('fill', []),
    setLineDash: (dash: number[]) => {
      state.lineDash = [...dash];
      record('setLineDash', [dash]);
    },
    fillText: (...args: unknown[]) => record('fillText', args),
  };
  const assertAllFinite = () => {
    for (const call of calls) {
      for (const arg of call.args) {
        if (typeof arg === 'number') expect(Number.isFinite(arg)).toBe(true);
      }
    }
  };
  return { ctx: context as unknown as CanvasRenderingContext2D, calls, assertAllFinite };
}

const NOTES: TargetNote[] = [
  { start: 2.5, end: 3.125, midi: 60 },
  { start: 3.125, end: 3.75, midi: 60 },
  { start: 3.75, end: 4.375, midi: 64 },
  { start: 4.375, end: 5, midi: 62 },
  { start: 5, end: 6.25, midi: 64 },
];

function makeViewport(position = 3, width = 1000, height = 300) {
  return createLaneViewport({
    width,
    height,
    dpr: 2,
    position,
    range: computePitchRange(NOTES),
  });
}

function makeData(overrides: Partial<LaneRenderData> = {}): LaneRenderData {
  return {
    viewport: makeViewport(),
    notes: NOTES,
    showOriginalPitchCurve: true,
    voiceSegments: [],
    position: 3,
    ...overrides,
  };
}

describe('couloir — grille, tête de lecture et géométrie', () => {
  it('dessine les lignes d’octaves avec noms français et la tête de lecture à 35 %', () => {
    const { ctx, calls, assertAllFinite } = createMockContext();
    renderPitchLane(ctx, makeData());
    assertAllFinite();
    const labels = calls
      .filter((call) => call.method === 'fillText')
      .map((call) => String(call.args[0]));
    expect(labels).toContain('Do4');
    expect(labels.every((label) => !/^[A-G][#b]?\d/.test(label))).toBe(true);
    const vertical = calls.filter(
      (call) =>
        call.method === 'moveTo' &&
        call.args[1] === 0 &&
        call.args[0] === 350 &&
        calls.some((other) => other.method === 'lineTo' && other.args[0] === 350),
    );
    expect(vertical.length).toBeGreaterThan(0);
  });

  it('ne produit aucune coordonnée NaN même avec des entrées invalides', () => {
    const { ctx, calls, assertAllFinite } = createMockContext();
    const viewport = makeViewport(Number.NaN);
    const data = makeData({
      viewport,
      position: Number.NaN,
      notes: [...NOTES, { start: 3, end: 3.5, midi: Number.NaN }],
      pitchCurve: [
        { t: 3, hz: Number.NaN },
        { t: Number.NaN, hz: 440 },
      ],
      voiceSegments: [
        [{ timeSeconds: Number.NaN, midi: 60, clarity: 1, opacity: 1 }],
        [
          { timeSeconds: 2.9, midi: Number.NaN, clarity: 1, opacity: 1 },
          { timeSeconds: 3.1, midi: 60, clarity: Number.POSITIVE_INFINITY, opacity: 1 },
        ],
      ],
    });
    renderPitchLane(ctx, data);
    assertAllFinite();
    expect(calls.length).toBeGreaterThan(0);
  });
});

describe('couloir — notes cibles', () => {
  it('place chaque note à la bonne position et trouve la note active et la suivante', () => {
    expect(findActiveNote(NOTES, 2.4)).toEqual({ activeIndex: -1, nextIndex: 0 });
    expect(findActiveNote(NOTES, 2.5)).toEqual({ activeIndex: 0, nextIndex: 1 });
    expect(findActiveNote(NOTES, 4.0)).toEqual({ activeIndex: 2, nextIndex: 3 });
    expect(findActiveNote(NOTES, 4.5)).toEqual({ activeIndex: 3, nextIndex: 4 });
    expect(findActiveNote(NOTES, 10)).toEqual({ activeIndex: -1, nextIndex: -1 });
    expect(emphasisForNote(0, { activeIndex: 0, nextIndex: 1 })).toBe('active');
    expect(emphasisForNote(1, { activeIndex: 0, nextIndex: 1 })).toBe('next');
    expect(emphasisForNote(2, { activeIndex: 0, nextIndex: 1 })).toBe('normal');
  });

  it('distingue la note active et la suivante par au moins deux indices dont un non coloré', () => {
    const active = noteEmphasisStyle('active');
    const next = noteEmphasisStyle('next');
    const normal = noteEmphasisStyle('normal');
    expect(active.marker).toBe('triangle');
    expect(next.marker).toBe('chevron');
    expect(normal.marker).toBe('none');
    expect(active.lineWidth).toBeGreaterThan(next.lineWidth);
    expect(next.dash.length).toBeGreaterThan(0);
    expect(active.dash.length).toBe(0);
    expect(active.fillStyle).not.toBe(next.fillStyle);

    const { ctx, calls } = createMockContext();
    drawTargetNotes(ctx, makeData({ position: 3 }), { activeIndex: 0, nextIndex: 1 });
    const dashedStrokes = calls.filter(
      (call) => call.method === 'strokeRect' && (call.lineDash?.length ?? 0) > 0,
    );
    const thickStrokes = calls.filter(
      (call) => call.method === 'strokeRect' && (call.lineWidth ?? 0) >= 2.5,
    );
    expect(dashedStrokes).toHaveLength(1);
    expect(thickStrokes).toHaveLength(1);
    const markerFills = calls.filter(
      (call) => call.method === 'fill' && call.fillStyle === '#f3f6ff',
    );
    expect(markerFills.length).toBeGreaterThan(0);
  });

  it('garde visible une note de moins de 100 ms sans dépasser sa borne de fin', () => {
    const { ctx, calls } = createMockContext();
    const viewport = makeViewport(3);
    const shortNote: TargetNote = { start: 3, end: 3.07, midi: 62 };
    drawTargetNotes(
      ctx,
      { ...makeData(), viewport, notes: [shortNote] },
      {
        activeIndex: -1,
        nextIndex: -1,
      },
    );
    const fillRect = calls.find(
      (call) => call.method === 'fillRect' && call.args.length === 4 && call.args[1] !== 0,
    );
    expect(fillRect).toBeDefined();
    if (!fillRect) return;
    const [x, , width] = fillRect.args as number[];
    const endX = ((3.07 - (3 - 5 * 0.35)) / 5) * 1000;
    expect((x ?? 0) + (width ?? 0)).toBeCloseTo(endX, 6);
    expect(width ?? 0).toBeGreaterThanOrEqual(5);
  });

  it('ne dessine aucune barre pendant les silences et signale une note hors plage', () => {
    const { ctx, calls } = createMockContext();
    const notes: TargetNote[] = [
      { start: 2.5, end: 3, midi: 60 },
      { start: 6.5, end: 7, midi: 64 },
    ];
    drawTargetNotes(
      ctx,
      { ...makeData({ position: 4 }), notes },
      {
        activeIndex: -1,
        nextIndex: -1,
      },
    );
    const bars = calls.filter(
      (call) => call.method === 'fillRect' && call.args.length === 4 && call.args[1] !== 0,
    );
    for (const bar of bars) {
      const x = bar.args[0] as number;
      const width = bar.args[2] as number;
      const startTime = 3 - 1.75 + (x / 1000) * 5;
      const endTime = startTime + (width / 1000) * 5;
      // Aucune barre ne couvre le silence [3, 6.5].
      expect(endTime <= 3.001 || startTime >= 6.499).toBe(true);
    }

    const outCalls = createMockContext();
    const outOfRange: TargetNote[] = [{ start: 3, end: 3.5, midi: 140 }];
    drawTargetNotes(
      outCalls.ctx,
      { ...makeData({ notes: outOfRange }) },
      {
        activeIndex: -1,
        nextIndex: -1,
      },
    );
    expect(
      outCalls.calls.some(
        (call) =>
          call.method === 'fillText' && String(call.args[0]).includes(LANE_OUT_OF_RANGE_LABEL),
      ),
    ).toBe(true);
  });

  it('affiche un message lisible pour une partition sans note', () => {
    const { ctx, calls } = createMockContext();
    const drawn = drawTargetNotes(
      ctx,
      { ...makeData({ notes: [] }) },
      {
        activeIndex: -1,
        nextIndex: -1,
      },
    );
    expect(drawn).toBe(0);
    expect(
      calls.some((call) => call.method === 'fillText' && call.args[0] === LANE_EMPTY_MESSAGE),
    ).toBe(true);
  });
});

describe('couloir — courbe d’origine et trace de voix', () => {
  const CURVE: PitchPoint[] = [
    { t: 2.6, hz: 261.63 },
    { t: 2.8, hz: 293.66 },
    { t: 3.0, hz: 329.63 },
    // trou > 0,35 s
    { t: 3.6, hz: 293.66 },
    { t: 3.8, hz: 261.63 },
  ];

  it('coupe la courbe d’origine sur les trous et la masque si l’option est inactive ou absente', () => {
    const viewport = makeViewport(3);
    const segments = prepareOriginalCurveSegments(CURVE, viewport);
    expect(segments).toHaveLength(2);
    expect(segments[0]?.points).toHaveLength(3);
    expect(segments[1]?.points).toHaveLength(2);

    const visible = createMockContext();
    expect(drawOriginalCurve(visible.ctx, viewport, CURVE, true)).toBe(2);
    const dashes = visible.calls.filter((call) => call.method === 'setLineDash');
    expect(
      dashes.some((call) => Array.isArray(call.args[0]) && (call.args[0] as number[]).length === 2),
    ).toBe(true);

    const hidden = createMockContext();
    expect(drawOriginalCurve(hidden.ctx, viewport, CURVE, false)).toBe(0);
    expect(hidden.calls).toHaveLength(0);
    expect(drawOriginalCurve(hidden.ctx, viewport, [], true)).toBe(0);
    expect(drawOriginalCurve(hidden.ctx, viewport, undefined, true)).toBe(0);
    expect(hidden.calls).toHaveLength(0);
  });

  it('dessine la trace en segments distincts, avec contour épais et sans relier les silences', () => {
    const segmentA: VoiceTracePoint[] = [
      { timeSeconds: 2.9, midi: 60, clarity: 0.9, opacity: 0.9 },
      { timeSeconds: 3.0, midi: 62, clarity: 0.8, opacity: 0.8 },
    ];
    const segmentB: VoiceTracePoint[] = [
      { timeSeconds: 3.4, midi: 64, clarity: 0.7, opacity: 0.7 },
      { timeSeconds: 3.5, midi: 65, clarity: 0.6, opacity: 0.6 },
    ];
    const { ctx, calls, assertAllFinite } = createMockContext();
    const drawn = drawVoiceTrace(ctx, makeData({ voiceSegments: [segmentA, segmentB] }));
    assertAllFinite();
    expect(drawn).toBe(2);
    const strokes = calls.filter((call) => call.method === 'stroke');
    expect(strokes).toHaveLength(4); // contour + trait pour chaque segment
    expect(strokes.some((call) => (call.lineWidth ?? 0) >= 6)).toBe(true);
    expect(strokes.some((call) => call.lineWidth === 4 && call.strokeStyle === '#ffc266')).toBe(
      true,
    );
    const moves = calls.filter((call) => call.method === 'moveTo');
    expect(moves).toHaveLength(4);
    // Aucun trait ne relie la fin du premier segment au début du second.
    const lines = calls.filter((call) => call.method === 'lineTo');
    for (const line of lines) {
      const x = line.args[0] as number;
      expect(x).toBeGreaterThanOrEqual(2.9);
    }
  });

  it('respecte l’ordre des calques : courbe avant notes, notes avant trace, tête en dernier', () => {
    const { ctx, calls } = createMockContext();
    renderPitchLane(
      ctx,
      makeData({
        pitchCurve: CURVE,
        voiceSegments: [
          [
            { timeSeconds: 2.95, midi: 60, clarity: 0.9, opacity: 0.9 },
            { timeSeconds: 3.05, midi: 61, clarity: 0.9, opacity: 0.9 },
          ],
        ],
      }),
    );
    const firstCurve = calls.findIndex(
      (call) =>
        call.method === 'setLineDash' &&
        Array.isArray(call.args[0]) &&
        (call.args[0] as number[]).length === 2,
    );
    const firstNote = calls.findIndex((call) => call.method === 'fillRect' && call.args[1] !== 0);
    const firstTrace = calls.findIndex(
      (call) => call.method === 'stroke' && call.lineWidth === 7 && call.strokeStyle === '#081020',
    );
    let lastPlayhead = -1;
    calls.forEach((call, index) => {
      if (call.method === 'stroke' && call.strokeStyle === '#ffc266' && call.lineWidth === 1.5) {
        lastPlayhead = index;
      }
    });
    expect(firstCurve).toBeGreaterThan(0);
    expect(firstNote).toBeGreaterThan(firstCurve);
    expect(firstTrace).toBeGreaterThan(firstNote);
    expect(lastPlayhead).toBeGreaterThan(firstTrace);
  });

  it('trace la tête de lecture sans dépendre de la couleur seule (triangle + ligne)', () => {
    const { ctx, calls } = createMockContext();
    drawPlayhead(ctx, makeViewport(3));
    expect(calls.some((call) => call.method === 'lineTo' && call.args[0] === 350)).toBe(true);
    expect(calls.some((call) => call.method === 'fill')).toBe(true);
    expect(calls.some((call) => call.method === 'closePath')).toBe(true);
  });
});

describe('couloir — marqueurs de boucle A-B (#63)', () => {
  it('dessine A et B avec lettres, formes et traits distincts non colorés', () => {
    const { ctx, calls, assertAllFinite } = createMockContext();
    renderPitchLane(ctx, makeData({ loopA: 2, loopB: 5, loopActive: true }));
    assertAllFinite();
    const labels = calls
      .filter((call) => call.method === 'fillText')
      .map((call) => String(call.args[0]));
    expect(labels).toContain('A');
    expect(labels).toContain('B');
    expect(calls.some((call) => call.method === 'setLineDash' && call.lineDash?.[0] === 5)).toBe(
      true,
    );
    expect(calls.some((call) => call.method === 'setLineDash' && call.lineDash?.length === 0)).toBe(
      true,
    );
    // B est marqué par un carré (fillRect), A par un triangle (fill).
    expect(
      calls.some((call) => call.method === 'fillRect' && call.args[2] === 8 && call.args[3] === 8),
    ).toBe(true);
    expect(calls.filter((call) => call.method === 'fill').length).toBeGreaterThanOrEqual(1);
  });
});
