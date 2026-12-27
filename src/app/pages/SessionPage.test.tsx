import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MicrophoneError } from '../../audio/micCapture';
import { TransportError } from '../../audio/transport';
import {
  UI_CHART,
  UI_WORD_LYRICS,
  createUiSessionEnv,
  flushMicrotasks,
  silenceFrame,
  voiceFrame,
  type UiSessionEnvOptions,
} from '../../test/sessionHarness';
import { updatePreferences } from '../../storage';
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

function flushFrame(time = 0): void {
  const pending = [...rafCallbacks.values()];
  rafCallbacks.clear();
  for (const callback of pending) callback(time);
}

function installSessionMocks(): void {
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
}

function renderSession(options: UiSessionEnvOptions = {}) {
  const env = createUiSessionEnv(options);
  const view = render(
    <MemoryRouter>
      <SessionPage controllerFactory={() => env.controller} />
    </MemoryRouter>,
  );
  return { env, ...view };
}

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
    await flushMicrotasks();
  });
}

async function waitForStatus(status: string): Promise<void> {
  if (vi.isFakeTimers()) {
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', status);
    return;
  }
  await waitFor(() =>
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', status),
  );
}

async function startAndPlayWithFakeTimers(): Promise<void> {
  fireEvent.click(screen.getByTestId('session-toggle'));
  await settle();
  expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'countdown');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'playing');
}

beforeEach(() => {
  window.localStorage.clear();
  installSessionMocks();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});

describe('SessionPage — chargement et machine à états (#24)', () => {
  it('charge la démo et affiche titre, artiste, durée et les quatre zones', async () => {
    renderSession();
    await waitForStatus('ready');
    expect(screen.getByTestId('session-song-title')).toHaveTextContent('Au clair de la lune');
    expect(screen.getByTestId('session-song-artist')).toHaveTextContent('Traditionnel');
    expect(screen.getByTestId('session-song-duration')).toHaveTextContent('0:45');
    expect(screen.getByTestId('session-status')).toHaveTextContent('Prêt à chanter');
    expect(screen.getByTestId('session-status')).toHaveAttribute('data-status', 'ready');
    expect(screen.getByTestId('session-status-code')).toHaveTextContent('État : ready');
    expect(screen.getByRole('heading', { name: 'Notes cibles et votre voix' })).toBeInTheDocument();
    expect(screen.getByTestId('pitch-lane-canvas')).toBeInTheDocument();
    expect(screen.getByTestId('lyrics-next')).toBeInTheDocument();
    expect(screen.getByTestId('justesse-indicator')).toHaveAttribute(
      'data-justesse-state',
      'attente',
    );
    expect(screen.getByTestId('session-toggle')).toHaveTextContent('Démarrer la session');
    expect(screen.getByTestId('session-progress')).toBeInTheDocument();
    expect(screen.getByTestId('session-shortcuts')).toHaveTextContent('Espace');
  });

  it('affiche chaque état par libellé et attribut et exige Rejouer depuis ended', async () => {
    vi.useFakeTimers();
    const { env } = renderSession();
    await settle();
    await waitForStatus('ready');

    fireEvent.click(screen.getByTestId('session-toggle'));
    await settle();
    expect(screen.getByTestId('session-status')).toHaveTextContent('Compte à rebours');
    expect(screen.getByTestId('session-status')).toHaveAttribute('data-status', 'countdown');
    expect(screen.getByTestId('session-countdown-value')).toHaveTextContent('3');
    expect(screen.getByTestId('session-time-current')).toHaveTextContent('0:00');
    expect(env.transport.playCalls).toEqual([]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByTestId('session-countdown-value')).toHaveTextContent('2');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByTestId('session-countdown-value')).toHaveTextContent('1');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    await waitForStatus('playing');
    expect(screen.getByTestId('session-status')).toHaveTextContent('Lecture en cours');
    expect(screen.getByTestId('session-toggle')).toHaveTextContent('Mettre en pause');
    expect(screen.queryByTestId('session-countdown')).not.toBeInTheDocument();

    await act(async () => {
      await env.controller.pause();
    });
    await waitForStatus('paused');
    expect(screen.getByTestId('session-status')).toHaveTextContent('En pause');
    expect(screen.getByTestId('session-toggle')).toHaveTextContent('Reprendre');

    await act(async () => {
      await env.controller.resume();
    });
    await waitForStatus('playing');

    act(() => {
      env.transport.emitEnded();
    });
    await settle();
    await waitForStatus('ended');
    expect(screen.getByTestId('session-status')).toHaveTextContent('Chanson terminée');
    expect(screen.getByTestId('session-toggle')).toHaveTextContent('Rejouer');
    expect(env.microphone.active).toBe(false);
    expect(env.microphone.stopCalls).toBeGreaterThan(0);

    fireEvent.click(screen.getByTestId('session-toggle'));
    await settle();
    await waitForStatus('countdown');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    await waitForStatus('playing');
    expect(env.transport.playCalls.at(-1)).toBe(0);
  });

  it('affiche error, un message français et Réessayer qui recharge la démo', async () => {
    const user = userEvent.setup();
    renderSession({ failFirstLoad: true });
    await waitForStatus('error');
    const error = screen.getByTestId('session-error');
    expect(error).toHaveAttribute('data-error-kind', 'load');
    expect(error).toHaveTextContent('Chanson indisponible');
    expect(error).toHaveTextContent('Impossible de charger la démo (audio)');
    expect(within(error).getByRole('link', { name: 'Retour' })).toHaveAttribute('href', '/');
    await user.click(screen.getByTestId('session-retry'));
    await waitForStatus('ready');
    expect(screen.queryByTestId('session-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('session-song-title')).toHaveTextContent('Au clair de la lune');
  });
});

describe('SessionPage — paroles synchronisées (#29)', () => {
  it('sélectionne ligne courante, suivante et mot actif, avec aperçu avant la première ligne', async () => {
    const { env } = renderSession({ lyrics: UI_WORD_LYRICS });
    await waitForStatus('ready');
    expect(screen.queryByTestId('lyrics-current')).not.toBeInTheDocument();
    const preview = screen.getByTestId('lyrics-next');
    expect(preview).toHaveAttribute('data-preview', 'true');
    expect(preview).toHaveTextContent('À venir');
    expect(preview).toHaveTextContent('Bonjour le monde');

    act(() => {
      env.controller.seek(2.2);
    });
    const current = screen.getByTestId('lyrics-current');
    expect(current).toHaveTextContent('Bonjour le monde');
    const words = within(current).getAllByTestId('lyrics-word');
    expect(words).toHaveLength(3);
    expect(words[0]).toHaveAttribute('data-active', 'false');
    const active = words[1]!;
    expect(active).toHaveTextContent('le');
    expect(active).toHaveAttribute('data-active', 'true');
    expect(active).toHaveAttribute('aria-current', 'true');
    expect(active.className).toContain('session-lyrics__word--active');
    expect(screen.getByTestId('lyrics-next')).toHaveTextContent('Encore une fois');
    expect(screen.getByTestId('lyrics-next')).not.toHaveAttribute('data-preview');

    act(() => {
      env.controller.seek(6);
    });
    expect(screen.getByTestId('lyrics-current')).toHaveTextContent('Encore une fois');
    expect(
      screen.queryByTestId('lyrics-current')?.querySelector('[aria-current="true"]'),
    ).toBeNull();
    expect(screen.queryByTestId('lyrics-next')).not.toBeInTheDocument();
  });

  it('affiche un message discret sans paroles et laisse la session jouable', async () => {
    renderSession({ noLyrics: true });
    await waitForStatus('ready');
    expect(screen.getByTestId('lyrics-empty')).toHaveTextContent('Paroles indisponibles');
    expect(screen.queryByTestId('session-error')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByTestId('session-toggle'));
    await waitForStatus('countdown');
  });
});

describe('SessionPage — justesse, jauge et octave (#30, #31)', () => {
  it('affiche cible, note chantée, cents, jauge et règle la tolérance sans redémarrage', async () => {
    vi.useFakeTimers();
    const { env } = renderSession();
    await settle();
    await waitForStatus('ready');
    await startAndPlayWithFakeTimers();

    env.transport.position = 2.6;
    act(() => {
      env.pipeline.emitRaw(voiceFrame(60.2, 2.6));
    });
    let indicator = screen.getByTestId('justesse-indicator');
    expect(indicator).toHaveAttribute('data-justesse-state', 'juste');
    expect(indicator).toHaveAttribute('data-target-midi', '60');
    expect(indicator).toHaveAttribute('data-pitch-midi', '60');
    expect(indicator).toHaveAttribute('data-voice-midi', '60.20');
    expect(indicator).toHaveAttribute('data-cents', '20.0');
    expect(indicator).toHaveAttribute('data-needle-percent', '70.0');
    expect(indicator).toHaveAttribute('data-tolerance-cents', '35');
    expect(screen.getByTestId('justesse-state')).toHaveTextContent('Juste');
    expect(screen.getByTestId('justesse-state')).toHaveTextContent('✓');
    expect(screen.getByTestId('justesse-target')).toHaveTextContent('Do4');
    expect(screen.getByTestId('justesse-voice')).toHaveTextContent('Do4');
    expect(screen.getByTestId('justesse-cents')).toHaveTextContent('+20 cents');
    const zone = screen.getByTestId('justesse-zone');
    expect(zone.style.left).toBe('15%');
    expect(zone.style.width).toBe('70%');

    fireEvent.change(screen.getByTestId('justesse-tolerance'), { target: { value: '10' } });
    indicator = screen.getByTestId('justesse-indicator');
    expect(indicator).toHaveAttribute('data-tolerance-cents', '10');
    expect(screen.getByTestId('justesse-zone').style.left).toBe('40%');
    expect(screen.getByTestId('justesse-zone').style.width).toBe('20%');
    expect(env.preferencePatchCalls).toContainEqual({ toleranceCents: 10 });

    env.transport.position = 2.7;
    act(() => {
      env.pipeline.emitRaw(voiceFrame(60.2, 2.7));
    });
    expect(screen.getByTestId('justesse-indicator')).toHaveAttribute('data-raw-state', 'trop-haut');
    expect(screen.getByTestId('justesse-indicator')).toHaveAttribute(
      'data-justesse-state',
      'juste',
    );
    env.transport.position = 2.85;
    act(() => {
      env.pipeline.emitRaw(voiceFrame(60.2, 2.85));
    });
    indicator = screen.getByTestId('justesse-indicator');
    expect(indicator).toHaveAttribute('data-justesse-state', 'trop-haut');
    expect(screen.getByTestId('justesse-state')).toHaveTextContent(/Trop haut/);
    expect(screen.getByTestId('justesse-state')).toHaveTextContent('↑');

    env.transport.position = 3.0;
    act(() => {
      env.pipeline.emitRaw(voiceFrame(59.5, 3.0));
    });
    env.transport.position = 3.1;
    act(() => {
      env.pipeline.emitRaw(voiceFrame(59.5, 3.1));
    });
    expect(screen.getByTestId('justesse-indicator')).toHaveAttribute(
      'data-justesse-state',
      'trop-bas',
    );
    expect(screen.getByTestId('justesse-state')).toHaveTextContent(/Trop bas/);
    expect(screen.getByTestId('justesse-state')).toHaveTextContent('↓');
  });

  it('distingue mauvaise note, silence et attente, jamais « juste » sans voix fiable', async () => {
    vi.useFakeTimers();
    const { env } = renderSession();
    await settle();
    await waitForStatus('ready');
    await startAndPlayWithFakeTimers();

    env.transport.position = 2.6;
    act(() => {
      env.pipeline.emitRaw(voiceFrame(62, 2.6));
    });
    expect(screen.getByTestId('justesse-indicator')).toHaveAttribute(
      'data-justesse-state',
      'mauvaise-note',
    );
    expect(screen.getByTestId('justesse-state')).toHaveTextContent(/Mauvaise note/);
    expect(screen.getByTestId('justesse-state')).toHaveTextContent('✕');

    env.transport.position = 2.8;
    act(() => {
      env.pipeline.emitRaw(silenceFrame(2.8));
    });
    expect(screen.getByTestId('justesse-indicator')).toHaveAttribute(
      'data-justesse-state',
      'mauvaise-note',
    );
    env.transport.position = 2.95;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(screen.getByTestId('justesse-indicator')).toHaveAttribute(
      'data-justesse-state',
      'silence',
    );
    expect(screen.getByTestId('justesse-state')).toHaveTextContent(/Silence/);
    expect(screen.getByTestId('justesse-state')).toHaveTextContent('○');
    expect(screen.getByTestId('justesse-cents')).toHaveTextContent('—');
    expect(screen.queryByTestId('justesse-needle')).not.toBeInTheDocument();

    act(() => {
      env.controller.seek(1);
    });
    expect(screen.getByTestId('justesse-indicator')).toHaveAttribute(
      'data-justesse-state',
      'attente',
    );
    expect(screen.getByTestId('justesse-state')).toHaveTextContent(/En attente/);
    expect(screen.getByTestId('justesse-target')).toHaveTextContent('—');
    expect(screen.queryByTestId('justesse-needle')).not.toBeInTheDocument();
    expect(screen.queryByTestId('session-error')).not.toBeInTheDocument();
  });

  it('applique le mode d’octave à la voix et à la justesse sans modifier les cibles', async () => {
    vi.useFakeTimers();
    const { env } = renderSession({ prefs: { octaveShift: 12 } });
    await settle();
    await waitForStatus('ready');
    await startAndPlayWithFakeTimers();
    env.transport.position = 2.6;
    act(() => {
      env.pipeline.emitRaw(voiceFrame(48, 2.6));
    });
    const indicator = screen.getByTestId('justesse-indicator');
    expect(indicator).toHaveAttribute('data-target-midi', '60');
    expect(indicator).toHaveAttribute('data-raw-voice-midi', '48.00');
    expect(indicator).toHaveAttribute('data-voice-midi', '60.00');
    expect(indicator).toHaveAttribute('data-cents', '0.0');
    expect(indicator).toHaveAttribute('data-justesse-state', 'juste');
    expect(screen.getByTestId('justesse-target')).toHaveTextContent('Do4');
    expect(screen.getByTestId('justesse-voice')).toHaveTextContent('Do4');
    expect(env.controller.getNotes()[0]?.midi).toBe(60);

    const octaveSelect = screen.getByTestId('session-octave');
    fireEvent.change(octaveSelect, { target: { value: 'auto' } });
    expect(env.controller.getSnapshot().octaveMode).toBe('auto');
    expect(env.preferencePatchCalls).toContainEqual({ octaveShift: 'auto' });
  });
});

describe('SessionPage — transport, clavier, progression et visibilité (#32)', () => {
  it('gère souris, clavier, progression, R, onglet masqué et fin de chanson', async () => {
    vi.useFakeTimers();
    const { env } = renderSession();
    await settle();
    await waitForStatus('ready');

    fireEvent.click(screen.getByTestId('session-toggle'));
    await settle();
    expect(screen.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'countdown',
    );
    expect(screen.getByTestId('session-countdown')).toBeInTheDocument();
    expect(env.transport.playCalls).toEqual([]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    await waitForStatus('playing');

    act(() => {
      env.controller.seek(12);
    });
    expect(screen.getByTestId('session-time-current')).toHaveTextContent('0:12');
    expect(screen.getByTestId('session-progress')).toHaveValue('12');

    fireEvent.change(screen.getByTestId('session-progress'), { target: { value: '20.5' } });
    expect(env.transport.seekCalls.at(-1)).toBe(20.5);
    expect(screen.getByTestId('session-time-current')).toHaveTextContent('0:20');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
      flushFrame(36);
    });
    expect(screen.getByTestId('pitch-lane-canvas').dataset.position).toBe('20.500');
    expect(screen.getByTestId('justesse-indicator')).toHaveAttribute(
      'data-justesse-state',
      'attente',
    );

    fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    await settle();
    await waitForStatus('paused');
    fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    await settle();
    await waitForStatus('playing');

    // Les raccourcis sont inactifs dans un champ.
    const tolerance = screen.getByTestId('justesse-tolerance');
    tolerance.focus();
    fireEvent.keyDown(tolerance, { key: ' ', code: 'Space' });
    fireEvent.keyDown(tolerance, { key: 'r' });
    await settle();
    await waitForStatus('playing');
    expect(env.transport.getPosition()).toBe(20.5);

    // Flèches ±5 s.
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(env.transport.getPosition()).toBe(15.5);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(env.transport.getPosition()).toBe(20.5);

    // R recommence depuis le début.
    fireEvent.keyDown(window, { key: 'r' });
    expect(env.transport.getPosition()).toBe(0);
    await waitForStatus('playing');

    // Espace sur un bouton natif ne déclenche pas deux fois le raccourci.
    const toggle = screen.getByTestId('session-toggle');
    toggle.focus();
    fireEvent.keyDown(toggle, { key: ' ', code: 'Space' });
    await settle();
    await waitForStatus('playing');

    // Onglet masqué : pause puis reprise uniques, sans accumulation.
    const pauseBefore = env.transport.pauseCalls;
    const playBefore = env.transport.playCalls.length;
    act(() => {
      env.controller.seek(5);
    });
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await settle();
    await waitForStatus('paused');
    expect(env.transport.pauseCalls).toBe(pauseBefore + 1);
    expect(screen.getByTestId('session-time-current')).toHaveTextContent('0:05');
    expect(screen.queryByTestId('microphone-error')).not.toBeInTheDocument();

    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await settle();
    await waitForStatus('playing');
    expect(env.transport.playCalls.length).toBe(playBefore + 1);
    expect(screen.queryByTestId('microphone-error')).not.toBeInTheDocument();

    // Fin : ended + Rejouer + arrêt propre du micro.
    act(() => {
      env.transport.emitEnded();
    });
    await settle();
    await waitForStatus('ended');
    expect(screen.getByTestId('session-toggle')).toHaveTextContent('Rejouer');
    expect(env.microphone.active).toBe(false);
    expect(env.microphone.stopCalls).toBeGreaterThan(0);
    fireEvent.click(screen.getByTestId('session-toggle'));
    await settle();
    await waitForStatus('countdown');
  });

  it('propose Recommencer avec la même sémantique que R', async () => {
    vi.useFakeTimers();
    const { env } = renderSession();
    await settle();
    await waitForStatus('ready');
    await startAndPlayWithFakeTimers();
    act(() => {
      env.controller.seek(10);
    });
    expect(screen.getByTestId('session-time-current')).toHaveTextContent('0:10');
    fireEvent.click(screen.getByTestId('session-restart'));
    expect(env.transport.getPosition()).toBe(0);
    await waitForStatus('playing');
  });
});

describe('SessionPage — courbe d’origine et légende (#28)', () => {
  const CURVE = [
    { t: 0.5, hz: 261.63 },
    { t: 0.7, hz: 293.66 },
    { t: 0.9, hz: 329.63 },
  ];

  it('affiche la courbe en filigrane, la masque immédiatement et persiste l’interrupteur', async () => {
    const { env } = renderSession({ pitchCurve: CURVE });
    await waitForStatus('ready');
    const legend = screen.getByTestId('legend-original');
    expect(legend).toHaveTextContent(/Voix d’origine/);
    expect(legend).toHaveAttribute('data-available', 'true');
    expect(screen.getByTestId('legend-target')).toHaveTextContent('Notes cibles');
    expect(screen.getByTestId('legend-voice')).toHaveTextContent('Votre voix');
    const checkbox = screen.getByTestId('session-show-curve');
    expect(checkbox).toBeEnabled();
    expect(checkbox).toBeChecked();

    act(() => {
      env.controller.seek(1);
      flushFrame(16);
    });
    const canvas = screen.getByTestId('pitch-lane-canvas');
    expect(Number(canvas.dataset.originalCurveSegments)).toBeGreaterThan(0);

    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(env.preferencePatchCalls).toContainEqual({ showOriginalPitchCurve: false });
    expect(env.getPrefs().showOriginalPitchCurve).toBe(false);
    act(() => {
      flushFrame(32);
    });
    expect(canvas.dataset.originalCurveSegments).toBe('0');
  });

  it('sans courbe : interrupteur désactivé, légende « absente » et aucun artefact', async () => {
    renderSession();
    await waitForStatus('ready');
    expect(screen.getByTestId('session-show-curve')).toBeDisabled();
    expect(screen.getByTestId('legend-original')).toHaveAttribute('data-available', 'false');
    expect(screen.getByTestId('legend-original')).toHaveTextContent('(absente)');
    expect(screen.getByText('Aucune courbe d’origine dans cette partition.')).toBeInTheDocument();
    act(() => {
      flushFrame(16);
    });
    expect(screen.getByTestId('pitch-lane-canvas').dataset.originalCurveSegments).toBe('0');
    expect(screen.queryByTestId('session-error')).not.toBeInTheDocument();
  });
});

describe('SessionPage — erreurs, cas limites et accessibilité (#34, #35)', () => {
  it('affiche un message spécifique si le micro est refusé avec Réessayer et Réglages', async () => {
    const user = userEvent.setup();
    const { env } = renderSession();
    await waitForStatus('ready');
    env.microphone.startError = new MicrophoneError('PERMISSION_DENIED');
    await user.click(screen.getByTestId('session-toggle'));
    const banner = await screen.findByTestId('microphone-error');
    expect(banner).toHaveTextContent('Micro indisponible');
    expect(banner).toHaveTextContent('refusé');
    expect(within(banner).getByTestId('microphone-retry')).toHaveTextContent('Réessayer');
    expect(within(banner).getByTestId('microphone-settings')).toHaveAttribute('href', '/reglages');
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ready');
    env.microphone.startError = null;
    await user.click(screen.getByTestId('microphone-retry'));
    await waitForStatus('countdown');
    expect(screen.queryByTestId('microphone-error')).not.toBeInTheDocument();
  });

  it('récupère un micro perdu en cours de lecture sans perdre la position', async () => {
    vi.useFakeTimers();
    const { env } = renderSession();
    await settle();
    await waitForStatus('ready');
    await startAndPlayWithFakeTimers();
    act(() => {
      env.controller.seek(3.4);
    });
    expect(screen.getByTestId('session-time-current')).toHaveTextContent('0:03');
    act(() => {
      env.microphone.emitLost(new MicrophoneError('DEVICE_DISCONNECTED'));
    });
    await settle();
    await waitForStatus('paused');
    const banner = screen.getByTestId('microphone-error');
    expect(banner).toHaveTextContent('débranché');
    expect(screen.getByTestId('session-time-current')).toHaveTextContent('0:03');
    fireEvent.click(screen.getByTestId('microphone-retry'));
    await settle();
    await waitForStatus('playing');
    expect(screen.getByTestId('session-time-current')).toHaveTextContent('0:03');
    expect(screen.queryByTestId('microphone-error')).not.toBeInTheDocument();
  });

  it('distingue audio indécodable, partition vide et absence de paroles', async () => {
    const failing = createUiSessionEnv();
    failing.transport.loadFailure = new TransportError('DECODE_FAILED');
    const { unmount } = render(
      <MemoryRouter>
        <SessionPage controllerFactory={() => failing.controller} />
      </MemoryRouter>,
    );
    await waitForStatus('error');
    const error = screen.getByTestId('session-error');
    expect(error).toHaveAttribute('data-error-kind', 'decode');
    expect(error).toHaveTextContent('Audio illisible');
    expect(within(error).getByRole('link', { name: 'Retour' })).toHaveAttribute('href', '/');
    unmount();

    const emptyChart = { ...UI_CHART, notes: [] };
    renderSession({ chart: emptyChart, noLyrics: true });
    await waitForStatus('ready');
    const warning = screen.getByTestId('empty-partition');
    expect(warning).toHaveTextContent('Partition vide');
    expect(within(warning).getByRole('link', { name: 'Retour' })).toHaveAttribute('href', '/');
    expect(screen.getByTestId('lyrics-empty')).toHaveTextContent('Paroles indisponibles');
    expect(screen.getByTestId('justesse-indicator')).toHaveAttribute(
      'data-justesse-state',
      'attente',
    );
    act(() => {
      flushFrame(16);
    });
    const canvas = screen.getByTestId('pitch-lane-canvas');
    expect(canvas.dataset.noteCount).toBe('0');
    expect(canvas.dataset.notesDrawn).toBe('0');
    expect(screen.queryByTestId('session-error')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('session-toggle'));
    await waitForStatus('countdown');
  });

  it('signale l’absence de voix détectée avec des conseils', async () => {
    vi.useFakeTimers();
    const { env } = renderSession();
    await settle();
    await waitForStatus('ready');
    await startAndPlayWithFakeTimers();
    env.transport.position = 2.6;
    act(() => {
      env.pipeline.emitRaw(voiceFrame(60, 2.6));
    });
    env.transport.position = 6.8;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    const hint = screen.getByTestId('no-voice-hint');
    expect(hint).toHaveTextContent('Aucune voix détectée');
    expect(within(hint).getByRole('link', { name: 'Réglages' })).toHaveAttribute(
      'href',
      '/reglages',
    );
  });

  it('expose une région live discrète et respecte prefers-reduced-motion', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );
    const { env } = renderSession();
    await settle();
    await waitForStatus('ready');
    const live = screen.getByTestId('session-live-region');
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-reduced-motion', 'true');
    expect(screen.getByTestId('pitch-lane-canvas')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Couloir de hauteur'),
    );

    await startAndPlayWithFakeTimers();
    env.transport.position = 2.6;
    act(() => {
      env.pipeline.emitRaw(voiceFrame(60, 2.6));
    });
    expect(screen.getByTestId('session-live-region')).toHaveTextContent('Note cible : Do4');
    const textWithCents = screen.getByTestId('session-live-region').textContent;
    env.transport.position = 2.7;
    act(() => {
      env.pipeline.emitRaw(voiceFrame(60.3, 2.7));
    });
    expect(screen.getByTestId('session-live-region').textContent).toBe(textWithCents);
    expect(screen.getByTestId('session-live-region').textContent).not.toMatch(/cents/i);
    expect(screen.getByTestId('justesse-cents')).toHaveTextContent('+30 cents');
  });

  it('rend les actions accessibles au clavier', async () => {
    const user = userEvent.setup();
    renderSession();
    await waitForStatus('ready');
    const toggle = screen.getByTestId('session-toggle');
    toggle.focus();
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute('aria-keyshortcuts', 'Space');
    expect(screen.getByLabelText('Position de lecture')).toBeInTheDocument();
    expect(screen.getByLabelText(/Comparaison à l’octave/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Afficher la voix d’origine/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Zone juste/)).toBeInTheDocument();
    await user.keyboard('{Enter}');
    await waitForStatus('countdown');
  });
});

describe('SessionPage — préférences d’affichage en direct (#40)', () => {
  it('applique contraste renforcé et mouvement réduit sans recharger la session', async () => {
    renderSession();
    await waitForStatus('ready');
    const screenElement = screen.getByTestId('session-screen');
    expect(screenElement).toHaveAttribute('data-high-contrast', 'false');
    expect(screenElement).toHaveAttribute('data-reduced-motion', 'false');

    act(() => {
      updatePreferences({ highContrast: true, reducedMotion: true });
    });
    await waitFor(() =>
      expect(screen.getByTestId('session-screen')).toHaveAttribute('data-high-contrast', 'true'),
    );
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-reduced-motion', 'true');

    act(() => {
      updatePreferences({ highContrast: false, reducedMotion: false });
    });
    await waitFor(() =>
      expect(screen.getByTestId('session-screen')).toHaveAttribute('data-high-contrast', 'false'),
    );
  });
});

describe('SessionPage — alignement syllabique chargé depuis la partition (#78)', () => {
  it('affiche le résumé d’alignement (syllabes, mélismes) sans régression', async () => {
    const alignedChart = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'tools', 'chart', 'tests', 'fixtures', 'alignment-valid.json'),
        'utf8',
      ),
    ) as typeof UI_CHART;
    const { env } = renderSession({
      chart: alignedChart,
      duration: alignedChart.duration,
      lyrics: [
        { start: 0, end: 2, text: 'La lu ne' },
        { start: 2, end: 4, text: "Oh, l'é" },
      ],
    });
    await waitForStatus('ready');
    expect(screen.getByTestId('session-alignment-summary')).toHaveTextContent(
      'Alignement syllabique : 2 ligne(s), 5 syllabe(s), 1 mélisme(s)',
    );
    expect(screen.getByTestId('session-song-title')).toHaveTextContent('Alignement fixture');
    act(() => {
      env.controller.seek(0.5);
    });
    expect(screen.getByTestId('lyrics-current')).toHaveTextContent('La lu ne');
  });

  it('n’affiche aucun résumé d’alignement quand la partition n’en contient pas', async () => {
    renderSession();
    await waitForStatus('ready');
    expect(screen.queryByTestId('session-alignment-summary')).not.toBeInTheDocument();
  });
});

describe('SessionPage — paraphrase synchronisée sur la position réelle (#82)', () => {
  const ALIGNED_CHART = {
    ...UI_CHART,
    id: 'demo-aligned-ui',
    lyrics: [
      { start: 0.5, end: 3, text: 'Oh là' },
      { start: 5, end: 7, text: 'Fin' },
    ],
    alignment: {
      version: 1 as const,
      engine: 'deterministic-dp-v1',
      lines: [
        {
          lyricIndex: 0,
          text: 'Oh là',
          start: 0.5,
          end: 3,
          syllables: [
            {
              text: 'Oh',
              start: 0.5,
              end: 1,
              noteIndices: [0],
              melisma: false,
              confidence: 1,
              textStart: 0,
              textEnd: 2,
            },
            {
              text: 'là',
              start: 1.2,
              end: 3,
              noteIndices: [1, 2],
              melisma: true,
              confidence: 1,
              textStart: 3,
              textEnd: 5,
            },
          ],
        },
      ],
    },
  };

  it('suit les syllabes alignées, met à jour la progression sans re-render et se resynchronise', async () => {
    vi.useFakeTimers();
    const { env } = renderSession({
      chart: ALIGNED_CHART,
      lyrics: ALIGNED_CHART.lyrics,
    });
    await settle();
    await waitForStatus('ready');
    // Avant la première ligne : aperçu, aucune ligne courante.
    expect(screen.queryByTestId('lyrics-current')).not.toBeInTheDocument();
    expect(screen.getByTestId('lyrics-next')).toHaveAttribute('data-preview', 'true');

    await startAndPlayWithFakeTimers();
    act(() => {
      env.controller.seek(0.75);
    });
    let current = screen.getByTestId('lyrics-current');
    expect(current).toHaveAttribute('aria-current', 'true');
    expect(current).toHaveAttribute('data-lyric-state', 'current');
    expect(current).toHaveTextContent('Oh là');
    const syllables = within(current).getAllByTestId('lyrics-syllable');
    expect(syllables.map((node) => node.textContent)).toEqual(['Oh', 'là']);
    expect(syllables[0]).toHaveAttribute('data-active', 'true');
    expect(syllables[0]).toHaveAttribute('aria-current', 'true');
    expect(syllables[1]).toHaveAttribute('data-active', 'false');
    // Progression (0,75 - 0,5) / (1 - 0,5) = 0,5 sur la première syllabe.
    expect(current.getAttribute('data-progress')).toBe('0.5000');
    expect(current.style.getPropertyValue('--lyric-progress')).toBe('0.5000');

    // Mélisme : syllabe 2 active, silence entre syllabes sans syllabe active.
    act(() => {
      env.transport.position = 1.1;
      env.pipeline.emitRaw(silenceFrame(1.1));
    });
    expect(
      within(screen.getByTestId('lyrics-current'))
        .getAllByTestId('lyrics-syllable')
        .map((node) => node.getAttribute('data-active')),
    ).toEqual(['false', 'false']);
    expect(screen.getByTestId('lyrics-current')).not.toHaveAttribute('data-progress');
    act(() => {
      env.controller.seek(2.1);
    });
    current = screen.getByTestId('lyrics-current');
    const syllablesAfter = within(current).getAllByTestId('lyrics-syllable');
    expect(syllablesAfter[1]).toHaveAttribute('data-active', 'true');
    expect(syllablesAfter[1]).toHaveAttribute('data-melisma', 'true');
    expect(current.getAttribute('data-progress')).toBe('0.5000');

    // Pause : la position reste affichée, la progression ne bouge pas toute seule.
    await act(async () => {
      await env.controller.pause();
    });
    await waitForStatus('paused');
    expect(screen.getByTestId('lyrics-current')).toHaveTextContent('Oh là');

    // Reprise puis recherche directe dans le silence entre les deux lignes.
    await act(async () => {
      await env.controller.resume();
    });
    await waitForStatus('playing');
    act(() => {
      env.controller.seek(4);
    });
    expect(screen.queryByTestId('lyrics-current')).not.toBeInTheDocument();
    const preview = screen.getByTestId('lyrics-next');
    expect(preview).toHaveAttribute('data-preview', 'true');
    expect(preview).toHaveTextContent('Fin');

    // Après la dernière ligne : plus rien d'actif ni de suivant.
    act(() => {
      env.controller.seek(7.5);
    });
    expect(screen.queryByTestId('lyrics-current')).not.toBeInTheDocument();
    expect(screen.queryByTestId('lyrics-next')).not.toBeInTheDocument();
    expect(screen.getByTestId('lyrics-empty')).toHaveTextContent('Fin des paroles');

    // Retour en arrière : resynchronisation immédiate.
    act(() => {
      env.controller.seek(0.6);
    });
    expect(screen.getByTestId('lyrics-current')).toHaveTextContent('Oh là');
  });

  it('reste synchronisé après transposition et boucle A-B', async () => {
    vi.useFakeTimers();
    const { env } = renderSession({ lyrics: UI_WORD_LYRICS });
    await settle();
    await waitForStatus('ready');
    await startAndPlayWithFakeTimers();

    await act(async () => {
      await env.controller.setTransposeSemitones(2);
    });
    act(() => {
      env.controller.seek(2.2);
    });
    let words = within(screen.getByTestId('lyrics-current')).getAllByTestId('lyrics-word');
    expect(words[1]).toHaveAttribute('data-active', 'true');

    // Boucle A-B : poser A et B puis se déplacer dans la boucle resynchronise.
    act(() => {
      env.controller.seek(1.2);
      env.controller.setLoopA();
      env.controller.seek(3.2);
      env.controller.setLoopB();
    });
    expect(env.transport.transposeCalls).toEqual([2]);
    act(() => {
      env.controller.seek(1.1);
    });
    words = within(screen.getByTestId('lyrics-current')).getAllByTestId('lyrics-word');
    expect(words[0]).toHaveAttribute('data-active', 'true');
    act(() => {
      env.controller.clearAbLoop();
    });
  });

  it('respecte le mouvement réduit : défilement sans animation et barre sans transition', async () => {
    const scrollSpy = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollSpy;
    try {
      updatePreferences({ reducedMotion: true });
      const { env } = renderSession({
        lyrics: [
          { start: 1, end: 2, text: 'Première' },
          { start: 4, end: 5, text: 'Deuxième' },
        ],
      });
      await waitForStatus('ready');
      act(() => {
        env.controller.seek(1.5);
      });
      expect(screen.getByTestId('lyrics-current')).toHaveTextContent('Première');
      expect(scrollSpy).toHaveBeenCalledWith(
        expect.objectContaining({ block: 'nearest', inline: 'nearest', behavior: 'auto' }),
      );
      expect(screen.getByTestId('session-screen')).toHaveAttribute('data-reduced-motion', 'true');
      act(() => {
        env.controller.seek(4.5);
      });
      expect(screen.getByTestId('lyrics-current')).toHaveTextContent('Deuxième');
      expect(scrollSpy).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'auto' }));
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it('affiche la ligne bornée puis l’aperçu de la suivante dans un silence', async () => {
    const bounded = [
      { start: 1, end: 2, text: 'Première' },
      { start: 4, end: 5, text: 'Deuxième' },
    ];
    const { env } = renderSession({ lyrics: bounded });
    await waitForStatus('ready');
    act(() => {
      env.controller.seek(1.5);
    });
    expect(screen.getByTestId('lyrics-current')).toHaveTextContent('Première');
    expect(screen.getByTestId('lyrics-current')).toHaveAttribute('aria-current', 'true');
    act(() => {
      env.controller.seek(3);
    });
    expect(screen.queryByTestId('lyrics-current')).not.toBeInTheDocument();
    expect(screen.getByTestId('lyrics-next')).toHaveTextContent('Deuxième');
    expect(screen.getByTestId('lyrics-next')).toHaveAttribute('data-preview', 'true');
    act(() => {
      env.controller.seek(5.5);
    });
    expect(screen.queryByTestId('lyrics-current')).not.toBeInTheDocument();
    expect(screen.queryByTestId('lyrics-next')).not.toBeInTheDocument();
  });
});
