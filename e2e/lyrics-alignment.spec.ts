import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const SYNTHETIC_AUDIO = resolve('tools/chart/corpus/audio/melodie-trois-notes.wav');
const ALIGNED_CHART = resolve('e2e/fixtures/aligned-melody.chart.json');
const ALIGNED_LRC = resolve('e2e/fixtures/aligned-melody.lrc');

test.describe('Alignement syllabique importé et affiché — parcours Chromium (#78)', () => {
  test('importe un chart aligné et son LRC enrichi, puis affiche le résumé en session', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    await page.goto('/import');
    await page.setInputFiles('#import-audio', SYNTHETIC_AUDIO);
    await expect(page.getByTestId('import-audio-ok')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('import-next-audio').click();

    await page.setInputFiles('#import-chart', ALIGNED_CHART);
    await expect(page.getByTestId('import-chart-ok')).toContainText('3 note');
    await expect(page.getByTestId('import-alignment-ok')).toContainText(
      'Alignement syllabique : 1 ligne(s), 2 syllabe(s), 1 mélisme(s)',
    );

    await page.setInputFiles('#import-lrc', ALIGNED_LRC);
    await expect(page.getByTestId('import-lrc-ok')).toContainText('LRC valide');
    await expect(page.getByTestId('import-lrc-ok')).toContainText('1 ligne');
    await page.getByTestId('import-next-files').click();

    await expect(page.getByTestId('summary-alignment')).toContainText(
      '1 ligne(s), 2 syllabe(s), 1 mélisme(s)',
    );
    await expect(page.getByTestId('import-preview')).toContainText('Oh là');
    await page.getByTestId('import-save').click();

    await expect(page).toHaveURL(/\/session\?song=/, { timeout: 15_000 });
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'ready',
      { timeout: 15_000 },
    );
    await expect(page.getByTestId('session-song-title')).toContainText('Mélodie alignée');
    await expect(page.getByTestId('session-alignment-summary')).toContainText(
      'Alignement syllabique : 1 ligne(s), 2 syllabe(s), 1 mélisme(s)',
    );
    await expect(page.locator('.session-lyrics-panel')).toContainText('Oh là');
    expect(consoleErrors).toEqual([]);
  });
});
