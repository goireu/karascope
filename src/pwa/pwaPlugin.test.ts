import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pwaServiceWorkerPlugin } from '../../scripts/pwaPlugin.ts';

type PluginHooks = {
  apply?: string;
  configResolved?: (config: { root: string; base: string; build: { outDir: string } }) => void;
  closeBundle?: () => Promise<void>;
};

function cacheName(source: string): string | null {
  return source.match(/const CACHE_NAME = "([^"]+)";/)?.[1] ?? null;
}

describe('plugin Vite PWA — génération du service worker (#43)', () => {
  it('génère sw.js au build, l’exclut du précache et change de version avec le contenu', async () => {
    const root = mkdtempSync(join(tmpdir(), 'karascope-pwa-plugin-'));
    try {
      const outDir = join(root, 'out');
      mkdirSync(join(outDir, 'assets'), { recursive: true });
      mkdirSync(join(outDir, 'demo'), { recursive: true });
      writeFileSync(join(outDir, 'index.html'), '<!doctype html><div id="root"></div>');
      writeFileSync(join(outDir, 'assets', 'app-123.js'), 'console.log("v1");');
      writeFileSync(join(outDir, 'demo', 'au-clair-de-la-lune.wav'), 'RIFF-demo');
      writeFileSync(join(outDir, 'manifest.webmanifest'), '{"name":"Karascope"}');
      writeFileSync(join(outDir, 'sw.js'), 'ancien service worker');

      const plugin = pwaServiceWorkerPlugin() as unknown as PluginHooks;
      expect(plugin.apply).toBe('build');
      plugin.configResolved?.({ root, base: '/', build: { outDir: 'out' } });
      await plugin.closeBundle?.();
      const first = readFileSync(join(outDir, 'sw.js'), 'utf8');
      expect(first).toMatch(/Service worker Karascope généré/);
      expect(first).toContain('"/assets/app-123.js"');
      expect(first).toContain('"/demo/au-clair-de-la-lune.wav"');
      expect(first).toContain('"/manifest.webmanifest"');
      expect(first).toContain('"/"');
      expect(first).toContain('"/index.html"');
      expect(first).not.toContain('"/sw.js"');
      expect(first).not.toContain('ancien service worker');
      const firstCache = cacheName(first);
      expect(firstCache).toMatch(/^karascope-precache-[a-f0-9]{12}$/);

      // Une reconstruction sans changement produit la même version, sans inclure sw.js.
      await plugin.closeBundle?.();
      expect(cacheName(readFileSync(join(outDir, 'sw.js'), 'utf8'))).toBe(firstCache);

      // Un changement de contenu produit un nouveau nom de cache.
      writeFileSync(join(outDir, 'assets', 'app-123.js'), 'console.log("v2");');
      await plugin.closeBundle?.();
      const secondCache = cacheName(readFileSync(join(outDir, 'sw.js'), 'utf8'));
      expect(secondCache).toMatch(/^karascope-precache-[a-f0-9]{12}$/);
      expect(secondCache).not.toBe(firstCache);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('respecte une base de déploiement non racine', async () => {
    const root = mkdtempSync(join(tmpdir(), 'karascope-pwa-base-'));
    try {
      const outDir = join(root, 'dist');
      mkdirSync(join(outDir, 'assets'), { recursive: true });
      writeFileSync(join(outDir, 'index.html'), '<!doctype html>');
      writeFileSync(join(outDir, 'assets', 'app.js'), 'console.log(1);');
      const plugin = pwaServiceWorkerPlugin() as unknown as PluginHooks;
      plugin.configResolved?.({ root, base: '/karascope/', build: { outDir: 'dist' } });
      await plugin.closeBundle?.();
      const source = readFileSync(join(outDir, 'sw.js'), 'utf8');
      expect(source).toContain('"/karascope/"');
      expect(source).toContain('"/karascope/assets/app.js"');
      expect(source).toContain('const NAVIGATION_FALLBACK_URL = "/karascope/";');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
