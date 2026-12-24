/** Préfixe des caches de précache gérés par le service worker Karascope. */
export const PWA_CACHE_PREFIX = 'karascope-precache-';

/** Nom du fichier service worker généré à la racine du build. */
export const PWA_SW_FILENAME = 'sw.js';

export interface ServiceWorkerSourceOptions {
  /** Préfixe de cache (par défaut `karascope-precache-`). */
  cachePrefix?: string;
  /** Version ou empreinte unique du build, intégrée au nom du cache. */
  version: string;
  /** Liste explicite et exhaustive des ressources de la coque et de la démo à précacher. */
  precacheUrls: readonly string[];
  /** URL de repli pour les navigations (généralement `/`). */
  navigationFallbackUrl?: string;
  /** URL du fichier index précaché (généralement `/index.html`). */
  indexUrl?: string;
}

function normalizeBase(base: string): string {
  if (typeof base !== 'string' || base.trim().length === 0) return '/';
  const trimmed = base.trim();
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

/**
 * Construit la liste explicite des URLs à précacher à partir des fichiers du build.
 * Seuls les fichiers produits par l'application sont inclus : aucun audio importé
 * par l'utilisateur ni blob IndexedDB ne peut s'y trouver.
 */
export function buildPrecacheUrls(files: readonly string[], base = '/'): string[] {
  const normalizedBase = normalizeBase(base);
  const urls = new Set<string>();
  for (const rawFile of files) {
    if (typeof rawFile !== 'string') continue;
    const file = rawFile.replace(/\\/g, '/').replace(/^\/+/, '');
    if (file.length === 0 || file === PWA_SW_FILENAME || file.endsWith('.map')) continue;
    if (file === 'index.html') {
      urls.add(normalizedBase);
      urls.add(`${normalizedBase}index.html`);
      continue;
    }
    urls.add(`${normalizedBase}${file}`);
  }
  return Array.from(urls).sort((a, b) => {
    if (a === normalizedBase) return -1;
    if (b === normalizedBase) return 1;
    return a.localeCompare(b);
  });
}

/**
 * Génère le source du service worker maison : précache explicite de la coque et de
 * la démo, aucune interception des requêtes non GET, aucun cache runtime des
 * requêtes utilisateur, invitation à mettre à jour via SKIP_WAITING, et suppression
 * des anciens caches à l'activation.
 */
export function buildServiceWorkerSource(options: ServiceWorkerSourceOptions): string {
  const cachePrefix =
    typeof options.cachePrefix === 'string' && options.cachePrefix.length > 0
      ? options.cachePrefix
      : PWA_CACHE_PREFIX;
  const version = String(options.version);
  const cacheName = `${cachePrefix}${version}`;
  const precacheUrls = Array.from(
    new Set(
      (options.precacheUrls ?? [])
        .filter((url): url is string => typeof url === 'string' && url.length > 0)
        .map((url) => (url.startsWith('/') ? url : `/${url}`)),
    ),
  );
  const fallbackUrl =
    typeof options.navigationFallbackUrl === 'string' && options.navigationFallbackUrl.length > 0
      ? options.navigationFallbackUrl
      : '/';
  const indexUrl =
    typeof options.indexUrl === 'string' && options.indexUrl.length > 0
      ? options.indexUrl
      : fallbackUrl.endsWith('/')
        ? `${fallbackUrl}index.html`
        : `${fallbackUrl}/index.html`;
  const offlineHtml =
    '<!doctype html><html lang="fr"><meta charset="utf-8"><title>Karascope hors-ligne</title><p>Karascope n’a pas encore été chargé en ligne. Reconnectez-vous puis rechargez la page.</p></html>';

  return `/* Service worker Karascope généré automatiquement — ne pas modifier à la main. */
const CACHE_PREFIX = ${JSON.stringify(cachePrefix)};
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};
const NAVIGATION_FALLBACK_URL = ${JSON.stringify(fallbackUrl)};
const INDEX_URL = ${JSON.stringify(indexUrl)};
const OFFLINE_HTML = ${JSON.stringify(offlineHtml)};
const PRECACHE_SET = new Set(PRECACHE_URLS);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => undefined),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

async function cachedNavigationFallback() {
  const fallback = await caches.match(NAVIGATION_FALLBACK_URL);
  if (fallback) return fallback;
  const indexFile = await caches.match(INDEX_URL);
  if (indexFile) return indexFile;
  return null;
}

function offlineResponse() {
  return new Response(OFFLINE_HTML, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  // Ne jamais intercepter les requêtes non GET (POST, PUT, etc.).
  if (!request || request.method !== 'GET') return;
  let url;
  try {
    url = new URL(request.url);
  } catch (_error) {
    return;
  }
  // Le cache est limité à la même origine que l'application.
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      // 1. Servir uniquement ce qui a été précaché explicitement.
      const cached = await caches.match(request);
      if (cached) return cached;
      if (PRECACHE_SET.has(url.pathname)) {
        const pathMatch = await caches.match(url.pathname);
        if (pathMatch) return pathMatch;
      }

      // 2. Navigation : coque précachée en priorité, réseau sinon, message hors-ligne en dernier recours.
      if (request.mode === 'navigate') {
        const shell = await cachedNavigationFallback();
        if (shell) return shell;
        try {
          return await fetch(request);
        } catch (_error) {
          return offlineResponse();
        }
      }

      // 3. Autres GET : réseau uniquement, sans cache.put (aucun audio importé mis en cache).
      try {
        return await fetch(request);
      } catch (_error) {
        return new Response('Ressource indisponible hors-ligne.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
    })(),
  );
});
`;
}
