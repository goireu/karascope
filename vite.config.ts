import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { pwaServiceWorkerPlugin } from './scripts/pwaPlugin.ts';

export default defineConfig({
  plugins: [react(), pwaServiceWorkerPlugin()],
  server: {
    port: 5173,
  },
  preview: {
    port: 4173,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}', 'scripts/**/*.test.mjs'],
    css: false,
    fsModuleCache: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.{test,spec}.{ts,tsx}',
        'src/test/**',
        'src/app/main.tsx',
        'src/**/index.ts',
      ],
    },
  },
});
