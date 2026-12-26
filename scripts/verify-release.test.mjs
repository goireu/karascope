import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { verifyReleaseDirectory } from './verify-release.mjs';

const REQUIRED_FILES = {
  'index.html': null,
  'sw.js': null,
  'manifest.webmanifest': null,
  'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  'exemple-chart.json': '{}',
  'icons/icon-192.png': 'png',
  'icons/icon-512.png': 'png',
  'icons/icon-maskable-512.png': 'png',
  'demo/au-clair-de-la-lune.chart.json': '{}',
  'demo/au-clair-de-la-lune.lrc': '[00:01.00]Test',
  'demo/au-clair-de-la-lune.wav': 'RIFF',
  'demo/CREDITS.md': '# Crédits',
  'demo/manifest.json': '{}',
  'assets/index-abc123.js': 'console.log("ok");',
  'assets/index-abc123.css': 'body{}',
  'assets/karascope-worklet-abc123.js': '// worklet',
};

function createBundle(base = '/') {
  const root = mkdtempSync(join(tmpdir(), 'karascope-release-'));
  const files = { ...REQUIRED_FILES };
  files['index.html'] =
    `<!doctype html><link rel="manifest" href="${base}manifest.webmanifest" /><link rel="icon" href="${base}favicon.svg" /><script src="${base}assets/index-abc123.js"></script><link rel="stylesheet" href="${base}assets/index-abc123.css" />`;
  files['sw.js'] =
    `const PRECACHE_URLS = ${JSON.stringify([base, `${base}index.html`, `${base}assets/index-abc123.js`])};
const NAVIGATION_FALLBACK_URL = ${JSON.stringify(base)};
const INDEX_URL = ${JSON.stringify(`${base}index.html`)};`;
  files['manifest.webmanifest'] = JSON.stringify({
    start_url: './',
    scope: './',
    icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
  });
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), content ?? '');
  }
  return root;
}

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function bundle(base = '/') {
  const root = createBundle(base);
  roots.push(root);
  return root;
}

describe('vérification du bundle de production (#51)', () => {
  it('accepte un bundle complet à la racine et sous un sous-chemin', async () => {
    const root = await verifyReleaseDirectory(bundle('/'), { base: '/' });
    expect(root.ok).toBe(true);
    expect(root.errors).toEqual([]);
    expect(root.files).toContain('sw.js');

    const subpath = await verifyReleaseDirectory(bundle('/karascope/'), {
      base: '/karascope/',
    });
    expect(subpath.ok).toBe(true);
    expect(subpath.errors).toEqual([]);
  });

  it('refuse les secrets, .env, fixtures E2E, sources et source maps', async () => {
    const root = bundle();
    writeFileSync(join(root, '.env'), 'SECRET=1');
    writeFileSync(join(root, 'assets', 'index-abc123.js.map'), '{}');
    writeFileSync(join(root, 'assets', 'index-abc123.js.test.ts'), '');
    writeFileSync(join(root, 'e2e-fixture.wav'), 'x');
    writeFileSync(
      join(root, 'assets', 'index-abc123.js'),
      'const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";',
    );
    const result = await verifyReleaseDirectory(root, { base: '/' });
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toMatch(/\.env/);
    expect(result.errors.join('\n')).toMatch(/source map/);
    expect(result.errors.join('\n')).toMatch(/secret potentiel|jeton GitHub/i);
    expect(result.errors.join('\n')).toMatch(/fixture E2E|fichier de test/);
  });

  it("refuse tout code d'étude Python/WASM/ONNX dans le bundle (#58)", async () => {
    const root = bundle();
    mkdirSync(join(root, 'tools', 'chart'), { recursive: true });
    writeFileSync(join(root, 'tools', 'chart', 'extract.py'), 'print(1)');
    mkdirSync(join(root, 'assets'), { recursive: true });
    writeFileSync(join(root, 'assets', 'crepe_onnx_tiny.onnx'), 'onnx');
    writeFileSync(join(root, 'assets', 'experimental.wasm'), 'wasm');
    const result = await verifyReleaseDirectory(root, { base: '/' });
    expect(result.ok).toBe(false);
    const errors = result.errors.join('\n');
    expect(errors).toMatch(/outil tools\/chart/);
    expect(errors).toMatch(/code Python expérimental/);
    expect(errors).toMatch(/modèle ONNX expérimental/);
    expect(errors).toMatch(/module WASM expérimental/);
  });

  it('refuse les poids et modèles Demucs/CREPE même avec des extensions variées (#71)', async () => {
    const root = bundle();
    for (const file of [
      'assets/htdemucs.pt',
      'assets/crepe.pth',
      'assets/checkpoint.ckpt',
      'assets/crepe.safetensors',
      'assets/model.h5',
      'assets/model.tflite',
      'assets/frozen.pb',
      'assets/weights.bin',
      'assets/scaler.pkl',
      'assets/scaler.pickle',
      'assets/scaler.joblib',
      'models/htdemucs/config.json',
      'weights/placeholder.txt',
      'poids/demucs.txt',
      'checkpoints/crepe.txt',
    ]) {
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), 'poids');
    }
    const result = await verifyReleaseDirectory(root, { base: '/' });
    expect(result.ok).toBe(false);
    const errors = result.errors.join('\n');
    expect(errors).toMatch(/poids PyTorch/);
    expect(errors).toMatch(/poids SafeTensors/);
    expect(errors).toMatch(/poids TensorFlow\/Keras\/TFLite/);
    expect(errors).toMatch(/sérialisation Python de modèle/);
    expect(errors).toMatch(/poids de modèle binaire/);
    expect(errors).toMatch(/dossier de modèles ou poids/);
    expect(errors).toContain('assets/htdemucs.pt');
    expect(errors).toContain('assets/crepe.safetensors');
    expect(errors).toContain('models/htdemucs/config.json');
  });

  it('refuse une base incohérente, un manifeste absolu ou un marqueur non résolu', async () => {
    const root = bundle('/');
    writeFileSync(
      join(root, 'index.html'),
      '<link rel="manifest" href="/manifest.webmanifest" /><script src="/assets/index-abc123.js"></script>',
    );
    writeFileSync(
      join(root, 'manifest.webmanifest'),
      JSON.stringify({ start_url: '/', scope: '/', icons: [{ src: '/icons/a.png' }] }),
    );
    const result = await verifyReleaseDirectory(root, { base: '/karascope/' });
    expect(result.ok).toBe(false);
    const text = result.errors.join('\n');
    expect(text).toMatch(/hors base \/karascope\//);
    expect(text).toMatch(/start_url et scope relatifs/);
    expect(text).toMatch(/Icône de manifeste non relative/);
    expect(text).toMatch(/NAVIGATION_FALLBACK_URL/);
  });

  it('signale les fichiers requis manquants', async () => {
    const root = bundle();
    rmSync(join(root, 'sw.js'));
    const result = await verifyReleaseDirectory(root, { base: '/' });
    expect(result.ok).toBe(false);
    expect(result.errors).toContain('Fichier requis absent : sw.js');
  });
});
