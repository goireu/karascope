#!/usr/bin/env node
/**
 * Mesure la fluidité de l'écran Session dans Chromium avec le micro factice (#33).
 * Prérequis : `npm run build` et `npx playwright install chromium`.
 * Usage : npm run measure:session [-- --readings=3 --output=docs/session-performance.json]
 *
 * Le script démarre un serveur `vite preview` local, joue la démo plusieurs fois
 * avec la fixture E2E, puis consigne fps moyen, p95, pics > 33 ms, tâches longues,
 * mémoire et compteurs de rendu du canvas.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { E2E_FIXTURE_DIR, E2E_FIXTURE_NAME } from './generate-e2e-fixture.mjs';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key, value ?? 'true'];
  }),
);
const READINGS = Number(args.get('readings') ?? 3);
const OUTPUT = resolve(ROOT_DIR, args.get('output') ?? 'docs/session-performance.json');
const PORT = Number(args.get('port') ?? 4183);
const URL = `http://127.0.0.1:${PORT}/session`;
const FIXTURE = join(E2E_FIXTURE_DIR, E2E_FIXTURE_NAME);

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function waitForServer(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Le serveur démarre encore.
    }
    await sleep(250);
  }
  throw new Error(`Serveur de prévisualisation indisponible : ${url}`);
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function startPreview() {
  const child = spawn(
    'npm',
    ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PORT), '--bypass-lock'],
    {
      cwd: ROOT_DIR,
      detached: true,
      stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...process.env, NODE_ENV: 'production' },
    },
  );
  return child;
}

function stopPreview(child) {
  if (!child || child.killed) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      // Processus déjà terminé.
    }
  }
}

async function waitForStatus(page, status, timeoutMs = 90_000) {
  await page.waitForFunction(
    (expected) =>
      document
        .querySelector('[data-testid="session-screen"]')
        ?.getAttribute('data-session-status') === expected,
    status,
    { timeout: timeoutMs },
  );
}

async function beginSampling(page) {
  await page.evaluate(() => {
    const state = {
      active: true,
      start: performance.now(),
      frames: [],
      longTasks: [],
      memoryStart: performance.memory?.usedJSHeapSize ?? null,
    };
    window.__karascopePerf = state;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        state.longTasks.push({ start: entry.startTime, duration: entry.duration });
      }
    });
    try {
      observer.observe({ type: 'longtask', buffered: false });
    } catch {
      // PerformanceObserver longtask indisponible.
    }
    const tick = (now) => {
      if (!state.active) return;
      state.frames.push(now);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    window.__karascopePerfObserver = observer;
  });
}

async function endSampling(page) {
  return page.evaluate(() => {
    const state = window.__karascopePerf;
    state.active = false;
    window.__karascopePerfObserver?.disconnect();
    const end = performance.now();
    const frames = state.frames;
    const intervals = [];
    for (let i = 1; i < frames.length; i += 1) intervals.push(frames[i] - frames[i - 1]);
    const sorted = [...intervals].sort((a, b) => a - b);
    const elapsed = (end - state.start) / 1000;
    const mean = intervals.reduce((sum, value) => sum + value, 0) / Math.max(1, intervals.length);
    const over33 = intervals.filter((value) => value > 33.34).length;
    const memoryEnd = performance.memory?.usedJSHeapSize ?? null;
    const canvas = document.querySelector('[data-testid="pitch-lane-canvas"]');
    const progress = document.querySelector('[data-testid="session-progress"]');
    return {
      elapsedSeconds: elapsed,
      frames: frames.length,
      frameIntervals: intervals.length,
      fpsMean: 1000 / mean,
      frameMsMean: mean,
      frameMsP95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0,
      frameMsP99: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))] ?? 0,
      frameMsMax: sorted.at(-1) ?? 0,
      framesOver33Ms: over33,
      framesOver33Percent: (over33 / Math.max(1, intervals.length)) * 100,
      longTasks: state.longTasks,
      longTaskMaxMs: state.longTasks.reduce((max, task) => Math.max(max, task.duration), 0),
      memoryStartBytes: state.memoryStart,
      memoryEndBytes: memoryEnd,
      memoryDeltaBytes:
        state.memoryStart !== null && memoryEnd !== null ? memoryEnd - state.memoryStart : null,
      canvasRenderCount: Number(canvas?.dataset.renderCount ?? 0),
      finalDuration: Number(progress?.value ?? 0),
      dpr: Number(canvas?.dataset.pitchDpr ?? 0),
      voicePoints: Number(canvas?.dataset.voicePoints ?? 0),
      voicePointsDrawn: Number(canvas?.dataset.voicePointsDrawn ?? 0),
    };
  });
}

const preview = startPreview();
let browser;
try {
  await waitForServer(URL);
  browser = await chromium.launch({
    channel: 'chromium',
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${FIXTURE}`,
      '--autoplay-policy=no-user-gesture-required',
      '--enable-precise-memory-info',
    ],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 2,
    permissions: ['microphone'],
  });
  const page = await context.newPage();
  await page.goto(URL);
  await waitForStatus(page, 'ready', 30_000);
  await page.evaluate(() => {
    window.__karascopeErrors = [];
    window.addEventListener('error', (event) => window.__karascopeErrors.push(event.message));
    window.addEventListener('unhandledrejection', (event) =>
      window.__karascopeErrors.push(String(event.reason)),
    );
  });

  const readings = [];
  for (let index = 0; index < READINGS; index += 1) {
    if (index === 0) {
      await page.getByTestId('session-toggle').click();
      await waitForStatus(page, 'countdown', 15_000);
    } else {
      await page.getByTestId('session-toggle').click();
      await waitForStatus(page, 'countdown', 15_000);
    }
    await waitForStatus(page, 'playing', 15_000);
    await beginSampling(page);
    await waitForStatus(page, 'ended', 75_000);
    const metrics = await endSampling(page);
    const reading = {
      reading: index + 1,
      ...metrics,
      fpsMean: round(metrics.fpsMean),
      frameMsMean: round(metrics.frameMsMean),
      frameMsP95: round(metrics.frameMsP95),
      frameMsP99: round(metrics.frameMsP99),
      frameMsMax: round(metrics.frameMsMax),
      framesOver33Percent: round(metrics.framesOver33Percent, 3),
    };
    readings.push(reading);
    console.log(
      `Lecture ${index + 1}/${READINGS} : ${reading.fpsMean} fps moyen, p95 ${reading.frameMsP95} ms, ` +
        `${reading.framesOver33Ms} frames > 33 ms (${reading.framesOver33Percent} %), ` +
        `${reading.longTasks.length} tâche(s) longue(s), DPR ${reading.dpr}`,
    );
    await sleep(300);
  }

  const errors = await page.evaluate(() => window.__karascopeErrors ?? []);
  const report = {
    generatedAt: new Date().toISOString(),
    environment: {
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      browserVersion: browser.version(),
      userAgent: await page.evaluate(() => navigator.userAgent),
      viewport: '1280x900',
      deviceScaleFactor: 2,
      mode: 'Chromium headless (channel chromium), micro factice WAV 48 kHz',
    },
    demoDurationSeconds: 45,
    readingsRequested: READINGS,
    readings,
    averageFps:
      readings.reduce((sum, reading) => sum + reading.fpsMean, 0) / Math.max(1, readings.length),
    totalFramesOver33Ms: readings.reduce((sum, reading) => sum + reading.framesOver33Ms, 0),
    totalFramesOver33Percent:
      (readings.reduce((sum, reading) => sum + reading.framesOver33Ms, 0) /
        Math.max(
          1,
          readings.reduce((sum, reading) => sum + reading.frameIntervals, 0),
        )) *
      100,
    totalLongTasks: readings.reduce((sum, reading) => sum + reading.longTasks.length, 0),
    errors,
  };
  report.averageFps = round(report.averageFps);
  report.totalFramesOver33Percent = round(report.totalFramesOver33Percent, 3);
  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Rapport écrit dans ${OUTPUT}`);
  await context.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  stopPreview(preview);
}
