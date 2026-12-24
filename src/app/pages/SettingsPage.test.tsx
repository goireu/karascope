import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadLatencyOffsetMs } from '../../audio/latency';
import { loadPreferences } from '../../storage';
import { SettingsPage } from './SettingsPage';

function renderSettings(props: Parameters<typeof SettingsPage>[0] = {}) {
  return render(
    <MemoryRouter>
      <SettingsPage {...props} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('SettingsPage — latence et sensibilité', () => {
  it('enregistre le décalage de latence et la sensibilité pour l’appareil courant', async () => {
    const user = userEvent.setup();
    const { unmount } = renderSettings();
    const latency = screen.getByLabelText('Décalage de latence');
    const sensitivity = screen.getByLabelText('Sensibilité du micro');
    expect(latency).toHaveValue(0);
    expect(sensitivity).toHaveValue(0.5);

    await user.clear(latency);
    await user.type(latency, '150');
    expect(loadLatencyOffsetMs()).toBe(150);
    expect(screen.getByText(/Enregistré sur cet appareil : 150 ms/)).toBeInTheDocument();

    await user.clear(sensitivity);
    await user.type(sensitivity, '0.75');
    expect(loadPreferences().micSensitivity).toBe(0.75);
    expect(screen.getByText(/Valeur enregistrée : 0.75/)).toBeInTheDocument();

    unmount();
    renderSettings();
    expect(screen.getByLabelText('Décalage de latence')).toHaveValue(150);
    expect(screen.getByLabelText('Sensibilité du micro')).toHaveValue(0.75);
  });

  it('borne le décalage à ±300 ms et la sensibilité dans [0, 1]', async () => {
    const user = userEvent.setup();
    renderSettings();
    const latency = screen.getByLabelText('Décalage de latence');
    await user.clear(latency);
    await user.type(latency, '500');
    await user.tab();
    expect(loadLatencyOffsetMs()).toBe(300);
    expect(latency).toHaveValue(300);

    const sensitivity = screen.getByLabelText('Sensibilité du micro');
    await user.clear(sensitivity);
    await user.type(sensitivity, '2');
    await user.tab();
    expect(loadPreferences().micSensitivity).toBe(1);
    expect(sensitivity).toHaveValue(1);

    await user.clear(latency);
    await user.type(latency, '-500');
    await user.tab();
    expect(loadLatencyOffsetMs()).toBe(-300);
  });

  it('propose un lien vers le Tuner', () => {
    renderSettings();
    expect(screen.getByRole('link', { name: /Ouvrir le Tuner/ })).toHaveAttribute('href', '/tuner');
  });
});

describe('SettingsPage — justesse, octave et courbe d’origine', () => {
  it('enregistre la tolérance dans [10, 50], l’octave et la courbe, puis les relit', async () => {
    const user = userEvent.setup();
    const { unmount } = renderSettings();
    const tolerance = screen.getByLabelText('Tolérance de la zone juste');
    expect(tolerance).toHaveValue(35);
    expect(tolerance).toBeEnabled();

    await user.clear(tolerance);
    await user.type(tolerance, '20');
    expect(loadPreferences().toleranceCents).toBe(20);
    expect(screen.getByText(/valeur enregistrée : 20/)).toBeInTheDocument();

    await user.clear(tolerance);
    await user.type(tolerance, '100');
    await user.tab();
    expect(loadPreferences().toleranceCents).toBe(50);
    expect(tolerance).toHaveValue(50);

    await user.clear(tolerance);
    await user.type(tolerance, '1');
    await user.tab();
    expect(loadPreferences().toleranceCents).toBe(10);
    expect(tolerance).toHaveValue(10);

    const octave = screen.getByLabelText('Comparaison à l’octave');
    expect(octave).toHaveValue('auto');
    await user.selectOptions(octave, '-12');
    expect(loadPreferences().octaveShift).toBe(-12);
    expect(screen.getByText(/décalage ne modifie jamais la partition/)).toBeInTheDocument();

    const curve = screen.getByLabelText(/Afficher la voix d’origine/);
    expect(curve).toBeChecked();
    await user.click(curve);
    expect(loadPreferences().showOriginalPitchCurve).toBe(false);
    expect(screen.getByText(/courbe d’origine est masquée/)).toBeInTheDocument();

    unmount();
    renderSettings();
    expect(screen.getByLabelText('Tolérance de la zone juste')).toHaveValue(10);
    expect(screen.getByLabelText('Comparaison à l’octave')).toHaveValue('-12');
    expect(screen.getByLabelText(/Afficher la voix d’origine/)).not.toBeChecked();
  });
});

describe('SettingsPage — audio complet, affichage et application immédiate (#40)', () => {
  it('liste les micros, enregistre périphérique, volume, contraste et mouvement réduit puis les relit', async () => {
    const user = userEvent.setup();
    const enumerateDevices = vi.fn(async () => [
      { deviceId: 'default', kind: 'audioinput', label: 'Micro par défaut' },
      { deviceId: 'mic-usb', kind: 'audioinput', label: 'Micro USB' },
      { deviceId: 'cam', kind: 'videoinput', label: 'Caméra' },
    ]);
    const { unmount } = renderSettings({ enumerateDevices });
    const device = screen.getByLabelText('Périphérique d’entrée');
    await waitFor(() =>
      expect(within(device).getByRole('option', { name: 'Micro USB' })).toBeInTheDocument(),
    );
    expect(within(device).queryByRole('option', { name: 'Caméra' })).not.toBeInTheDocument();
    await user.selectOptions(device, 'mic-usb');
    expect(loadPreferences().inputDeviceId).toBe('mic-usb');

    const volume = screen.getByLabelText('Volume de la musique');
    expect(volume).toHaveValue('0.8');
    fireEvent.change(volume, { target: { value: '0.3' } });
    expect(loadPreferences().musicVolume).toBe(0.3);
    expect(screen.getByText(/Volume enregistré : 30 %/)).toBeInTheDocument();

    const contrast = screen.getByLabelText('Contraste renforcé');
    expect(contrast).not.toBeChecked();
    await user.click(contrast);
    expect(loadPreferences().highContrast).toBe(true);
    expect(
      screen.getByText(/bordures, le texte et les repères de la session sont renforcés/),
    ).toBeInTheDocument();

    const motion = screen.getByLabelText('Réduire les animations');
    expect(motion).not.toBeChecked();
    await user.click(motion);
    expect(loadPreferences().reducedMotion).toBe(true);
    expect(
      screen.getByText(/animations et transitions sont désactivées dans toute l’application/),
    ).toBeInTheDocument();

    unmount();
    renderSettings({ enumerateDevices });
    expect(screen.getByLabelText('Périphérique d’entrée')).toHaveValue('mic-usb');
    expect(screen.getByLabelText('Volume de la musique')).toHaveValue('0.3');
    expect(screen.getByLabelText('Contraste renforcé')).toBeChecked();
    expect(screen.getByLabelText('Réduire les animations')).toBeChecked();
  });

  it('enregistre l’affichage du score et du résumé avec libellé et aide accessibles, puis le relit', async () => {
    const user = userEvent.setup();
    const { unmount } = renderSettings();
    const toggle = screen.getByLabelText(
      'Afficher le score, le combo et le résumé de fin de chanson',
    );
    expect(toggle).toBeChecked();
    expect(toggle).toHaveAccessibleDescription(
      /score local, le combo et le résumé de fin de chanson sont affichés/,
    );

    await user.click(toggle);
    expect(loadPreferences().showScore).toBe(false);
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(
      /masqués : le couloir, les paroles, la justesse, le transport et les boutons Rejouer et Retour restent disponibles/,
    );

    unmount();
    const restored = renderSettings();
    expect(
      screen.getByLabelText('Afficher le score, le combo et le résumé de fin de chanson'),
    ).not.toBeChecked();
    restored.unmount();

    renderSettings();
    await user.click(
      screen.getByLabelText('Afficher le score, le combo et le résumé de fin de chanson'),
    );
    expect(loadPreferences().showScore).toBe(true);
  });

  it('affiche une aide française si l’énumération des micros échoue', async () => {
    renderSettings({
      enumerateDevices: async () => {
        throw new Error('refus');
      },
    });
    expect(await screen.findByText(/La liste des micros n'a pas pu être lue/)).toBeInTheDocument();
    expect(screen.getByLabelText('Périphérique d’entrée')).toBeEnabled();
  });
});

describe('SettingsPage — réinitialisation et effacement confirmés (#40)', () => {
  it('ne réinitialise les réglages qu’après confirmation et conserve les chansons et l’onboarding', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('karascope.onboarding.v1', '{"done":true}');
    window.localStorage.setItem('chanson-temoin', 'conservée');
    renderSettings();
    const sensitivity = screen.getByLabelText('Sensibilité du micro');
    await user.clear(sensitivity);
    await user.type(sensitivity, '0.75');
    await user.click(screen.getByLabelText('Contraste renforcé'));
    await user.click(
      screen.getByLabelText('Afficher le score, le combo et le résumé de fin de chanson'),
    );
    expect(loadPreferences().micSensitivity).toBe(0.75);
    expect(loadPreferences().highContrast).toBe(true);
    expect(loadPreferences().showScore).toBe(false);

    await user.click(screen.getByTestId('open-reset-preferences'));
    let dialog = screen.getByRole('dialog', { name: 'Réinitialiser les réglages ?' });
    expect(dialog).toHaveTextContent(/micro par défaut du système/);
    expect(dialog).toHaveTextContent(/Ne seront pas supprimés/);
    expect(loadPreferences().micSensitivity).toBe(0.75);
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(loadPreferences().micSensitivity).toBe(0.75);

    await user.click(screen.getByTestId('open-reset-preferences'));
    dialog = screen.getByRole('dialog', { name: 'Réinitialiser les réglages ?' });
    await user.click(within(dialog).getByRole('button', { name: 'Réinitialiser les réglages' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(loadPreferences()).toMatchObject({
      inputDeviceId: null,
      musicVolume: 0.8,
      micSensitivity: 0.5,
      latencyOffsetMs: 0,
      octaveShift: 'auto',
      toleranceCents: 35,
      showOriginalPitchCurve: true,
      showScore: true,
      highContrast: false,
      reducedMotion: false,
    });
    expect(screen.getByLabelText('Sensibilité du micro')).toHaveValue(0.5);
    expect(screen.getByLabelText('Contraste renforcé')).not.toBeChecked();
    expect(screen.getByLabelText('Réduire les animations')).not.toBeChecked();
    expect(
      screen.getByLabelText('Afficher le score, le combo et le résumé de fin de chanson'),
    ).toBeChecked();
    expect(window.localStorage.getItem('karascope.onboarding.v1')).toBe('{"done":true}');
    expect(window.localStorage.getItem('chanson-temoin')).toBe('conservée');
    expect(screen.getByTestId('settings-status')).toHaveTextContent(/Réglages réinitialisés/);
  });

  it('efface les données locales uniquement après confirmation et annonce l’échec éventuel', async () => {
    const user = userEvent.setup();
    const clearData = vi.fn(async () => undefined);
    const view = renderSettings({ clearData });
    await user.click(screen.getByTestId('open-clear-local-data'));
    let dialog = screen.getByRole('dialog', { name: 'Effacer toutes les données locales ?' });
    expect(dialog).toHaveTextContent(/copie locale de la démo/);
    expect(dialog).toHaveTextContent(/Ne seront pas supprimés/);
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    expect(clearData).not.toHaveBeenCalled();
    view.unmount();

    renderSettings({ clearData });
    await user.click(screen.getByTestId('open-clear-local-data'));
    dialog = screen.getByRole('dialog', { name: 'Effacer toutes les données locales ?' });
    await user.click(within(dialog).getByRole('button', { name: 'Effacer toutes les données' }));
    await waitFor(() => expect(clearData).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('settings-status')).toHaveTextContent(/Données locales effacées/);

    view.unmount();
  });

  it('garde la modale ouverte et affiche l’erreur si l’effacement échoue', async () => {
    const user = userEvent.setup();
    renderSettings({
      clearData: async () => {
        throw new Error('IndexedDB bloqué.');
      },
    });
    await user.click(screen.getByTestId('open-clear-local-data'));
    await user.click(screen.getByTestId('confirm-clear-local-data'));
    expect(await screen.findByTestId('settings-dialog-error')).toHaveTextContent(
      'IndexedDB bloqué.',
    );
    expect(
      screen.getByRole('dialog', { name: 'Effacer toutes les données locales ?' }),
    ).toBeInTheDocument();
  });

  it('propose le lien vers la gestion détaillée du stockage et « Revoir l’installation »', () => {
    renderSettings();
    expect(screen.getByRole('link', { name: /Gérer le stockage/ })).toHaveAttribute(
      'href',
      '/stockage',
    );
    expect(screen.getByRole('link', { name: /Revoir l’installation/ })).toHaveAttribute(
      'href',
      '/bienvenue',
    );
  });
});
