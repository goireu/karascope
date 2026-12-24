import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionWakeLock } from '../../session/wakeLock';
import { updatePreferences } from '../../storage';
import { createUiSessionEnv, flushMicrotasks } from '../../test/sessionHarness';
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
let portrait = true;

function flushFrame(time = 0): void {
  const pending = [...rafCallbacks.values()];
  rafCallbacks.clear();
  for (const callback of pending) callback(time);
}

function installMocks(): void {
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

class FakeWakeLock implements SessionWakeLock {
  requestCalls = 0;
  releaseCalls = 0;
  shouldFail = false;
  active = false;
  async request(): Promise<boolean> {
    this.requestCalls += 1;
    if (this.shouldFail) {
      this.active = false;
      return false;
    }
    this.active = true;
    return true;
  }
  async release(): Promise<void> {
    this.releaseCalls += 1;
    this.active = false;
  }
  isActive(): boolean {
    return this.active;
  }
}

function renderSession(wakeLock?: SessionWakeLock) {
  const env = createUiSessionEnv({ wakeLock });
  return {
    env,
    ...render(
      <MemoryRouter>
        <SessionPage controllerFactory={() => env.controller} />
      </MemoryRouter>,
    ),
  };
}

async function settle(): Promise<void> {
  await act(async () => {
    await flushMicrotasks();
  });
}

beforeEach(() => {
  window.localStorage.clear();
  compact = true;
  portrait = true;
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
  installMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('SessionPage — performances mobiles, Wake Lock et orientation (#45)', () => {
  it('plafonne le DPR du canvas mobile à 1,5 et propose l’indication paysage en portrait', async () => {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 });
    renderSession();
    await waitFor(() =>
      expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ready'),
    );
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-lane-max-dpr', '1.5');
    expect(screen.getByTestId('orientation-hint')).toHaveTextContent(/paysage/);
    expect(screen.getByTestId('orientation-hint')).toHaveAttribute('role', 'note');
    await act(async () => {
      flushFrame(16);
    });
    const canvas = screen.getByTestId('pitch-lane-canvas');
    expect(canvas.dataset.maxDpr).toBe('1.5');
    expect(canvas.dataset.pitchDpr).toBe('1.5');
    expect(canvas.dataset.frameCap).toBe('60');
  });

  it('masque l’indication paysage en paysage et garde le plafond desktop à 2', async () => {
    portrait = false;
    compact = false;
    renderSession();
    await waitFor(() =>
      expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ready'),
    );
    expect(screen.queryByTestId('orientation-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-lane-max-dpr', '2');
  });

  it('limite le rendu à 30 images/s quand le mouvement est réduit', async () => {
    updatePreferences({ reducedMotion: true });
    const env = createUiSessionEnv({ prefs: { reducedMotion: true } });
    render(
      <MemoryRouter>
        <SessionPage controllerFactory={() => env.controller} />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ready'),
    );
    act(() => {
      flushFrame(0);
      flushFrame(16);
      flushFrame(34);
      flushFrame(40);
      flushFrame(70);
      flushFrame(101);
    });
    const canvas = screen.getByTestId('pitch-lane-canvas');
    expect(canvas.dataset.frameCap).toBe('30');
    expect(Number(canvas.dataset.renderCount)).toBe(3);
  });

  it('débloque l’audio sur un geste utilisateur (pointerdown) et au clic de démarrage', async () => {
    const { env } = renderSession();
    await waitFor(() =>
      expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ready'),
    );
    expect(env.transport.unlockCalls).toBe(0);
    await act(async () => {
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(env.transport.unlockCalls).toBe(1);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    });
    expect(env.transport.unlockCalls).toBe(2);
    await act(async () => {
      void env.controller.togglePlayPause();
    });
    expect(env.transport.unlockCalls).toBeGreaterThanOrEqual(3);
  });

  it('demande le Wake Lock au démarrage, le libère en pause et à la fin sans bloquer en cas d’échec', async () => {
    vi.useFakeTimers();
    const wakeLock = new FakeWakeLock();
    const { env } = renderSession(wakeLock);
    await settle();
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ready');
    expect(wakeLock.requestCalls).toBe(0);

    act(() => {
      void env.controller.togglePlayPause();
    });
    await settle();
    expect(wakeLock.requestCalls).toBe(1);
    expect(wakeLock.isActive()).toBe(true);
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-wake-lock', 'active');
    expect(screen.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'countdown',
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'playing');
    act(() => {
      void env.controller.pause();
    });
    await settle();
    expect(wakeLock.releaseCalls).toBeGreaterThanOrEqual(1);
    expect(wakeLock.isActive()).toBe(false);
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-wake-lock', 'inactive');

    act(() => {
      void env.controller.resume();
    });
    await settle();
    expect(wakeLock.requestCalls).toBe(2);
    act(() => {
      env.transport.emitEnded();
    });
    await settle();
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ended');
    expect(wakeLock.isActive()).toBe(false);

    // Un échec de Wake Lock ne bloque ni le compte à rebours ni la lecture.
    wakeLock.shouldFail = true;
    act(() => {
      void env.controller.replay();
    });
    await settle();
    expect(wakeLock.requestCalls).toBe(3);
    expect(screen.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'countdown',
    );
    expect(screen.queryByTestId('session-error')).not.toBeInTheDocument();
  });
});
