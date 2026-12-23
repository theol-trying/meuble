import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONFIRMAT_SPEC,
  assemblyWarnings,
  camHousingDepthMm,
  confirmatPilotDepthMm,
  jointFastenerLayout,
  moduleJoinery,
  resolveAssemblyMethod,
} from './assembly.ts';
import { computeModuleDrillingPlans, generate1To1DrillingSvg, generateAllDrillingTemplatePages } from './drilling.ts';
import { buildCutList, calculateProjectCost, computeHardwareBom, createDefaultConfig } from './engine.ts';
import { HARDWARE_SUPPLIERS_CATALOG, SUPPLIERS_CATALOG } from './materials.ts';
import { normalizeConfig } from './sanitize.ts';
import type { AssemblyMethod, FurnitureConfig } from './types.ts';

function withMethod(method: AssemblyMethod | undefined): FurnitureConfig {
  const cfg = createDefaultConfig();
  if (method) cfg.assemblyMethod = method;
  return cfg;
}

function bomAndCost(cfg: FurnitureConfig) {
  const cut = buildCutList(cfg);
  const cost = calculateProjectCost(cfg, cut, SUPPLIERS_CATALOG.leroy_merlin);
  return { cost, bom: computeHardwareBom(cfg, cut, cost) };
}

test('assemblage absent : tourillons, quantités et prix inchangés', () => {
  const legacy = bomAndCost(withMethod(undefined));
  const explicit = bomAndCost(withMethod('tourillons'));
  // 3 tourillons par jonction : 4 jonctions par module, 2 pour le coffre (module 1, sans plateau),
  // dont le séparateur ne tient que sur le fond (2 tourillons).
  assert.equal(legacy.bom.dowels8x30Qty, 2 * 12 + 6 + 2);
  assert.equal(legacy.bom.camLocksQty, 0);
  assert.equal(legacy.bom.confirmatScrewsQty, 0);
  assert.equal(legacy.cost.hardwareEur, explicit.cost.hardwareEur);
  assert.deepEqual(legacy.bom.items, explicit.bom.items);
  const dowels = legacy.bom.items.find((i) => i.id === 'dowels');
  assert.equal(dowels?.label, 'Tourillons bois cannelés');
  assert.ok(legacy.bom.tools.includes('Forets bois Ø 3 mm (pré-perçage), Ø 5 mm (taquets) & Ø 8 mm (tourillons)'));
});

test('excentriques : 2 par jonction, tourillon d’alignement, Forstner Ø15 et supplément au devis', () => {
  const base = bomAndCost(withMethod('tourillons'));
  const cam = bomAndCost(withMethod('excentriques'));
  // (2 modules × 4 jonctions + coffre × 2 + son séparateur × 1) × 2 excentriques et 1 tourillon.
  assert.equal(cam.bom.camLocksQty, 22);
  assert.equal(cam.bom.dowels8x30Qty, 11);
  assert.equal(cam.bom.items.find((i) => i.id === 'cams')?.qty, 22);
  assert.ok(cam.bom.tools.some((t) => t.includes('Forstner Ø 15 mm')));
  const tariff = SUPPLIERS_CATALOG.leroy_merlin.hardware;
  assert.ok(tariff.camLockSetEur !== undefined);
  assert.ok(Math.abs(cam.cost.hardwareEur - base.cost.hardwareEur - 22 * tariff.camLockSetEur) < 0.011);
});

test('confirmat : vis 7×50 + cache-vis, plus de tourillons, prix selon le fournisseur de quincaillerie', () => {
  const cfg = withMethod('vis_confirmat');
  const { bom } = bomAndCost(cfg);
  // Jonctions de 440 / 419 / 440 mm → 3 vis chacune ; séparateur de 415 mm → 3 vis par jonction.
  assert.equal(bom.confirmatScrewsQty, (2 * 4 + 2 + 1) * 3);
  assert.equal(bom.dowels8x30Qty, 0);
  assert.equal(bom.items.find((i) => i.id === 'dowels'), undefined);
  assert.equal(bom.items.find((i) => i.id === 'confirmat_caps')?.qty, 33);
  assert.ok(bom.tools.some((t) => t.includes('Foret étagé confirmat')));

  const cut = buildCutList(cfg);
  const mano = HARDWARE_SUPPLIERS_CATALOG.manomano.tariff;
  const hafele = HARDWARE_SUPPLIERS_CATALOG.hafele.tariff;
  const costMano = calculateProjectCost(cfg, cut, SUPPLIERS_CATALOG.leroy_merlin, mano);
  const costHafele = calculateProjectCost(cfg, cut, SUPPLIERS_CATALOG.leroy_merlin, hafele);
  const baseMano = calculateProjectCost(withMethod('tourillons'), cut, SUPPLIERS_CATALOG.leroy_merlin, mano);
  assert.ok(Math.abs(costMano.hardwareEur - baseMano.hardwareEur - 33 * (mano.confirmatScrewEur ?? 0)) < 0.011);
  assert.ok(costMano.hardwareEur < costHafele.hardwareEur);
});

test('tous les tarifs de quincaillerie chiffrent excentriques et confirmat', () => {
  const tariffs = [
    ...Object.values(SUPPLIERS_CATALOG).map((s) => s.hardware),
    ...Object.values(HARDWARE_SUPPLIERS_CATALOG).map((h) => h.tariff),
  ];
  for (const t of tariffs) {
    assert.ok(t.camLockSetEur !== undefined && t.camLockSetEur > 0.2 && t.camLockSetEur < 2);
    assert.ok(t.confirmatScrewEur !== undefined && t.confirmatScrewEur > 0.05 && t.confirmatScrewEur < 1);
  }
});

test('positions le long d’une jonction : symétriques, reculs et entraxes respectés', () => {
  for (const len of [180, 300, 419, 440, 600, 601, 700, 1000]) {
    const conf = jointFastenerLayout('vis_confirmat', len).screwsMm;
    assert.ok(conf.length >= 2);
    assert.equal(conf[0], CONFIRMAT_SPEC.edgeMarginMm);
    assert.equal(conf[conf.length - 1], len - CONFIRMAT_SPEC.edgeMarginMm);
    for (let i = 1; i < conf.length; i++) assert.ok(conf[i] - conf[i - 1] <= CONFIRMAT_SPEC.maxSpacingMm + 1);

    const cam = jointFastenerLayout('excentriques', len);
    assert.equal(cam.camsMm.length, len > 600 ? 3 : 2);
    assert.equal(cam.dowelsMm.length, cam.camsMm.length - 1);
    assert.equal(cam.camsMm[0] + cam.camsMm[cam.camsMm.length - 1], len);
  }
  assert.deepEqual(jointFastenerLayout('tourillons', 440).dowelsMm, [32, 220, 408]);
  assert.deepEqual(moduleJoinery('tourillons', 440, 2), { joints: 8, dowels: 12 + 8, cams: 0, screws: 0 });
});

test('cotes usuelles : profondeur du boîtier Ø15 et avant-trou confirmat', () => {
  assert.equal(camHousingDepthMm(15), 12);
  assert.equal(camHousingDepthMm(16), 12.5);
  assert.equal(camHousingDepthMm(18), 13.5);
  assert.equal(camHousingDepthMm(22), 13.5);
  assert.equal(confirmatPilotDepthMm(18), 34);
  assert.equal(confirmatPilotDepthMm(16), 36);
});

test('mode d’assemblage : validé à l’import, absent conservé absent', () => {
  const d = createDefaultConfig();
  assert.equal(normalizeConfig(structuredClone(d))?.assemblyMethod, undefined);
  assert.equal(normalizeConfig({ ...d, assemblyMethod: 'excentriques' })?.assemblyMethod, 'excentriques');
  assert.equal(normalizeConfig({ ...d, assemblyMethod: 'clous' })?.assemblyMethod, 'tourillons');
  assert.equal(resolveAssemblyMethod({ assemblyMethod: 'n/importe' as AssemblyMethod }), 'tourillons');
});

test('avertissements : panneau trop mince et têtes de confirmat visibles', () => {
  assert.equal(assemblyWarnings('tourillons', { visibleMm: 12, hiddenMm: 12 }).length, 0);
  assert.equal(assemblyWarnings('excentriques', { visibleMm: 18, hiddenMm: 15 }).length, 0);
  assert.equal(assemblyWarnings('excentriques', { visibleMm: 18, hiddenMm: 12 }).length, 1);
  assert.ok(assemblyWarnings('vis_confirmat', { visibleMm: 18, hiddenMm: 15 }).some((w) => w.includes('cache-vis')));
});

test('gabarits de perçage : tourillons inchangés, excentriques et confirmat avec leurs cotes', () => {
  const plans = computeModuleDrillingPlans(withMethod(undefined));
  assert.equal(plans[0].assemblyMethod, 'tourillons');
  assert.deepEqual(
    plans[2].dowelHoles.map((h) => h.xMm),
    [32, 32, 220, 220, 408, 408],
  );
  // Coffre : pas de plateau, donc une seule rangée, au droit du fond.
  assert.deepEqual(plans[0].dowelHoles.map((h) => [h.xMm, h.yMm]), [[32, 7.5], [220, 7.5], [408, 7.5]]);
  assert.equal(plans[0].joineryHoles.length, 0);

  const camCfg = withMethod('excentriques');
  const camPlans = computeModuleDrillingPlans(camCfg);
  const housings = camPlans[2].joineryHoles.filter((h) => h.diameterMm === 15);
  assert.equal(housings.length, 4); // 2 excentriques × (plateau + fond)
  assert.ok(housings.every((h) => h.yMm === 24));
  assert.ok(housings.some((h) => h.depthMm === 13.5) && housings.some((h) => h.depthMm === 12));
  assert.ok(camPlans[0].joineryHoles.some((h) => h.diameterMm === 5 && h.depthMm === 11));
  const camSvg = generate1To1DrillingSvg(camPlans[0], 'cam_15', camCfg.visibleThicknessMm);
  assert.ok(camSvg.includes('viewBox="0 0 210 297"') && camSvg.includes('MINIFIX') && camSvg.includes('r="7.5"'));
  const camPages = generateAllDrillingTemplatePages(camCfg);
  assert.ok(camPages.some((p) => p.title.includes('Excentriques Ø15')));
  assert.ok(camPages.some((p) => p.title.includes('Joues Système 32 & Excentriques')));

  const confCfg = withMethod('vis_confirmat');
  const confPlans = computeModuleDrillingPlans(confCfg);
  assert.equal(confPlans[1].dowelHoles.length, 0);
  assert.ok(confPlans[1].joineryHoles.some((h) => h.diameterMm === 7 && h.depthMm === confCfg.visibleThicknessMm));
  assert.ok(confPlans[1].joineryHoles.some((h) => h.diameterMm === 5 && h.depthMm === 34));
  const confSvg = generate1To1DrillingSvg(confPlans[1], 'confirmat_7', confCfg.visibleThicknessMm);
  assert.ok(confSvg.includes('CONFIRMAT 7x50') && confSvg.includes('r="3.5"') && confSvg.includes('r="5"'));
  const confPages = generateAllDrillingTemplatePages(confCfg);
  // Une page de gabarit confirmat par module en plus des joues et des charnières.
  assert.equal(confPages.length, generateAllDrillingTemplatePages(withMethod(undefined)).length + 3);
});
