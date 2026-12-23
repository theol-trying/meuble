import { readFile } from 'node:fs/promises';
import { expect, type Download, type Page } from '@playwright/test';
import { createDefaultConfig } from '../src/core/engine.ts';
import type { FurnitureConfig } from '../src/core/types.ts';
import { STORAGE_KEYS } from '../src/lib/browserStorage.ts';

/** Erreurs de page et de console, à vérifier en fin de test. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`page : ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console : ${msg.text()}`);
  });
  return errors;
}

export async function openApp(page: Page, options: { config?: FurnitureConfig; dark?: boolean; url?: string } = {}) {
  const { config, dark, url = '/' } = options;
  await page.addInitScript(
    ([keys, cfg, isDark]) => {
      if (sessionStorage.getItem('e2e-init')) return; // une seule fois : un rechargement garde l'état de l'appli
      sessionStorage.setItem('e2e-init', '1');
      if (cfg) localStorage.setItem(keys.config, JSON.stringify(cfg));
      if (isDark) localStorage.setItem(keys.darkMode, '1');
    },
    [STORAGE_KEYS, config ?? null, dark ?? false] as const,
  );
  await page.goto(url);
  await expect(page.getByTestId('three-viewport').locator('canvas')).toBeVisible({ timeout: 30_000 });
}

export const openTab = (page: Page, id: 'studio' | 'suppliers' | 'nesting' | 'docs') =>
  page.getByTestId(`nav-tab-${id}`).click();

export async function downloadBytes(download: Download): Promise<Buffer> {
  return readFile(await download.path());
}

/** Fichiers d'une archive ZIP non compressée (celle de l'application). */
export function readStoredZip(zip: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  let at = 0;
  while (at + 30 <= zip.length && zip.readUInt32LE(at) === 0x04034b50) {
    const size = zip.readUInt32LE(at + 18);
    const nameLength = zip.readUInt16LE(at + 26);
    const dataStart = at + 30 + nameLength + zip.readUInt16LE(at + 28);
    files.set(zip.toString('utf8', at + 30, at + 30 + nameLength), zip.subarray(dataStart, dataStart + size));
    at = dataStart + size;
  }
  return files;
}

/** Dressing haut : portes coulissantes, double porte, tiroirs ; assemblage par excentriques. */
export function wardrobeConfig(): FurnitureConfig {
  const cfg = createDefaultConfig();
  cfg.projectName = 'Dressing de test';
  cfg.defaultHeightMm = 2100;
  cfg.defaultDepthMm = 600;
  cfg.visibleMaterialId = 'contreplaque_bouleau';
  cfg.frontMaterialId = 'contreplaque_bouleau';
  cfg.assemblyMethod = 'excentriques';
  const fronts = ['coulissantes', 'double_porte', 'tiroirs_3'] as const;
  cfg.modules.forEach((m, i) => {
    m.widthMm = i === 0 ? 1200 : 800;
    m.constraints = { ...m.constraints, maxWidthMm: 3000 };
    m.exterior = { ...m.exterior, frontType: fronts[i] };
  });
  cfg.totalWidthMm = 2800;
  return cfg;
}
