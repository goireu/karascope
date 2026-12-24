import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CapabilityNotice } from './CapabilityNotice';

describe('CapabilityNotice — message de repli français (#47)', () => {
  it('reste invisible quand les capacités requises sont présentes', () => {
    render(
      <CapabilityNotice
        required={['audioContext', 'microphone']}
        capabilities={{
          audioContext: true,
          microphone: true,
          audioWorklet: true,
          canvas2d: true,
          serviceWorker: true,
          wakeLock: true,
        }}
      />,
    );
    expect(screen.queryByTestId('capability-notice')).not.toBeInTheDocument();
  });

  it('affiche les capacités manquantes avec une recommandation de navigateur', () => {
    render(
      <CapabilityNotice
        required={['audioContext', 'microphone', 'audioWorklet']}
        capabilities={{
          audioContext: true,
          microphone: false,
          audioWorklet: false,
          canvas2d: true,
          serviceWorker: true,
          wakeLock: true,
        }}
      />,
    );
    const notice = screen.getByTestId('capability-notice');
    expect(notice).toHaveAttribute('role', 'note');
    expect(notice).toHaveTextContent(/Compatibilité du navigateur/);
    expect(notice).toHaveTextContent(/capture micro n'est pas prise en charge/);
    expect(notice).toHaveTextContent(/AudioWorklet/);
    expect(notice).toHaveTextContent(/Chrome, Edge, Firefox ou Safari/);
  });
});
