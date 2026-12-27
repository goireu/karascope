import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const DEMO_AUDIO = resolve('public/demo/au-clair-de-la-lune.wav');
const SILENCE_AUDIO = resolve('tools/chart/corpus/audio/controle-silence-bruit.wav');

async function expectRemovedControlsAbsent(page: Page): Promise<void> {
  await expect(page.locator('#import-chart')).toHaveCount(0);
  await expect(page.getByTestId('import-midi-panel')).toHaveCount(0);
  await expect(page.getByTestId('open-lrc-assistant')).toHaveCount(0);
  await expect(page.getByTestId('lrc-sync-assistant')).toHaveCount(0);
  await expect(page.getByTestId('example-chart-download')).toHaveCount(0);
  await expect(page.getByText(/Import MIDI/i)).toHaveCount(0);
  await expect(page.getByText(/tap-to-sync/i)).toHaveCount(0);
}

async function openFileStep(page: Page): Promise<void> {
  await page.goto('/import');
  await expect(page.getByTestId('import-next-audio')).toBeDisabled();
  await expect(page.getByTestId('audio-required')).toContainText(/obligatoire/);
  await expectRemovedControlsAbsent(page);
  await page.setInputFiles('#import-audio', DEMO_AUDIO);
  await expect(page.getByTestId('import-audio-ok')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('import-next-audio').click();
  await expect(page.getByTestId('import-step-files')).toBeVisible();
  await expect(page.getByTestId('lrc-required')).toContainText(/obligatoires/);
  await expect(page.getByTestId('import-next-files')).toBeDisabled();
  await expectRemovedControlsAbsent(page);
}

test.describe('Import SRT et filtrage des paroles — parcours Chromium', () => {
  test('importe un .srt filtré et l’affiche dans la session', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    await openFileStep(page);

    const srt = [
      '\uFEFF1',
      '00:00:00,500 --> 00:00:02,000 X1:100',
      '<i>Bonjour</i> 😀 le monde',
      '',
      '2',
      '00:00:07.500 --> 00:00:09.000',
      'L’été &amp; l’hiver ❤️',
      '',
    ].join('\r\n');
    await page.setInputFiles('#import-lrc', {
      name: 'paroles.srt',
      mimeType: 'application/x-subrip',
      buffer: Buffer.from(srt, 'utf8'),
    });
    await expect(page.getByTestId('import-lrc-ok')).toContainText('SRT valide');
    await expect(page.getByTestId('import-lrc-ok')).toContainText('2 ligne');
    expect(await page.locator('#import-lrc').getAttribute('accept')).toContain('.srt');
    await page.locator('#import-title').fill('Chanson SRT');
    await page.getByTestId('import-next-files').click();
    await expect(page.getByTestId('import-step-summary')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('summary-notes')).not.toContainText('0 note');

    await expect(page.getByTestId('summary-lrc')).toContainText('SRT');
    const preview = page.getByTestId('import-preview');
    await expect(preview).toContainText('Bonjour le monde');
    await expect(preview).toContainText('L’été & l’hiver');
    await expect(preview).not.toContainText('😀');
    await expect(preview).not.toContainText('<i>');

    await page.getByTestId('import-save').click();
    await expect(page).toHaveURL(/\/session\?song=/, { timeout: 15_000 });
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'ready',
      { timeout: 15_000 },
    );
    const lyricsPanel = page.locator('.session-lyrics-panel');
    await expect(lyricsPanel).toContainText('Bonjour le monde');
    await expect(lyricsPanel).not.toContainText('😀');
    await expect(lyricsPanel).not.toContainText('<i>');
    expect(consoleErrors).toEqual([]);
  });

  test('signale un SRT invalide et laisse l’import LRC filtré fonctionnel', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    await openFileStep(page);

    await page.setInputFiles('#import-lrc', {
      name: 'casse.srt',
      mimeType: 'text/plain',
      buffer: Buffer.from('00:00:aa,000 --> 00:00:02,000\nTexte', 'utf8'),
    });
    await expect(page.getByRole('alert')).toContainText(/horodatage invalide/);
    await expect(page.getByTestId('import-next-files')).toBeDisabled();

    await page.setInputFiles('#import-lrc', {
      name: 'emoji.srt',
      mimeType: 'text/plain',
      buffer: Buffer.from('00:00:01,000 --> 00:00:02,000\n🎉✨', 'utf8'),
    });
    await expect(page.getByRole('alert')).toContainText(/aucun cue exploitable/);
    await expect(page.getByTestId('import-next-files')).toBeDisabled();

    const lrc = '[00:00.50]LRC <i>filtré</i> 😀\n[00:04.00]Deuxième vers ❤️\n';
    await page.setInputFiles('#import-lrc', {
      name: 'paroles.lrc',
      mimeType: 'text/plain',
      buffer: Buffer.from(lrc, 'utf8'),
    });
    await expect(page.getByTestId('import-lrc-ok')).toContainText('LRC valide');
    await expect(page.getByTestId('import-lrc-ok')).toContainText('2 ligne');
    await page.locator('#import-title').fill('Chanson LRC');
    await page.getByTestId('import-next-files').click();
    await expect(page.getByTestId('import-step-summary')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('summary-lrc')).toContainText('LRC');
    await expect(page.getByTestId('import-preview')).toContainText('LRC filtré');
    await expect(page.getByTestId('import-preview')).not.toContainText('😀');

    await page.getByTestId('import-save').click();
    await expect(page).toHaveURL(/\/session\?song=/, { timeout: 15_000 });
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'ready',
      { timeout: 15_000 },
    );
    await expect(page.locator('.session-lyrics-panel')).toContainText('LRC filtré');
    await expect(page.locator('.session-lyrics-panel')).not.toContainText('😀');
    expect(consoleErrors).toEqual([]);
  });

  test('bloque sans titre puis affiche une erreur française claire si aucune voix n’est détectée', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    await page.goto('/import');
    await page.setInputFiles('#import-audio', SILENCE_AUDIO);
    await expect(page.getByTestId('import-audio-ok')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('import-next-audio').click();

    await page.setInputFiles('#import-lrc', {
      name: 'sans-titre.lrc',
      mimeType: 'text/plain',
      buffer: Buffer.from('[00:00.00]Première ligne\n[00:01.00]Deuxième ligne\n', 'utf8'),
    });
    await expect(page.getByTestId('import-lrc-ok')).toContainText('LRC valide');
    await expect(page.getByTestId('import-next-files')).toBeDisabled();
    await page.locator('#import-title').fill('Essai sans voix');
    await expect(page.getByTestId('import-next-files')).toBeEnabled();
    await page.getByTestId('import-next-files').click();

    const error = page.getByTestId('import-generation-error');
    await expect(error).toBeVisible({ timeout: 30_000 });
    await expect(error).toContainText(/Génération impossible/);
    await expect(error).toContainText(/silencieux|Aucune voix chantée/i);
    await expect(page.getByTestId('import-generation-retry')).toBeVisible();
    await expect(page.getByTestId('import-step-summary')).toHaveCount(0);
    await expect(page.getByTestId('import-step-files')).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });
});
