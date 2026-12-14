import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCutList,
  calculateProjectCost,
  computeHardwareBom,
  computeStructuralChecks,
  createDefaultConfig,
  distributeTotalWidthMm,
  validateConstraints,
} from './engine.ts';
import { HARDWARE_SUPPLIERS_CATALOG, SUPPLIERS_CATALOG } from './materials.ts';

test('default config sums to 2600 mm and has zero constraint violations', () => {
  const cfg = createDefaultConfig();
  const sum = cfg.modules.reduce((acc, m) => acc + m.widthMm, 0);
  assert.equal(sum, 2600);
  const violations = validateConstraints(cfg);
  assert.equal(violations.length, 0);
});

test('distributeTotalWidthMm scales modules precisely to 2800 mm', () => {
  const cfg = createDefaultConfig();
  const resized = distributeTotalWidthMm(cfg.modules, 2800);
  const sum = resized.reduce((acc, m) => acc + m.widthMm, 0);
  assert.equal(sum, 2800);
});

test('cutlist generates millimeter dimensions and adjusts when shelves/doors change', () => {
  const cfg = createDefaultConfig();
  const baseList = buildCutList(cfg);
  assert.ok(baseList.length >= 12);

  // Switch module 2 to 3 drawers
  cfg.modules[1].exterior.frontType = 'tiroirs_3';
  const drawerList = buildCutList(cfg);
  const drawerFronts = drawerList.find((p) => p.code === 'M2-TF');
  assert.ok(drawerFronts);
  assert.equal(drawerFronts.qty, 3);
  assert.equal(drawerFronts.lengthMm, 800 - 2 * cfg.gapMm);
});

test('structural sag math flags thin long spans and passes reinforced spans', () => {
  const cfg = createDefaultConfig();
  // Create a weak span: 1500 mm wide, 12 mm thick, 150 kg load, no vertical dividers
  cfg.modules[0].widthMm = 1500;
  cfg.modules[0].constraints.loadTargetKg = 150;
  cfg.modules[0].interior.verticalDividers = 0;
  cfg.visibleThicknessMm = 12;

  const weakChecks = computeStructuralChecks(cfg);
  assert.equal(weakChecks[0].status, 'critical');

  // Reinforce with 2 vertical dividers and 24 mm thickness
  cfg.modules[0].interior.verticalDividers = 2;
  cfg.visibleThicknessMm = 24;
  const strongChecks = computeStructuralChecks(cfg);
  assert.equal(strongChecks[0].status, 'ok');
});

test('cost calculation computes boards, cuts, hardware, and weight cleanly across all 9 FR/EU suppliers', () => {
  const cfg = createDefaultConfig();
  const cutList = buildCutList(cfg);
  const supplierIds = Object.keys(SUPPLIERS_CATALOG) as Array<keyof typeof SUPPLIERS_CATALOG>;
  assert.equal(supplierIds.length, 9);

  for (const id of supplierIds) {
    const cost = calculateProjectCost(cfg, cutList, SUPPLIERS_CATALOG[id]);
    assert.ok(cost.boardsCount >= 2);
    assert.ok(cost.totalProjectEur > 50);
    assert.ok(cost.estimatedWeightKg > 15);
  }
});

test('separate hardware supplier overrides hardware cost independently of panel retailer', () => {
  const cfg = createDefaultConfig();
  const cutList = buildCutList(cfg);
  const woodCostSame = calculateProjectCost(cfg, cutList, SUPPLIERS_CATALOG.leroy_merlin);

  cfg.selectedHardwareSupplier = 'manomano';
  const costMano = calculateProjectCost(
    cfg,
    cutList,
    SUPPLIERS_CATALOG.leroy_merlin,
    HARDWARE_SUPPLIERS_CATALOG.manomano.tariff,
  );
  cfg.selectedHardwareSupplier = 'hafele';
  const costHafele = calculateProjectCost(
    cfg,
    cutList,
    SUPPLIERS_CATALOG.leroy_merlin,
    HARDWARE_SUPPLIERS_CATALOG.hafele.tariff,
  );

  assert.equal(costMano.totalWoodEur, woodCostSame.totalWoodEur);
  assert.equal(costHafele.totalWoodEur, woodCostSame.totalWoodEur);
  assert.ok(costMano.hardwareEur < costHafele.hardwareEur);
});

test('computeHardwareBom returns exact tools, screws, dowels, hinges, struts, and shelf pegs', () => {
  const cfg = createDefaultConfig();
  const cutList = buildCutList(cfg);
  const cost = calculateProjectCost(cfg, cutList);
  const bom = computeHardwareBom(cfg, cutList, cost);

  assert.ok(bom.totalCutPieces >= 15);
  assert.ok(bom.woodScrews4x35Qty >= 40);
  assert.ok(bom.dowels8x30Qty >= 36);
  assert.equal(bom.gasStrutPairs, 1); // Mod 1 is coffre
  assert.equal(bom.hingeCount, 4); // 2 coffre lid + 2 mod-2 right door
  assert.equal(bom.ledKitsCount, 1); // Mod 3 ledStrip
  assert.ok(bom.tools.some((t) => t.includes('35 mm')));
});

