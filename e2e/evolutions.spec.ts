import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const DEMO_AUDIO = resolve('public/demo/au-clair-de-la-lune.wav');
const DEMO_CHART = resolve('public/demo/au-clair-de-la-lune.chart.json');

async function startDemo(page: Page): Promise<void> {
  await page.goto('/session');
  const screen = page.getByTestId('session-screen');
  await expect(screen).toHaveAttribute('data-session-status', 'ready', { timeout: 15_000 });
  await expect(page.getByTestId('session-song-title')).toHaveText('Au clair de la lune');
  await page.getByTestId('session-toggle').click();
  await expect(screen).toHaveAttribute('data-session-status', 'playing', { timeout: 15_000 });
}

async function setAssistantClock(page: Page, seconds: number): Promise<void> {
  await page.getByTestId('lrc-assistant-audio').evaluate((node, time) => {
    const audio = node as HTMLAudioElement;
    audio.currentTime = time;
    audio.dispatchEvent(new Event('timeupdate', { bubbles: true }));
  }, seconds);
}

test.describe('Évolutions après la v1.0 (#59–#64) — parcours Chromium', () => {
  test('score en direct, transposition, bilan de fin et Rejouer', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    await startDemo(page);

    // Score : la voix factice produit des trames fiables et un score non trompeur.
    const scorePanel = page.getByTestId('score-panel');
    await expect
      .poll(() => scorePanel.getAttribute('data-reliable-voice'), { timeout: 15_000 })
      .toBe('true');
    await expect
      .poll(async () => Number(await scorePanel.getAttribute('data-target-frames')), {
        timeout: 15_000,
      })
      .toBeGreaterThan(0);
    await expect(scorePanel.getByTestId('score-value')).toContainText('%');
    await expect(scorePanel.getByTestId('score-combo')).toContainText(/Série \d+/);

    // Transposition : +2 puis −3 sans changer le tempo ni quitter la lecture.
    await page.getByTestId('session-transpose').selectOption('2');
    const transposeSetting = page.getByTestId('session-transpose-setting');
    await expect(transposeSetting).toHaveAttribute('data-transpose-semitones', '2', {
      timeout: 15_000,
    });
    await expect(transposeSetting).toHaveAttribute('data-transpose-pending', 'false');
    await expect(page.getByTestId('transpose-status')).toContainText(/Transposition \+2/);
    await expect(page.getByTestId('transpose-status')).toContainText(/tempo et durée inchangés/);
    await page.getByTestId('session-transpose').selectOption('-3');
    await expect(transposeSetting).toHaveAttribute('data-transpose-semitones', '-3', {
      timeout: 15_000,
    });
    await expect(transposeSetting).toHaveAttribute('data-transpose-pending', 'false');
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'playing',
    );

    // Fin de chanson : recherche près de la fin puis bilan local complet.
    await page.getByTestId('session-progress').evaluate((node) => {
      const input = node as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, '44.8');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'ended',
      { timeout: 10_000 },
    );
    const summary = page.getByTestId('song-summary');
    await expect(summary).toBeVisible();
    await expect(summary).toHaveAttribute('data-has-voice', 'true');
    await expect(page.getByTestId('summary-score')).toContainText('%');
    await expect(page.getByTestId('summary-just-time')).toContainText('%');
    await expect(page.getByTestId('summary-best-combo')).not.toHaveText('—');
    const preview = page.getByTestId('summary-preview');
    await expect(preview).toBeVisible();
    expect(Number(await preview.getAttribute('data-note-count'))).toBeGreaterThan(0);
    expect(await preview.locator('[data-shape="target-note"]').count()).toBeGreaterThan(0);
    await expect(page.getByTestId('summary-replay')).toBeVisible();
    await expect(page.getByTestId('summary-home')).toBeVisible();

    // Rejouer efface le bilan et relance un compte à rebours depuis le début.
    await page.getByTestId('summary-replay').click();
    await expect(page.getByTestId('song-summary')).not.toBeVisible();
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'countdown',
      { timeout: 10_000 },
    );
    await page.getByTestId('session-toggle').click();
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'paused',
    );
    expect(consoleErrors).toEqual([]);
  });

  test('boucle A-B : refus de B avant A, compte à rebours, retour à A et effacement', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    await startDemo(page);
    const loop = page.getByTestId('session-loop');

    // B avant A : refus clair, aucun point enregistré.
    await page.keyboard.press('b');
    await expect(page.getByTestId('loop-error')).toContainText(/Définissez d’abord le point A/);
    await expect(loop).toHaveAttribute('data-loop-b', '');
    await expect(page.getByTestId('loop-status')).toHaveText('Boucle inactive');

    // A puis B via les raccourcis dédiés.
    await page.keyboard.press('a');
    await expect(loop).not.toHaveAttribute('data-loop-a', '');
    const pointA = Number(await loop.getAttribute('data-loop-a'));
    expect(pointA).toBeGreaterThanOrEqual(0);
    await page.waitForTimeout(900);
    await page.keyboard.press('b');
    await expect(loop).toHaveAttribute('data-loop-active', 'true');
    const pointB = Number(await loop.getAttribute('data-loop-b'));
    expect(pointB).toBeGreaterThan(pointA);
    await expect(page.getByTestId('loop-status')).toHaveText('Boucle active');
    await expect(page.getByTestId('loop-a-value')).not.toHaveText('Non défini');
    await expect(page.getByTestId('loop-b-value')).not.toHaveText('Non défini');

    // À B : compte à rebours visible puis retour à A avec fondu et reprise.
    await expect(loop).not.toHaveAttribute('data-loop-countdown', '', { timeout: 8_000 });
    await expect(page.getByTestId('loop-return-status')).toContainText(/Retour au point A dans/);
    await expect(page.getByTestId('loop-countdown')).toBeVisible();
    await expect(loop).toHaveAttribute('data-loop-countdown', '', { timeout: 8_000 });
    await expect
      .poll(async () => Number(await page.getByTestId('session-progress').inputValue()), {
        timeout: 8_000,
      })
      .toBeLessThan(pointB - 0.2);
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'playing',
    );

    // Pause et reprise conservent les points.
    await page.getByTestId('session-toggle').click();
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'paused',
    );
    await expect(loop).toHaveAttribute('data-loop-a', String(pointA));
    await expect(loop).toHaveAttribute('data-loop-b', String(pointB));
    await page.getByTestId('session-toggle').click();
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'playing',
    );

    // Effacer via X rend la lecture normale.
    await page.keyboard.press('x');
    await expect(loop).toHaveAttribute('data-loop-active', 'false');
    await expect(loop).toHaveAttribute('data-loop-a', '');
    await expect(loop).toHaveAttribute('data-loop-b', '');
    await expect(page.getByTestId('loop-status')).toHaveText('Boucle inactive');
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'playing',
    );
    await page.getByTestId('session-toggle').click();
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'paused',
    );
    expect(consoleErrors).toEqual([]);
  });

  test('assistant LRC tap-to-sync : horloge audio, export .lrc et enregistrement', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    await page.goto('/import');
    await page.setInputFiles('#import-audio', DEMO_AUDIO);
    await expect(page.getByTestId('import-audio-ok')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('import-next-audio').click();
    await page.setInputFiles('#import-chart', DEMO_CHART);
    await expect(page.getByTestId('import-chart-ok')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('open-lrc-assistant').click();

    await expect(page.getByTestId('lrc-sync-assistant')).toBeVisible();
    await expect(page.getByTestId('lrc-assistant-empty')).toContainText(/audio sans parole/i);
    await expect(page.getByTestId('lrc-tap')).toBeDisabled();
    await page
      .getByTestId('lrc-assistant-text')
      .fill('Premier vers\nDeuxième vers\nTroisième vers');
    await expect(page.getByTestId('lrc-assistant-remaining')).toContainText('3 lignes à horodater');

    // Attend les métadonnées de l'audio local avant de manipuler son horloge.
    await expect
      .poll(
        () =>
          page
            .getByTestId('lrc-assistant-audio')
            .evaluate((node) => (node as HTMLAudioElement).readyState),
        { timeout: 15_000 },
      )
      .toBeGreaterThanOrEqual(1);
    await setAssistantClock(page, 1.24);
    await page.getByTestId('lrc-tap').click();
    await expect(page.getByTestId('lrc-line-0')).toHaveAttribute('data-stamped', 'true');
    // Taps rapides au même instant : la ligne suivante est décalée sans blocage.
    await setAssistantClock(page, 1.24);
    await page.getByTestId('lrc-tap').click();
    await expect(page.getByTestId('lrc-line-1')).toHaveAttribute('data-stamped', 'true');
    await expect(page.getByTestId('lrc-line-1')).toContainText('0:01.29');

    // Ajustement fin de 0,05 s et prévisualisation suivant l'horloge.
    await page.getByTestId('lrc-line-1-earlier').click();
    await expect(page.getByTestId('lrc-line-1')).toContainText('0:01.24');
    await page.getByTestId('lrc-line-1-later').click();
    await expect(page.getByTestId('lrc-line-1')).toContainText('0:01.29');
    await setAssistantClock(page, 1.25);
    await expect(page.getByTestId('lrc-line-0')).toHaveAttribute('data-active', 'true');
    await setAssistantClock(page, 1.3);
    await expect(page.getByTestId('lrc-line-1')).toHaveAttribute('data-active', 'true');

    // Touche T hors champ de saisie pour la dernière ligne.
    await page.getByTestId('lrc-tap').focus();
    await setAssistantClock(page, 4.2);
    await page.keyboard.press('t');
    await expect(page.getByTestId('lrc-line-2')).toHaveAttribute('data-stamped', 'true');
    await expect(page.getByTestId('lrc-assistant-remaining')).toContainText(
      'Toutes les lignes sont horodatées',
    );
    await expect(page.getByTestId('lrc-assistant-apply')).toBeEnabled();

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('lrc-assistant-download').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('paroles-synchronisees.lrc');
    const downloaded = await download.path();
    expect(downloaded).not.toBeNull();
    const lrcText = readFileSync(downloaded!, 'utf8');
    expect(lrcText).toContain('[ti:Au clair de la lune]');
    expect(lrcText).toContain('[00:01.24] Premier vers');
    expect(lrcText).toContain('[00:01.29] Deuxième vers');
    expect(lrcText).toContain('[00:04.20] Troisième vers');

    await page.getByTestId('lrc-assistant-apply').click();
    await expect(page.getByTestId('lrc-sync-assistant')).not.toBeVisible();
    await expect(page.getByTestId('import-lrc-ok')).toContainText('3 ligne');
    await page.getByTestId('import-next-files').click();
    await expect(page.getByTestId('summary-lrc')).toContainText('3 ligne');
    await page.getByTestId('import-save').click();
    await expect(page).toHaveURL(/\/session\?song=/, { timeout: 15_000 });
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'ready',
      { timeout: 15_000 },
    );
    await expect(page.locator('.session-lyrics-panel')).toContainText('Premier vers');
    expect(consoleErrors).toEqual([]);
  });

  test('enregistrement local : indicateur, écoute, téléchargement, arrêt auto et effacement', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    await startDemo(page);
    const panel = page.getByTestId('recording-panel');
    await expect(panel).toHaveAttribute('data-recording-supported', 'true');
    await expect(page.getByTestId('recording-privacy')).toContainText(
      /reste uniquement sur cet appareil/,
    );
    await expect(page.getByTestId('recording-privacy')).toContainText(
      /jamais envoyé sur le réseau/,
    );

    const requests: string[] = [];
    page.on('request', (request) => {
      if (request.url().startsWith('http')) requests.push(request.url());
    });

    // Démarrage explicite : indicateur non coloré visible.
    await page.getByTestId('recording-toggle').click();
    await expect(page.getByTestId('recording-indicator')).toBeVisible();
    await expect(page.getByTestId('recording-indicator')).toContainText('● REC');
    await expect(page.getByTestId('recording-indicator')).toContainText(
      /Enregistrement en cours \(voix seule\)/,
    );
    await expect(page.getByTestId('recording-toggle')).toContainText(/Arrêter l’enregistrement/);
    await page.waitForTimeout(900);

    // Arrêt explicite : résultat local, écoute et téléchargement sans réseau.
    await page.getByTestId('recording-toggle').click();
    await expect(page.getByTestId('recording-result')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('recording-indicator')).not.toBeVisible();
    const audio = page.getByTestId('recording-audio');
    await expect(audio).toHaveAttribute('src', /^blob:/);
    await expect(audio).toHaveAttribute('controls');
    const downloadLink = page.getByTestId('recording-download');
    await expect(downloadLink).toHaveAttribute('href', /^blob:/);
    await expect(downloadLink).toHaveAttribute(
      'download',
      /^performance-karascope-\d+\.(webm|ogg|m4a|wav)$/,
    );

    const downloadPromise = page.waitForEvent('download');
    await downloadLink.click();
    const download = await downloadPromise;
    const downloaded = await download.path();
    expect(downloaded).not.toBeNull();
    expect(readFileSync(downloaded!).byteLength).toBeGreaterThan(0);
    expect(requests).toEqual([]);

    // Effacer demande confirmation ; Annuler conserve, confirmer révoque.
    await page.getByTestId('recording-clear').click();
    await expect(page.getByRole('dialog')).toContainText(/Effacer l’enregistrement local/);
    await page.getByTestId('recording-clear-cancel').click();
    await expect(page.getByTestId('recording-result')).toBeVisible();
    await page.getByTestId('recording-clear').click();
    await page.getByTestId('recording-clear-confirm').click();
    await expect(page.getByTestId('recording-result')).not.toBeVisible();
    await expect(page.getByTestId('recording-status-pill')).toContainText('Aucun enregistrement');

    // Deuxième capture : la pause du transport arrête automatiquement et finalise.
    await page.getByTestId('recording-toggle').click();
    await expect(page.getByTestId('recording-indicator')).toBeVisible();
    await page.waitForTimeout(700);
    await page.getByTestId('session-toggle').click();
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'paused',
    );
    await expect(page.getByTestId('recording-result')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('recording-indicator')).not.toBeVisible();
    await page.getByTestId('recording-clear').click();
    await page.getByTestId('recording-clear-confirm').click();
    await expect(page.getByTestId('recording-result')).not.toBeVisible();
    expect(consoleErrors).toEqual([]);
  });

  test('affichage optionnel : score et résumé masqués, session standard complète', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    // Réglage persistant par appareil, désactivé depuis les Réglages.
    await page.goto('/reglages');
    const toggle = page.getByTestId('settings-show-score');
    await expect(toggle).toBeChecked();
    await expect(page.locator('#settings-show-score-hint')).toContainText(
      /Le score local, le combo et le résumé de fin de chanson sont affichés/,
    );
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(page.locator('#settings-show-score-hint')).toContainText(
      /masqués : le couloir, les paroles, la justesse, le transport et les boutons Rejouer et Retour restent disponibles/,
    );
    await page.reload();
    await expect(page.getByTestId('settings-show-score')).not.toBeChecked();

    // Session standard complète sans score ni résumé.
    await page.goto('/session');
    const screen = page.getByTestId('session-screen');
    await expect(screen).toHaveAttribute('data-session-status', 'ready', { timeout: 15_000 });
    await expect(screen).toHaveAttribute('data-show-score', 'false');
    await expect(page.getByTestId('score-panel')).toHaveCount(0);
    await expect(page.getByTestId('pitch-lane-canvas')).toBeVisible();
    await expect(page.locator('.session-lyrics-panel')).toBeVisible();
    await expect(page.getByTestId('justesse-indicator')).toBeVisible();
    await expect(page.getByTestId('session-progress')).toBeVisible();
    await expect(page.getByTestId('session-toggle')).toContainText('Démarrer la session');

    await page.getByTestId('session-toggle').click();
    await expect(screen).toHaveAttribute('data-session-status', 'playing', { timeout: 15_000 });

    // Fin de chanson : ni résumé ni score, mais Rejouer et Retour restent accessibles.
    await page.getByTestId('session-progress').evaluate((node) => {
      const input = node as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, '44.8');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(screen).toHaveAttribute('data-session-status', 'ended', { timeout: 10_000 });
    await expect(page.getByTestId('song-summary')).toHaveCount(0);
    await expect(page.getByTestId('score-panel')).toHaveCount(0);
    await expect(page.getByTestId('session-toggle')).toContainText('Rejouer');
    await expect(page.getByTestId('session-home')).toBeVisible();
    await page.getByTestId('session-toggle').click();
    await expect(screen).toHaveAttribute('data-session-status', 'countdown', {
      timeout: 10_000,
    });
    expect(consoleErrors).toEqual([]);
  });
});
