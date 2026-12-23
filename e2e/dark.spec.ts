import { expect, test } from '@playwright/test';
import { openApp, openTab, wardrobeConfig } from './helpers.ts';

/** Textes visibles dont le contraste avec le fond réel est sous le seuil. */
function lowContrast(minRatio: number): string[] {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rgba = (css: string): [number, number, number, number] => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const luminance = ([r, g, b]: number[]) => {
    const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
  const backdrop = (el: Element): number[] | null => {
    const layers: number[][] = [];
    for (let e: Element | null = el; e; e = e.parentElement) {
      const style = getComputedStyle(e);
      if (style.backgroundImage !== 'none') return null;
      const c = rgba(style.backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] === 1) break;
    }
    return layers.reverse().reduce<number[]>((under, top) => over(top, under), [255, 255, 255]);
  };
  const found = new Set<string>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? '';
    const el = node.parentElement;
    if (text.length < 2 || !el || el.closest('svg, option, :disabled, [aria-disabled="true"], canvas')) continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const bg = backdrop(el);
    if (!bg) continue;
    const fg = over(rgba(getComputedStyle(el).color), bg);
    const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    if (ratio < minRatio) found.add(`${ratio.toFixed(2)} « ${text.slice(0, 50)} » ${el.className.toString().slice(0, 90)}`);
  }
  return [...found];
}

for (const dark of [true, false]) {
  test(`thème ${dark ? 'sombre' : 'clair'} : tous les textes restent lisibles`, async ({ page }) => {
    await openApp(page, { dark, config: wardrobeConfig() });
    for (const tab of ['studio', 'suppliers', 'nesting', 'docs'] as const) {
      await openTab(page, tab);
      await page.waitForTimeout(400);
      if (tab === 'studio') {
        await page.getByTestId('btn-toggle-ar').click();
        await page.getByTestId('btn-toggle-room').click();
      }
      if (tab === 'nesting') await page.getByTestId('offcut-stock-toggle').click();
      expect.soft(await page.evaluate(lowContrast, 3), tab).toEqual([]);
    }
    await page.getByTestId('btn-open-library').click();
    expect.soft(await page.evaluate(lowContrast, 3), 'bibliothèque').toEqual([]);
  });
}
