#!/usr/bin/env node
/**
 * Vérifie le contenu d'un bundle de production avant publication (#51).
 * Usage : npm run verify:release [-- --dist=dist --base=/]
 *         KARASCOPE_BASE=/karascope/ npm run build
 *         npm run verify:release -- --dist=dist --base=/karascope/
 *
 * Le contrôle échoue si un fichier interdit (secret, .env, fixture E2E, test,
 * source map) est présent, si un fichier requis manque ou si les URLs du build
 * ne respectent pas la base de déploiement demandée.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = process.cwd();

const REQUIRED_FILES = [
  'index.html',
  'sw.js',
  'manifest.webmanifest',
  'favicon.svg',
  'exemple-chart.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'demo/au-clair-de-la-lune.chart.json',
  'demo/au-clair-de-la-lune.lrc',
  'demo/au-clair-de-la-lune.wav',
  'demo/CREDITS.md',
  'demo/manifest.json',
];

const TEXT_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.webmanifest',
  '.md',
  '.svg',
  '.txt',
]);

const SECRET_PATTERNS = [
  { name: 'clé privée PEM', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'clé AWS', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'jeton GitHub', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { name: 'clé Stripe live', pattern: /\bsk_live_[A-Za-z0-9]{16,}\b/ },
  {
    name: 'variable secrète Vite',
    pattern: /\bVITE_[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PRIVATE_KEY)\b/,
  },
];

const FORBIDDEN_NAME_PATTERNS = [
  { name: 'fichier .env', pattern: /(^|\/)\.env(?:\.|$)/i },
  { name: 'dossier .git', pattern: /(^|\/)\.git(\/|$)/ },
  { name: 'node_modules', pattern: /(^|\/)node_modules(\/|$)/ },
  { name: 'sources TypeScript', pattern: /\.(?:ts|tsx)$/ },
  { name: 'fichier de test', pattern: /\.(?:test|spec)\.[cm]?[jt]sx?$/ },
  { name: 'fixture E2E', pattern: /(^|\/)(?:e2e|fixtures?)(\/|$)/i },
  { name: 'audio factice de test', pattern: /voix-factice/i },
  { name: 'source map', pattern: /\.map$/ },
  { name: 'rapport de couverture', pattern: /(^|\/)coverage(\/|$)/ },
  { name: 'outil tools/chart', pattern: /(^|\/)tools\/chart(\/|$)/ },
  { name: 'code Python expérimental', pattern: /\.py$/i },
  {
    name: 'dossier de modèles ou poids',
    pattern: /(^|\/)(?:models?|weights?|poids|checkpoints?)(\/|$)/i,
  },
  { name: 'modèle ONNX expérimental', pattern: /\.onnx$/i },
  { name: 'module WASM expérimental', pattern: /\.wasm$/i },
  { name: 'poids PyTorch', pattern: /\.(?:pt|pth|ckpt)$/i },
  { name: 'poids SafeTensors', pattern: /\.safetensors$/i },
  { name: 'poids TensorFlow/Keras/TFLite', pattern: /\.(?:h5|tflite|pb)$/i },
  { name: 'sérialisation Python de modèle', pattern: /\.(?:pkl|pickle|joblib)$/i },
  { name: 'poids de modèle binaire', pattern: /\.bin$/i },
];

const FORBIDDEN_TEXT_PATTERNS = [
  { name: 'audio factice E2E', pattern: /voix-factice|e2e\/fixtures/i },
  { name: 'source map inline', pattern: /sourceMappingURL=/ },
  { name: 'marqueur de développement', pattern: /import\.meta\.env\.DEV/ },
];

function normalizeBase(raw) {
  const trimmed = (raw ?? '/').trim();
  if (trimmed.length === 0 || trimmed === '/') return '/';
  const leading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return leading.endsWith('/') ? leading : `${leading}/`;
}

async function listFiles(root) {
  const result = [];
  async function walk(current) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute);
      } else if (entry.isFile()) {
        result.push(relative(root, absolute).split(sep).join('/'));
      }
    }
  }
  await walk(root);
  return result.sort();
}

function parseAttributes(html) {
  const refs = [];
  const re = /(?:href|src)\s*=\s*["']([^"']+)["']/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    refs.push(match[1]);
  }
  return refs;
}

function parseSwConstant(source, name) {
  const match = source.match(new RegExp(`const ${name} = ("(?:[^"\\\\]|\\\\.)*");`));
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function parsePrecacheUrls(source) {
  const match = source.match(/const PRECACHE_URLS = (\[[\s\S]*?\]);/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

/**
 * Analyse un répertoire de build et retourne la liste des anomalies.
 * Exporté pour les tests ; le script CLI termine avec un code non nul en cas d'échec.
 */
export async function verifyReleaseDirectory(distDir, options = {}) {
  const base = normalizeBase(options.base);
  const errors = [];
  const root = resolve(distDir);

  let info;
  try {
    info = await stat(root);
  } catch {
    return { ok: false, base, files: [], errors: [`Répertoire de build introuvable : ${root}`] };
  }
  if (!info.isDirectory()) {
    return { ok: false, base, files: [], errors: [`Chemin de build invalide : ${root}`] };
  }

  const files = await listFiles(root);
  if (files.length === 0) {
    errors.push('Le répertoire de build est vide.');
  }

  for (const required of REQUIRED_FILES) {
    if (!files.includes(required)) {
      errors.push(`Fichier requis absent : ${required}`);
    }
  }

  const iconFiles = files.filter((file) => /^icons\/.+\.png$/.test(file));
  if (iconFiles.length < 3) {
    errors.push('Les trois icônes PWA PNG doivent être présentes dans icons/.');
  }
  if (!files.some((file) => /^assets\/karascope-worklet-[^/]+\.js$/.test(file))) {
    errors.push('Le module AudioWorklet généré (assets/karascope-worklet-*.js) est absent.');
  }
  if (!files.some((file) => /^assets\/index-[^/]+\.js$/.test(file))) {
    errors.push('Le bundle JavaScript principal (assets/index-*.js) est absent.');
  }
  if (!files.some((file) => /^assets\/index-[^/]+\.css$/.test(file))) {
    errors.push('La feuille de style principale (assets/index-*.css) est absente.');
  }

  const contents = new Map();
  let totalBytes = 0;
  for (const file of files) {
    const absolute = join(root, file);
    const fileStat = await stat(absolute);
    totalBytes += fileStat.size;
    for (const forbidden of FORBIDDEN_NAME_PATTERNS) {
      if (forbidden.pattern.test(file)) {
        errors.push(`Fichier interdit (${forbidden.name}) : ${file}`);
      }
    }
    const extension = file.includes('.') ? `.${file.split('.').pop().toLowerCase()}` : '';
    if (TEXT_EXTENSIONS.has(extension) && fileStat.size <= 8 * 1024 * 1024) {
      const text = await readFile(absolute, 'utf8');
      contents.set(file, text);
      for (const secret of SECRET_PATTERNS) {
        if (secret.pattern.test(text)) {
          errors.push(`Secret potentiel détecté (${secret.name}) dans ${file}`);
        }
      }
      for (const forbidden of FORBIDDEN_TEXT_PATTERNS) {
        if (forbidden.pattern.test(text)) {
          errors.push(`Contenu interdit (${forbidden.name}) dans ${file}`);
        }
      }
    }
  }

  const index = contents.get('index.html');
  if (index) {
    if (index.includes('%BASE_URL%')) {
      errors.push('index.html contient encore un marqueur %BASE_URL% non résolu.');
    }
    for (const ref of parseAttributes(index)) {
      if (ref.startsWith('/') && !ref.startsWith(base)) {
        errors.push(`URL d’index hors base ${base} : ${ref}`);
      }
      if (base !== '/' && ref.startsWith('/') && !ref.startsWith(base)) {
        errors.push(`URL d’index non préfixée par ${base} : ${ref}`);
      }
    }
    if (!index.includes(`${base}assets/`)) {
      errors.push(`index.html ne référence aucun asset sous ${base}assets/.`);
    }
  }

  const manifestText = contents.get('manifest.webmanifest');
  if (manifestText) {
    try {
      const manifest = JSON.parse(manifestText);
      if (manifest.start_url !== './' || manifest.scope !== './') {
        errors.push('Le manifeste doit utiliser start_url et scope relatifs (« ./ »).');
      }
      for (const icon of manifest.icons ?? []) {
        if (typeof icon.src !== 'string' || icon.src.startsWith('/')) {
          errors.push(`Icône de manifeste non relative : ${String(icon.src)}`);
        }
      }
    } catch {
      errors.push('manifest.webmanifest n’est pas un JSON valide.');
    }
  }

  const sw = contents.get('sw.js');
  if (sw) {
    const fallback = parseSwConstant(sw, 'NAVIGATION_FALLBACK_URL');
    const indexUrl = parseSwConstant(sw, 'INDEX_URL');
    const precache = parsePrecacheUrls(sw);
    if (fallback !== base) {
      errors.push(`NAVIGATION_FALLBACK_URL (${String(fallback)}) différent de la base ${base}.`);
    }
    if (indexUrl !== `${base}index.html`) {
      errors.push(`INDEX_URL (${String(indexUrl)}) différent de ${base}index.html.`);
    }
    if (!Array.isArray(precache)) {
      errors.push('PRECACHE_URLS illisible dans sw.js.');
    } else {
      if (!precache.includes(base)) errors.push(`Le précache ne contient pas la racine ${base}.`);
      for (const url of precache) {
        if (typeof url !== 'string' || !url.startsWith(base)) {
          errors.push(`URL de précache hors base ${base} : ${String(url)}`);
        }
      }
      if (precache.some((url) => typeof url === 'string' && url.endsWith('/sw.js'))) {
        errors.push('sw.js ne doit pas se précacher lui-même.');
      }
    }
  }

  return {
    ok: errors.length === 0,
    base,
    files,
    totalBytes,
    errors: Array.from(new Set(errors)),
  };
}

function parseCliArgs(argv) {
  const map = new Map();
  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/, '').split('=');
    map.set(key, value ?? 'true');
  }
  return map;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const distDir = resolve(ROOT_DIR, args.get('dist') ?? 'dist');
  const base = args.get('base') ?? process.env.KARASCOPE_BASE ?? '/';
  const result = await verifyReleaseDirectory(distDir, { base });
  if (!result.ok) {
    console.error(`Bundle de production invalide (${result.files.length} fichier(s)) :`);
    for (const error of result.errors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `Bundle de production valide : ${result.files.length} fichier(s), ${(result.totalBytes / 1024 / 1024).toFixed(2)} Mo, base ${result.base}.`,
  );
  console.log('Aucun secret, .env, fixture E2E, test, source, modèle/poids ou source map détecté.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
