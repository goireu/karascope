import { useEffect, useRef, useState } from 'react';
import {
  applyServiceWorkerUpdate,
  startServiceWorkerUpdates,
  type ServiceWorkerLike,
} from '../../pwa/serviceWorkerClient';
import { Button } from '../../ui';

export interface PwaUpdatePromptProps {
  /** Actif uniquement en build de production par défaut. */
  enabled?: boolean;
  /** Démarrage du client service worker remplaçable dans les tests. */
  startUpdates?: typeof startServiceWorkerUpdates;
  /** Rechargement de page remplaçable dans les tests. */
  reloadPage?: () => void;
}

/**
 * Invitation non bloquante à recharger lorsqu'une nouvelle version du service
 * worker est installée. En développement, aucun service worker n'est enregistré.
 */
export function PwaUpdatePrompt({
  enabled = import.meta.env.PROD,
  startUpdates = startServiceWorkerUpdates,
  reloadPage,
}: PwaUpdatePromptProps = {}) {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorkerLike | null>(null);
  const acceptedRef = useRef(false);
  const reloadRef = useRef<() => void>(() => window.location.reload());

  useEffect(() => {
    reloadRef.current = reloadPage ?? (() => window.location.reload());
  }, [reloadPage]);

  useEffect(() => {
    if (!enabled) return;
    const rawBase = import.meta.env.BASE_URL;
    const base = typeof rawBase === 'string' && rawBase.length > 0 ? rawBase : '/';
    const normalizedBase = base.endsWith('/') ? base : `${base}/`;
    const stop = startUpdates({
      scriptUrl: `${normalizedBase}sw.js`,
      scope: normalizedBase,
      onUpdateAvailable: (worker) => {
        setWaitingWorker(worker);
      },
      onControllerChange: () => {
        if (acceptedRef.current) reloadRef.current();
      },
    });
    return () => {
      stop?.();
    };
  }, [enabled, startUpdates]);

  if (!waitingWorker) return null;

  const acceptUpdate = () => {
    acceptedRef.current = true;
    applyServiceWorkerUpdate(waitingWorker);
  };

  return (
    <aside
      className="pwa-update"
      role="status"
      aria-live="polite"
      aria-label="Mise à jour disponible"
      data-testid="pwa-update-prompt"
    >
      <p className="pwa-update__text">
        <strong>Nouvelle version disponible.</strong> Rechargez Karascope pour profiter de la mise à
        jour tout en restant hors-ligne.
      </p>
      <div className="pwa-update__actions">
        <Button size="sm" onClick={acceptUpdate} data-testid="pwa-update-reload">
          Recharger pour mettre à jour
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setWaitingWorker(null)}
          data-testid="pwa-update-dismiss"
        >
          Plus tard
        </Button>
      </div>
    </aside>
  );
}
