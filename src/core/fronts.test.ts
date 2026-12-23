import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCutList, calculateProjectCost, computeConsumablesBom, createDefaultConfig, validateConstraints } from './engine.ts';
import { HINGE_CUP_AXIS_MM, hingeOffsetsMm, hingesPerDoor } from './hinges.ts';
import { SUPPLIERS_CATALOG } from './materials.ts';
import {
  computeInteractiveNesting,
  generateNestingDxf,
  generateNestingGcode,
  getPlacedDimensions,
  hingeCupCenters,
  nestingDxfLayers,
  placedPieceOutline,
} from './nesting.ts';
import type { FurnitureConfig, PlacedCutPiece } from './types.ts';

const LM = SUPPLIERS_CATALOG.leroy_merlin;
const LOCKED = { visible: true, front: true, hidden: true };

/** Un seul compartiment haut de 2100 mm en contreplaqué (panneau 2500 × 1220 veiné). */
function tallConfig(frontType: FurnitureConfig['modules'][number]['exterior']['frontType'], widthMm = 600): FurnitureConfig {
  const cfg = createDefaultConfig();
  cfg.modules = [{ ...cfg.modules[1], widthMm }];
  cfg.modules[0].constraints = { ...cfg.modules[0].constraints, maxWidthMm: 3000 };
  cfg.modules[0].exterior = { ...cfg.modules[0].exterior, frontType };
  cfg.totalWidthMm = widthMm;
  cfg.defaultHeightMm = 2100;
  cfg.visibleMaterialId = 'contreplaque_bouleau';
  cfg.frontMaterialId = 'contreplaque_bouleau';
  return cfg;
}

function placed(over: Partial<PlacedCutPiece>): PlacedCutPiece {
  return {
    uid: 'M1-P#1', code: 'M1-P', label: 'Porte', zone: 'front', materialId: 'contreplaque_bouleau', thicknessMm: 18,
    boardIndex: 1, xMm: 100, yMm: 50, lengthMm: 2000, widthMm: 500, rotated: false, grainLocked: true,
    hasCollision: false, outOfBounds: false, ...over,
  };
}

test('portes et vantaux hauts : fil vertical, la pièce tient sur le panneau sans dépassement', () => {
  for (const [frontType, code] of [['porte_gauche', 'M1-P'], ['double_porte', 'M1-P2'], ['coulissantes', 'M1-VC']] as const) {
    const cfg = tallConfig(frontType, frontType === 'porte_gauche' ? 600 : 1200);
    const cut = buildCutList(cfg);
    const door = cut.find((p) => p.code === code);
    assert.ok(door, code);
    assert.equal(door.heightAlongLength, true, code);
    assert.ok(door.lengthMm > 1900 && door.widthMm < 700, `${code} ${door.lengthMm}×${door.widthMm}`);
    const pieces = computeInteractiveNesting(cfg, cut, LM, { grainLockByZone: LOCKED, overrides: {} }).flatMap((b) => b.pieces);
    assert.ok(pieces.filter((p) => p.code === code).every((p) => !p.outOfBounds && !p.rotated), code);
    assert.ok(!validateConstraints(cfg).some((v) => v.message.includes('travers du fil') && v.message.includes('orte')), code);
  }
});

test('porte plus large que haute, abattant et tiroirs : fil horizontal', () => {
  const low = tallConfig('porte_droite', 800);
  low.defaultHeightMm = 440;
  const door = buildCutList(low).find((p) => p.code === 'M1-P');
  assert.ok(door && door.lengthMm > door.widthMm && door.heightAlongLength === false);
  const flap = buildCutList(tallConfig('abattant')).find((p) => p.code === 'M1-P');
  assert.ok(flap && flap.widthMm > flap.lengthMm && flap.heightAlongLength === false && flap.hingeSide === 'bottom');
});

test('veinage continu : vantaux hauts empilés dans la largeur du panneau, fil dans la longueur', () => {
  const cfg = { ...tallConfig('double_porte', 1000), continuousGrainFronts: true };
  const pieces = computeInteractiveNesting(cfg, buildCutList(cfg), LM).flatMap((b) => b.pieces);
  const [a, b] = ['M1-P2#1', 'M1-P2#2'].map((uid) => pieces.find((p) => p.uid === uid));
  assert.ok(a && b && a.boardIndex === b.boardIndex);
  assert.equal(a.xMm, b.xMm);
  assert.equal(b.yMm, a.yMm + a.widthMm + cfg.sawKerfMm);
});

test('charnières : même nombre et mêmes hauteurs pour la quincaillerie, les gabarits et les usinages', () => {
  assert.deepEqual(hingeOffsetsMm(2000), [100, 700, 1300, 1900]);
  assert.equal(hingeOffsetsMm(2000).length, hingesPerDoor(2000));
  assert.deepEqual(hingeOffsetsMm(200), [50, 150]);
  // Porte ferrée à gauche, couchée pied à gauche et face intérieure dessus : cuvettes le long du chant du bas.
  const left = hingeCupCenters(placed({ heightAlongLength: true, hingeSide: 'left' }));
  assert.deepEqual(left.map((c) => c.xMm), [200, 800, 1400, 2000]);
  assert.ok(left.every((c) => c.yMm === 50 + 500 - HINGE_CUP_AXIS_MM));
  const right = hingeCupCenters(placed({ heightAlongLength: true, hingeSide: 'right' }));
  assert.ok(right.every((c) => c.yMm === 50 + HINGE_CUP_AXIS_MM));
  assert.deepEqual(hingeCupCenters(placed({})), []);
});

test('porte sous rampant : contour trapèze dans la pièce, chants droits du bon côté, même pivotée', () => {
  const door = placed({ cutShape: 'trapezoid', slopeLeftMm: 2000, slopeRightMm: 1500, heightAlongLength: true, hingeSide: 'left' });
  // Vue de l'intérieur : le côté droit (1500) en haut, le côté gauche ferré (2000) en bas.
  assert.deepEqual(placedPieceOutline(door), [
    { xMm: 100, yMm: 550 },
    { xMm: 2100, yMm: 550 },
    { xMm: 1600, yMm: 50 },
    { xMm: 100, yMm: 50 },
  ]);
  for (const rotated of [false, true]) {
    const p = { ...door, rotated };
    const { wMm, hMm } = getPlacedDimensions(p);
    for (const pt of [...(placedPieceOutline(p) ?? []), ...hingeCupCenters(p)]) {
      assert.ok(pt.xMm >= p.xMm && pt.xMm <= p.xMm + wMm && pt.yMm >= p.yMm && pt.yMm <= p.yMm + hMm);
    }
  }
  assert.equal(placedPieceOutline(placed({})), null);
});

test('usinages CNC : cuvettes d’une porte haute dans la pièce, contour trapèze suivi par la fraise', () => {
  const cfg = tallConfig('porte_gauche');
  const boards = computeInteractiveNesting(cfg, buildCutList(cfg), LM);
  const dxf = generateNestingDxf(boards, cfg).split('\n');
  const cups = dxf.filter((l, i) => l === 'POCKET_HINGE_35MM' && dxf[i - 2] === 'CIRCLE').length;
  assert.equal(cups, hingesPerDoor(2094));
  const board = { ...boards[0], pieces: [placed({ cutShape: 'trapezoid', slopeLeftMm: 2000, slopeRightMm: 1500, heightAlongLength: true, hingeSide: 'left' })] };
  // Trajectoire décalée d'un demi-trait : les bords droits passent à 1,5 mm de la pièce.
  const nc = generateNestingGcode([board], 3);
  assert.ok(nc.includes(`X98.50 Y${(board.boardWidthMm - 48.5).toFixed(2)}`) && nc.includes(`X98.50 Y${(board.boardWidthMm - 551.5).toFixed(2)}`));
  assert.ok(/M05\nM00\n\(Outil : meche D35[^\n]*\)\nM03/.test(nc) && nc.includes('Outil : fraise droite D3'));
});

test('calques DXF et colle : selon le mode d’assemblage', () => {
  const cfg = createDefaultConfig();
  const cut = buildCutList(cfg);
  const boards = computeInteractiveNesting(cfg, cut);
  const cost = calculateProjectCost(cfg, cut);
  for (const [method, present, absent] of [
    ['tourillons', 'DRILL_DOWEL_8MM', 'DRILL_CONFIRMAT_7MM'],
    ['excentriques', 'DRILL_CAM_BOLT_5MM', 'DRILL_CONFIRMAT_7MM'],
    ['vis_confirmat', 'DRILL_CONFIRMAT_7MM', 'DRILL_DOWEL_8MM'],
  ] as const) {
    const c = { ...cfg, assemblyMethod: method };
    const dxf = generateNestingDxf(boards, c);
    assert.ok(dxf.includes(`CIRCLE\n8\n${present}`), `${method} : ${present}`);
    assert.ok(!dxf.includes(absent), `${method} : pas de ${absent}`);
    for (const layer of nestingDxfLayers(method)) assert.ok(dxf.includes(layer.name), layer.name);
    const glue = computeConsumablesBom(c, cut, cost);
    assert.equal(glue.glueBottles250mlQty > 0, method === 'tourillons', method);
  }
});

test('panneau vidé à la main : gardé sur le plan de travail, retiré du devis et des exports', () => {
  const cfg = createDefaultConfig();
  const cut = buildCutList(cfg);
  const base = computeInteractiveNesting(cfg, cut, LM);
  const emptied = base.find((b) => base.some((o) => o !== b && o.materialId === b.materialId && o.thicknessMm === b.thicknessMm));
  assert.ok(emptied, 'deux panneaux du même matériau attendus');
  const target = base.find((o) => o !== emptied && o.materialId === emptied.materialId && o.thicknessMm === emptied.thicknessMm);
  assert.ok(target);
  const overrides = Object.fromEntries(
    emptied.pieces.map((p) => [p.uid, { boardIndex: target.boardIndex, xMm: 0, yMm: 0, rotated: p.rotated }]),
  );
  const options = { grainLockByZone: LOCKED, overrides };
  const billed = computeInteractiveNesting(cfg, cut, LM, options);
  const layout = computeInteractiveNesting(cfg, cut, LM, { ...options, keepEmptyBoards: true });
  assert.equal(billed.length, base.length - 1);
  assert.equal(layout.length, base.length);
  assert.deepEqual(billed.map((b) => b.boardIndex), base.map((b) => b.boardIndex).filter((i) => i !== emptied.boardIndex));
  assert.deepEqual(layout.find((b) => b.boardIndex === emptied.boardIndex)?.offcuts, []);
  const cost = (boards: typeof base) => calculateProjectCost(cfg, cut, LM, undefined, boards);
  assert.equal(cost(billed).boardsCount, cost(base).boardsCount - 1);
});
