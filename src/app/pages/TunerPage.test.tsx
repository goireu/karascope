import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { RobustPitchOutput } from '../../audio/robustPitch';
import type { TunerController, TunerSnapshot } from '../../audio/tunerEngine';
import { TunerPage } from './TunerPage';

const VOICE_PITCH: RobustPitchOutput = {
  state: 'voice',
  midi: 69,
  midiFloat: 69.12,
  hz: 442.9,
  note: 'La',
  octave: 4,
  label: 'La4',
  cents: 12,
  clarte: 0.87,
  rms: 0.25,
  held: false,
  timestamp: 1,
  noiseFloor: 0.002,
  effectiveMinRms: 0.0048,
};

const SILENCE_PITCH: RobustPitchOutput = {
  state: 'silence',
  midi: null,
  midiFloat: null,
  hz: null,
  note: null,
  octave: null,
  label: null,
  cents: null,
  clarte: 0.12,
  rms: 0,
  held: false,
  timestamp: 2,
  noiseFloor: 0.002,
  effectiveMinRms: 0.0048,
};

function makeSnapshot(overrides: Partial<TunerSnapshot> = {}): TunerSnapshot {
  return {
    status: 'idle',
    error: null,
    permission: 'prompt',
    devices: [
      { deviceId: 'default', label: 'Micro par défaut', isDefault: true },
      { deviceId: 'mic-usb', label: 'Micro USB', isDefault: false },
    ],
    selectedDeviceId: null,
    level: 0,
    clarity: 0,
    pitch: null,
    history: [],
    sensitivity: 0.5,
    ...overrides,
  };
}

class FakeTunerController implements TunerController {
  snapshot = makeSnapshot();
  listeners = new Set<(snapshot: TunerSnapshot) => void>();
  initialize = vi.fn(async () => undefined);
  start = vi.fn(async () => {
    this.emit({ status: 'starting', error: null });
    this.emit({ status: 'listening', error: null });
  });
  stop = vi.fn(async () => {
    this.snapshot = makeSnapshot({ status: 'idle' });
  });
  dispose = vi.fn(async () => undefined);
  selectDevice = vi.fn(async (deviceId: string | null) => {
    this.emit({ selectedDeviceId: deviceId });
  });

  getSnapshot(): TunerSnapshot {
    return {
      ...this.snapshot,
      devices: [...this.snapshot.devices],
      history: [...this.snapshot.history],
    };
  }

  subscribe(listener: (snapshot: TunerSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(patch: Partial<TunerSnapshot>): void {
    act(() => {
      this.snapshot = { ...this.snapshot, ...patch };
      for (const listener of [...this.listeners]) listener(this.getSnapshot());
    });
  }
}

function renderTuner(controller: FakeTunerController) {
  return render(
    <MemoryRouter>
      <TunerPage engineFactory={() => controller} />
    </MemoryRouter>,
  );
}

describe('TunerPage — affichage initial et accessibilité', () => {
  it('affiche la page sans démarrer le micro et présente un historique vide de 5 s', () => {
    const controller = new FakeTunerController();
    renderTuner(controller);
    expect(screen.getByRole('heading', { level: 1, name: 'Tuner' })).toBeInTheDocument();
    expect(controller.initialize).toHaveBeenCalledTimes(1);
    expect(controller.start).not.toHaveBeenCalled();
    expect(screen.getByTestId('tuner-status')).toHaveTextContent('Micro arrêté');
    expect(screen.getByTestId('tuner-idle')).toHaveTextContent('Prêt à tester');
    expect(screen.getByTestId('tuner-start')).toBeEnabled();
    expect(screen.getByTestId('tuner-stop')).toBeDisabled();
    const history = screen.getByTestId('tuner-history');
    expect(history).toHaveAttribute('data-window-seconds', '5');
    expect(history).toHaveAttribute('data-points', '0');
    expect(history).toHaveAttribute('data-voice-points', '0');
    expect(screen.getByTestId('tuner-history-empty')).toBeInTheDocument();
    expect(screen.getByLabelText('Historique de hauteur des cinq dernières secondes')).toBe(
      history,
    );
    const deviceSelect = screen.getByTestId('tuner-device');
    expect(within(deviceSelect).getByRole('option', { name: 'Micro par défaut du système' }));
    expect(within(deviceSelect).getByRole('option', { name: /Micro USB/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Retour aux réglages' })).toHaveAttribute(
      'href',
      '/reglages',
    );
  });

  it('est utilisable au clavier : tabulation jusqu’au démarrage puis Entrée', async () => {
    const user = userEvent.setup();
    const controller = new FakeTunerController();
    renderTuner(controller);
    await user.tab();
    expect(screen.getByTestId('tuner-device')).toHaveFocus();
    await user.tab();
    expect(screen.getByTestId('tuner-start')).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(controller.start).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('tuner-stop')).toBeEnabled();
    screen.getByTestId('tuner-stop').focus();
    await user.keyboard('{Enter}');
    expect(controller.stop).toHaveBeenCalledTimes(1);
  });

  it('désactive les contrôles pendant un démarrage ou un arrêt', () => {
    const controller = new FakeTunerController();
    renderTuner(controller);
    controller.emit({ status: 'starting' });
    expect(screen.getByTestId('tuner-device')).toBeDisabled();
    expect(screen.getByTestId('tuner-start')).toBeDisabled();
    expect(screen.getByTestId('tuner-stop')).toBeDisabled();
    expect(screen.getByTestId('tuner-status')).toHaveTextContent('Démarrage…');

    controller.emit({ status: 'stopping' });
    expect(screen.getByTestId('tuner-status')).toHaveTextContent('Arrêt…');
    expect(screen.getByTestId('tuner-start')).toBeDisabled();
    expect(screen.getByTestId('tuner-stop')).toBeDisabled();
  });
});

describe('TunerPage — voix, silence et niveau', () => {
  it('affiche note, octave, cents, clarté et niveau animé pendant un chant tenu', async () => {
    const user = userEvent.setup();
    const controller = new FakeTunerController();
    renderTuner(controller);
    await user.click(screen.getByTestId('tuner-start'));
    expect(controller.start).toHaveBeenCalledTimes(1);

    controller.emit({
      status: 'listening',
      level: 0.5,
      clarity: 0.87,
      selectedDeviceId: 'default',
      pitch: VOICE_PITCH,
      history: [
        { timeMs: 4440, midi: 69, cents: 12, clarity: 0.87, state: 'voice', held: false },
        { timeMs: 4460, midi: 69, cents: 10, clarity: 0.9, state: 'voice', held: false },
        { timeMs: 4480, midi: 69, cents: 8, clarity: 0.92, state: 'voice', held: false },
      ],
    });

    expect(screen.getByTestId('tuner-status')).toHaveTextContent('Micro à l’écoute');
    expect(screen.getByTestId('tuner-start')).toBeDisabled();
    expect(screen.getByTestId('tuner-stop')).toBeEnabled();
    const note = screen.getByTestId('tuner-note');
    expect(note).toHaveTextContent('La4');
    expect(note).toHaveAttribute('data-pitch-midi', '69');
    expect(note).toHaveAttribute('data-note', 'La');
    expect(note).toHaveAttribute('data-octave', '4');
    const cents = screen.getByTestId('tuner-cents');
    expect(cents).toHaveTextContent('+12 cents');
    expect(cents).toHaveAttribute('data-cents', '12.00');
    expect(screen.getByTestId('tuner-octave')).toHaveTextContent('Octave 4');
    expect(screen.getByTestId('tuner-clarity')).toHaveTextContent('87 %');
    expect(screen.getByTestId('tuner-clarity')).toHaveAttribute('data-clarity', '0.870');
    expect(screen.getByTestId('tuner-hz')).toHaveTextContent('443 Hz');

    const meter = screen.getByTestId('tuner-level');
    expect(meter).toHaveAttribute('role', 'meter');
    expect(meter).toHaveAttribute('aria-valuenow', '50');
    const fill = meter.querySelector('.tuner-level__fill');
    expect(fill).toHaveStyle({ width: '50%' });

    const history = screen.getByTestId('tuner-history');
    expect(history).toHaveAttribute('data-window-seconds', '5');
    expect(history).toHaveAttribute('data-points', '3');
    expect(history).toHaveAttribute('data-voice-points', '3');
    expect(screen.getAllByTestId('tuner-history-line').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('tuner-history-empty')).not.toBeInTheDocument();
  });

  it('affiche un état silence dédié et un maintien de note visible', async () => {
    const controller = new FakeTunerController();
    renderTuner(controller);
    controller.emit({ status: 'listening', pitch: SILENCE_PITCH, level: 0, clarity: 0.12 });
    const silence = screen.getByTestId('tuner-silence');
    expect(silence).toHaveTextContent('Silence');
    expect(silence).toHaveTextContent('Aucune voix stable');
    expect(screen.queryByTestId('tuner-note')).not.toBeInTheDocument();
    expect(screen.getByTestId('tuner-clarity')).toHaveTextContent('12 %');

    controller.emit({ pitch: { ...VOICE_PITCH, held: true, cents: -7 } });
    expect(screen.getByTestId('tuner-held')).toHaveTextContent('Note maintenue');
    expect(screen.getByTestId('tuner-cents')).toHaveTextContent('-7 cents');
    expect(screen.queryByTestId('tuner-silence')).not.toBeInTheDocument();
  });

  it('vide l’historique et revient à l’état arrêté après stop', async () => {
    const user = userEvent.setup();
    const controller = new FakeTunerController();
    renderTuner(controller);
    await user.click(screen.getByTestId('tuner-start'));
    controller.emit({
      status: 'listening',
      pitch: VOICE_PITCH,
      level: 0.4,
      history: [{ timeMs: 1000, midi: 69, cents: 0, clarity: 0.9, state: 'voice', held: false }],
    });
    expect(screen.getByTestId('tuner-history')).toHaveAttribute('data-voice-points', '1');

    await user.click(screen.getByTestId('tuner-stop'));
    expect(controller.stop).toHaveBeenCalledTimes(1);
    controller.emit(makeSnapshot({ status: 'idle' }));
    expect(screen.getByTestId('tuner-status')).toHaveTextContent('Micro arrêté');
    expect(screen.getByTestId('tuner-idle')).toBeInTheDocument();
    expect(screen.getByTestId('tuner-history')).toHaveAttribute('data-points', '0');
    expect(screen.getByTestId('tuner-history')).toHaveAttribute('data-voice-points', '0');
    expect(screen.getByTestId('tuner-history-empty')).toBeInTheDocument();
    expect(screen.getByTestId('tuner-level')).toHaveAttribute('aria-valuenow', '0');
    expect(screen.getByTestId('tuner-start')).toBeEnabled();
    expect(screen.getByTestId('tuner-stop')).toBeDisabled();
  });
});

describe('TunerPage — erreurs, périphériques et cycle de vie', () => {
  it('affiche les erreurs françaises avec reprise et indice non coloré', async () => {
    const user = userEvent.setup();
    const controller = new FakeTunerController();
    renderTuner(controller);
    controller.emit({
      status: 'error',
      error: {
        code: 'PERMISSION_DENIED',
        message:
          "L'accès au micro a été refusé. Autorisez le micro dans les réglages du navigateur, puis réessayez.",
      },
    });
    const alert = screen.getByRole('alert');
    expect(alert).toBe(screen.getByTestId('tuner-error'));
    expect(alert).toHaveTextContent("L'accès au micro a été refusé");
    const hint = screen.getByTestId('tuner-error-hint');
    expect(hint).toHaveTextContent('Conseil :');
    expect(hint.querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('tuner-idle')).toHaveTextContent('Micro indisponible');

    await user.click(screen.getByTestId('tuner-retry'));
    expect(controller.start).toHaveBeenCalledTimes(1);
    controller.emit({
      status: 'listening',
      error: null,
      pitch: VOICE_PITCH,
      clarity: 0.87,
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('tuner-note')).toHaveTextContent('La4');
  });

  it('affiche un indice spécifique quand la permission est refusée', () => {
    const controller = new FakeTunerController();
    controller.snapshot = makeSnapshot({ permission: 'denied' });
    renderTuner(controller);
    expect(screen.getByText(/autorisation est actuellement refusée/)).toBeInTheDocument();
  });

  it('change de périphérique depuis le sélecteur', async () => {
    const user = userEvent.setup();
    const controller = new FakeTunerController();
    renderTuner(controller);
    const select = screen.getByTestId('tuner-device');
    await user.selectOptions(select, 'mic-usb');
    expect(controller.selectDevice).toHaveBeenCalledWith('mic-usb');
    await user.selectOptions(select, '');
    expect(controller.selectDevice).toHaveBeenLastCalledWith(null);
  });

  it('nettoie le moteur et l’abonnement au démontage', () => {
    const controller = new FakeTunerController();
    const { unmount } = renderTuner(controller);
    expect(controller.listeners.size).toBe(1);
    unmount();
    expect(controller.listeners.size).toBe(0);
    expect(controller.dispose).toHaveBeenCalled();
  });
});
