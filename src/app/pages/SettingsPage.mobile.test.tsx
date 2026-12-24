import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadLatencyOffsetMs } from '../../audio/latency';
import { SettingsPage } from './SettingsPage';

function installMobileMatchMedia(): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('max-width: 767px'),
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

function renderSettings() {
  return render(
    <MemoryRouter>
      <SettingsPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  installMobileMatchMedia();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('SettingsPage — latence mobile et Bluetooth (#46)', () => {
  it('propose −400 à +400 ms par pas de 10 ms sur mobile et persiste la valeur', async () => {
    const user = userEvent.setup();
    const { unmount } = renderSettings();
    const latency = screen.getByLabelText('Décalage de latence');
    expect(latency).toHaveAttribute('min', '-400');
    expect(latency).toHaveAttribute('max', '400');
    expect(latency).toHaveAttribute('step', '10');
    expect(screen.getByTestId('settings-latency-slider')).toHaveAttribute('min', '-400');
    expect(screen.getByTestId('settings-latency-slider')).toHaveAttribute('max', '400');
    expect(screen.getByTestId('settings-latency-slider')).toHaveAttribute('step', '10');

    await user.clear(latency);
    await user.type(latency, '500');
    await user.tab();
    expect(loadLatencyOffsetMs()).toBe(400);
    expect(latency).toHaveValue(400);

    await user.clear(latency);
    await user.type(latency, '-450');
    await user.tab();
    expect(loadLatencyOffsetMs()).toBe(-400);
    expect(latency).toHaveValue(-400);

    await user.clear(latency);
    await user.type(latency, '360');
    await user.tab();
    expect(loadLatencyOffsetMs()).toBe(360);

    unmount();
    // Simule un rechargement complet : la valeur reste liée à cet appareil.
    renderSettings();
    expect(screen.getByLabelText('Décalage de latence')).toHaveValue(360);
    expect(screen.getByTestId('settings-latency-slider')).toHaveValue('360');
  });

  it('recommande le filaire, chiffre le Bluetooth et détaille le protocole numéroté', () => {
    renderSettings();
    const help = screen.getByTestId('latency-help');
    expect(help).toHaveTextContent(/écouteurs filaires/i);
    expect(help).toHaveTextContent(/Bluetooth/);
    expect(help).toHaveTextContent(/150 à\s+250 ms/);
    const steps = screen.getByTestId('latency-protocol').querySelectorAll('li');
    expect(steps).toHaveLength(3);
    expect(steps[0]).toHaveTextContent(/1\. Mesurer/);
    expect(steps[1]).toHaveTextContent(/2\. Appliquer/);
    expect(steps[2]).toHaveTextContent(/3\. Réécouter/);
  });

  it('conserve le pas de 10 ms et les bornes mobiles dans l’aide affichée', () => {
    renderSettings();
    expect(screen.getByText(/Entre -400 et \+400 ms \(pas de 10 ms\)/)).toBeInTheDocument();
    expect(
      screen.getByText(/Sur mobile, le curseur va de −400 à \+400 ms par pas de 10 ms/),
    ).toBeInTheDocument();
  });
});
