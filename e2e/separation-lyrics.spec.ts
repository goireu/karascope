import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const ALIGNED_LRC = resolve('e2e/fixtures/aligned-melody.lrc');
const SYNTHETIC_AUDIO = resolve('tools/chart/corpus/audio/melodie-trois-notes.wav');

function playhead(page: Page) {
  return page.getByTestId('session-progress');
}

async function seekTo(page: Page, seconds: number): Promise<void> {
  await playhead(page).evaluate((node, value) => {
    const input = node as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, seconds);
}

/** Écrit un WAV PCM mono 16 bits avec une sinusoïde de fréquence distincte. */
function writeSineWav(path: string, frequency: number, durationSeconds = 1.5): void {
  const sampleRate = 16000;
  const samples = Math.floor(sampleRate * durationSeconds);
  const dataBytes = samples * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);
  for (let index = 0; index < samples; index += 1) {
    const value = Math.round(
      0.4 * 32767 * Math.sin((2 * Math.PI * frequency * index) / sampleRate),
    );
    buffer.writeInt16LE(value, 44 + index * 2);
  }
  writeFileSync(path, buffer);
}

test.describe('Séparation voix/instrumental et paroles synchronisées — parcours Chromium (#81, #82)', () => {
  test('importe les deux stems, génère depuis la voix seule et joue l’instrumental', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    const vocalPath = test.info().outputPath('vocals.wav');
    const instrumentalPath = test.info().outputPath('instrumental.wav');
    const lrcPath = test.info().outputPath('deux-stems.lrc');
    writeSineWav(vocalPath, 440);
    writeSineWav(instrumentalPath, 110);
    writeFileSync(lrcPath, '[00:00.00]Bonjour le monde\n[00:00.80]Encore une fois\n');

    await page.goto('/import');
    // L'audio principal est l'instrumental ; la voix isolée est fournie à côté.
    await page.setInputFiles('#import-audio', instrumentalPath);
    await expect(page.getByTestId('import-audio-ok')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('import-next-audio').click();

    // Sans stem voix : repli explicite, aucune mention d’IA.
    const status = page.getByTestId('import-separation-status');
    await expect(status).toHaveAttribute('data-separation-status', 'fallback');
    await expect(status).toContainText('Repli explicite');
    await expect(status).not.toContainText(/\bIA\b/);

    await page.setInputFiles('#import-vocal', vocalPath);
    await expect(page.getByTestId('import-vocal-ok')).toContainText('vocals.wav', {
      timeout: 30_000,
    });
    await expect(status).toHaveAttribute('data-separation-status', 'separated');
    await expect(status).toContainText('Séparation réelle');

    await page.getByLabel(/Titre de la chanson/).fill('Deux stems');
    await page.setInputFiles('#import-lrc', lrcPath);
    await expect(page.getByTestId('import-lrc-ok')).toContainText('LRC valide');
    await page.getByTestId('import-next-files').click();
    await expect(page.getByTestId('import-step-summary')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('summary-chart-source')).toContainText('vocals.wav');
    await expect(page.getByTestId('summary-separation')).toHaveAttribute(
      'data-separation-status',
      'separated',
    );
    await page.getByTestId('import-save').click();

    await expect(page).toHaveURL(/\/session\?song=/, { timeout: 15_000 });
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'ready',
      { timeout: 15_000 },
    );
    await expect(page.getByTestId('session-playback-stream')).toContainText(
      /Lecture : instrumental|Voix isolée, lecture instrumental/,
    );
    await expect(page.getByTestId('session-separation-fallback')).toHaveCount(0);

    // La bibliothèque expose le flux voix isolé (l'instrumental sert d'audio principal).
    await page.goto('/');
    // Le parcours de première visite est ignoré pour accéder à la bibliothèque.
    const skip = page.getByRole('button', { name: /Passer l’installation|Passer/ });
    if (await skip.isVisible().catch(() => false)) {
      await skip.click();
    }
    await expect(
      page.locator('[data-testid^="library-vocal-"]').filter({ hasText: 'Voix isolée' }),
    ).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });

  test('met en évidence la ligne/syllabe active et se resynchronise après pause et recherche', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    // Repère synthétique de 12 s : deux lignes bornées, avec une plage de silence.
    const longAudio = test.info().outputPath('long.wav');
    const longLrc = test.info().outputPath('long.lrc');
    writeSineWav(longAudio, 220, 12);
    writeFileSync(longLrc, '[00:00.00]Oh là\n[00:06.00]Fin\n');

    await page.goto('/import');
    await page.setInputFiles('#import-audio', longAudio);
    await expect(page.getByTestId('import-audio-ok')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('import-next-audio').click();
    await page.getByLabel(/Titre de la chanson/).fill('Alignée E2E');
    await page.setInputFiles('#import-lrc', longLrc);
    await expect(page.getByTestId('import-lrc-ok')).toContainText('LRC valide');
    await page.getByTestId('import-next-files').click();
    await expect(page.getByTestId('import-step-summary')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('import-save').click();
    await expect(page).toHaveURL(/\/session\?song=/, { timeout: 15_000 });
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'ready',
      { timeout: 15_000 },
    );

    // Repère non coloré : la ligne courante porte `aria-current` et un badge texte.
    await seekTo(page, 1);
    const current = page.getByTestId('lyrics-current');
    await expect(current).toHaveAttribute('aria-current', 'true');
    await expect(current).toContainText('Maintenant');
    await expect(current).toContainText('Oh là');
    await expect(current).toHaveAttribute('data-lyric-state', 'current');
    await expect(page.getByTestId('lyrics-next')).toContainText('Suivant');

    // Lecture : la ligne suivante devient active au bon moment.
    await page.getByTestId('session-toggle').click();
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'playing',
    );
    await seekTo(page, 6.2);
    await expect(page.getByTestId('lyrics-current')).toContainText('Fin', { timeout: 10_000 });

    // Pause : la ligne reste affichée sans avancer.
    await page.getByTestId('session-toggle').click();
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'paused',
    );
    await expect(page.getByTestId('lyrics-current')).toContainText('Fin');

    // Recherche en arrière : resynchronisation immédiate.
    await seekTo(page, 0.5);
    await expect(page.getByTestId('lyrics-current')).toContainText('Oh là', { timeout: 10_000 });
    await expect(page.getByTestId('lyrics-current')).toHaveAttribute('aria-current', 'true');

    // Recherche après la dernière ligne d'un LRC simple : la dernière ligne reste
    // active jusqu'au début de la suivante (aucune suivante) sans saut incorrect.
    await seekTo(page, 9);
    await expect(page.getByTestId('lyrics-current')).toContainText('Fin', { timeout: 10_000 });
    expect(consoleErrors).toEqual([]);
  });

  test('suit les syllabes alignées et les mélismes avec aria-current', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    await page.goto('/import');
    await page.setInputFiles('#import-audio', SYNTHETIC_AUDIO);
    await expect(page.getByTestId('import-audio-ok')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('import-next-audio').click();
    await page.getByLabel(/Titre de la chanson/).fill('Mélodie alignée E2E');
    await page.setInputFiles('#import-lrc', ALIGNED_LRC);
    await expect(page.getByTestId('import-lrc-ok')).toContainText('LRC valide');
    await page.getByTestId('import-next-files').click();
    await expect(page.getByTestId('import-step-summary')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('import-save').click();
    await expect(page).toHaveURL(/\/session\?song=/, { timeout: 15_000 });
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'ready',
      { timeout: 15_000 },
    );
    // L'alignement syllabique est rendu en syllabes individuelles.
    const syllables = page.getByTestId('lyrics-syllable');
    await expect(syllables).toHaveCount(2);
    await expect(syllables.first()).toHaveText('Oh');
    await expect(syllables.first()).toHaveAttribute('data-melisma', 'false');
    await expect(syllables.nth(1)).toHaveText('là');
    await expect(syllables.nth(1)).toHaveAttribute('data-melisma', 'true');
    await expect(page.getByTestId('lyrics-current')).toHaveAttribute('data-has-syllables', 'true');
    expect(consoleErrors).toEqual([]);
  });
});
