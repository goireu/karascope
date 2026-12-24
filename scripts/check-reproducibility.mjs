#!/usr/bin/env node
/**
 * Construit deux fois le bundle de production et compare chaque fichier octet
 * par octet (SHA-256) pour vérifier la reproductibilité (#51).
 * Usage : npm run check:reproducible
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = process.cwd();

async function listFiles(root) {
  const files = [];
  async function walk(current) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = join(current, entry.name);
      if (entry.isDirectory()) await walk(absolute);
      else if (entry.isFile()) files.push(relative(root, absolute).split(sep).join('/'));
    }
  }
  await walk(root);
  return files.sort();
}

/** Calcule l'empreinte SHA-256 de chaque fichier d'un répertoire. */
export async function hashDirectory(root) {
  const files = await listFiles(root);
  const hashes = new Map();
  for (const file of files) {
    const content = await readFile(join(root, file));
    hashes.set(file, createHash('sha256').update(content).digest('hex'));
  }
  return hashes;
}

/** Compare deux cartes de hachages et retourne les différences. */
export function compareHashes(first, second) {
  const differences = [];
  const allFiles = new Set([...first.keys(), ...second.keys()]);
  for (const file of [...allFiles].sort()) {
    const left = first.get(file);
    const right = second.get(file);
    if (left !== right) {
      differences.push({ file, first: left ?? null, second: right ?? null });
    }
  }
  return differences;
}

function runBuild() {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('npm', ['run', 'build'], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      env: process.env,
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`npm run build a échoué avec le code ${code}.`));
    });
  });
}

async function main() {
  const distDir = resolve(ROOT_DIR, 'dist');
  await runBuild();
  const first = await hashDirectory(distDir);
  await runBuild();
  const second = await hashDirectory(distDir);
  const differences = compareHashes(first, second);
  if (differences.length > 0) {
    console.error('Builds non reproductibles — différences détectées :');
    for (const difference of differences) {
      console.error(`- ${difference.file} : ${difference.first} ≠ ${difference.second}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log(
    `Builds reproductibles : ${first.size} fichier(s) identiques octet pour octet sur deux constructions.`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
