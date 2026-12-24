import { expect, test } from '@playwright/test';

test.describe('PWA hors-ligne et installation (#43)', () => {
  test('après un premier chargement en ligne, l’accueil et la session se chargent réseau coupé', async ({
    page,
    context,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'karascope.onboarding.v1',
        JSON.stringify({ onboardingDone: true, version: 1, micDenied: false }),
      );
    });
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: /Chantez juste/ })).toBeVisible();

    // Le manifeste est valide et le service worker prend le contrôle après le premier chargement.
    const manifest = await page.evaluate(async () => {
      const response = await fetch('/manifest.webmanifest');
      return response.json() as Promise<{
        name: string;
        short_name: string;
        theme_color: string;
        display: string;
        icons: Array<{ sizes: string; src: string }>;
      }>;
    });
    expect(manifest.short_name).toBe('Karascope');
    expect(manifest.theme_color).toBe('#0b1020');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.map((icon) => icon.sizes)).toEqual(
      expect.arrayContaining(['192x192', '512x512']),
    );

    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            if (!('serviceWorker' in navigator)) return false;
            await navigator.serviceWorker.ready;
            return Boolean(navigator.serviceWorker.controller);
          }),
        { timeout: 20_000 },
      )
      .toBe(true);

    const cachedPaths = await page.evaluate(async () => {
      const cacheNames = await caches.keys();
      const precacheName = cacheNames.find((name) => name.startsWith('karascope-precache-'));
      if (!precacheName) return [];
      const cache = await caches.open(precacheName);
      const requests = await cache.keys();
      return requests.map((request) => new URL(request.url).pathname);
    });
    expect(cachedPaths).toContain('/');
    expect(cachedPaths).toContain('/demo/au-clair-de-la-lune.wav');
    expect(cachedPaths).toContain('/manifest.webmanifest');
    expect(cachedPaths.some((path) => path.includes('audio-importe'))).toBe(false);

    // Réseau coupé : rechargement de l'accueil puis navigation serveur vers la session.
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { level: 1, name: /Chantez juste/ })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();

    await page.goto('/session', { waitUntil: 'domcontentloaded' });
    const screen = page.getByTestId('session-screen');
    await expect(screen).toHaveAttribute('data-session-status', 'ready', { timeout: 15_000 });
    await expect(page.getByTestId('session-song-title')).toHaveText('Au clair de la lune');
    await expect(page.getByTestId('pitch-lane-canvas')).toBeVisible();

    // La démo précachée se lance réellement hors-ligne.
    await page.getByTestId('session-toggle').click();
    await expect(screen).toHaveAttribute('data-session-status', 'countdown', {
      timeout: 10_000,
    });
    await expect(screen).toHaveAttribute('data-session-status', 'playing', { timeout: 12_000 });
    await page.getByTestId('session-toggle').click();
    await expect(screen).toHaveAttribute('data-session-status', 'paused', { timeout: 10_000 });
    expect(consoleErrors).toEqual([]);
  });
});
