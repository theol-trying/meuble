import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultConfig, getEffectiveModuleDims, getMainLinearWidthMm, validateConstraints } from './engine.ts';
import {
  NICHE_SIDE_CLEARANCE_MM,
  NICHE_TOP_CLEARANCE_MM,
  NICHE_USAGES,
  planNicheLayout,
  shelvesForHeight,
  splitWidthMm,
} from './nicheLayout.ts';
import { normalizeConfig } from './sanitize.ts';
import type { FurnitureConfig } from './types.ts';

const WIDTHS = [300, 450, 800, 1190, 1600, 2400, 3150, 4000, 6000];
const HEIGHTS = [400, 900, 1500, 2300, 2500, 3000];
const DEPTHS = [200, 300, 450, 600, 800];

/** Projet de départ : celui par défaut (pin 2500 × 600) et un projet chêne / laque / contreplaqué. */
function startConfigs(): FurnitureConfig[] {
  const oak: FurnitureConfig = {
    ...createDefaultConfig(),
    visibleMaterialId: 'chene_massif',
    frontMaterialId: 'laque_sauge',
    hiddenMaterialId: 'contreplaque_bouleau',
    visibleThicknessMm: 20,
    backPanelType: 'structural_15mm',
  };
  return [createDefaultConfig(), oak];
}

test('partage au millimètre et tablettes tous les 300 à 350 mm', () => {
  assert.deepEqual(splitWidthMm(2390, 4), [598, 598, 597, 597]);
  assert.equal(splitWidthMm(2390, 4).reduce((a, b) => a + b, 0), 2390);
  for (const innerH of [764, 1200, 1964, 2364]) {
    const n = shelvesForHeight(innerH);
    const pitch = innerH / (n + 1);
    assert.ok(pitch >= 250 && pitch <= 420, `${innerH} mm : ${n} tablettes, pas de ${pitch} mm`);
  }
  assert.equal(shelvesForHeight(200), 0);
});

test('niche : grille de tailles et d’usages, aucune erreur et largeur totale respectée', () => {
  let checked = 0;
  for (const start of startConfigs()) {
    for (const { id: usage } of NICHE_USAGES) {
      for (const widthMm of WIDTHS) {
        for (const heightMm of HEIGHTS) {
          for (const depthMm of DEPTHS) {
            const plan = planNicheLayout({ widthMm, heightMm, depthMm, usage }, start);
            const cfg = plan.config;
            const label = `${usage} ${widthMm}×${heightMm}×${depthMm} (${start.visibleMaterialId})`;
            const errors = validateConstraints(cfg).filter((v) => v.severity === 'error');
            assert.deepEqual(errors, [], label);

            const usableW = widthMm - 2 * NICHE_SIDE_CLEARANCE_MM;
            assert.equal(cfg.totalWidthMm, usableW, label);
            assert.equal(getMainLinearWidthMm(cfg), usableW, label);

            const usableH = heightMm - NICHE_TOP_CLEARANCE_MM;
            for (const mod of cfg.modules) {
              const dims = getEffectiveModuleDims(mod, cfg);
              assert.ok(dims.depthMm <= depthMm, `${label} : profondeur ${dims.depthMm}`);
              const top = mod.level === 'upper_wall' ? (mod.elevationMm ?? 0) + dims.heightMm : cfg.baseHeightMm + dims.heightMm;
              assert.ok(top <= usableH, `${label} : ${mod.name} dépasse (${top} > ${usableH})`);
              if (usableW >= 400 && mod.level !== 'upper_wall') {
                assert.ok(mod.widthMm >= 400 && mod.widthMm <= 900, `${label} : ${mod.name} ${mod.widthMm} mm`);
              }
            }
            const upper = cfg.modules.filter((m) => m.level === 'upper_wall');
            if (upper.length > 0) {
              assert.equal(upper.reduce((a, m) => a + m.widthMm, 0), usableW, `${label} : étagères murales`);
            }
            assert.ok(plan.summary.length > 20 && plan.summary.length < 400, label);
            assert.deepEqual(normalizeConfig(JSON.parse(JSON.stringify(cfg)))?.modules, cfg.modules, `${label} : relecture`);
            checked += 1;
          }
        }
      }
    }
  }
  assert.equal(checked, 2 * NICHE_USAGES.length * WIDTHS.length * HEIGHTS.length * DEPTHS.length);
});

test('niche : aperçu lisible, usages distincts et matériaux du projet conservés', () => {
  const start = createDefaultConfig();
  const biblio = planNicheLayout({ widthMm: 2410, heightMm: 2500, depthMm: 400, usage: 'bibliotheque' }, start);
  assert.match(biblio.summary, /^Bibliothèque : \d+ colonnes? de \d+ mm/);
  assert.ok(biblio.config.modules.every((m) => m.exterior.frontType === 'niche' && m.level === 'column'));
  assert.ok(biblio.config.modules.every((m) => m.interior.shelvesCount >= 5));
  assert.equal(biblio.config.visibleMaterialId, start.visibleMaterialId);
  assert.equal(biblio.config.selectedSupplier, start.selectedSupplier);

  const dressing = planNicheLayout({ widthMm: 2400, heightMm: 2500, depthMm: 620, usage: 'dressing' }, start);
  assert.ok(dressing.config.modules.some((m) => m.interior.wardrobeRod));
  assert.ok(dressing.config.modules.every((m) => m.exterior.frontType !== 'niche'));

  const tv = planNicheLayout({ widthMm: 2400, heightMm: 2500, depthMm: 500, usage: 'meuble_tv' }, start);
  const floor = tv.config.modules.filter((m) => m.level !== 'upper_wall');
  assert.ok(floor.some((m) => m.exterior.frontType === 'niche' && m.constraints.cableAccess));
  assert.ok(tv.config.modules.some((m) => m.level === 'upper_wall'));
  assert.match(tv.summary, /étagères? murales?/);

  const low = planNicheLayout({ widthMm: 1800, heightMm: 900, depthMm: 450, usage: 'rangement_bas' }, start);
  assert.ok(low.config.modules.every((m) => (m.level ?? 'base') === 'base'));
  assert.ok(low.config.modules.some((m) => m.exterior.frontType.startsWith('tiroirs')));

  // Niche peu profonde : pas de penderie, et la note le dit.
  const shallow = planNicheLayout({ widthMm: 1200, heightMm: 2400, depthMm: 350, usage: 'dressing' }, start);
  assert.ok(shallow.config.modules.every((m) => !m.interior.wardrobeRod));
  assert.ok(shallow.notes.some((n) => n.includes('penderie')));
});

test('niche : cotes hors bornes ramenées et signalées, configuration relue sans perte', () => {
  const plan = planNicheLayout({ widthMm: 99999, heightMm: 50, depthMm: Number.NaN, usage: 'bibliotheque' }, createDefaultConfig());
  assert.equal(plan.config.totalWidthMm, 6000 - 2 * NICHE_SIDE_CLEARANCE_MM);
  assert.ok(plan.notes[0].startsWith('Cotes ramenées'));
  const again = normalizeConfig(JSON.parse(JSON.stringify(plan.config)));
  assert.ok(again);
  assert.equal(again.modules.length, plan.config.modules.length);
  assert.deepEqual(
    again.modules.map((m) => [m.widthMm, m.level, m.exterior.frontType, m.interior.shelvesCount]),
    plan.config.modules.map((m) => [m.widthMm, m.level, m.exterior.frontType, m.interior.shelvesCount]),
  );
});
