import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// jsdom fournit un Blob que `structuredClone` (utilisé par fake-indexeddb) ne sait pas cloner.
// Le Blob natif de Node est compatible avec IndexedDB et expose la même API que celui du navigateur.
for (const target of [globalThis, typeof window !== 'undefined' ? window : undefined]) {
  if (!target) continue;
  Object.defineProperty(target, 'Blob', {
    value: NodeBlob,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(target, 'File', {
    value: NodeFile,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  cleanup();
});
