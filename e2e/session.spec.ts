import { expect, test, type Page } from '@playwright/test';

interface SessionSample {
  status: string;
  position: number;
  targetMidi: number | null;
  voiceMidi: number | null;
  cents: number | null;
  justesseState: string;
  voicePoints: number;
  voicePointsDrawn: number;
  notesDrawn: number;
  canvasPosition: number;
}

async function readSample(page: Page): Promise<SessionSample> {
  return page.evaluate(() => {
    const screen = document.querySelector<HTMLElement>('[data-testid="session-screen"]');
    const indicator = document.querySelector<HTMLElement>('[data-testid="justesse-indicator"]');
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="pitch-lane-canvas"]');
    const progress = document.querySelector<HTMLInputElement>('[data-testid="session-progress"]');
    const numberOrNull = (value: string | undefined): number | null => {
      if (value === undefined || value === '') return null;
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };
    return {
      status: screen?.dataset.sessionStatus ?? '',
      position: Number(progress?.value ?? '0'),
      targetMidi: numberOrNull(indicator?.dataset.targetMidi),
      voiceMidi: numberOrNull(indicator?.dataset.voiceMidi),
      cents: numberOrNull(indicator?.dataset.cents),
      justesseState: indicator?.dataset.justesseState ?? '',
      voicePoints: Number(canvas?.dataset.voicePoints ?? '0'),
      voicePointsDrawn: Number(canvas?.dataset.voicePointsDrawn ?? '0'),
      notesDrawn: Number(canvas?.dataset.notesDrawn ?? '0'),
      canvasPosition: Number(canvas?.dataset.position ?? '0'),
    };
  });
}

test.describe('Session karaoké avec micro factice (#36)', () => {
  test('lit la démo, détecte la voix de la fixture et dessine la trace', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    await page.goto('/session');
    const screen = page.getByTestId('session-screen');
    await expect(screen).toHaveAttribute('data-session-status', 'ready', { timeout: 15_000 });
    await expect(page.getByTestId('session-song-title')).toHaveText('Au clair de la lune');

    await page.getByTestId('session-toggle').click();
    await expect(screen).toHaveAttribute('data-session-status', 'countdown', { timeout: 10_000 });
    await expect(page.getByTestId('session-countdown-value')).toHaveText('3');
    await expect(screen).toHaveAttribute('data-session-status', 'playing', { timeout: 12_000 });

    const samples: SessionSample[] = [];
    const deadline = Date.now() + 14_000;
    while (Date.now() < deadline) {
      const sample = await readSample(page);
      samples.push(sample);
      if (sample.position >= 11.2) break;
      await page.waitForTimeout(80);
    }

    const firstPlaying = samples[0];
    expect(firstPlaying?.status).toBe('playing');
    expect(samples.some((sample) => sample.notesDrawn > 0)).toBe(true);

    // Les premières notes de la démo (Do4, Ré4, Mi4, Ré4…) sont observées.
    const targetReadings: number[] = [];
    for (const sample of samples) {
      if (sample.targetMidi === null) continue;
      targetReadings.push(sample.targetMidi);
    }
    const targetSequence: number[] = [];
    for (let i = 0; i < samples.length; i += 1) {
      const value = samples[i]!.targetMidi;
      if (value !== null && targetSequence.at(-1) !== value) {
        targetSequence.push(value);
      }
    }
    expect(targetReadings.length).toBeGreaterThan(10);
    expect(targetSequence.slice(0, 4)).toEqual([60, 62, 64, 62]);

    // La voix de la fixture est détectée et comparée aux cibles MIDI de la démo.
    const voiced = samples.filter(
      (sample) => sample.voiceMidi !== null && sample.targetMidi !== null,
    );
    expect(voiced.length).toBeGreaterThan(10);
    const matching = voiced.filter(
      (sample) =>
        sample.voiceMidi !== null &&
        sample.targetMidi !== null &&
        Math.round(sample.voiceMidi) === sample.targetMidi &&
        sample.justesseState === 'juste',
    );
    expect(matching.length).toBeGreaterThan(5);
    expect(new Set(targetSequence).size).toBeGreaterThanOrEqual(3);
    // Les valeurs transitoires entre deux notes restent dans la tessiture de la fixture.
    expect(
      voiced.every(
        (sample) =>
          sample.voiceMidi !== null && sample.voiceMidi >= 54.5 && sample.voiceMidi <= 64.5,
      ),
    ).toBe(true);
    expect(samples.some((sample) => sample.justesseState === 'juste')).toBe(true);
    expect(samples.at(-1)!.position).toBeGreaterThan(10);

    // La trace de voix a reçu des points et le renderer en a dessiné.
    expect(samples.some((sample) => sample.voicePoints >= 3)).toBe(true);
    expect(samples.some((sample) => sample.voicePointsDrawn >= 2)).toBe(true);
    const canvas = page.getByTestId('pitch-lane-canvas');
    expect(Number(await canvas.getAttribute('data-voice-points'))).toBeGreaterThanOrEqual(3);
    expect(Number(await canvas.getAttribute('data-voice-points-drawn'))).toBeGreaterThanOrEqual(2);
    expect(Number(await canvas.getAttribute('data-notes-drawn'))).toBeGreaterThan(0);
    expect(await canvas.getAttribute('data-pitch-dpr')).toBe('2');

    // Le couloir suit la lecture (position du canvas cohérente avec le transport).
    expect(Math.abs(samples.at(-1)!.canvasPosition - samples.at(-1)!.position)).toBeLessThan(0.6);

    await page.getByTestId('session-toggle').click();
    await expect(screen).toHaveAttribute('data-session-status', 'paused', { timeout: 10_000 });
    expect(consoleErrors).toEqual([]);
  });
});
