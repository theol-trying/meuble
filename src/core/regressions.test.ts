// Tests de non-régression des bugs relevés par l'audit du 15/12/2026.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCutList,
  calculateProjectCost,
  computeHardwareBom,
  computeStructuralChecks,
  createDefaultConfig,
  countModuleHardware,
  validateConstraints,
} from './engine.ts';
import { SUPPLIERS_CATALOG } from './materials.ts';
import { computeInteractiveNesting } from './nesting.ts';
import type { FurnitureConfig } from './types.ts';

test('fond HDF 3 mm débité sur un panneau HDF, pas sur le contreplaqué de 15 mm', () => {
  const withBack = createDefaultConfig();
  const noBack: FurnitureConfig = { ...createDefaultConfig(), backPanelType: 'none' };
  const costBack = calculateProjectCost(withBack, buildCutList(withBack));
  const costNone = calculateProjectCost(noBack, buildCutList(noBack));
  const hiddenBoards = costBack.packedBoards.filter((b) => b.zone === 'hidden');
  assert.ok(hiddenBoards.some((b) => b.materialId === 'hdf_3mm' && b.thicknessMm === 3));
  assert.ok(hiddenBoards.every((b) => b.materialId !== 'contreplaque_bouleau' || b.thicknessMm === 15));
  // Avant : 137 € de contreplaqué au lieu de 68,50 € + un panneau HDF.
  const hdfPrice = SUPPLIERS_CATALOG.leroy_merlin.offers.hdf_3mm.pricePerBoardEur;
  assert.equal(costBack.woodHiddenEur, Math.round((costNone.woodHiddenEur + hdfPrice) * 100) / 100);
});

test('tiroirs : vrais caissons (côtés, avant/arrière, fonds) dimensionnés sur la coulisse', () => {
  const cfg = createDefaultConfig();
  cfg.modules[1].exterior.frontType = 'tiroirs_3';
  const parts = buildCutList(cfg).filter((p) => p.code.startsWith('M2-TC'));
  const byCode = Object.fromEntries(parts.map((p) => [p.code, p]));
  assert.deepEqual(Object.keys(byCode).sort(), ['M2-TCA', 'M2-TCF', 'M2-TCL']);
  const slide = countModuleHardware(cfg.modules[1], cfg).slideLengthMm;
  assert.equal(byCode['M2-TCL'].qty, 6);
  assert.equal(byCode['M2-TCL'].lengthMm, slide);
  assert.equal(byCode['M2-TCA'].qty, 6);
  assert.equal(byCode['M2-TCF'].qty, 3);
  assert.equal(byCode['M2-TCF'].materialId, 'hdf_3mm');
  // Caisson extérieur = ouverture − 2 × 13 mm de coulisses ; avant/arrière entre les côtés.
  const innerW = 800 - 2 * cfg.visibleThicknessMm;
  assert.equal(byCode['M2-TCA'].lengthMm, innerW - 26 - 2 * cfg.hiddenThicknessMm);
  // La coulisse tient dans la profondeur utile.
  assert.ok(slide <= 440 - cfg.frontThicknessMm - cfg.gapMm - 3 - 10);
});

test('plinthe : modules au sol seulement, coupée en morceaux plus courts que le panneau', () => {
  const cfg = createDefaultConfig();
  cfg.baseStyle = 'plinthe';
  cfg.baseHeightMm = 80;
  cfg.modules.push({ ...structuredClone(cfg.modules[1]), id: 'mod-wall', name: 'Haut mural', level: 'upper_wall', widthMm: 800 });
  const plinth = buildCutList(cfg).find((p) => p.code === 'BASE-PL');
  assert.ok(plinth);
  const board = SUPPLIERS_CATALOG.leroy_merlin.offers.pin_brut.boardLengthMm;
  assert.ok(plinth.lengthMm <= board, `${plinth.lengthMm} > ${board}`);
  // 2600 mm au sol (le meuble haut n'a pas de plinthe) → 2 morceaux par face.
  assert.equal(plinth.qty, 4);
  assert.equal(plinth.lengthMm, 1300);
});

test('pièce plus grande que le panneau : signalée et jamais rognée au calepinage', () => {
  const cfg = createDefaultConfig();
  cfg.defaultHeightMm = 900; // portes de ~894 mm sur du pin de 600 mm de large
  const cut = buildCutList(cfg);
  const errors = validateConstraints(cfg).filter((v) => v.severity === 'error');
  assert.ok(errors.some((v) => v.message.includes('plus grande que le panneau')));
  const boards = computeInteractiveNesting(cfg, cut);
  const door = boards.flatMap((b) => b.pieces).find((p) => p.code === 'M2-P');
  assert.ok(door);
  assert.equal(door.outOfBounds, true);
  assert.equal(door.lengthMm, 894); // porte plus haute que large : fil vertical, hauteur dans la longueur
});

test('configuration par défaut : aucune pièce hors panneau', () => {
  const cfg = createDefaultConfig();
  const boards = computeInteractiveNesting(cfg, buildCutList(cfg));
  assert.equal(boards.flatMap((b) => b.pieces).filter((p) => p.outOfBounds || p.hasCollision).length, 0);
});

test('chants des tablettes : toutes les travées comptées', () => {
  const cfg = createDefaultConfig();
  cfg.edgeBanding = 'abs_match';
  cfg.modules[1].interior.shelvesCount = 2;
  cfg.modules[1].interior.verticalDividers = 2;
  const shelf = buildCutList(cfg).find((p) => p.code === 'M2-E');
  assert.ok(shelf);
  assert.equal(shelf.qty, 6);
  assert.ok(Math.abs(shelf.edgeBandingMeters - (shelf.qty * shelf.lengthMm) / 1000) < 1e-9);
});

test('chants des portes : périmètre réel de la porte', () => {
  const cfg = createDefaultConfig();
  cfg.edgeBanding = 'abs_match';
  const door = buildCutList(cfg).find((p) => p.code === 'M2-P');
  assert.ok(door);
  assert.ok(Math.abs(door.edgeBandingMeters - (2 * (door.lengthMm + door.widthMm)) / 1000) < 1e-9);
});

test('charnières : le devis paie autant de charnières que la liste d’achats', () => {
  const cfg = createDefaultConfig();
  cfg.defaultHeightMm = 1200;
  const tariff = SUPPLIERS_CATALOG.leroy_merlin.hardware;
  const cut = buildCutList(cfg);
  const cost = calculateProjectCost(cfg, cut, SUPPLIERS_CATALOG.leroy_merlin);
  const bom = computeHardwareBom(cfg, cut, cost);
  assert.equal(bom.hingeCount, 2 + 3); // coffre (2) + porte haute de 1194 mm (3)

  const cfgLow = createDefaultConfig();
  const cutLow = buildCutList(cfgLow);
  const costLow = calculateProjectCost(cfgLow, cutLow, SUPPLIERS_CATALOG.leroy_merlin);
  // Seule différence de quincaillerie entre les deux : une charnière de plus (½ paire).
  assert.ok(Math.abs(cost.hardwareEur - costLow.hardwareEur - tariff.hingePairEur / 2) < 0.011);
});

test('hauteur effective (synchronisée) prise en compte pour les équerres anti-basculement', () => {
  const cfg = createDefaultConfig();
  cfg.defaultHeightMm = 1500; // modules synchronisés : 1500 mm même si heightMm vaut 600
  assert.equal(countModuleHardware(cfg.modules[0], cfg).antiTipBrackets, 2);
  const cut = buildCutList(cfg);
  const bom = computeHardwareBom(cfg, cut, calculateProjectCost(cfg, cut));
  assert.equal(bom.antiTipBracketsCount, 6);
});

test('flèche des tablettes : matériau caché, charge par travée et fluage', () => {
  const cfg = createDefaultConfig();
  cfg.modules[2].exterior.frontType = 'porte_droite';
  cfg.modules[2].constraints.loadTargetKg = 150;
  cfg.modules[2].interior.shelvesCount = 2;
  cfg.hiddenMaterialId = 'melamine_blanc';
  cfg.hiddenThicknessMm = 12;
  const weak = computeStructuralChecks(cfg)[2];
  assert.equal(weak.elementName, 'Tablette');
  assert.equal(weak.status, 'critical');
  assert.equal(weak.thicknessMm, 12);

  cfg.modules[2].interior.verticalDividers = 2;
  cfg.hiddenMaterialId = 'contreplaque_bouleau';
  cfg.hiddenThicknessMm = 22;
  const strong = computeStructuralChecks(cfg)[2];
  assert.equal(strong.status, 'ok');
  assert.ok(strong.loadKg < 150, 'charge répartie par travée');
});

test('découpe à la cote en ligne : bois au m² des pièces + façonnage par pièce', () => {
  const cfg = createDefaultConfig();
  const cut = buildCutList(cfg);
  const tosize = SUPPLIERS_CATALOG.tosize;
  assert.equal(tosize.pricingMode, 'cut_to_size');
  const cost = calculateProjectCost(cfg, cut, tosize);
  assert.equal(cost.cutToSize, true);
  const pieces = cut.reduce((acc, p) => acc + p.qty, 0);
  assert.equal(cost.piecesCount, pieces);
  assert.equal(cost.cutServiceEur, Math.round(pieces * (tosize.cutToSize?.perPieceEur ?? 0) * 100) / 100);
  // Bois : surface des pièces (+15 % de chute), nettement moins que des panneaux entiers.
  const expected = cut.reduce((acc, p) => {
    const offer = tosize.offers[p.materialId];
    const area = Math.max(0.05, (p.lengthMm * p.widthMm) / 1e6);
    const scale = Math.max(0.6, Math.min(1.6, p.thicknessMm / offer.thicknessMm));
    return acc + p.qty * area * 1.15 * offer.pricePerM2Eur * scale;
  }, 0);
  assert.ok(Math.abs(cost.totalWoodEur - expected) < 0.05, `${cost.totalWoodEur} vs ${expected}`);
  const gsb = calculateProjectCost(cfg, cut, SUPPLIERS_CATALOG.leroy_merlin);
  assert.equal(gsb.cutToSize, false);
});
