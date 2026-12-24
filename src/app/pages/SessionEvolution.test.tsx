import { Profiler } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createUiSessionEnv,
  flushMicrotasks,
  silenceFrame,
  voiceFrame,
} from '../../test/sessionHarness';
import type { SessionController } from '../../session/controller';
import { updatePreferences } from '../../storage';
import { SessionPage } from './SessionPage';
import { ScorePanel } from '../session/ScorePanel';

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

function installMocks(): void {
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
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

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
    await flushMicrotasks();
  });
}

async function startAndPlay(): Promise<{
  env: ReturnType<typeof createUiSessionEnv>;
  view: ReturnType<typeof render>;
}> {
  const env = createUiSessionEnv();
  const view = render(
    <MemoryRouter>
      <SessionPage controllerFactory={() => env.controller} />
    </MemoryRouter>,
  );
  await settle();
  expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ready');
  fireEvent.click(screen.getByTestId('session-toggle'));
  await settle();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'playing');
  return { env, view };
}

async function emitVoice(
  env: ReturnType<typeof createUiSessionEnv>,
  position: number,
  midi: number,
): Promise<void> {
  env.transport.position = position;
  act(() => {
    env.pipeline.emitRaw(voiceFrame(midi, position));
  });
}

beforeEach(() => {
  window.localStorage.clear();
  installMocks();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Session — score et combo en direct (#59)', () => {
  it('met à jour score, combo, phrase et temps juste sans re-render React par frame', async () => {
    const env = createUiSessionEnv();
    const commits: string[] = [];
    render(
      <MemoryRouter>
        <Profiler id="score" onRender={(id) => commits.push(id)}>
          <ScorePanelProbe controller={env.controller} />
        </Profiler>
      </MemoryRouter>,
    );
    await settle();
    await env.controller.initialize();
    await env.controller.start();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(env.controller.getSnapshot().status).toBe('playing');
    const commitsBefore = commits.length;

    await emitVoice(env, 2.6, 60);
    await emitVoice(env, 2.8, 60);
    const panel = screen.getByTestId('score-panel');
    expect(panel).toHaveAttribute('data-reliable-voice', 'true');
    expect(panel).toHaveAttribute('data-score', '100');
    expect(screen.getByTestId('score-value')).toHaveTextContent('100 %');
    expect(screen.getByTestId('score-combo')).toHaveTextContent('Série 2');
    expect(screen.getByTestId('score-outcome')).toHaveTextContent('✓ Juste');
    expect(screen.getByTestId('score-phrase')).toHaveTextContent(/Phrase 1/);

    await emitVoice(env, 3.2, 63);
    expect(screen.getByTestId('score-combo')).toHaveTextContent('Série 0');
    expect(screen.getByTestId('score-outcome')).toHaveTextContent('✕ Faux');
    expect(screen.getByTestId('score-value')).toHaveTextContent('67 %');
    expect(commits.length).toBe(commitsBefore);
    await env.controller.dispose();
  });

  it('affiche un état neutre sans voix fiable et reflète la tolérance', async () => {
    const env = createUiSessionEnv();
    render(
      <MemoryRouter>
        <SessionPage controllerFactory={() => env.controller} />
      </MemoryRouter>,
    );
    await settle();
    fireEvent.click(screen.getByTestId('session-toggle'));
    await settle();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    env.transport.position = 2.6;
    act(() => {
      env.pipeline.emitRaw(silenceFrame(2.6));
    });
    expect(screen.getByTestId('score-panel')).toHaveAttribute('data-reliable-voice', 'false');
    expect(screen.getByTestId('score-panel')).toHaveAttribute('data-outcome', 'missed-voice');
    expect(screen.getByTestId('score-voice')).toHaveTextContent('Aucune voix fiable');
    expect(screen.getByTestId('score-combo')).toHaveTextContent('Série 0');

    env.transport.position = 2.7;
    act(() => {
      env.pipeline.emitRaw(voiceFrame(60.2, 2.7));
    });
    expect(screen.getByTestId('score-value')).toHaveTextContent('50 %');
    fireEvent.change(screen.getByTestId('justesse-tolerance'), { target: { value: '10' } });
    env.transport.position = 2.8;
    act(() => {
      env.pipeline.emitRaw(voiceFrame(60.2, 2.8));
    });
    expect(screen.getByTestId('score-outcome')).toHaveTextContent('✕ Faux');
    expect(screen.getByTestId('score-value')).toHaveTextContent('33 %');
    expect(screen.getByTestId('score-combo')).toHaveTextContent('Série 0');
    await env.controller.dispose();
  });
});

// Petit composant de test pour isoler le rendu du panneau de score.
function ScorePanelProbe({ controller }: { controller: SessionController }) {
  return <ScorePanel controller={controller} />;
}

describe('Session — résumé de fin de chanson (#60)', () => {
  it('affiche score, temps juste, meilleure série, passages difficiles et aperçu, puis Rejouer remet à zéro', async () => {
    const { env } = await startAndPlay();
    // Phrase 1 : notes justes ; phrase 2 : note fausse avec voix fiable.
    await emitVoice(env, 2.6, 60);
    await emitVoice(env, 2.8, 60);
    await emitVoice(env, 3.2, 60);
    await emitVoice(env, 3.8, 62);
    await emitVoice(env, 6.3, 65);
    await emitVoice(env, 6.4, 65);
    await emitVoice(env, 10.1, 64);
    await emitVoice(env, 10.2, 64);
    expect(screen.queryByTestId('song-summary')).not.toBeInTheDocument();

    act(() => {
      env.transport.emitEnded();
    });
    await settle();
    const summary = screen.getByTestId('song-summary');
    expect(summary).toHaveAttribute('data-has-voice', 'true');
    expect(screen.getByTestId('summary-score')).toHaveTextContent(/%/);
    expect(screen.getByTestId('summary-just-time')).toHaveTextContent(/%/);
    expect(screen.getByTestId('summary-best-combo')).toHaveTextContent(/[1-9]/);
    expect(screen.getAllByTestId('summary-hard-passage').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId('summary-hard-passages')).toHaveTextContent(/Phrase/);
    const preview = screen.getByTestId('summary-preview');
    expect(preview).toHaveAttribute('role', 'img');
    expect(preview).toHaveAttribute('aria-label', expect.stringContaining('note(s) cible'));
    expect(preview.querySelectorAll('[data-shape="target-note"]').length).toBeGreaterThan(0);
    expect(preview.querySelectorAll('[data-shape="voice-just"]').length).toBeGreaterThan(0);
    expect(preview.querySelectorAll('[data-shape="voice-wrong"]').length).toBeGreaterThan(0);
    expect(screen.getByTestId('summary-replay')).toBeInTheDocument();
    expect(screen.getByTestId('summary-home')).toHaveAttribute('href', '/');

    // Rejouer : relance depuis le début et efface le bilan.
    fireEvent.click(screen.getByTestId('summary-replay'));
    await settle();
    expect(screen.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'countdown',
    );
    expect(env.transport.seekCalls.at(-1)).toBe(0);
    expect(screen.queryByTestId('song-summary')).not.toBeInTheDocument();
    expect(env.controller.getSnapshot().summary).toBeNull();
    expect(env.controller.getSnapshot().score).toMatchObject({ combo: 0, targetFrames: 0 });
  });

  it('explique l’absence de voix fiable sans afficher de scores trompeurs', async () => {
    const { env } = await startAndPlay();
    env.transport.position = 2.6;
    act(() => {
      env.pipeline.emitRaw(silenceFrame(2.6));
    });
    act(() => {
      env.transport.emitEnded();
    });
    await settle();
    expect(screen.getByTestId('song-summary')).toHaveAttribute('data-has-voice', 'false');
    expect(screen.getByTestId('summary-no-voice')).toHaveTextContent(/Aucune voix fiable/);
    expect(screen.getByTestId('summary-score')).toHaveTextContent('—');
    expect(screen.getByTestId('summary-just-time')).toHaveTextContent('—');
    expect(screen.getByTestId('summary-best-combo')).toHaveTextContent('—');
    expect(screen.getByTestId('summary-preview-empty')).toBeInTheDocument();
    expect(
      screen.getByTestId('summary-preview').querySelectorAll('[data-shape="target-note"]').length,
    ).toBeGreaterThan(0);
    expect(screen.queryByTestId('summary-hard-passages')).not.toBeInTheDocument();
  });

  it('Retour à l’accueil depuis le résumé et le pied de page libère le micro et le transport', async () => {
    const first = await startAndPlay();
    act(() => {
      first.env.transport.emitEnded();
    });
    await settle();
    const stopBefore = first.env.microphone.stopCalls;
    fireEvent.click(screen.getByTestId('summary-home'));
    await settle();
    expect(first.env.microphone.stopCalls).toBeGreaterThan(stopBefore);
    expect(first.env.transport.disposeCalls).toBe(1);
    expect(first.env.controller.getLiveSnapshot().microphoneActive).toBe(false);
    first.view.unmount();

    const env2 = createUiSessionEnv();
    const second = render(
      <MemoryRouter>
        <SessionPage controllerFactory={() => env2.controller} />
      </MemoryRouter>,
    );
    await settle();
    fireEvent.click(screen.getByTestId('session-home'));
    await settle();
    expect(env2.transport.disposeCalls).toBe(1);
    second.unmount();
  });
});

describe('Session — affichage optionnel du score et du résumé (#59, #60)', () => {
  it('masque ScorePanel et SummaryPanel sans casser la session standard ni le calcul interne', async () => {
    act(() => {
      updatePreferences({ showScore: false });
    });
    const env = createUiSessionEnv();
    render(
      <MemoryRouter>
        <SessionPage controllerFactory={() => env.controller} />
      </MemoryRouter>,
    );
    await settle();
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-show-score', 'false');
    expect(screen.queryByTestId('score-panel')).not.toBeInTheDocument();

    // La session standard reste complète et utilisable.
    expect(screen.getByTestId('pitch-lane-canvas')).toBeInTheDocument();
    expect(screen.getByTestId('lyrics-next')).toHaveTextContent('Au clair de la lune');
    expect(screen.getByTestId('justesse-indicator')).toBeInTheDocument();
    expect(screen.getByTestId('session-progress')).toBeInTheDocument();
    expect(screen.getByTestId('session-toggle')).toHaveTextContent('Démarrer la session');
    expect(screen.getByTestId('session-home')).toHaveAttribute('href', '/');
    expect(screen.getByTestId('recording-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('session-toggle'));
    await settle();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'playing');

    await emitVoice(env, 2.6, 60);
    await emitVoice(env, 2.8, 60);
    const score = env.controller.getSnapshot().score;
    expect(score.score).toBe(100);
    expect(score.targetFrames).toBeGreaterThan(0);
    expect(score.combo).toBeGreaterThan(0);

    act(() => {
      env.transport.emitEnded();
    });
    await settle();
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ended');
    expect(screen.queryByTestId('song-summary')).not.toBeInTheDocument();
    expect(screen.getByTestId('session-toggle')).toHaveTextContent('Rejouer');
    expect(screen.getByTestId('session-home')).toHaveAttribute('href', '/');

    fireEvent.click(screen.getByTestId('session-toggle'));
    await settle();
    expect(screen.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'countdown',
    );
    expect(screen.queryByTestId('score-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('song-summary')).not.toBeInTheDocument();
    await env.controller.dispose();
  });

  it('réagit immédiatement au changement de préférence sans recharger la session', async () => {
    const { env } = await startAndPlay();
    expect(screen.getByTestId('score-panel')).toBeInTheDocument();
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-show-score', 'true');

    act(() => {
      updatePreferences({ showScore: false });
    });
    await settle();
    expect(screen.queryByTestId('score-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-show-score', 'false');
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'playing');

    act(() => {
      updatePreferences({ showScore: true });
    });
    await settle();
    expect(screen.getByTestId('score-panel')).toBeInTheDocument();
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-show-score', 'true');
    await env.controller.dispose();
  });
});

describe('Session — transposition de la musique et des notes (#61)', () => {
  it('décale notes et courbe F0 de +2 puis −3 sans modifier le chart ni la durée', async () => {
    const env = createUiSessionEnv({
      pitchCurve: [
        { t: 0.5, hz: 440 },
        { t: 1, hz: 261.63 },
      ],
    });
    render(
      <MemoryRouter>
        <SessionPage controllerFactory={() => env.controller} />
      </MemoryRouter>,
    );
    await settle();
    expect(env.controller.getSnapshot().status).toBe('ready');
    const select = screen.getByTestId('session-transpose');
    expect(select).toBeEnabled();

    fireEvent.change(select, { target: { value: '2' } });
    await settle();
    expect(env.transport.transposeCalls).toEqual([2]);
    let snapshot = env.controller.getSnapshot();
    expect(snapshot.transposeSemitones).toBe(2);
    expect(snapshot.transposeProcessingMs).toBe(12);
    expect(snapshot.transposeLatencyMs).toBe(0);
    expect(snapshot.notes[0]?.midi).toBe(62);
    expect(snapshot.pitchCurve[0]?.hz).toBeCloseTo(440 * 2 ** (2 / 12), 4);
    expect(snapshot.duration).toBe(45);
    expect(env.controller.getChartNotes()[0]?.midi).toBe(60);
    expect(env.controller.getChartPitchCurve()[0]?.hz).toBe(440);
    expect(env.controller.getDuration()).toBe(45);
    expect(screen.getByTestId('transpose-status')).toHaveTextContent(/tempo et durée inchangés/);
    expect(screen.getByTestId('transpose-status')).toHaveTextContent(
      /latence de lecture ajoutée 0 ms/,
    );
    expect(screen.getByTestId('session-transpose-setting')).toHaveAttribute(
      'data-transpose-semitones',
      '2',
    );
    expect(env.controller.getPitchRange().minMidi).toBeGreaterThanOrEqual(60);

    fireEvent.change(select, { target: { value: '-3' } });
    await settle();
    snapshot = env.controller.getSnapshot();
    expect(snapshot.transposeSemitones).toBe(-3);
    expect(snapshot.notes[0]?.midi).toBe(57);
    expect(snapshot.pitchCurve[0]?.hz).toBeCloseTo(440 * 2 ** (-3 / 12), 4);
    expect(env.controller.getChartNotes()[0]?.midi).toBe(60);

    // La cible effective transposée est utilisée par la justesse et le score.
    fireEvent.click(screen.getByTestId('session-toggle'));
    await settle();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    env.transport.position = 2.6;
    act(() => {
      env.pipeline.emitRaw(voiceFrame(57, 2.6));
    });
    expect(env.controller.getLiveSnapshot().justesse.targetMidi).toBe(57);
    expect(env.controller.getLiveSnapshot().justesse.state).toBe('juste');
    expect(screen.getByTestId('score-value')).toHaveTextContent('100 %');
  });

  it('désactive la transposition avec un message clair en cas d’échec, session jouable', async () => {
    const env = createUiSessionEnv();
    render(
      <MemoryRouter>
        <SessionPage controllerFactory={() => env.controller} />
      </MemoryRouter>,
    );
    await settle();
    env.transport.transposeFailure = new Error('mémoire insuffisante');
    fireEvent.change(screen.getByTestId('session-transpose'), { target: { value: '4' } });
    await settle();
    const snapshot = env.controller.getSnapshot();
    expect(snapshot.transposeSemitones).toBe(0);
    expect(snapshot.transposeSupported).toBe(false);
    expect(snapshot.transposeError).toMatch(/Transposition désactivée/);
    expect(snapshot.transposeError).toMatch(/reste jouable/);
    expect(screen.getByTestId('session-transpose')).toBeDisabled();
    expect(screen.getByTestId('transpose-fallback')).toHaveTextContent(/tonalité d’origine/);
    expect(screen.getByTestId('transpose-status')).toHaveTextContent(/désactivée/);
    expect(env.controller.getSnapshot().notes[0]?.midi).toBe(60);

    fireEvent.click(screen.getByTestId('session-toggle'));
    await settle();
    expect(screen.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'countdown',
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'playing');
  });

  it('signale une méthode de transposition absente dès le chargement', async () => {
    const env = createUiSessionEnv();
    env.transport.transposeSupported = false;
    render(
      <MemoryRouter>
        <SessionPage controllerFactory={() => env.controller} />
      </MemoryRouter>,
    );
    await settle();
    const snapshot = env.controller.getSnapshot();
    expect(snapshot.transposeSupported).toBe(false);
    expect(snapshot.transposeStatusMessage).toMatch(/pas prise en charge/);
    expect(screen.getByTestId('session-transpose')).toBeDisabled();
    expect(screen.getByTestId('transpose-status')).toHaveTextContent(/session reste jouable/);
    expect(env.controller.getSnapshot().status).toBe('ready');
  });
});

describe('Session — boucle A-B (#63)', () => {
  it('définit A puis B, boucle à B après compte à rebours avec fondu et reprend à A', async () => {
    const { env } = await startAndPlay();
    env.transport.position = 5;
    fireEvent.click(screen.getByTestId('loop-set-a'));
    expect(env.controller.getSnapshot().loopA).toBe(5);
    expect(env.controller.getSnapshot().loopActive).toBe(false);
    expect(screen.getByTestId('loop-a-value')).toHaveTextContent('0:05');

    env.transport.position = 8;
    fireEvent.click(screen.getByTestId('loop-set-b'));
    expect(env.controller.getSnapshot()).toMatchObject({
      loopA: 5,
      loopB: 8,
      loopActive: true,
      loopError: null,
    });
    expect(screen.getByTestId('loop-status')).toHaveTextContent('Boucle active');
    expect(screen.getByTestId('loop-b-value')).toHaveTextContent('0:08');
    expect(env.controller.getLaneData()).toMatchObject({ loopA: 5, loopB: 8, loopActive: true });

    // La lecture atteint B : le transport est mis en pause et un court compte à rebours démarre.
    env.transport.position = 8;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(env.controller.getSnapshot().loopCountdown).toBe(3);
    expect(screen.getByTestId('loop-countdown')).toHaveTextContent(/Retour au point A dans 3/);
    expect(env.transport.pauseCalls).toBe(1);
    expect(env.transport.state).toBe('paused');
    const pauseCount = env.transport.pauseCalls;

    // Pendant le compte à rebours, aucune nouvelle pause ni boucle multiple.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(env.controller.getSnapshot().loopCountdown).toBe(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(env.controller.getSnapshot().loopCountdown).toBe(1);
    expect(env.transport.pauseCalls).toBe(pauseCount);
    const seekBefore = env.transport.seekCalls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      await flushMicrotasks();
    });
    expect(env.controller.getSnapshot().loopCountdown).toBeNull();
    expect(env.transport.seekCalls.slice(seekBefore)).toEqual([5]);
    expect(env.transport.seekFadeCalls.at(-1)).toBeUndefined();
    expect(env.transport.playFadeCalls.at(-1)).toBe(12);
    expect(env.controller.getSnapshot().status).toBe('playing');
    expect(env.transport.position).toBe(5);
    await settle();
    expect(screen.queryByTestId('loop-countdown')).not.toBeInTheDocument();
    await env.controller.dispose();
  });

  it('refuse B avant A et A après B avec un message clair, puis efface', async () => {
    const { env } = await startAndPlay();
    env.transport.position = 7;
    fireEvent.click(screen.getByTestId('loop-set-b'));
    let snapshot = env.controller.getSnapshot();
    expect(snapshot.loopB).toBeNull();
    expect(snapshot.loopActive).toBe(false);
    expect(snapshot.loopError).toMatch(/d’abord le point A/);
    expect(screen.getByTestId('loop-error')).toHaveTextContent(/Définissez d’abord le point A/);

    env.transport.position = 10;
    fireEvent.click(screen.getByTestId('loop-set-a'));
    env.transport.position = 4;
    fireEvent.click(screen.getByTestId('loop-set-b'));
    snapshot = env.controller.getSnapshot();
    expect(snapshot.loopB).toBeNull();
    expect(snapshot.loopActive).toBe(false);
    expect(snapshot.loopError).toMatch(/doit être placé après le point A/);
    expect(snapshot.loopA).toBe(10);
    expect(screen.getByTestId('loop-error')).toHaveTextContent(/doit être placé après/);

    fireEvent.click(screen.getByTestId('loop-clear'));
    snapshot = env.controller.getSnapshot();
    expect(snapshot).toMatchObject({
      loopA: null,
      loopB: null,
      loopActive: false,
      loopError: null,
    });
    expect(screen.getByTestId('loop-clear')).toBeDisabled();
    expect(screen.getByTestId('loop-status')).toHaveTextContent('Boucle inactive');
    await env.controller.dispose();
  });

  it('gère pause, reprise, recherche et effacement pendant le compte à rebours', async () => {
    const { env } = await startAndPlay();
    env.transport.position = 4;
    fireEvent.click(screen.getByTestId('loop-set-a'));
    env.transport.position = 8;
    fireEvent.click(screen.getByTestId('loop-set-b'));

    const triggerCountdown = async () => {
      env.transport.position = 8;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(env.controller.getSnapshot().loopCountdown).toBe(3);
    };

    // Pause pendant le compte à rebours : reste en pause, points conservés.
    await triggerCountdown();
    await env.controller.pause();
    await settle();
    expect(env.controller.getSnapshot()).toMatchObject({
      status: 'paused',
      loopA: 4,
      loopB: 8,
      loopCountdown: null,
      loopActive: true,
    });
    // Reprise : la lecture reprend, puis la boucle se déclenche à nouveau à B.
    await env.controller.resume();
    await settle();
    expect(env.controller.getSnapshot().status).toBe('playing');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(env.controller.getSnapshot().loopCountdown).toBe(3);

    // Recherche pendant le compte à rebours : annule le retour et relance à la cible.
    await env.controller.seek(2);
    await settle();
    expect(env.controller.getSnapshot()).toMatchObject({
      status: 'playing',
      loopCountdown: null,
      loopA: 4,
      loopB: 8,
      loopActive: true,
    });
    expect(env.transport.seekCalls.at(-1)).toBe(2);
    expect(env.transport.state).toBe('playing');
    expect(env.transport.position).toBe(2);
    expect(env.transport.playFadeCalls.at(-1)).toBe(12);

    // Effacement pendant un compte à rebours : lecture normale depuis la position courante.
    await triggerCountdown();
    const playsBefore = env.transport.playCalls.length;
    fireEvent.click(screen.getByTestId('loop-clear'));
    await settle();
    expect(env.controller.getSnapshot()).toMatchObject({
      loopA: null,
      loopB: null,
      loopActive: false,
      loopCountdown: null,
      status: 'playing',
    });
    expect(env.transport.playCalls.length).toBe(playsBefore + 1);
    expect(env.transport.state).toBe('playing');
    expect(env.transport.position).toBe(8);
    expect(env.transport.playFadeCalls.at(-1)).toBe(12);
    await env.controller.dispose();
  });

  it('pilote A, B et X au clavier hors champs de saisie', async () => {
    const { env } = await startAndPlay();
    env.transport.position = 3;
    const tolerance = screen.getByTestId('justesse-tolerance');
    fireEvent.keyDown(tolerance, { key: 'a' });
    expect(env.controller.getSnapshot().loopA).toBeNull();

    fireEvent.keyDown(window, { key: 'B' });
    expect(env.controller.getSnapshot().loopError).toMatch(/d’abord le point A/);
    fireEvent.keyDown(window, { key: 'a' });
    expect(env.controller.getSnapshot().loopA).toBe(3);
    env.transport.position = 6;
    fireEvent.keyDown(window, { key: 'b' });
    expect(env.controller.getSnapshot()).toMatchObject({ loopA: 3, loopB: 6, loopError: null });
    expect(env.controller.getSnapshot().loopActive).toBe(true);
    fireEvent.keyDown(window, { key: 'x' });
    expect(env.controller.getSnapshot()).toMatchObject({
      loopA: null,
      loopB: null,
      loopActive: false,
    });
    await env.controller.dispose();
  });

  it('conserve A/B pendant la session puis les oublie au changement de chanson', async () => {
    const { env } = await startAndPlay();
    env.transport.position = 2;
    fireEvent.click(screen.getByTestId('loop-set-a'));
    env.transport.position = 6;
    fireEvent.click(screen.getByTestId('loop-set-b'));
    await env.controller.pause();
    await settle();
    expect(env.controller.getSnapshot()).toMatchObject({ loopA: 2, loopB: 6 });
    await env.controller.seek(3);
    expect(env.controller.getSnapshot()).toMatchObject({ loopA: 2, loopB: 6 });
    expect(env.controller.getSnapshot().loopActive).toBe(true);

    // Changement de chanson (réinitialisation du chargement) : points oubliés.
    await env.controller.initialize();
    await settle();
    expect(env.controller.getSnapshot()).toMatchObject({
      loopA: null,
      loopB: null,
      loopActive: false,
      loopError: null,
      loopCountdown: null,
    });
    await env.controller.dispose();
  });
});

function installFakeMediaRecorder(produceChunks = true) {
  const instances: FakeMediaRecorderInstance[] = [];
  class FakeMediaRecorderImpl {
    static isTypeSupported = (type: string) => type.startsWith('audio/webm');
    state = 'inactive';
    mimeType = 'audio/webm;codecs=opus';
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: ((event: { error?: unknown }) => void) | null = null;
    produceChunks = produceChunks;
    start = vi.fn(() => {
      this.state = 'recording';
    });
    stop = vi.fn(() => {
      this.state = 'inactive';
      if (this.produceChunks) {
        this.ondataavailable?.({
          data: new Blob(['voix enregistrée localement'], { type: this.mimeType }),
        });
      }
      this.onstop?.();
    });
    constructor(stream: MediaStream, options?: MediaRecorderOptions) {
      instances.push(this as unknown as FakeMediaRecorderInstance);
      void stream;
      void options;
    }
  }
  vi.stubGlobal('MediaRecorder', FakeMediaRecorderImpl);
  const createObjectURL = vi.fn(() => 'blob:local-recording-1');
  const revokeObjectURL = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: revokeObjectURL,
  });
  return { instances, createObjectURL, revokeObjectURL };
}

interface FakeMediaRecorderInstance {
  state: string;
  produceChunks: boolean;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

describe('Session — enregistrement local de la performance (#64)', () => {
  it('démarre/arrête explicitement, écoute, télécharge et efface après confirmation sans réseau', async () => {
    const recorder = installFakeMediaRecorder();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { env } = await startAndPlay();
    expect(screen.getByTestId('recording-privacy')).toHaveTextContent(
      /reste uniquement sur cet appareil/,
    );
    expect(screen.getByTestId('recording-privacy')).toHaveTextContent(
      /jamais envoyé sur le réseau/,
    );
    expect(screen.getByTestId('recording-panel')).toHaveAttribute(
      'data-recording-supported',
      'true',
    );

    fireEvent.click(screen.getByTestId('recording-toggle'));
    await settle();
    expect(env.controller.getSnapshot().recordingStatus).toBe('recording');
    expect(recorder.instances).toHaveLength(1);
    expect(recorder.instances[0]?.start).toHaveBeenCalledWith(250);
    const indicator = screen.getByTestId('recording-indicator');
    expect(indicator).toHaveTextContent(/Enregistrement en cours/);
    expect(indicator).toHaveTextContent(/REC/);
    expect(screen.getByTestId('recording-status-pill')).toHaveTextContent(
      /Enregistrement en cours/,
    );
    expect(screen.getByTestId('recording-toggle')).toHaveTextContent(/Arrêter l’enregistrement/);

    fireEvent.click(screen.getByTestId('recording-toggle'));
    await settle();
    expect(env.controller.getSnapshot().recordingStatus).toBe('ready');
    expect(screen.queryByTestId('recording-indicator')).not.toBeInTheDocument();
    const result = screen.getByTestId('recording-result');
    expect(result).toHaveTextContent(/performance-karascope-.*\.webm/);
    expect(result).toHaveTextContent(/audio\/webm/);
    const audio = screen.getByTestId('recording-audio') as HTMLAudioElement;
    expect(audio).toHaveAttribute('src', 'blob:local-recording-1');
    expect(audio).toHaveAttribute('controls');
    const download = screen.getByTestId('recording-download');
    expect(download).toHaveAttribute('href', 'blob:local-recording-1');
    expect(download).toHaveAttribute('download', expect.stringMatching(/\.webm$/));
    expect(fetchSpy).not.toHaveBeenCalled();

    // Effacer demande confirmation ; Annuler conserve l'enregistrement.
    fireEvent.click(screen.getByTestId('recording-clear'));
    expect(screen.getByRole('dialog')).toHaveTextContent(/Effacer l’enregistrement local/);
    fireEvent.click(screen.getByTestId('recording-clear-cancel'));
    expect(screen.getByTestId('recording-result')).toBeInTheDocument();
    expect(recorder.revokeObjectURL).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('recording-clear'));
    fireEvent.click(screen.getByTestId('recording-clear-confirm'));
    await settle();
    expect(screen.queryByTestId('recording-result')).not.toBeInTheDocument();
    expect(env.controller.getSnapshot().recordingResult).toBeNull();
    expect(env.controller.getSnapshot().recordingStatus).toBe('idle');
    expect(recorder.revokeObjectURL).toHaveBeenCalledWith('blob:local-recording-1');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await env.controller.dispose();
  });

  it('arrête automatiquement l’enregistrement à la pause et à la fin de la chanson', async () => {
    const recorder = installFakeMediaRecorder();
    const { env } = await startAndPlay();
    fireEvent.click(screen.getByTestId('recording-toggle'));
    await settle();
    expect(env.controller.getSnapshot().recordingStatus).toBe('recording');

    // L'arrêt du transport (pause) finalise sans fichier vide.
    fireEvent.click(screen.getByTestId('session-toggle'));
    await settle();
    expect(env.controller.getSnapshot().status).toBe('paused');
    expect(env.controller.getSnapshot().recordingStatus).toBe('ready');
    expect(screen.getByTestId('recording-result')).toBeInTheDocument();
    expect(screen.getByTestId('recording-audio')).toBeInTheDocument();
    const firstUrl = screen.getByTestId('recording-download').getAttribute('href');

    // Effacer puis relancer et finir la chanson : arrêt automatique + résultat conservé.
    fireEvent.click(screen.getByTestId('recording-clear'));
    fireEvent.click(screen.getByTestId('recording-clear-confirm'));
    await settle();
    expect(recorder.revokeObjectURL).toHaveBeenCalledWith(firstUrl);
    fireEvent.click(screen.getByTestId('session-toggle'));
    await settle();
    expect(env.controller.getSnapshot().status).toBe('playing');
    fireEvent.click(screen.getByTestId('recording-toggle'));
    await settle();
    expect(env.controller.getSnapshot().recordingStatus).toBe('recording');

    act(() => {
      env.transport.emitEnded();
    });
    await settle();
    expect(env.controller.getSnapshot().status).toBe('ended');
    expect(env.controller.getSnapshot().recordingStatus).toBe('ready');
    expect(screen.getByTestId('recording-result')).toBeInTheDocument();

    // Rejouer nettoie le résultat local et révoque son URL.
    const summaryReplay = screen.getByTestId('summary-replay');
    fireEvent.click(summaryReplay);
    await settle();
    expect(env.controller.getSnapshot().recordingResult).toBeNull();
    expect(env.controller.getSnapshot().recordingStatus).toBe('idle');
    expect(recorder.revokeObjectURL).toHaveBeenCalled();
    await env.controller.dispose();
  });

  it('ne crée pas de fichier vide si l’arrêt ne capture aucune donnée', async () => {
    installFakeMediaRecorder(false);
    const { env } = await startAndPlay();
    fireEvent.click(screen.getByTestId('recording-toggle'));
    await settle();
    act(() => {
      env.transport.emitEnded();
    });
    await settle();
    expect(env.controller.getSnapshot().recordingStatus).toBe('idle');
    expect(env.controller.getSnapshot().recordingResult).toBeNull();
    expect(env.controller.getSnapshot().recordingError).toMatch(/vide/);
    expect(screen.getByTestId('recording-error')).toHaveTextContent(/aucun fichier n’a été créé/i);
    expect(screen.queryByTestId('recording-result')).not.toBeInTheDocument();
    await env.controller.dispose();
  });

  it('affiche un repli clair sans MediaRecorder et exige la lecture pour démarrer', async () => {
    vi.stubGlobal('MediaRecorder', undefined);
    const env = createUiSessionEnv();
    const firstView = render(
      <MemoryRouter>
        <SessionPage controllerFactory={() => env.controller} />
      </MemoryRouter>,
    );
    await settle();
    expect(env.controller.getSnapshot().recordingSupported).toBe(false);
    expect(screen.getByTestId('recording-unsupported')).toHaveTextContent(/MediaRecorder/);
    expect(screen.getByTestId('recording-toggle')).toBeDisabled();
    await env.controller.startRecording();
    expect(env.controller.getSnapshot().recordingError).toMatch(/pas pris en charge/);
    expect(env.controller.getSnapshot().status).toBe('ready');

    await env.controller.dispose();
    firstView.unmount();

    // Avec support mais hors lecture : message demande de lancer la lecture.
    installFakeMediaRecorder();
    const env2 = createUiSessionEnv();
    render(
      <MemoryRouter>
        <SessionPage controllerFactory={() => env2.controller} />
      </MemoryRouter>,
    );
    await settle();
    expect(screen.getByTestId('recording-blocked-reason')).toHaveTextContent(
      /Lancez la lecture pour pouvoir enregistrer/,
    );
    await env2.controller.startRecording();
    expect(env2.controller.getSnapshot().recordingStatus).toBe('idle');
    expect(env2.controller.getSnapshot().recordingError).toMatch(/Lancez la lecture/);
    await env2.controller.dispose();
  });
});
