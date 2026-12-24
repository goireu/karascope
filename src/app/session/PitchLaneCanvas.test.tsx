import { Profiler } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UI_CHART, createUiSessionEnv, voiceFrame } from '../../test/sessionHarness';
import { PitchLaneCanvas } from './PitchLaneCanvas';

function createMockContext() {
  const calls: { method: string; args: unknown[] }[] = [];
  const record =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
    };
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    globalAlpha: 1,
    lineCap: '',
    lineJoin: '',
    textAlign: '',
    textBaseline: '',
    save: record('save'),
    restore: record('restore'),
    clearRect: record('clearRect'),
    fillRect: record('fillRect'),
    strokeRect: record('strokeRect'),
    beginPath: record('beginPath'),
    closePath: record('closePath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    stroke: record('stroke'),
    fill: record('fill'),
    setLineDash: record('setLineDash'),
    fillText: record('fillText'),
    setTransform: record('setTransform'),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

let rafCallbacks = new Map<number, FrameRequestCallback>();
let nextRafId = 1;
let resizeCallbacks: ResizeObserverCallback[] = [];
let mockContext: ReturnType<typeof createMockContext>;
let size = { width: 800, height: 260 };

function flushFrame(time = 0): void {
  const pending = [...rafCallbacks.values()];
  rafCallbacks.clear();
  for (const callback of pending) callback(time);
}

class MockResizeObserver {
  private readonly callback: ResizeObserverCallback;
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    resizeCallbacks.push(callback);
  }
  trigger(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

beforeEach(() => {
  rafCallbacks = new Map();
  nextRafId = 1;
  resizeCallbacks = [];
  size = { width: 800, height: 260 };
  mockContext = createMockContext();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = nextRafId++;
    rafCallbacks.set(id, callback);
    return id;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    rafCallbacks.delete(id);
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    mockContext.ctx as unknown as ReturnType<HTMLCanvasElement['getContext']>,
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        width: size.width,
        height: size.height,
        top: 0,
        left: 0,
        right: size.width,
        bottom: size.height,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect,
  );
  vi.stubGlobal('ResizeObserver', MockResizeObserver);
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function renderLane(env: ReturnType<typeof createUiSessionEnv>, onRender?: () => void) {
  const tree = (
    <PitchLaneCanvas
      controller={env.controller}
      notes={env.controller.getNotes()}
      pitchCurve={env.controller.getPitchCurve()}
      showOriginalPitchCurve
    />
  );
  return render(
    onRender ? (
      <Profiler id="lane" onRender={onRender}>
        {tree}
      </Profiler>
    ) : (
      tree
    ),
  );
}

describe('PitchLaneCanvas — DPR, redimensionnement et boucle hors React', () => {
  it('plafonne le DPR à 2, reste net à 1/2/3 et met à jour les dimensions au redimensionnement', async () => {
    const env = createUiSessionEnv();
    await env.controller.initialize();
    const { container } = renderLane(env);
    const canvas = container.querySelector('canvas')!;
    expect(canvas).toBeTruthy();
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(520);
    expect(canvas.dataset.pitchDpr).toBe('2');
    expect(canvas.dataset.maxDpr).toBe('2');
    expect(canvas.dataset.noteCount).toBe(String(UI_CHART.notes.length));

    // DPR 1
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 });
    size = { width: 640, height: 240 };
    act(() => {
      resizeCallbacks[0]?.([], {} as ResizeObserver);
    });
    expect(canvas.width).toBe(640);
    expect(canvas.height).toBe(240);
    expect(canvas.dataset.pitchDpr).toBe('1');

    // DPR 2
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
    size = { width: 800, height: 260 };
    act(() => {
      resizeCallbacks[0]?.([], {} as ResizeObserver);
    });
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(520);
    expect(canvas.dataset.pitchDpr).toBe('2');
    expect(canvas.dataset.pitchWidth).toBe('800');
    expect(canvas.dataset.pitchHeight).toBe('260');

    // DPR 3 → toujours plafonné à 2
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 });
    size = { width: 1000, height: 300 };
    act(() => {
      resizeCallbacks[0]?.([], {} as ResizeObserver);
    });
    expect(canvas.width).toBe(2000);
    expect(canvas.height).toBe(600);
    expect(canvas.dataset.pitchDpr).toBe('2');

    act(() => {
      flushFrame(16);
    });
    expect(
      mockContext.calls.some(
        (call) =>
          call.method === 'setTransform' &&
          call.args[0] === 2 &&
          call.args[1] === 0 &&
          call.args[3] === 2,
      ),
    ).toBe(true);
    expect(env.controller.getSnapshot().status).toBe('ready');
  });

  it('ne provoque aucun re-render React par frame et expose les compteurs data-*', async () => {
    vi.useFakeTimers();
    const env = createUiSessionEnv();
    await env.controller.initialize();
    await env.controller.start();
    await vi.advanceTimersByTimeAsync(3000);
    expect(env.controller.getSnapshot().status).toBe('playing');

    const onRender = vi.fn();
    const { container } = renderLane(env, onRender);
    const canvas = container.querySelector('canvas')!;
    const commitsAfterMount = onRender.mock.calls.length;
    expect(commitsAfterMount).toBeGreaterThanOrEqual(1);

    env.transport.position = 2.6;
    env.pipeline.emitRaw(voiceFrame(60, 2.6));
    act(() => {
      flushFrame(16);
    });
    expect(canvas.dataset.voicePoints).toBe('1');
    expect(Number(canvas.dataset.voicePointsDrawn)).toBeGreaterThanOrEqual(1);
    expect(Number(canvas.dataset.notesDrawn)).toBeGreaterThan(0);
    expect(canvas.dataset.position).toBe('2.600');
    const rendersAfterFirstFrame = Number(canvas.dataset.renderCount);
    expect(rendersAfterFirstFrame).toBeGreaterThanOrEqual(1);

    act(() => {
      for (let index = 0; index < 10; index += 1) flushFrame(32 + index * 16);
    });
    expect(onRender.mock.calls.length).toBe(commitsAfterMount);
    expect(Number(canvas.dataset.renderCount)).toBe(rendersAfterFirstFrame + 10);

    // La position vient du transport : pause, reprise et recherche.
    env.transport.position = 10.5;
    act(() => {
      flushFrame(200);
    });
    expect(canvas.dataset.position).toBe('10.500');
    await env.controller.pause();
    act(() => {
      flushFrame(216);
    });
    expect(canvas.dataset.position).toBe('10.500');
    await env.controller.resume();
    env.controller.seek(1);
    act(() => {
      flushFrame(232);
    });
    expect(canvas.dataset.position).toBe('1.000');
    expect(onRender.mock.calls.length).toBe(commitsAfterMount);

    env.controller.setOctaveMode(12);
    env.transport.position = 2.6;
    env.pipeline.emitRaw(voiceFrame(48, 2.6));
    act(() => {
      flushFrame(248);
    });
    expect(canvas.dataset.effectiveOctaveShift).toBe('12');
    expect(Number(canvas.dataset.voicePoints)).toBeGreaterThanOrEqual(1);
    expect(
      mockContext.calls.every((call) =>
        call.args.every((arg) => typeof arg !== 'number' || Number.isFinite(arg)),
      ),
    ).toBe(true);
    await env.controller.dispose();
  });

  it('affiche la courbe d’origine seulement si l’option est active et que la courbe existe', async () => {
    const env = createUiSessionEnv({
      pitchCurve: [
        { t: 0.5, hz: 261.63 },
        { t: 0.7, hz: 293.66 },
        { t: 0.9, hz: 329.63 },
      ],
    });
    await env.controller.initialize();
    const { container, rerender } = renderLane(env);
    const canvas = container.querySelector('canvas')!;
    env.transport.position = 1;
    act(() => {
      flushFrame(16);
    });
    expect(Number(canvas.dataset.originalCurveSegments)).toBeGreaterThan(0);

    rerender(
      <PitchLaneCanvas
        controller={env.controller}
        notes={env.controller.getNotes()}
        pitchCurve={env.controller.getPitchCurve()}
        showOriginalPitchCurve={false}
      />,
    );
    act(() => {
      flushFrame(32);
    });
    expect(canvas.dataset.originalCurveSegments).toBe('0');
    expect(env.controller.getSnapshot().showOriginalPitchCurve).toBe(true);
  });
});
