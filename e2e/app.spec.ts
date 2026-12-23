import { expect, test, type Page } from '@playwright/test';
import { createDefaultConfig } from '../src/core/engine.ts';
import { downloadBytes, openApp, openTab, readStoredZip, wardrobeConfig, watchErrors } from './helpers.ts';

test('ouverture : vue 3D dessinée, prix affiché, aucune erreur', async ({ page }) => {
  const errors = watchErrors(page);
  await openApp(page);
  await expect(page.getByTestId('live-total-price')).toContainText('€');
  // Le meuble doit être dessiné : l'image du cadre contient bien plus que le fond.
  await page.waitForTimeout(800);
  const shot = await page.getByTestId('three-viewport').locator('canvas').screenshot();
  expect(shot.length).toBeGreaterThan(20_000);
  for (const tab of ['suppliers', 'nesting', 'docs', 'studio'] as const) await openTab(page, tab);
  expect(errors).toEqual([]);
});

test('calepinage : glisser une pièce sans que la page bouge, puis tout remettre en automatique', async ({ page }) => {
  await openApp(page);
  await openTab(page, 'nesting');
  const board = page.locator('svg[data-board-index]').first();
  await board.scrollIntoViewIfNeeded();
  const piece = board.locator('[data-testid^="nesting-piece-"]').first();
  const uid = (await piece.getAttribute('data-testid')) ?? '';
  const boardBefore = await board.boundingBox();
  const before = await piece.boundingBox();
  if (!before || !boardBefore) throw new Error('pièce introuvable');
  const from = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + 4, { steps: 4 });
  expect((await board.boundingBox())?.y).toBeCloseTo(boardBefore.y, 0);
  const during = await page.getByTestId(uid).boundingBox();
  expect((during?.x ?? 0) - before.x).toBeGreaterThan(15);
  await page.mouse.up();
  await expect(page.getByTestId('nesting-piece-inspector')).toBeVisible();
  expect((await board.boundingBox())?.y).toBeCloseTo(boardBefore.y, 0);
  await page.getByTestId('btn-auto-nest').click();
  await expect(page.getByTestId('btn-auto-nest')).toBeDisabled();
  expect((await page.getByTestId(uid).boundingBox())?.x).toBeCloseTo(before.x, 0);
});

test('dressing haut : portes et vantaux sur leurs panneaux, sans dépassement', async ({ page }) => {
  await openApp(page, { config: wardrobeConfig() });
  await openTab(page, 'nesting');
  await expect(page.getByTestId('nesting-collisions')).toHaveText('Aucun chevauchement');
  await expect(page.locator('#debit-planches')).toContainText('DRILL_CAM_BOLT_5MM');
});

test('dossier ZIP : tous les documents, lisibles et cohérents', async ({ page }) => {
  const cfg = wardrobeConfig();
  await openApp(page, { config: cfg });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('btn-export-zip').click()]);
  expect(download.suggestedFilename()).toBe('dossier-atelier-dressing-de-test-2800mm.zip');
  const files = readStoredZip(await downloadBytes(download));
  const names = [...files.keys()];
  for (const prefix of ['01-Notice', '02-Bon', '03-Liste', '04-', '05-', '06-', '07-', '08-', '09-', '10-']) {
    expect(names.some((n) => n.startsWith(prefix)), prefix).toBe(true);
  }
  for (const [name, bytes] of files) expect(bytes.length, name).toBeGreaterThan(50);
  const text = (name: string) => files.get(names.find((n) => n.startsWith(name)) ?? '')?.toString('utf8') ?? '';
  expect(text('03-Liste')).toContain('M1-VC');
  expect(text('04-').trimEnd().endsWith('EOF')).toBe(true);
  expect(text('05-')).toContain('M30');
  expect(text('01-Notice')).toContain('Excentriques');
  expect(JSON.parse(text('10-')).projectName).toBe(cfg.projectName);
  for (const name of names.filter((n) => /\.(html|svg)$/.test(n))) {
    expect(files.get(name)?.toString('utf8'), name).not.toMatch(/undefined|NaN/);
  }
});

test('impression : PDF du dossier et du livret de gabarits', async ({ page }) => {
  await openApp(page, { config: wardrobeConfig() });
  await openTab(page, 'docs');
  await expect(page.getByTestId('drilling-templates-section')).toBeVisible();
  const pages = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  const full = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  expect(pages(full)).toBeGreaterThan(2);
  await page.getByTestId('btn-toggle-drilling-booklet').click();
  const sheets = await page.getByTestId('drilling-booklet-pages').locator('img').count();
  await page.evaluate(() => {
    document.body.dataset.printMode = 'templates';
  });
  const booklet = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  // Une feuille A4 par gabarit, à une page de garde près.
  expect(pages(booklet)).toBeGreaterThanOrEqual(sheets);
  expect(pages(booklet)).toBeLessThanOrEqual(sheets + 1);
});

test('export 3D : GLB et USDZ à l’échelle 1:1', async ({ page }) => {
  test.slow();
  await openApp(page);
  await page.getByTestId('btn-toggle-ar').click();
  const [glbFile] = await Promise.all([page.waitForEvent('download'), page.getByTestId('btn-export-glb').click()]);
  const glb = await downloadBytes(glbFile);
  expect(glb.toString('latin1', 0, 4)).toBe('glTF');
  expect(glb.readUInt32LE(8)).toBe(glb.length);
  const gltf = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12))) as {
    meshes: Array<{ primitives: Array<{ attributes: { POSITION: number } }> }>;
    accessors: Array<{ min?: number[]; max?: number[] }>;
  };
  expect(gltf.meshes.length).toBeGreaterThan(5);
  // Le plus grand panneau du banc (caisson de 1100 mm) reste en mètres, à l'échelle 1.
  const sizes = gltf.meshes.flatMap((m) =>
    m.primitives.map((p) => {
      const a = gltf.accessors[p.attributes.POSITION];
      return a.min && a.max ? Math.max(...a.max.map((v, i) => v - (a.min?.[i] ?? 0))) : 0;
    }),
  );
  expect(Math.max(...sizes)).toBeGreaterThan(0.9);
  expect(Math.max(...sizes)).toBeLessThan(3);
  const [usdzFile] = await Promise.all([page.waitForEvent('download'), page.getByTestId('btn-export-usdz').click()]);
  expect((await downloadBytes(usdzFile)).toString('latin1', 0, 2)).toBe('PK');
});

test('lien partagé pendant le réveil du serveur : message, puis projet en lecture seule', async ({ page }) => {
  let awake = false;
  await page.route('**/api/shares/**', async (route) => {
    if (!awake) return route.fulfill({ status: 503, contentType: 'text/html', body: '<title>Réveil</title>' });
    const config = { ...createDefaultConfig(), projectName: 'Meuble partagé' };
    return route.fulfill({ json: { snapshot: { shareId: 'reveil01', title: 'Meuble partagé', authorName: 'Atelier', config, readOnly: true } } });
  });
  await openApp(page, { url: '/?s=reveil01' });
  await expect(page.getByText('Réveil du serveur…')).toBeVisible();
  awake = true;
  await expect(page.getByTestId('readonly-share-banner')).toBeVisible();
  await expect(page.getByText('Réveil du serveur…')).toBeHidden();
});

test('bibliothèque : projet enregistré, retrouvé après rechargement, libellé simple en commande groupée', async ({ page }) => {
  await openApp(page);
  const library = page.getByTestId('project-library-modal');
  await page.getByTestId('btn-open-library').click();
  await library.getByTestId('btn-save-project').click();
  await library.getByTestId('btn-duplicate-variant').click();
  await page.reload();
  await page.getByTestId('btn-open-library').click();
  const boxes = library.locator('[data-testid^="chk-group-"]');
  await expect(boxes).toHaveCount(2);
  for (const box of await boxes.all()) await box.check();
  await library.getByTestId('btn-grouped-order').click();
  const order = page.getByTestId('grouped-order-modal');
  await expect(order.getByTestId('grouped-order-projects')).toContainText('v1 (copie)');
  await expect(order).not.toContainText('((');
  await expect(order).not.toContainText('))');
  await page.keyboard.press('Escape');
  await expect(order).toBeHidden();
  await expect(library).toBeVisible();
});

const overflowing = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.describe('téléphone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test('aucun débordement, titre entier, barre 3D repliée', async ({ page }) => {
    await openApp(page);
    expect(await overflowing(page)).toBeLessThanOrEqual(0);
    const title = page.getByRole('button', { name: /Atelier Modul/ });
    const cut = await title.evaluate((el) => {
      const next = el.closest('header')?.querySelector('[data-testid="btn-open-comparator"]')?.getBoundingClientRect();
      return el.getBoundingClientRect().right > (next?.left ?? 0);
    });
    expect(cut).toBe(false);
    await expect(page.getByRole('button', { name: /Contrôles 3D/ })).toBeVisible();
    for (const label of ['Tarifs & fournisseurs', 'Calepinage CNC', 'Notice & gabarits 1:1']) {
      await page.getByRole('button', { name: label }).click();
      expect(await overflowing(page), label).toBeLessThanOrEqual(0);
    }
  });
});
