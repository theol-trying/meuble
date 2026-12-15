import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultConfig } from './engine.ts';
import { SUPPLIERS_CATALOG } from './materials.ts';
import { applyPriceOverrides, normalizePriceOverrides, parsePriceCsv, setPriceOverride } from './pricing.ts';
import { normalizeConfig, normalizeProfile, normalizeSavedProject } from './sanitize.ts';
import type { SupplierId } from './types.ts';

test('configuration abîmée : rejetée ou bornée, jamais de plantage', () => {
  assert.equal(normalizeConfig(null), null);
  assert.equal(normalizeConfig({ name: 'x' }), null);
  assert.equal(normalizeConfig({ modules: [] }), null);
  // Ancien bug : un lien ?d= malformé faisait planter l'application (écran blanc).
  assert.equal(normalizeConfig({ modules: [null, 42, 'a'] }), null);

  const d = createDefaultConfig();
  const cfg = normalizeConfig({
    ...d,
    totalWidthMm: -50,
    visibleMaterialId: 'uranium',
    selectedSupplier: 'inconnu',
    modules: [{ ...d.modules[0], id: 'm' }, { ...d.modules[0], id: 'm' }],
  });
  assert.ok(cfg);
  assert.ok(cfg.totalWidthMm >= 200);
  assert.equal(cfg.visibleMaterialId, d.visibleMaterialId);
  assert.equal(cfg.selectedSupplier, d.selectedSupplier);
  assert.notEqual(cfg.modules[0].id, cfg.modules[1].id, 'identifiants de modules dédoublonnés');
});

test('configuration par défaut conservée telle quelle', () => {
  const d = createDefaultConfig();
  assert.deepEqual(normalizeConfig(structuredClone(d)), d);
});

test('projet et profil : champs nettoyés, pas d’email conservé', () => {
  const p = normalizeSavedProject({ id: 'proj-1', name: 'x'.repeat(500), config: createDefaultConfig() });
  assert.ok(p);
  assert.equal(p.name.length, 100);
  assert.equal(normalizeSavedProject({ id: '', config: createDefaultConfig() }), null);
  const prof = normalizeProfile({ id: 'user-1', displayName: 'Atelier', email: 'quelqu.un@example.com' });
  assert.ok(prof);
  assert.equal('email' in prof, false);
});

test('import de prix CSV : virgule décimale, séparateurs, matériau inconnu', () => {
  // Ancien bug : « pin_brut;12,50;5 » donnait 12 € et un stock de 50.
  const a = parsePriceCsv('pin_brut;12,50;5');
  assert.equal(a.prices.pin_brut, 12.5);
  const b = parsePriceCsv('matériau;prix\npin_brut\t16.9\nchene_massif,74,50\nbambou;12');
  assert.equal(b.prices.pin_brut, 16.9);
  assert.equal(b.prices.chene_massif, 74.5);
  assert.equal(b.errors.length, 1);
  assert.match(b.errors[0], /inconnu/);
  const c = parsePriceCsv('pin_brut;-3\npin_brut;abc');
  assert.equal(c.prices.pin_brut, undefined);
  assert.equal(c.errors.length, 2);
});

test('prix personnels : appliqués à une seule enseigne, sans toucher au catalogue', () => {
  const overrides = setPriceOverride({}, 'leroy_merlin', 'pin_brut', 20);
  const sup = applyPriceOverrides(SUPPLIERS_CATALOG, overrides);
  assert.equal(sup.leroy_merlin.offers.pin_brut.pricePerBoardEur, 20);
  assert.equal(sup.leroy_merlin.offers.pin_brut.sourceMode, 'user');
  assert.notEqual(SUPPLIERS_CATALOG.leroy_merlin.offers.pin_brut.pricePerBoardEur, 20);
  assert.equal(sup.castorama.offers.pin_brut.pricePerBoardEur, SUPPLIERS_CATALOG.castorama.offers.pin_brut.pricePerBoardEur);
  assert.deepEqual(setPriceOverride(overrides, 'leroy_merlin', 'pin_brut', null), {});
  const ids = Object.keys(SUPPLIERS_CATALOG) as SupplierId[];
  assert.deepEqual(normalizePriceOverrides({ leroy_merlin: { pin_brut: 1e9, faux: 3 }, pirate: { pin_brut: 1 } }, ids), {
    leroy_merlin: { pin_brut: 5000 },
  });
});
