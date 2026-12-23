import assert from 'node:assert/strict';
import test from 'node:test';
import { computeModuleDrillingPlans } from './drilling.ts';
import {
  buildCutList,
  calculateProjectCost,
  computeHardwareBom,
  countModuleHardware,
  createDefaultConfig,
  moduleDrawerDepthMm,
  validateConstraints,
} from './engine.ts';
import { SUPPLIERS_CATALOG } from './materials.ts';
import { normalizeConfig } from './sanitize.ts';
import {
  SLIDING_OVERLAP_MM,
  SLIDING_RAIL_CLEARANCE_MM,
  slidingDoorNoticeStep,
  slidingLeafSizeMm,
  slidingTrackDepthMm,
} from './slidingDoors.ts';
import type { FurnitureConfig } from './types.ts';

/** Configuration par défaut dont le module central (800 mm) passe en portes coulissantes. */
function slidingConfig(widthMm = 800): FurnitureConfig {
  const cfg = createDefaultConfig();
  cfg.modules[1] = {
    ...cfg.modules[1],
    widthMm,
    constraints: { ...cfg.modules[1].constraints, maxWidthMm: 3000 },
    exterior: { ...cfg.modules[1].exterior, frontType: 'coulissantes', handleStyle: 'barre_noir' },
  };
  cfg.totalWidthMm = cfg.modules.reduce((a, m) => a + m.widthMm, 0);
  return cfg;
}

test('coulissantes : deux vantaux recouvrants, hauteur moins le jeu des rails', () => {
  const cfg = slidingConfig();
  const pieces = buildCutList(cfg).filter((p) => p.moduleId === 'mod-2');
  const leaves = pieces.find((p) => p.code === 'M2-VC');
  assert.ok(leaves, 'pièce M2-VC attendue');
  const innerW = 800 - 2 * cfg.visibleThicknessMm;
  const innerH = cfg.defaultHeightMm - cfg.visibleThicknessMm - cfg.hiddenThicknessMm;
  assert.equal(leaves.qty, 2);
  assert.equal(leaves.zone, 'front');
  // Vantaux plus hauts que larges : fil vertical, la hauteur est la longueur de débit.
  assert.equal(leaves.heightAlongLength, true);
  assert.equal(leaves.widthMm, Math.round((innerW + SLIDING_OVERLAP_MM) / 2));
  assert.equal(leaves.lengthMm, innerH - SLIDING_RAIL_CLEARANCE_MM);
  assert.ok(2 * leaves.widthMm - innerW >= 30 && 2 * leaves.widthMm - innerW <= 40, 'recouvrement de 30 à 40 mm');
  // Pas de porte battante, joues pleine profondeur, tablettes derrière le double rail.
  assert.ok(!pieces.some((p) => p.code === 'M2-P' || p.code === 'M2-P2'));
  assert.equal(pieces.find((p) => p.code === 'M2-J')?.widthMm, cfg.defaultDepthMm);
  const track = slidingTrackDepthMm(cfg.frontThicknessMm);
  assert.equal(pieces.find((p) => p.code === 'M2-E')?.widthMm, cfg.defaultDepthMm - track - 30);
});

test('coulissantes : quincaillerie sans charnière, kit rail et poignées cuvettes chiffrés', () => {
  const cfg = slidingConfig();
  const hw = countModuleHardware(cfg.modules[1], cfg);
  assert.equal(hw.hinges, 0);
  assert.equal(hw.slidingKits, 1);
  assert.equal(hw.flushPulls, 2);
  assert.equal(hw.handles, 0);
  assert.equal(hw.pushLatches, 0);

  const cutList = buildCutList(cfg);
  const cost = calculateProjectCost(cfg, cutList);
  const bom = computeHardwareBom(cfg, cutList, cost);
  assert.equal(bom.hingeCount, 2); // seulement le couvercle du coffre
  assert.equal(bom.slidingDoorKitsCount, 1);
  assert.equal(bom.flushPullsCount, 2);
  assert.ok(bom.items.some((i) => i.id === 'sliding_kit' && i.qty === 1));
  assert.ok(bom.items.some((i) => i.id === 'flush_pulls' && i.qty === 2));

  // Devis : même meuble en niche ouverte + kit + 2 poignées + 2 amortisseurs (fermeture douce).
  const open = structuredClone(cfg);
  open.modules[1].exterior.frontType = 'niche';
  const openCost = calculateProjectCost(open, buildCutList(open));
  const tariff = SUPPLIERS_CATALOG.leroy_merlin.hardware;
  const expected = (tariff.slidingDoorKitEur ?? 0) + 2 * tariff.handleUnitEur + 2 * tariff.softCloseUpgradeEur;
  assert.ok(Math.abs(cost.hardwareEur - openCost.hardwareEur - expected) < 0.011, `${cost.hardwareEur - openCost.hardwareEur} ≠ ${expected}`);
  // Chaque fournisseur a un prix indicatif de kit.
  for (const s of Object.values(SUPPLIERS_CATALOG)) assert.ok((s.hardware.slidingDoorKitEur ?? 0) > 0, s.id);
});

test('coulissantes : contrôles de profondeur, de largeur de vantail et de module étroit', () => {
  assert.deepEqual(
    validateConstraints(slidingConfig()).filter((v) => v.moduleId === 'mod-2'),
    [],
  );

  const wide = slidingConfig(2500);
  const wideMsgs = validateConstraints(wide).filter((v) => v.moduleId === 'mod-2');
  assert.ok(wideMsgs.some((v) => v.severity === 'error' && v.message.includes('1200 mm au maximum')));
  assert.ok(slidingLeafSizeMm(2500 - 36, 600).widthMm > 1200);

  const narrow = slidingConfig(500);
  narrow.modules[1].constraints.minWidthMm = 300;
  const narrowMsgs = validateConstraints(narrow).filter((v) => v.moduleId === 'mod-2');
  assert.ok(narrowMsgs.some((v) => v.severity === 'warning' && v.message.includes('600 mm')));
  assert.ok(!narrowMsgs.some((v) => v.severity === 'error'));

  const shallow = slidingConfig();
  shallow.defaultDepthMm = 200;
  const shallowMsgs = validateConstraints(shallow).filter((v) => v.moduleId === 'mod-2');
  assert.ok(shallowMsgs.some((v) => v.severity === 'error' && v.message.includes('double rail')));

  // Tiroir intérieur derrière des coulissantes : le rail réduit la profondeur utile.
  const cfg = slidingConfig();
  const plain = structuredClone(cfg);
  plain.modules[1].exterior.frontType = 'niche';
  assert.equal(moduleDrawerDepthMm(plain.modules[1], plain) - moduleDrawerDepthMm(cfg.modules[1], cfg), slidingTrackDepthMm(cfg.frontThicknessMm));
});

test('coulissantes : valeur acceptée à la relecture, pas de cuvette de charnière, étape de notice', () => {
  const cfg = slidingConfig();
  const again = normalizeConfig(JSON.parse(JSON.stringify(cfg)));
  assert.equal(again?.modules[1].exterior.frontType, 'coulissantes');
  const unknown = normalizeConfig({ ...cfg, modules: [{ ...cfg.modules[1], exterior: { frontType: 'galandage' } }] });
  assert.equal(unknown?.modules[0].exterior.frontType, 'porte_droite');

  const plan = computeModuleDrillingPlans(cfg).find((p) => p.moduleId === 'mod-2');
  assert.ok(plan);
  assert.equal(plan.hingeCups.length, 0);
  assert.equal(plan.hingePlateHoles.length, 0);
  assert.equal(plan.system32Holes[0].xMm, 37 + slidingTrackDepthMm(cfg.frontThicknessMm));

  const cutList = buildCutList(cfg);
  const bom = computeHardwareBom(cfg, cutList, calculateProjectCost(cfg, cutList));
  const step = slidingDoorNoticeStep(cfg, cutList, bom);
  assert.ok(step);
  assert.ok(step.piecesUsed.includes('M2-VC'));
  assert.match(step.hardwareUsed, /1 kit double rail/);
  const none = createDefaultConfig();
  const noneCuts = buildCutList(none);
  assert.equal(slidingDoorNoticeStep(none, noneCuts, computeHardwareBom(none, noneCuts, calculateProjectCost(none, noneCuts))), null);
});
