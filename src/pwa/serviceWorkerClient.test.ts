import { describe, expect, it, vi } from 'vitest';
import {
  applyServiceWorkerUpdate,
  startServiceWorkerUpdates,
  type ServiceWorkerContainerLike,
  type ServiceWorkerLike,
  type ServiceWorkerRegistrationLike,
} from './serviceWorkerClient';

class FakeWorker implements ServiceWorkerLike {
  state = 'installing';
  messages: unknown[] = [];
  listeners = new Map<string, Array<() => void>>();
  postMessage = vi.fn((message: unknown) => {
    this.messages.push(message);
  });
  addEventListener = vi.fn((type: string, listener: () => void) => {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  });
  setState(state: string) {
    this.state = state;
    for (const listener of this.listeners.get('statechange') ?? []) listener();
  }
}

class FakeRegistration implements ServiceWorkerRegistrationLike {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
  listeners = new Map<string, Array<() => void>>();
  addEventListener = vi.fn((type: string, listener: () => void) => {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  });
  emit(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
}

function createContainer(controller: FakeWorker | null = null) {
  const registration = new FakeRegistration();
  const listeners = new Map<string, Array<() => void>>();
  const container: ServiceWorkerContainerLike = {
    controller,
    register: vi.fn(async () => registration),
    addEventListener: vi.fn((type: string, listener: () => void) => {
      const list = listeners.get(type) ?? [];
      list.push(listener);
      listeners.set(type, list);
    }),
    removeEventListener: vi.fn((type: string, listener: () => void) => {
      const list = listeners.get(type) ?? [];
      listeners.set(
        type,
        list.filter((candidate) => candidate !== listener),
      );
    }),
  };
  const emit = (type: string) => {
    for (const listener of [...(listeners.get(type) ?? [])]) listener();
  };
  return { container, registration, emit };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('client service worker — mise à jour non bloquante (#43)', () => {
  it('signale une mise à jour installée seulement si un contrôleur existait déjà', async () => {
    const { container, registration } = createContainer(new FakeWorker());
    const onUpdateAvailable = vi.fn();
    const stop = startServiceWorkerUpdates({ container, onUpdateAvailable });
    await flush();
    expect(container.register).toHaveBeenCalledWith('/sw.js', { scope: '/' });

    const worker = new FakeWorker();
    registration.installing = worker;
    registration.emit('updatefound');
    expect(onUpdateAvailable).not.toHaveBeenCalled();
    worker.setState('installed');
    expect(onUpdateAvailable).toHaveBeenCalledTimes(1);
    expect(onUpdateAvailable).toHaveBeenCalledWith(worker);
    stop();
  });

  it('utilise la base de déploiement pour le script et le périmètre par défaut (#51)', async () => {
    vi.stubEnv('BASE_URL', '/karascope/');
    try {
      const { container } = createContainer();
      const stop = startServiceWorkerUpdates({ container });
      await flush();
      expect(container.register).toHaveBeenCalledWith('/karascope/sw.js', {
        scope: '/karascope/',
      });
      stop();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('ne signale pas la première installation et détecte un worker en attente', async () => {
    const first = createContainer(null);
    const firstUpdates = vi.fn();
    const stopFirst = startServiceWorkerUpdates({
      container: first.container,
      onUpdateAvailable: firstUpdates,
    });
    await flush();
    const installing = new FakeWorker();
    first.registration.installing = installing;
    first.registration.emit('updatefound');
    installing.setState('installed');
    expect(firstUpdates).not.toHaveBeenCalled();
    stopFirst();

    const waitingWorker = new FakeWorker();
    const waitingRegistration = new FakeRegistration();
    waitingRegistration.waiting = waitingWorker;
    const onWaiting = vi.fn();
    const stopWaiting = startServiceWorkerUpdates({
      container: {
        controller: new FakeWorker(),
        register: vi.fn(async () => waitingRegistration),
      },
      onUpdateAvailable: onWaiting,
    });
    await flush();
    expect(onWaiting).toHaveBeenCalledWith(waitingWorker);
    stopWaiting();
  });

  it('transmet controllerchange puis se désabonne au dispose', async () => {
    const { container, emit } = createContainer(new FakeWorker());
    const onControllerChange = vi.fn();
    const stop = startServiceWorkerUpdates({ container, onControllerChange });
    await flush();
    emit('controllerchange');
    expect(onControllerChange).toHaveBeenCalledTimes(1);
    stop();
    emit('controllerchange');
    expect(onControllerChange).toHaveBeenCalledTimes(1);
    expect(container.removeEventListener).toHaveBeenCalled();
  });

  it('reste silencieux sans API ou si l’enregistrement échoue', async () => {
    const noop = startServiceWorkerUpdates({ container: null });
    expect(() => noop()).not.toThrow();

    const failing = createContainer();
    (failing.container.register as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('refus'),
    );
    const stop = startServiceWorkerUpdates({ container: failing.container });
    await flush();
    expect(() => stop()).not.toThrow();

    const throwing: ServiceWorkerContainerLike = {
      register: () => {
        throw new Error('inaccessible');
      },
    };
    expect(() => startServiceWorkerUpdates({ container: throwing })()).not.toThrow();
  });

  it('envoie SKIP_WAITING au worker en attente sans lever d’erreur', () => {
    const worker = new FakeWorker();
    applyServiceWorkerUpdate(worker);
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    applyServiceWorkerUpdate(null);
    expect(() =>
      applyServiceWorkerUpdate({
        postMessage: () => {
          throw new Error('worker disparu');
        },
      }),
    ).not.toThrow();
  });
});
