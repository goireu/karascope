import { expect, test, type Browser, type Page } from '@playwright/test';

const BASE_URL = 'http://127.0.0.1:4173';

async function openSession(
  browser: Browser,
  options: { width: number; height: number; dpr: number; mobile: boolean },
): Promise<{ context: Awaited<ReturnType<Browser['newContext']>>; page: Page }> {
  const context = await browser.newContext({
    baseURL: BASE_URL,
    viewport: { width: options.width, height: options.height },
    deviceScaleFactor: options.dpr,
    isMobile: options.mobile,
    hasTouch: options.mobile,
    permissions: ['microphone'],
  });
  const page = await context.newPage();
  await page.goto('/session');
  await expect(page.getByTestId('session-screen')).toHaveAttribute('data-session-status', 'ready', {
    timeout: 15_000,
  });
  return { context, page };
}

test.describe('Session mobile — vue compacte, safe areas et cibles tactiles (#44)', () => {
  test('sous 768 px : une ligne de paroles, couloir 2 s, DPR 1,5 et aucun débordement', async ({
    browser,
  }) => {
    const { context, page } = await openSession(browser, {
      width: 390,
      height: 844,
      dpr: 3,
      mobile: true,
    });
    const screen = page.getByTestId('session-screen');
    await expect(screen).toHaveAttribute('data-layout', 'compact');
    await expect(screen).toHaveAttribute('data-lane-window', '2');
    await expect(screen).toHaveAttribute('data-lane-max-dpr', '1.5');
    await expect(page.getByTestId('lane-window-pill')).toHaveText('Fenêtre 2 s');
    await expect(
      page.getByTestId('lyrics-current').or(page.getByTestId('lyrics-next')),
    ).toHaveCount(1);
    await expect(page.getByTestId('lyrics-next')).toHaveAttribute('data-preview', 'true');
    await expect(page.getByTestId('lyrics-next')).toHaveCount(1);

    // L'indication de paysage est discrète en portrait (#45).
    await expect(page.getByTestId('orientation-hint')).toBeVisible();
    await expect(page.getByTestId('orientation-hint')).toHaveText(/paysage/);

    const canvas = page.getByTestId('pitch-lane-canvas');
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
    await expect(canvas).toHaveAttribute('data-pitch-dpr', '1.5');
    await expect(canvas).toHaveAttribute('data-lane-window', '2');

    const metrics = await page.evaluate(() => {
      const root = document.documentElement;
      const visibleTargets = [
        ...document.querySelectorAll<HTMLElement>(
          'button, a.ui-button, .app-nav__link, .brand, select, input[type="range"], input[type="checkbox"]',
        ),
      ].filter((node) => {
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility !== 'hidden' &&
          style.display !== 'none' &&
          !node.closest('[hidden]')
        );
      });
      return {
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
        targets: visibleTargets.map((node) => {
          const rect = node.getBoundingClientRect();
          return {
            testId: node.dataset.testid ?? node.textContent?.trim().slice(0, 30) ?? node.tagName,
            width: rect.width,
            height: rect.height,
          };
        }),
      };
    });
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
    expect(metrics.targets.length).toBeGreaterThan(5);
    for (const target of metrics.targets) {
      expect(target.width, `${target.testId} largeur`).toBeGreaterThanOrEqual(44);
      expect(target.height, `${target.testId} hauteur`).toBeGreaterThanOrEqual(44);
    }

    // La note géante et l'aiguille restent visibles.
    await expect(page.getByTestId('justesse-target')).toBeVisible();
    await expect(page.getByTestId('justesse-gauge')).toBeVisible();
    const noteSize = await page
      .getByTestId('justesse-target')
      .evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
    expect(noteSize).toBeGreaterThanOrEqual(28);
    await expect(page.getByTestId('session-toggle')).toBeVisible();
    await context.close();
  });

  test('simule une encoche par les safe areas sans débordement ni masquage', async ({
    browser,
  }) => {
    const { context, page } = await openSession(browser, {
      width: 390,
      height: 844,
      dpr: 2,
      mobile: true,
    });
    await page.evaluate(() => {
      const root = document.documentElement;
      root.style.setProperty('--safe-top', '28px');
      root.style.setProperty('--safe-bottom', '22px');
      root.style.setProperty('--safe-left', '16px');
      root.style.setProperty('--safe-right', '16px');
    });
    const safe = await page.evaluate(() => {
      const shell = document.querySelector<HTMLElement>('.app-shell');
      const header = document.querySelector<HTMLElement>('.app-header__inner');
      const main = document.querySelector<HTMLElement>('.app-main');
      const footer = document.querySelector<HTMLElement>('.app-footer__inner');
      const root = document.documentElement;
      return {
        shellLeft: getComputedStyle(shell!).paddingLeft,
        shellRight: getComputedStyle(shell!).paddingRight,
        headerTop: parseFloat(getComputedStyle(header!).paddingTop),
        mainBottom: parseFloat(getComputedStyle(main!).paddingBottom),
        footerBottom: parseFloat(getComputedStyle(footer!).paddingBottom),
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
      };
    });
    expect(safe.shellLeft).toBe('16px');
    expect(safe.shellRight).toBe('16px');
    expect(safe.headerTop).toBeGreaterThanOrEqual(28);
    expect(safe.mainBottom).toBeGreaterThanOrEqual(22);
    expect(safe.footerBottom).toBeGreaterThanOrEqual(22);
    expect(safe.scrollWidth).toBeLessThanOrEqual(safe.clientWidth + 1);
    await expect(page.getByTestId('session-toggle')).toBeVisible();
    await context.close();
  });

  test('en paysage : couloir, note et transport restent visibles et le hint disparaît', async ({
    browser,
  }) => {
    const { context, page } = await openSession(browser, {
      width: 844,
      height: 390,
      dpr: 3,
      mobile: true,
    });
    const screen = page.getByTestId('session-screen');
    await expect(screen).toHaveAttribute('data-layout', 'compact');
    await expect(page.getByTestId('orientation-hint')).toHaveCount(0);
    await expect(page.getByTestId('pitch-lane-canvas')).toBeVisible();
    await expect(page.getByTestId('justesse-gauge')).toBeVisible();
    await expect(page.getByTestId('session-toggle')).toBeVisible();
    const geometry = await page.evaluate(() => {
      const rect = (testId: string) => {
        const node = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
        if (!node) throw new Error(`absent: ${testId}`);
        const box = node.getBoundingClientRect();
        return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
      };
      const root = document.documentElement;
      return {
        lane: rect('pitch-lane-canvas'),
        gauge: rect('justesse-gauge'),
        toggle: rect('session-toggle'),
        viewportHeight: window.innerHeight,
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
        layout: document.querySelector<HTMLElement>('[data-testid="session-screen"]')?.dataset
          .layout,
      };
    });
    expect(geometry.layout).toBe('compact');
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1);
    expect(geometry.lane.top).toBeGreaterThanOrEqual(0);
    expect(geometry.gauge.top).toBeGreaterThanOrEqual(0);
    // Le transport n'est pas recouvert par le couloir ni la note.
    expect(geometry.toggle.top).toBeGreaterThanOrEqual(geometry.lane.bottom - 1);
    expect(geometry.toggle.bottom).toBeLessThanOrEqual(geometry.viewportHeight + 4);
    await context.close();
  });

  test('à 768 px et plus, le rendu desktop et ses deux lignes restent inchangés', async ({
    browser,
  }) => {
    const { context, page } = await openSession(browser, {
      width: 768,
      height: 900,
      dpr: 2,
      mobile: false,
    });
    const screen = page.getByTestId('session-screen');
    await expect(screen).toHaveAttribute('data-layout', 'desktop');
    await expect(screen).toHaveAttribute('data-lane-window', '5');
    await expect(screen).toHaveAttribute('data-lane-max-dpr', '2');
    await expect(page.getByTestId('lane-window-pill')).toHaveText('Fenêtre 5 s');
    await expect(page.getByTestId('lyrics-next')).toHaveAttribute('data-preview', 'true');
    await expect(page.getByTestId('session-latency-control')).toHaveCount(0);
    await expect(page.getByTestId('orientation-hint')).toHaveCount(0);
    const canvas = page.getByTestId('pitch-lane-canvas');
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
    await expect(canvas).toHaveAttribute('data-pitch-dpr', '2');
    await context.close();
  });
});

test.describe('Session mobile — latence ±400 ms et aides périphériques (#46)', () => {
  test('le curseur compact va de −400 à +400 ms par pas de 10 ms', async ({ browser }) => {
    const { context, page } = await openSession(browser, {
      width: 390,
      height: 844,
      dpr: 2,
      mobile: true,
    });
    const slider = page.getByTestId('session-latency');
    await expect(slider).toHaveAttribute('min', '-400');
    await expect(slider).toHaveAttribute('max', '400');
    await expect(slider).toHaveAttribute('step', '10');
    await expect(page.getByTestId('session-latency-control')).toContainText('150 à 250 ms');
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('session-latency-value')).toHaveText('10 ms');
    await context.close();
  });
});
