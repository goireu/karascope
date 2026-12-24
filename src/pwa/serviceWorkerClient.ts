import { normalizeBaseUrl } from '../basePath';

/** Sous-ensemble minimal d'un ServiceWorker utilisé par le client de mise à jour. */
export interface ServiceWorkerLike {
  state?: string;
  postMessage(message: unknown): void;
  addEventListener?(type: string, listener: () => void): void;
}

/** Sous-ensemble minimal d'une registration Service Worker. */
export interface ServiceWorkerRegistrationLike {
  installing?: ServiceWorkerLike | null;
  waiting?: ServiceWorkerLike | null;
  active?: ServiceWorkerLike | null;
  addEventListener?(type: string, listener: () => void): void;
}

/** Sous-ensemble minimal de `navigator.serviceWorker`. */
export interface ServiceWorkerContainerLike {
  controller?: ServiceWorkerLike | null;
  register(scriptUrl: string, options?: { scope?: string }): Promise<ServiceWorkerRegistrationLike>;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export interface ServiceWorkerUpdateOptions {
  container?: ServiceWorkerContainerLike | null;
  scriptUrl?: string;
  scope?: string;
  /** Appelé lorsqu'une nouvelle version est installée et attend l'accord de l'utilisateur. */
  onUpdateAvailable?: (worker: ServiceWorkerLike) => void;
  /** Appelé quand le contrôleur change (premier chargement ou activation d'une mise à jour). */
  onControllerChange?: () => void;
}

function defaultContainer(): ServiceWorkerContainerLike | null {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      return navigator.serviceWorker as unknown as ServiceWorkerContainerLike;
    }
  } catch {
    // Service Worker inaccessible (navigation privée, contexte non sécurisé...).
  }
  return null;
}

/**
 * Enregistre le service worker en production et signale les mises à jour disponibles.
 * Le nouveau worker reste en attente jusqu'à `SKIP_WAITING` : l'utilisateur décide
 * de recharger, sans blocage. En développement, cette fonction n'est pas appelée par l'UI.
 */
export function startServiceWorkerUpdates(options: ServiceWorkerUpdateOptions = {}): () => void {
  const container = options.container === undefined ? defaultContainer() : options.container;
  if (!container || typeof container.register !== 'function') {
    return () => undefined;
  }
  let disposed = false;
  let notified: ServiceWorkerLike | null = null;

  const handleControllerChange = () => {
    if (!disposed) options.onControllerChange?.();
  };
  try {
    container.addEventListener?.('controllerchange', handleControllerChange);
  } catch {
    // Environnement simulé sans événements.
  }

  const notify = (worker: ServiceWorkerLike) => {
    if (disposed || notified === worker) return;
    notified = worker;
    options.onUpdateAvailable?.(worker);
  };

  const trackRegistration = (registration: ServiceWorkerRegistrationLike) => {
    if (disposed || !registration) return;
    const hasController = Boolean(container.controller);
    if (registration.waiting && hasController) {
      notify(registration.waiting);
    }
    try {
      registration.addEventListener?.('updatefound', () => {
        const installing = registration.installing;
        if (!installing || disposed) return;
        const checkState = () => {
          if (disposed) return;
          if (installing.state === 'installed' && container.controller) {
            notify(installing);
          }
        };
        installing.addEventListener?.('statechange', checkState);
        checkState();
      });
    } catch {
      // Certaines simulations n'exposent pas updatefound.
    }
  };

  try {
    const baseUrl = normalizeBaseUrl(import.meta.env.BASE_URL);
    const registrationPromise = container.register(options.scriptUrl ?? `${baseUrl}sw.js`, {
      scope: options.scope ?? baseUrl,
    });
    if (registrationPromise && typeof registrationPromise.then === 'function') {
      void registrationPromise.then(trackRegistration).catch(() => {
        // L'application reste pleinement fonctionnelle sans service worker.
      });
    }
  } catch {
    // Enregistrement impossible : aucune erreur ne doit bloquer l'application.
  }

  return () => {
    disposed = true;
    try {
      container.removeEventListener?.('controllerchange', handleControllerChange);
    } catch {
      // Déjà retiré.
    }
  };
}

/** Demande au worker en attente de prendre le contrôle (puis activation et nettoyage des caches). */
export function applyServiceWorkerUpdate(worker: ServiceWorkerLike | null | undefined): void {
  if (!worker) return;
  try {
    worker.postMessage({ type: 'SKIP_WAITING' });
  } catch {
    // Le worker n'est plus joignable ; l'utilisateur pourra recharger la page manuellement.
  }
}
