import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ServiceWorkerLike, ServiceWorkerUpdateOptions } from '../../pwa/serviceWorkerClient';
import type { startServiceWorkerUpdates } from '../../pwa/serviceWorkerClient';
import { PwaUpdatePrompt } from './PwaUpdatePrompt';

function createWorker(): { worker: ServiceWorkerLike; messages: unknown[] } {
  const messages: unknown[] = [];
  const worker: ServiceWorkerLike = {
    postMessage(message) {
      messages.push(message);
    },
  };
  return { worker, messages };
}

function renderPrompt(enabled = true) {
  let options: ServiceWorkerUpdateOptions | null = null;
  const stop = vi.fn();
  const startUpdatesMock = vi.fn((next: ServiceWorkerUpdateOptions = {}) => {
    options = next;
    return stop;
  });
  const startUpdates = startUpdatesMock as unknown as typeof startServiceWorkerUpdates;
  const reloadPage = vi.fn();
  const view = render(
    <PwaUpdatePrompt enabled={enabled} startUpdates={startUpdates} reloadPage={reloadPage} />,
  );
  return {
    ...view,
    stop,
    startUpdates: startUpdatesMock,
    reloadPage,
    emitUpdate(worker: ServiceWorkerLike) {
      act(() => {
        options?.onUpdateAvailable?.(worker);
      });
    },
    emitControllerChange() {
      act(() => {
        options?.onControllerChange?.();
      });
    },
  };
}

describe('PwaUpdatePrompt — invitation non bloquante (#43)', () => {
  it('ne démarre aucun service worker en développement ou hors production', () => {
    const { startUpdates } = renderPrompt(false);
    expect(startUpdates).not.toHaveBeenCalled();
    expect(screen.queryByTestId('pwa-update-prompt')).not.toBeInTheDocument();
  });

  it('affiche l’invitation, recharge sur accord puis appelle le rechargement au changement de contrôleur', async () => {
    const user = userEvent.setup();
    const view = renderPrompt(true);
    expect(view.startUpdates).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('pwa-update-prompt')).not.toBeInTheDocument();

    const { worker, messages } = createWorker();
    view.emitUpdate(worker);
    const prompt = screen.getByTestId('pwa-update-prompt');
    expect(prompt).toHaveAttribute('role', 'status');
    expect(prompt).toHaveTextContent(/Nouvelle version disponible/);
    expect(screen.getByRole('button', { name: /Recharger pour mettre à jour/ })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Plus tard' })).toBeVisible();

    // Un changement de contrôleur sans accord (première installation) ne recharge pas.
    view.emitControllerChange();
    expect(view.reloadPage).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('pwa-update-reload'));
    expect(messages).toEqual([{ type: 'SKIP_WAITING' }]);
    view.emitControllerChange();
    expect(view.reloadPage).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(view.stop).toHaveBeenCalled();
  });

  it('permet de reporter avec « Plus tard » sans recharger', async () => {
    const user = userEvent.setup();
    const view = renderPrompt(true);
    const { worker, messages } = createWorker();
    view.emitUpdate(worker);
    await user.click(screen.getByTestId('pwa-update-dismiss'));
    expect(screen.queryByTestId('pwa-update-prompt')).not.toBeInTheDocument();
    expect(messages).toEqual([]);
    view.emitControllerChange();
    expect(view.reloadPage).not.toHaveBeenCalled();
  });
});
