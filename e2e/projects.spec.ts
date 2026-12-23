import { expect, test, type Page } from '@playwright/test';
import { createDefaultConfig } from '../src/core/engine.ts';
import { STORAGE_KEYS } from '../src/lib/browserStorage.ts';
import { encodeSharePayload } from '../src/lib/share.ts';
import { openApp, openTab, watchErrors } from './helpers.ts';

const stored = (page: Page, key: keyof typeof STORAGE_KEYS) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), STORAGE_KEYS[key]);
const library = (page: Page) => page.getByTestId('project-library-modal');
const nameField = (page: Page) => library(page).locator('input[maxlength="100"]').first();

async function saveAs(page: Page, name: string) {
  await page.getByTestId('btn-open-library').click();
  await nameField(page).fill(name);
  await library(page).getByTestId('btn-save-project').click();
  await expect(library(page)).toContainText('Projet enregistré.');
  await page.keyboard.press('Escape');
}

/** Meuble reconnaissable à son nom et à sa hauteur. */
function namedConfig(name: string, heightMm: number) {
  const cfg = createDefaultConfig();
  cfg.projectName = name;
  cfg.defaultHeightMm = heightMm;
  return cfg;
}

test('annuler après avoir ouvert un projet : le meuble et son projet reviennent ensemble', async ({ page }) => {
  await openApp(page, { config: namedConfig('Meuble A', 600) });
  await saveAs(page, 'Meuble A');
  // Réglages de la pièce : ils appartiennent à ce meuble.
  await page.getByTestId('btn-toggle-room').click();
  const wall = page.getByTestId('room-context-panel').getByLabel('Largeur mur (mm)');
  await wall.fill('3350');
  // Un modèle de départ ouvert, puis enregistré, devient un second projet.
  await page.getByTestId('btn-open-library').click();
  await library(page).getByTestId('btn-load-project-preset-bibliotheque').click();
  if (await library(page).isVisible()) await page.keyboard.press('Escape');
  await saveAs(page, 'Meuble B');
  await expect(page.getByTestId('room-context-panel')).toBeHidden();
  await page.getByTestId('btn-undo').click();
  await expect(wall).toHaveValue('3350');
  await page.getByTestId('btn-open-library').click();
  await expect(nameField(page)).toHaveValue('Meuble A');
  await library(page).getByTestId('btn-save-project').click();
  const projects = (await stored(page, 'projects')) as Array<{ name: string; config: { defaultHeightMm: number } }>;
  expect(projects.map((p) => p.name).sort()).toEqual(['Meuble A', 'Meuble B']);
  expect(projects.find((p) => p.name === 'Meuble A')?.config.defaultHeightMm).toBe(600);
  expect(projects.find((p) => p.name === 'Meuble B')?.config.defaultHeightMm).not.toBe(600);
});

test('copie d’un lien partagé : « Annuler » ramène le meuble personnel', async ({ page }) => {
  const errors = watchErrors(page);
  const payload = await encodeSharePayload({ title: 'Partagé', authorName: 'Atelier', config: namedConfig('Partagé', 900) });
  await openApp(page, { config: namedConfig('Mon meuble', 640), url: `/#p=${payload}` });
  await expect(page.getByTestId('readonly-share-banner')).toBeVisible();
  await page.getByTestId('btn-clone-shared').click();
  await expect(page.getByTestId('readonly-share-banner')).toBeHidden();
  expect((await stored(page, 'config')).projectName).toBe('Partagé (copie)');
  await page.getByTestId('btn-undo').click();
  await expect.poll(async () => (await stored(page, 'config')).projectName).toBe('Mon meuble');
  expect((await stored(page, 'config')).defaultHeightMm).toBe(640);
  expect(errors).toEqual([]);
});

test('lien autonome collé dans l’onglet déjà ouvert : le travail personnel revient entier', async ({ page }) => {
  await openApp(page);
  await saveAs(page, 'Mon projet');
  await page.getByTestId('btn-toggle-room').click();
  const wall = page.getByTestId('room-context-panel').getByLabel('Largeur mur (mm)');
  await wall.fill('3350');
  const payload = await encodeSharePayload({ title: 'Collé', authorName: 'Atelier', config: namedConfig('Collé', 900) });
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, `p=${payload}`);
  await expect(page.getByTestId('readonly-share-banner')).toContainText('Collé');
  // Un second lien collé pendant le partage ne perd rien non plus.
  const other = await encodeSharePayload({ title: 'Second', authorName: 'Atelier', config: namedConfig('Second', 700) });
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, `p=${other}`);
  await expect(page.getByTestId('readonly-share-banner')).toContainText('Second');
  await page.getByTestId('btn-clone-shared').click();
  await page.getByTestId('btn-undo').click();
  await expect(wall).toHaveValue('3350');
  await page.getByTestId('btn-open-library').click();
  await expect(nameField(page)).toHaveValue('Mon projet');
  await library(page).getByTestId('btn-save-project').click();
  await expect(library(page)).toContainText('Projet enregistré.');
  expect(await stored(page, 'projects')).toHaveLength(1);
});

test('deux onglets : les projets enregistrés dans chacun sont tous gardés', async ({ page, context }) => {
  await openApp(page);
  const second = await context.newPage();
  await openApp(second);
  await saveAs(page, 'Depuis l’onglet 1');
  await saveAs(second, 'Depuis l’onglet 2');
  for (const p of [page, second]) {
    const names = ((await stored(p, 'projects')) as Array<{ name: string }>).map((x) => x.name).sort();
    expect(names).toEqual(['Depuis l’onglet 1', 'Depuis l’onglet 2']);
  }
  await page.bringToFront();
  await page.getByTestId('btn-open-library').click();
  await expect(library(page)).toContainText('Depuis l’onglet 2');
});

test('code d’un autre appareil : inconnu, il ne remplace pas l’espace actuel', async ({ page }) => {
  await openApp(page);
  await saveAs(page, 'À garder');
  await expect.poll(() => stored(page, 'workspace')).not.toBeNull();
  const before = await stored(page, 'workspace');
  await page.getByTestId('btn-open-library').click();
  const field = library(page).getByLabel('Code d\'un autre appareil');
  await field.fill(`${'a'.repeat(32)}.${'b'.repeat(43)}`);
  await library(page).getByRole('button', { name: 'Utiliser ce code' }).click();
  await expect(library(page)).toContainText('Aucun projet trouvé pour ce code');
  expect(await stored(page, 'workspace')).toEqual(before);
  await expect(field).toHaveValue(/^a+\.b+$/);
});

test('chutes en stock : absentes de la commande, rappelées à part ; champ numérique effaçable', async ({ page }) => {
  await page.addInitScript(
    ([key]) => {
      if (localStorage.getItem(key)) return;
      const item = { id: 's', materialId: 'contreplaque_bouleau', thicknessMm: 15, lengthMm: 1300, widthMm: 700, qty: 2 };
      localStorage.setItem(key, JSON.stringify({ useStock: true, items: [item] }));
    },
    [STORAGE_KEYS.offcutStock] as const,
  );
  await openApp(page);
  await openTab(page, 'nesting');
  await expect(page.getByTestId('nesting-stock-boards')).toBeVisible();
  await openTab(page, 'docs');
  const note = page.getByTestId('order-stock-note');
  await expect(note).toContainText('dans vos chutes en stock');
  const codes = ((await note.textContent()) ?? '').match(/M\d-[A-Z]+/g) ?? [];
  expect(codes.length).toBeGreaterThan(0);
  // Même règle dans le tableau du bon de commande : ces pièces y sont signalées à part.
  await expect(page.locator('tr[data-stock]').first()).toContainText('À ne pas commander');

  await openTab(page, 'nesting');
  const width = page.getByTestId('offcut-stock-row-s').getByLabel('Largeur de la chute en mm');
  await width.fill('');
  await expect(width).toHaveValue('');
  await width.fill('650');
  await width.blur();
  await expect(width).toHaveValue('650');
  expect((await stored(page, 'offcutStock')).items[0].widthMm).toBe(650);
});

test('déplacement manuel : mis de côté si le meuble change, retrouvé avec « Annuler »', async ({ page }) => {
  await openApp(page);
  await openTab(page, 'nesting');
  await page.locator('[data-testid^="nesting-piece-"]').first().click();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('btn-auto-nest')).toContainText('(1)');
  await openTab(page, 'studio');
  await page.getByRole('button', { name: 'Réinitialiser la configuration' }).click();
  await openTab(page, 'nesting');
  // Meuble identique après réinitialisation : le plan ne change pas, le déplacement reste valable.
  await expect(page.getByTestId('btn-auto-nest')).toContainText('(1)');
  await page.getByTestId('grain-lock-hidden').click();
  await expect(page.getByTestId('nesting-stale-moves')).toBeVisible();
  await expect(page.getByTestId('btn-auto-nest')).toBeDisabled();
  await page.getByTestId('grain-lock-hidden').click();
  await expect(page.getByTestId('nesting-stale-moves')).toBeHidden();
  await expect(page.getByTestId('btn-auto-nest')).toContainText('(1)');
});

test('fenêtre des projets : relâcher la souris sur le fond après une sélection ne la ferme pas', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('btn-open-library').click();
  const box = await nameField(page).boundingBox();
  if (!box) throw new Error('champ introuvable');
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(5, 450, { steps: 4 });
  await page.mouse.up();
  await expect(library(page)).toBeVisible();
  await page.mouse.click(5, 450);
  await expect(library(page)).toBeHidden();
});

test('nouvelle version publiée pendant la visite : l’onglet se recharge sans rien perdre', async ({ page }) => {
  await openApp(page);
  await saveAs(page, 'Avant la mise en ligne');
  await page.getByTestId('btn-toggle-room').click();
  const wall = page.getByTestId('room-context-panel').getByLabel('Largeur mur (mm)');
  await wall.fill('3350');
  await openTab(page, 'nesting');
  await page.locator('[data-testid^="nesting-piece-"]').first().click();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('btn-auto-nest')).toContainText('(1)');
  // Événement émis par Vite quand un fichier à empreinte a disparu du serveur.
  await Promise.all([
    page.waitForEvent('load'),
    page.evaluate(() => void window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }))),
  ]);
  await expect(wall).toHaveValue('3350');
  await openTab(page, 'nesting');
  await expect(page.getByTestId('btn-auto-nest')).toContainText('(1)');
  // Le projet ouvert est toujours le même : enregistrer le met à jour au lieu d'en créer un second.
  await page.getByTestId('btn-open-library').click();
  await library(page).getByTestId('btn-save-project').click();
  await expect(library(page)).toContainText('Projet enregistré.');
  expect(await stored(page, 'projects')).toHaveLength(1);
});

test('photo du mur de plusieurs mégaoctets : réduite, puis gardée au rechargement automatique', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('btn-toggle-room').click();
  // Bruit en 3000 × 2000 : incompressible, comme une grande photo de téléphone.
  const png = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 3000;
    canvas.height = 2000;
    const ctx = canvas.getContext('2d')!;
    const data = ctx.createImageData(3000, 2000);
    for (let i = 0; i < data.data.length; i += 4) {
      const v = 90 + Math.random() * 60 + (i % 12000) / 200;
      data.data.set([v, v, v, 255], i);
    }
    ctx.putImageData(data, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.97).split(',')[1];
  });
  expect(png.length).toBeGreaterThan(3_000_000);
  await page.getByTestId('input-room-photo').setInputFiles({ name: 'mur.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(png, 'base64') });
  await expect(page.getByText('Changer la photo')).toBeVisible();
  await Promise.all([
    page.waitForEvent('load'),
    page.evaluate(() => void window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }))),
  ]);
  await expect(page.getByText('Changer la photo')).toBeVisible({ timeout: 30_000 });
});
