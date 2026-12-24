import { expect, test, type Page } from '@playwright/test';

async function contrastRatio(page: Page, selector: string): Promise<number> {
  return page.evaluate((target) => {
    const element = document.querySelector<HTMLElement>(target);
    if (!element) throw new Error(`Élément introuvable : ${target}`);
    const parse = (value: string): [number, number, number] => {
      const match = value.match(/rgba?\(([^)]+)\)/);
      if (!match) throw new Error(`Couleur non analysable : ${value}`);
      const parts = match[1]!.split(',').map((part) => Number(part.trim()));
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
    };
    const effectiveBackground = (node: HTMLElement): [number, number, number] => {
      let current: HTMLElement | null = node;
      while (current) {
        const style = getComputedStyle(current);
        const alphaMatch = style.backgroundColor.match(/rgba?\(([^)]+)\)/);
        if (alphaMatch) {
          const parts = alphaMatch[1]!.split(',').map((part) => Number(part.trim()));
          const alpha = parts[3] ?? 1;
          if (alpha >= 0.9) return parse(style.backgroundColor);
        }
        current = current.parentElement;
      }
      return parse(getComputedStyle(document.body).backgroundColor);
    };
    const channel = (value: number): number => {
      const normalized = value / 255;
      return normalized <= 0.03928
        ? normalized / 12.92
        : Math.pow((normalized + 0.055) / 1.055, 2.4);
    };
    const luminance = ([r, g, b]: [number, number, number]): number =>
      0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    const foreground = parse(getComputedStyle(element).color);
    const background = effectiveBackground(element);
    const l1 = luminance(foreground);
    const l2 = luminance(background);
    const lighter = Math.max(l1, l2);
    const darker = Math.min(l1, l2);
    return (lighter + 0.05) / (darker + 0.05);
  }, selector);
}

test.describe('Session — mise en page 1024 px et zoom 200 % (#24, #34)', () => {
  test('les quatre zones restent visibles sans débordement ni superposition à 1024 px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto('/session');
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'ready',
      { timeout: 15_000 },
    );
    const layout = await page.evaluate(() => {
      const selectors = [
        '.session-lane-panel',
        '.session-lyrics-panel',
        '.session-justesse-panel',
        '.session-transport-panel',
      ];
      const rects = selectors.map((selector) => {
        const node = document.querySelector<HTMLElement>(selector);
        if (!node) throw new Error(`Zone absente : ${selector}`);
        const rect = node.getBoundingClientRect();
        return { selector, x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      });
      return {
        rects,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      };
    });
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + 1);
    for (const rect of layout.rects) {
      expect(rect.width, rect.selector).toBeGreaterThan(200);
      expect(rect.height, rect.selector).toBeGreaterThan(80);
    }
    // Les zones du couloir et du panneau latéral ne se chevauchent pas.
    const lane = layout.rects[0]!;
    const lyrics = layout.rects[1]!;
    const justesse = layout.rects[2]!;
    const transport = layout.rects[3]!;
    expect(lyrics.x).toBeGreaterThanOrEqual(lane.x + lane.width - 1);
    expect(justesse.y).toBeGreaterThanOrEqual(lyrics.y + lyrics.height - 1);
    expect(transport.y).toBeGreaterThanOrEqual(lane.y + lane.height - 1);
    await expect(page.getByTestId('pitch-lane-canvas')).toBeVisible();
    await expect(page.getByTestId('lyrics-next')).toBeVisible();
    await expect(page.getByTestId('justesse-indicator')).toBeVisible();
    await expect(page.getByTestId('session-toggle')).toBeVisible();
  });

  test('à 200 % de zoom texte, rien n’est coupé horizontalement et les actions restent visibles', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto('/session');
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'ready',
      { timeout: 15_000 },
    );
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    const overflow = await page.evaluate(() => {
      const root = document.documentElement;
      const critical = [
        'session-song-title',
        'session-toggle',
        'session-restart',
        'session-progress',
        'justesse-indicator',
        'lyrics-next',
        'pitch-lane-canvas',
      ].map((testId) => {
        const node = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
        if (!node) throw new Error(`Élément critique absent : ${testId}`);
        const rect = node.getBoundingClientRect();
        return {
          testId,
          left: rect.left,
          right: rect.right,
          viewport: root.clientWidth,
          scrollWidth: node.scrollWidth,
          clientWidth: node.clientWidth,
        };
      });
      return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth, critical };
    });
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
    for (const item of overflow.critical) {
      expect(item.left, item.testId).toBeGreaterThanOrEqual(-1);
      expect(item.right, item.testId).toBeLessThanOrEqual(item.viewport + 1);
      expect(item.scrollWidth, item.testId).toBeLessThanOrEqual(item.clientWidth + 1);
    }
  });
});

test.describe('Couloir de hauteur — DPR et redimensionnement réels (#25)', () => {
  test('plafonne le DPR à 2 pour les écrans DPR 1, 2 et 3', async ({ browser }) => {
    for (const dpr of [1, 2, 3]) {
      const context = await browser.newContext({
        baseURL: 'http://127.0.0.1:4173',
        viewport: { width: 1024, height: 900 },
        deviceScaleFactor: dpr,
      });
      const page = await context.newPage();
      await page.goto('/session');
      await expect(page.getByTestId('session-screen')).toHaveAttribute(
        'data-session-status',
        'ready',
        { timeout: 15_000 },
      );
      const canvas = page.getByTestId('pitch-lane-canvas');
      await page.evaluate(
        () =>
          new Promise<void>((resolvePromise) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolvePromise()));
          }),
      );
      const metrics = await canvas.evaluate((node: HTMLCanvasElement) => ({
        dpr: node.dataset.pitchDpr,
        width: node.width,
        height: node.height,
        cssWidth: Math.round(node.getBoundingClientRect().width),
        cssHeight: Math.round(node.getBoundingClientRect().height),
        measuredWidth: Number(node.dataset.pitchWidth),
        measuredHeight: Number(node.dataset.pitchHeight),
      }));
      const expectedDpr = Math.min(dpr, 2);
      expect(metrics.dpr, `DPR ${dpr}`).toBe(String(expectedDpr));
      expect(
        Math.abs(metrics.width - metrics.measuredWidth * expectedDpr),
        `largeur DPR ${dpr}`,
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(metrics.height - metrics.measuredHeight * expectedDpr),
        `hauteur DPR ${dpr}`,
      ).toBeLessThanOrEqual(1);
      expect(Math.abs(metrics.measuredWidth - metrics.cssWidth)).toBeLessThanOrEqual(16);
      expect(Math.abs(metrics.measuredHeight - metrics.cssHeight)).toBeLessThanOrEqual(16);
      await context.close();
    }
  });
});

test.describe('Session — accessibilité et mouvement réduit (#34)', () => {
  test('les textes courants de la session ont un contraste ≥ 4,5:1', async ({ page }) => {
    await page.goto('/session');
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'ready',
      { timeout: 15_000 },
    );
    const selectors = [
      '.session-head h1',
      '.page-head__lead',
      '.session-song__meta',
      '.session-status-pill',
      '.session-legend li',
      '.session-justesse__description',
    ];
    for (const selector of selectors) {
      expect(await contrastRatio(page, selector), selector).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('avec prefers-reduced-motion, les animations et transitions sont neutralisées', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:4173',
      reducedMotion: 'reduce',
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    await page.goto('/session');
    await expect(page.getByTestId('session-screen')).toHaveAttribute(
      'data-session-status',
      'ready',
      { timeout: 15_000 },
    );
    await expect(page.getByTestId('session-screen')).toHaveAttribute('data-reduced-motion', 'true');
    const styles = await page.evaluate(() => {
      const needle = document.querySelector<HTMLElement>('.justesse-gauge__needle');
      const screen = document.querySelector<HTMLElement>('.session-screen');
      const badge = document.querySelector<HTMLElement>('.session-countdown');
      return {
        needleTransition: needle ? getComputedStyle(needle).transitionDuration : 'none',
        screenAnimation: screen ? getComputedStyle(screen).animationDuration : 'none',
        screenTransition: screen ? getComputedStyle(screen).transitionDuration : 'none',
        badgeAnimation: badge ? getComputedStyle(badge).animationDuration : 'none',
      };
    });
    expect(
      styles.needleTransition === 'none' ||
        parseFloat(styles.needleTransition) <= 0.001 ||
        styles.needleTransition.endsWith('ms'),
    ).toBe(true);
    expect(parseFloat(styles.screenAnimation)).toBeLessThanOrEqual(0.001);
    expect(parseFloat(styles.screenTransition)).toBeLessThanOrEqual(0.001);
    await context.close();
  });
});
