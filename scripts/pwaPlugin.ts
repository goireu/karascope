import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';
import {
  buildPrecacheUrls,
  buildServiceWorkerSource,
  PWA_CACHE_PREFIX,
  PWA_SW_FILENAME,
} from '../src/pwa/serviceWorkerSource.ts';

export interface PwaServiceWorkerPluginOptions {
  cachePrefix?: string;
}

async function collectFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const absolute = join(root, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectFiles(absolute);
      for (const file of nested) {
        files.push(`${entry.name}/${file}`);
      }
    } else if (entry.isFile()) {
      const rel = relative(root, absolute).split(sep).join('/');
      files.push(rel);
    }
  }
  return files.sort();
}

/**
 * Plugin Vite (build uniquement) : génère `sw.js` avec la liste explicite des
 * fichiers de la coque et de la démo, une empreinte de build pour le nom du cache
 * et supprime les anciens caches à l'activation. Le mode développement n'émet
 * aucun service worker.
 */
export function pwaServiceWorkerPlugin(options: PwaServiceWorkerPluginOptions = {}): Plugin {
  let outDirAbsolute = resolve(process.cwd(), 'dist');
  let base = '/';

  return {
    name: 'karascope-pwa-service-worker',
    apply: 'build',
    configResolved(config: ResolvedConfig) {
      outDirAbsolute = resolve(config.root, config.build.outDir);
      base = config.base ?? '/';
    },
    async closeBundle() {
      const allFiles = await collectFiles(outDirAbsolute);
      const files = allFiles.filter((file) => file !== PWA_SW_FILENAME);
      const precacheUrls = buildPrecacheUrls(files, base);
      const hash = createHash('sha256');
      for (const file of files) {
        hash.update(file);
        hash.update('\0');
        hash.update(await readFile(join(outDirAbsolute, file)));
        hash.update('\0');
      }
      const version = hash.digest('hex').slice(0, 12);
      const normalizedBase = base.endsWith('/') ? base : `${base}/`;
      const source = buildServiceWorkerSource({
        cachePrefix: options.cachePrefix ?? PWA_CACHE_PREFIX,
        version,
        precacheUrls,
        navigationFallbackUrl: normalizedBase,
        indexUrl: `${normalizedBase}index.html`,
      });
      await writeFile(join(outDirAbsolute, PWA_SW_FILENAME), source, 'utf8');
    },
  };
}
