import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

async function startDemo(page: Page): Promise<void> {
  await page.goto('/session');
  const screen = page.getByTestId('session-screen');
  await expect(screen).toHaveAttribute('data-session-status', 'ready', { timeout: 15_000 });
  await expect(page.getByTestId('session-song-title')).toHaveText('Au clair de la lune');
  await page.getByTestId('session-toggle').click();
  await expect(screen).toHaveAttribute('data-session-status', 'playing', { timeout: 15_000 });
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
