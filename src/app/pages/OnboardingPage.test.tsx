import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadLatencyOffsetMs,
  type InteractiveCalibrationClock,
  type TunerController,
  type TunerSnapshot,
} from '../../audio';
import { completeOnboarding, isOnboardingDone, loadOnboardingState } from '../../storage';
import { OnboardingPage, type OnboardingPageProps } from './OnboardingPage';

class FakeEngine implements TunerController {
  private snapshot: TunerSnapshot = {
    status: 'idle',
    error: null,
    permission: 'unknown',
    devices: [],
    selectedDeviceId: null,
    level: 0,
    clarity: 0,
    pitch: null,
    history: [],
    sensitivity: 0.5,
  };
  private listeners = new Set<(snapshot: TunerSnapshot) => void>();
  initialize = vi.fn(async () => undefined);
  start = vi.fn(async () => {
    this.snapshot = { ...this.snapshot, status: 'listening', permission: 'granted', level: 0.42 };
    this.emit();
  });
  stop = vi.fn(async () => {
    this.snapshot = { ...this.snapshot, status: 'idle', level: 0 };
    this.emit();
  });
  selectDevice = vi.fn(async () => undefined);
  dispose = vi.fn(async () => undefined);

  getSnapshot(): TunerSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: TunerSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener(this.getSnapshot());
  }

  deny(): void {
    this.snapshot = {
      ...this.snapshot,
      status: 'error',
      permission: 'denied',
      error: { code: 'PERMISSION_DENIED', message: 'Accès au micro refusé pour le test.' },
    };
    this.emit();
  }
}

function renderOnboarding(
  props: OnboardingPageProps = {},
  options: { initialEntry?: string | { pathname: string; state: unknown } } = {},
) {
  return render(
    <MemoryRouter initialEntries={[options.initialEntry ?? '/bienvenue']}>
      <Routes>
        <Route path="/bienvenue" element={<OnboardingPage {...props} />} />
        <Route path="/" element={<h1>Accueil de test</h1>} />
        <Route path="/reglages" element={<h1>Réglages de test</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('OnboardingPage — trois étapes non bloquantes (#41)', () => {
  it('affiche l’étape 1 sur 3 avec l’explication casque puis progresse au clavier', async () => {
    const user = userEvent.setup();
    renderOnboarding();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Bienvenue dans Karascope' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('Étape 1 sur 3');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
    const step1 = screen.getByRole('heading', { level: 2, name: /casque est recommandé/ });
    expect(step1).toBeInTheDocument();
    expect(screen.getByText(/provoquer un écho désagréable ou un larsen/)).toBeInTheDocument();
    expect(screen.getByText(/Aucun matériel n’est imposé/)).toBeInTheDocument();

    const next = screen.getByTestId('onboarding-next');
    next.focus();
    expect(next).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('Étape 2 sur 3');
    expect(
      screen.getByRole('heading', { level: 2, name: /autoriser et tester le micro/ }),
    ).toHaveFocus();
    expect(screen.getByTestId('onboarding-mic-start')).toBeEnabled();

    await user.click(screen.getByTestId('onboarding-next'));
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('Étape 3 sur 3');
    expect(
      screen.getByRole('heading', { level: 2, name: /calibrer la latence/ }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Décalage de latence manuel (ms)')).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-next')).toHaveTextContent('Terminer');
    await user.click(screen.getByTestId('onboarding-previous'));
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('Étape 2 sur 3');
  });

  it('termine le parcours à l’étape 3 et mémorise l’état dans localStorage', async () => {
    const user = userEvent.setup();
    renderOnboarding();
    await user.click(screen.getByTestId('onboarding-next'));
    await user.click(screen.getByTestId('onboarding-next'));
    await user.click(screen.getByTestId('onboarding-next'));
    expect(screen.getByRole('heading', { level: 1, name: 'Accueil de test' })).toBeInTheDocument();
    expect(isOnboardingDone()).toBe(true);
    expect(loadOnboardingState()).toMatchObject({ onboardingDone: true, micDenied: false });
  });

  it('permet de passer tout le parcours sans bloquer l’accès à l’accueil', async () => {
    const user = userEvent.setup();
    renderOnboarding();
    await user.click(screen.getByTestId('onboarding-skip'));
    expect(screen.getByRole('heading', { level: 1, name: 'Accueil de test' })).toBeInTheDocument();
    expect(isOnboardingDone()).toBe(true);
  });

  it('rouvre le parcours en mode « Revoir l’installation » et revient aux Réglages', async () => {
    const user = userEvent.setup();
    completeOnboarding();
    renderOnboarding(
      {},
      { initialEntry: { pathname: '/bienvenue', state: { returnTo: '/reglages' } } },
    );
    expect(
      screen.getByRole('heading', { level: 1, name: 'Revoir l’installation' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Retour/ })).toHaveAttribute('href', '/reglages');
    await user.click(screen.getByTestId('onboarding-skip'));
    expect(screen.getByRole('heading', { level: 1, name: 'Réglages de test' })).toBeInTheDocument();
  });
});

describe('OnboardingPage — étape micro (#41)', () => {
  it('autorise le micro uniquement sur clic et affiche le niveau en direct', async () => {
    const user = userEvent.setup();
    const engine = new FakeEngine();
    renderOnboarding({ engineFactory: () => engine });
    await user.click(screen.getByTestId('onboarding-next'));
    expect(engine.start).not.toHaveBeenCalled();
    expect(engine.initialize).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId('onboarding-mic-start'));
    expect(engine.start).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('onboarding-mic-status')).toHaveTextContent('Micro à l’écoute');
    expect(screen.getByTestId('onboarding-mic-level')).toHaveAttribute('aria-valuenow', '42');
    expect(screen.getByTestId('onboarding-mic-level-value')).toHaveTextContent('42 %');

    await user.click(screen.getByTestId('onboarding-mic-stop'));
    expect(engine.stop).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('onboarding-mic-status')).toHaveTextContent('Micro arrêté');
  });

  it('mémorise un refus du micro et ne redemande pas automatiquement au lancement suivant', async () => {
    const user = userEvent.setup();
    const engine = new FakeEngine();
    const first = renderOnboarding({ engineFactory: () => engine });
    await user.click(screen.getByTestId('onboarding-next'));
    await user.click(screen.getByTestId('onboarding-mic-start'));
    engine.deny();
    await waitFor(() =>
      expect(screen.getByTestId('onboarding-mic-error')).toHaveTextContent(
        'Accès au micro refusé pour le test.',
      ),
    );
    expect(loadOnboardingState().micDenied).toBe(true);
    expect(screen.getByTestId('onboarding-mic-denied')).toBeInTheDocument();
    expect(screen.getByText(/ne redemandera pas automatiquement/)).toBeInTheDocument();
    first.unmount();

    const secondEngine = new FakeEngine();
    renderOnboarding({ engineFactory: () => secondEngine });
    await user.click(screen.getByTestId('onboarding-next'));
    expect(secondEngine.start).not.toHaveBeenCalled();
    expect(screen.getByTestId('onboarding-mic-denied')).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-mic-start')).toBeEnabled();
    await user.click(screen.getByTestId('onboarding-next'));
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('Étape 3 sur 3');
  });
});

describe('OnboardingPage — calibration et réglage manuel de latence (#41)', () => {
  function createFakeClock() {
    const close = vi.fn();
    const clock: InteractiveCalibrationClock & { currentTime: number } = {
      currentTime: 0,
      latencySeconds: 0,
      scheduleTone: vi.fn(),
      close,
    };
    return { clock, close };
  }

  it('lance la calibration, accepte la barre d’espace et enregistre le décalage estimé', async () => {
    const user = userEvent.setup();
    const { clock } = createFakeClock();
    renderOnboarding({ calibrationClockFactory: () => clock });
    await user.click(screen.getByTestId('onboarding-next'));
    await user.click(screen.getByTestId('onboarding-next'));

    const start = screen.getByTestId('onboarding-calibration-start');
    start.focus();
    await user.click(start);
    expect(screen.getByTestId('onboarding-calibration-progress')).toHaveTextContent(
      'Appuis enregistrés : 0 sur 4',
    );
    // Bips planifiés : 0,15 s de délai initial + 0,4 s d'approche, puis toutes les 0,9 s.
    const clicks = [0.55, 1.45, 2.35, 3.25];
    for (let index = 0; index < 3; index += 1) {
      clock.currentTime = (clicks[index] ?? 0) + 0.1;
      fireEvent.keyDown(document, { key: ' ', code: 'Space' });
      expect(screen.getByTestId('onboarding-calibration-progress')).toHaveTextContent(
        `Appuis enregistrés : ${index + 1} sur 4`,
      );
    }
    clock.currentTime = (clicks[3] ?? 0) + 0.1;
    await user.click(screen.getByTestId('onboarding-calibration-tap'));
    await waitFor(() =>
      expect(screen.getByTestId('onboarding-calibration-result')).toHaveTextContent(
        /Valeur enregistrée sur cet appareil : 100 ms/,
      ),
    );
    expect(loadLatencyOffsetMs()).toBe(100);
    expect(screen.getByLabelText('Décalage de latence manuel (ms)')).toHaveValue(100);
  });

  it('explique le repli manuel si l’audio est indisponible et enregistre une valeur saisie', async () => {
    const user = userEvent.setup();
    renderOnboarding({
      calibrationClockFactory: () => {
        throw new Error('Sortie audio indisponible pour le test.');
      },
    });
    await user.click(screen.getByTestId('onboarding-next'));
    await user.click(screen.getByTestId('onboarding-next'));
    await user.click(screen.getByTestId('onboarding-calibration-start'));
    expect(screen.getByTestId('onboarding-calibration-error')).toHaveTextContent(
      'Sortie audio indisponible pour le test.',
    );
    expect(screen.getByText(/Un offset positif .* avance la voix/)).toBeInTheDocument();

    const field = screen.getByLabelText('Décalage de latence manuel (ms)');
    await user.clear(field);
    await user.type(field, '150');
    await user.click(screen.getByTestId('onboarding-manual-save'));
    expect(loadLatencyOffsetMs()).toBe(150);
    expect(screen.getByTestId('onboarding-manual-status')).toHaveTextContent(
      'Décalage manuel enregistré sur cet appareil : 150 ms.',
    );

    await user.clear(field);
    await user.type(field, '500');
    await user.click(screen.getByTestId('onboarding-manual-save'));
    expect(loadLatencyOffsetMs()).toBe(300);
    expect(field).toHaveValue(300);
  });

  it('affiche un message français et permet de relancer après une calibration insuffisante', async () => {
    const user = userEvent.setup();
    const { clock } = createFakeClock();
    renderOnboarding({ calibrationClockFactory: () => clock });
    await user.click(screen.getByTestId('onboarding-next'));
    await user.click(screen.getByTestId('onboarding-next'));
    await user.click(screen.getByTestId('onboarding-calibration-start'));
    for (let index = 0; index < 4; index += 1) {
      await user.click(screen.getByTestId('onboarding-calibration-tap'));
    }
    expect(screen.getByTestId('onboarding-calibration-result')).toHaveTextContent(
      /assez de mesures fiables/,
    );
    expect(loadLatencyOffsetMs()).toBe(0);
    const retry = screen.getByTestId('onboarding-calibration-start');
    expect(retry).toHaveTextContent('Relancer la calibration');
    await user.click(retry);
    expect(screen.getByTestId('onboarding-calibration-progress')).toHaveTextContent(
      'Appuis enregistrés : 0 sur 4',
    );
  });
});
