import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { pwaServiceWorkerPlugin } from './scripts/pwaPlugin.ts';

function resolveBase(raw: string | undefined): string {
  const trimmed = (raw ?? '/').trim();
  if (trimmed.length === 0 || trimmed === '/') return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export default defineConfig({
  // Base de déploiement statique : `KARASCOPE_BASE=/karascope/ npm run build`
  // (ou `vite build --base=/karascope/`). `import.meta.env.BASE_URL` en dérive.
  base: resolveBase(process.env.KARASCOPE_BASE),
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
