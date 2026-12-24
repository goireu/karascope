import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadLatencyOffsetMs } from '../../audio/latency';
import { loadPreferences } from '../../storage';
import { SettingsPage } from './SettingsPage';

function renderSettings() {
  return render(
    <MemoryRouter>
      <SettingsPage />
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
