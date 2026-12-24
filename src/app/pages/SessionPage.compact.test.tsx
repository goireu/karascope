import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUiSessionEnv, flushMicrotasks, UI_PLAIN_LYRICS } from '../../test/sessionHarness';
import { SessionPage } from './SessionPage';

function createMockContext() {
  const noop = () => undefined;
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    globalAlpha: 1,
    lineCap: '',
    lineJoin: '',
    textAlign: '',
    textBaseline: '',
    save: noop,
    restore: noop,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    fill: noop,
    setLineDash: noop,
    fillText: noop,
    setTransform: noop,
  } as unknown as CanvasRenderingContext2D;
}

let rafCallbacks = new Map<number, FrameRequestCallback>();
let nextRafId = 1;
let compact = true;
let portrait = false;

function flushFrame(time = 0): void {
  const pending = [...rafCallbacks.values()];
  rafCallbacks.clear();
  for (const callback of pending) callback(time);
}

function installMatchMediaStub(): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('max-width: 767px')
        ? compact
        : query.includes('orientation: portrait')
          ? portrait
          : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

function renderSession() {
  const env = createUiSessionEnv({ lyrics: UI_PLAIN_LYRICS });
  const view = render(
    <MemoryRouter>
      <SessionPage controllerFactory={() => env.controller} />
    </MemoryRouter>,
  );
  return { env, ...view };
}

async function settle(): Promise<void> {
  await act(async () => {
    await flushMicrotasks();
  });
}

beforeEach(() => {
  window.localStorage.clear();
  compact = true;
  portrait = false;
  rafCallbacks = new Map();
  nextRafId = 1;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = nextRafId++;
    rafCallbacks.set(id, callback);
    return id;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    rafCallbacks.delete(id);
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    createMockContext() as unknown as ReturnType<HTMLCanvasElement['getContext']>,
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  installMatchMediaStub();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('SessionPage — vue compacte smartphone (< 768 px) (#44)', () => {
  it('active la vue compacte : une seule ligne de paroles et couloir de 2 s', async () => {
    const { env } = renderSession();
    await waitFor(() =>
      expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ready'),
    );
    const screenElement = screen.getByTestId('session-screen');
    expect(screenElement).toHaveAttribute('data-layout', 'compact');
    expect(screenElement).toHaveAttribute('data-lane-window', '2');
    expect(screenElement).toHaveClass('session-screen--compact');
    expect(screen.getByTestId('lane-window-pill')).toHaveTextContent('Fenêtre 2 s');
    expect(screen.getByTestId('pitch-lane-canvas')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('2 secondes'),
    );

    act(() => {
      env.controller.seek(3);
      flushFrame(16);
    });
    await settle();
    expect(screen.getByTestId('lyrics-current')).toHaveTextContent('Au clair de la lune');
    expect(screen.queryByTestId('lyrics-next')).not.toBeInTheDocument();
    expect(screen.getByTestId('pitch-lane-canvas').dataset.laneWindow).toBe('2');
  });

  it('conserve le rendu desktop à 768 px et plus : deux lignes et fenêtre de 5 s', async () => {
    compact = false;
    const { env } = renderSession();
    await waitFor(() =>
      expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ready'),
    );
    const screenElement = screen.getByTestId('session-screen');
    expect(screenElement).toHaveAttribute('data-layout', 'desktop');
    expect(screenElement).toHaveAttribute('data-lane-window', '5');
    expect(screenElement).not.toHaveClass('session-screen--compact');
    expect(screen.getByTestId('lane-window-pill')).toHaveTextContent('Fenêtre 5 s');
    act(() => {
      env.controller.seek(3);
      flushFrame(16);
    });
    await settle();
    expect(screen.getByTestId('lyrics-current')).toBeInTheDocument();
    expect(screen.getByTestId('lyrics-next')).toBeInTheDocument();
    expect(screen.getByTestId('pitch-lane-canvas').dataset.laneWindow).toBe('5');
  });

  it('expose un curseur de latence ±400 ms par pas de 10 ms en vue compacte', async () => {
    const { env } = renderSession();
    await waitFor(() =>
      expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ready'),
    );
    const control = screen.getByTestId('session-latency');
    expect(control).toHaveAttribute('min', '-400');
    expect(control).toHaveAttribute('max', '400');
    expect(control).toHaveAttribute('step', '10');
    fireEvent.change(control, { target: { value: '350' } });
    expect(env.controller.getSnapshot().latencyOffsetMs).toBe(350);
    expect(screen.getByTestId('session-latency-value')).toHaveTextContent('350 ms');
    expect(screen.getByTestId('session-latency-control')).toHaveTextContent(/150 à 250 ms/);
  });

  it('masque le curseur de latence compact sur ordinateur (desktop inchangé)', async () => {
    compact = false;
    renderSession();
    await waitFor(() =>
      expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ready'),
    );
    expect(screen.queryByTestId('session-latency-control')).not.toBeInTheDocument();
  });

  it('garde le contrôle principal accessible dans la vue compacte', async () => {
    renderSession();
    await waitFor(() =>
      expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ready'),
    );
    fireEvent.click(screen.getByTestId('session-toggle'));
    await waitFor(() =>
      expect(screen.getByTestId('session-screen')).toHaveAttribute(
        'data-session-status',
        'countdown',
      ),
    );
  });
});
