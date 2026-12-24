import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  buildPrecacheUrls,
  buildServiceWorkerSource,
  PWA_CACHE_PREFIX,
} from './serviceWorkerSource';

class FakeResponse {
  body: string;
  status: number;
  headers: Record<string, string>;
  constructor(body: string, init: { status?: number; headers?: Record<string, string> } = {}) {
    this.body = body;
    this.status = init.status ?? 200;
    this.headers = init.headers ?? {};
  }
}

function keyFor(input: unknown, origin: string): string {
  const raw =
    typeof input === 'string'
      ? input
      : typeof input === 'object' && input !== null && 'url' in input
        ? String((input as { url: unknown }).url)
        : String(input);
  try {
    const url = new URL(raw, origin);
    return `${url.pathname}${url.search}`;
  } catch {
    return raw;
  }
}

function createServiceWorkerHarness(source: string) {
  const origin = 'https://karascope.test';
  const listeners = new Map<string, Array<(event: Record<string, unknown>) => void>>();
  const stores = new Map<string, Map<string, FakeResponse>>();
  const deletedCaches: string[] = [];
  const runtimePuts = vi.fn();

  const makeCache = (name: string) => ({
    async addAll(urls: string[]) {
      let store = stores.get(name);
      if (!store) {
        store = new Map();
        stores.set(name, store);
      }
      for (const url of urls) {
        store.set(keyFor(url, origin), new FakeResponse(`cached:${url}`));
      }
    },
    async put(request: unknown, response: FakeResponse) {
      runtimePuts(request, response);
    },
  });

  const caches = {
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      return makeCache(name);
    },
    async keys() {
      return Array.from(stores.keys());
    },
    async delete(name: string) {
      deletedCaches.push(name);
      return stores.delete(name);
    },
    async match(input: unknown) {
      const key = keyFor(input, origin);
      for (const store of stores.values()) {
        const found = store.get(key);
        if (found) return found;
      }
      return undefined;
    },
  };

  const fetch = vi.fn(async (request: { url: string }) => {
    return new FakeResponse(`network:${keyFor(request.url, origin)}`);
  });
  const self = {
    location: { origin },
    addEventListener(type: string, listener: (event: Record<string, unknown>) => void) {
      const list = listeners.get(type) ?? [];
      list.push(listener);
      listeners.set(type, list);
    },
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => undefined) },
  };

  const context = vm.createContext({
    self,
    caches,
    fetch,
    Response: FakeResponse,
    URL,
    Set,
    Promise,
    console,
  });
  vm.runInNewContext(source, context);

  const emit = async (type: string, event: Record<string, unknown>) => {
    for (const listener of listeners.get(type) ?? []) listener(event);
  };

  return {
    origin,
    self,
    caches,
    stores,
    deletedCaches,
    runtimePuts,
    fetch,
    emit,
    createCache: makeCache,
    async install() {
      let promise: Promise<void> | undefined;
      await emit('install', {
        waitUntil(value: Promise<void>) {
          promise = value;
        },
      });
      await promise;
    },
    async activate() {
      let promise: Promise<void> | undefined;
      await emit('activate', {
        waitUntil(value: Promise<void>) {
          promise = value;
        },
      });
      await promise;
    },
    async fetchRequest(input: {
      url: string;
      method?: string;
      mode?: string;
    }): Promise<{ intercepted: boolean; response?: FakeResponse }> {
      const request = {
        url: input.url.startsWith('http') ? input.url : `${origin}${input.url}`,
        method: input.method ?? 'GET',
        mode: input.mode ?? 'cors',
      };
      let responsePromise: Promise<FakeResponse> | undefined;
      let intercepted = false;
      await emit('fetch', {
        request,
        respondWith(value: Promise<FakeResponse>) {
          intercepted = true;
          responsePromise = value;
        },
      });
      return {
        intercepted,
        response: responsePromise ? await responsePromise : undefined,
      };
    },
  };
}

const PRECACHE = buildPrecacheUrls([
  'index.html',
  'assets/index-abc.js',
  'assets/index-abc.css',
  'demo/au-clair-de-la-lune.wav',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'sw.js',
]);

describe('service worker généré — précache explicite (#43)', () => {
  it('construit une liste explicite sans sw.js, source map ni fichier utilisateur', () => {
    expect(
      buildPrecacheUrls(
        ['index.html', 'assets/a.js', 'sw.js', 'assets/a.js.map', 'demo/a.wav'],
        '/karascope/',
      ),
    ).toEqual([
      '/karascope/',
      '/karascope/assets/a.js',
      '/karascope/demo/a.wav',
      '/karascope/index.html',
    ]);
    expect(PRECACHE).toContain('/');
    expect(PRECACHE).toContain('/index.html');
    expect(PRECACHE).toContain('/demo/au-clair-de-la-lune.wav');
    expect(PRECACHE).toContain('/manifest.webmanifest');
    expect(PRECACHE).toContain('/icons/icon-192.png');
    expect(PRECACHE).not.toContain('/sw.js');
    expect(PRECACHE).not.toContain('/assets/a.js.map');
  });

  it('précache exactement la coque et la démo à l’installation, sans cache runtime', async () => {
    const source = buildServiceWorkerSource({ version: 'v1', precacheUrls: PRECACHE });
    const worker = createServiceWorkerHarness(source);
    await worker.install();
    const cacheName = `${PWA_CACHE_PREFIX}v1`;
    const store = worker.stores.get(cacheName);
    expect(store).toBeDefined();
    expect(Array.from(store?.keys() ?? []).sort()).toEqual(
      PRECACHE.map((url) => keyFor(url, worker.origin)).sort(),
    );
    expect(worker.runtimePuts).not.toHaveBeenCalled();
    expect(source).not.toMatch(/indexedDB|cache\.put\(/);
    expect(worker.self.skipWaiting).not.toHaveBeenCalled();
  });

  it('supprime les anciens caches à l’activation et conserve les caches étrangers', async () => {
    const source = buildServiceWorkerSource({ version: 'v2', precacheUrls: PRECACHE });
    const worker = createServiceWorkerHarness(source);
    await worker.install();
    await worker.createCache('karascope-precache-v1').addAll(['/']);
    await worker.createCache('autre-application').addAll(['/']);
    await worker.activate();
    expect(worker.deletedCaches).toEqual(['karascope-precache-v1']);
    expect(Array.from(worker.stores.keys()).sort()).toEqual([
      'autre-application',
      'karascope-precache-v2',
    ]);
    expect(worker.self.clients.claim).toHaveBeenCalledTimes(1);
  });

  it('sert la coque et la démo hors-ligne, y compris les navigations SPA', async () => {
    const source = buildServiceWorkerSource({
      version: 'v1',
      precacheUrls: PRECACHE,
      navigationFallbackUrl: '/',
      indexUrl: '/index.html',
    });
    const worker = createServiceWorkerHarness(source);
    await worker.install();

    const asset = await worker.fetchRequest({ url: '/assets/index-abc.js' });
    expect(asset.intercepted).toBe(true);
    expect(asset.response?.body).toBe('cached:/assets/index-abc.js');
    expect(worker.fetch).not.toHaveBeenCalled();

    const demo = await worker.fetchRequest({ url: '/demo/au-clair-de-la-lune.wav' });
    expect(demo.response?.body).toBe('cached:/demo/au-clair-de-la-lune.wav');

    const navigation = await worker.fetchRequest({ url: '/session', mode: 'navigate' });
    expect(navigation.intercepted).toBe(true);
    expect(navigation.response?.body).toBe('cached:/');
    expect(worker.fetch).not.toHaveBeenCalled();
  });

  it('ne met jamais en cache les requêtes utilisateur et ignore les requêtes non GET', async () => {
    const source = buildServiceWorkerSource({ version: 'v1', precacheUrls: PRECACHE });
    const worker = createServiceWorkerHarness(source);
    await worker.install();

    const imported = await worker.fetchRequest({ url: '/audio-importe-perso.wav' });
    expect(imported.intercepted).toBe(true);
    expect(imported.response?.body).toBe('network:/audio-importe-perso.wav');
    expect(worker.fetch).toHaveBeenCalledTimes(1);
    const second = await worker.fetchRequest({ url: '/audio-importe-perso.wav' });
    expect(second.response?.body).toBe('network:/audio-importe-perso.wav');
    expect(worker.fetch).toHaveBeenCalledTimes(2);
    expect(worker.runtimePuts).not.toHaveBeenCalled();
    expect(worker.stores.get(`${PWA_CACHE_PREFIX}v1`)?.has('/audio-importe-perso.wav')).toBe(false);

    const post = await worker.fetchRequest({
      url: '/import',
      method: 'POST',
    });
    expect(post.intercepted).toBe(false);
    expect(worker.fetch).toHaveBeenCalledTimes(2);

    const crossOrigin = await worker.fetchRequest({
      url: 'https://exemple.invalid/api/audio',
    });
    expect(crossOrigin.intercepted).toBe(false);
    expect(worker.fetch).toHaveBeenCalledTimes(2);

    const blobRequest = await worker.fetchRequest({ url: 'blob:https://karascope.test/abc' });
    expect(blobRequest.intercepted).toBe(false);
  });

  it('affiche un message hors-ligne de repli si la coque n’est pas en cache', async () => {
    const source = buildServiceWorkerSource({ version: 'v1', precacheUrls: PRECACHE });
    const worker = createServiceWorkerHarness(source);
    worker.fetch.mockRejectedValueOnce(new Error('hors-ligne'));
    const navigation = await worker.fetchRequest({ url: '/session', mode: 'navigate' });
    expect(navigation.response?.status).toBe(503);
    expect(navigation.response?.body).toMatch(/Karascope hors-ligne/);
  });

  it('active le nouveau worker uniquement sur message SKIP_WAITING', async () => {
    const source = buildServiceWorkerSource({ version: 'v1', precacheUrls: PRECACHE });
    const worker = createServiceWorkerHarness(source);
    await worker.emit('message', { data: { type: 'AUTRE' } });
    expect(worker.self.skipWaiting).not.toHaveBeenCalled();
    await worker.emit('message', { data: { type: 'SKIP_WAITING' } });
    expect(worker.self.skipWaiting).toHaveBeenCalledTimes(1);
  });
});
