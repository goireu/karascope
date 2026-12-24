import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compareHashes, hashDirectory } from './check-reproducibility.mjs';

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function directory(files) {
  const root = mkdtempSync(join(tmpdir(), 'karascope-repro-'));
  roots.push(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  return root;
}

describe('reproductibilité des builds (#51)', () => {
  it('calcule les empreintes et détecte une différence de contenu', async () => {
    const root = directory({ 'index.html': 'a', 'assets/app.js': 'v1' });
    const first = await hashDirectory(root);
    expect([...first.keys()]).toEqual(['assets/app.js', 'index.html']);
    expect(compareHashes(first, first)).toEqual([]);

    writeFileSync(join(root, 'assets/app.js'), 'v2');
    const second = await hashDirectory(root);
    expect(compareHashes(first, second)).toEqual([
      {
        file: 'assets/app.js',
        first: first.get('assets/app.js'),
        second: second.get('assets/app.js'),
      },
    ]);
  });
});
