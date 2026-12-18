// Calepinage : rangement guillotine, mutualisation des zones, chutes, stock et veinage continu.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCutList, calculateProjectCost, createDefaultConfig } from './engine.ts';
import { analyzeGuillotine, isUsableOffcut, packGuillotine, type GRect, type PackItem } from './guillotine.ts';
import { SUPPLIERS_CATALOG } from './materials.ts';
import { computeInteractiveNesting, estimateBoardCuts, getPlacedDimensions, isMaterialGrained } from './nesting.ts';
import { normalizeConfig } from './sanitize.ts';
import type { BoardLayout, FurnitureConfig } from './types.ts';
import { buildCutlistCsv } from './zipExport.ts';

const LM = SUPPLIERS_CATALOG.leroy_merlin;
const LOCKS = { visible: true, front: true, hidden: false };

/** Configuration par défaut, modules[1] dupliqué jusqu'à `count` modules. */
function withModules(count: number): FurnitureConfig {
  const cfg = createDefaultConfig();
  while (cfg.modules.length < count) {
    cfg.modules.push({ ...structuredClone(cfg.modules[1]), id: `dup-${cfg.modules.length}` });
  }
  return cfg;
}

function placedRect(p: BoardLayout['pieces'][number]): GRect {
  const { wMm, hMm } = getPlacedDimensions(p);
  return { x: p.xMm, y: p.yMm, w: wMm, h: hMm };
}

/**
 * Validateur indépendant : un plan est guillotine si l'on trouve une coupe traversante (trait de scie
 * compris) qui sépare les pièces en deux groupes non vides, eux-mêmes guillotine.
 */
function isGuillotine(rects: GRect[], kerf: number): boolean {
  if (rects.length <= 1) return true;
  for (const axis of ['x', 'y'] as const) {
    for (const r of rects) {
      const c = axis === 'x' ? r.x + r.w : r.y + r.h;
      const before = rects.filter((q) => (axis === 'x' ? q.x + q.w : q.y + q.h) <= c + 1e-6);
      const after = rects.filter((q) => (axis === 'x' ? q.x : q.y) >= c + kerf - 1e-6);
      if (before.length > 0 && after.length > 0 && before.length + after.length === rects.length) {
        return isGuillotine(before, kerf) && isGuillotine(after, kerf);
      }
    }
  }
  return false;
}

function assertSoundLayout(boards: BoardLayout[], kerf: number, label: string) {
  for (const b of boards) {
    const rects = b.pieces.map(placedRect);
    for (const [i, r] of rects.entries()) {
      const p = b.pieces[i];
      if (!p.outOfBounds) {
        assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= b.boardLengthMm && r.y + r.h <= b.boardWidthMm, `${label} ${p.uid} hors panneau`);
      }
      assert.equal(p.hasCollision, false, `${label} ${p.uid} chevauche`);
      for (const q of rects.slice(i + 1)) {
        const apart = r.x + r.w + kerf <= q.x + 1e-6 || q.x + q.w + kerf <= r.x + 1e-6 || r.y + r.h + kerf <= q.y + 1e-6 || q.y + q.h + kerf <= r.y + 1e-6;
        assert.ok(apart, `${label} panneau #${b.boardIndex} : pièces trop proches`);
      }
      // Fil respecté : une pièce verrouillée n'est jamais pivotée.
      if (p.grainLocked) assert.equal(p.rotated, false, `${label} ${p.uid} pivotée malgré le fil`);
    }
    assert.ok(isGuillotine(rects, kerf), `${label} panneau #${b.boardIndex} non guillotine`);
    assert.equal(analyzeGuillotine(b.boardLengthMm, b.boardWidthMm, rects, kerf, 0).feasible, true);
  }
}

test('calepinage guillotine : pas plus de panneaux qu’avant sur les trois configurations de référence', () => {
  // Avant (rangement en étagères) : 6, 12 et 21 panneaux. Mesuré après : 6, 11 et 20.
  for (const [count, before] of [[0, 6], [6, 12], [12, 21]] as const) {
    const cfg = withModules(count);
    const cut = buildCutList(cfg);
    const boards = computeInteractiveNesting(cfg, cut, LM, { grainLockByZone: LOCKS, overrides: {} });
    assert.ok(boards.length <= before, `${count || 3} modules : ${boards.length} > ${before}`);
    assertSoundLayout(boards, cfg.sawKerfMm, `${count || 3} modules`);
    // Toutes les pièces sont posées, une seule fois.
    const uids = boards.flatMap((b) => b.pieces.map((p) => p.uid));
    assert.equal(uids.length, cut.reduce((a, r) => a + r.qty, 0));
    assert.equal(new Set(uids).size, uids.length);
  }
});

test('calepinage : plans sains sur toutes les enseignes, fil verrouillé partout', () => {
  const cfg = withModules(5);
  const cut = buildCutList(cfg);
  for (const sup of Object.values(SUPPLIERS_CATALOG)) {
    const boards = computeInteractiveNesting(cfg, cut, sup, {
      grainLockByZone: { visible: true, front: true, hidden: true },
      overrides: {},
    });
    assertSoundLayout(boards, cfg.sawKerfMm, sup.id);
    for (const p of boards.flatMap((b) => b.pieces)) {
      assert.equal(p.grainLocked, isMaterialGrained(p.materialId));
    }
  }
});

test('calepinage : 40 modules en moins de 50 ms', () => {
  const cfg = withModules(40);
  const cut = buildCutList(cfg);
  for (let i = 0; i < 3; i++) computeInteractiveNesting(cfg, cut, LM); // compilation à la volée
  const times: number[] = [];
  for (let i = 0; i < 7; i++) {
    const t0 = performance.now();
    computeInteractiveNesting(cfg, cut, LM);
    times.push(performance.now() - t0);
  }
  // Meilleur temps : les autres fichiers de test tournent en parallèle et faussent la médiane.
  times.sort((a, b) => a - b);
  assert.ok(times[0] < 50, `meilleur ${times[0].toFixed(1)} ms, médiane ${times[3].toFixed(1)} ms`);
});

test('packGuillotine : bornes, trait de scie, rotation seulement si permise, pièce trop grande signalée', () => {
  const items: PackItem[] = [
    { id: 0, w: 900, h: 500, canRotate: false },
    { id: 1, w: 500, h: 900, canRotate: true },
    { id: 2, w: 700, h: 300, canRotate: false },
    { id: 3, w: 300, h: 300, canRotate: true },
    { id: 4, w: 3000, h: 200, canRotate: false },
  ];
  const res = packGuillotine(items, { lengthMm: 2000, widthMm: 1000 }, 4);
  assert.deepEqual(res.oversize, [4]);
  const placed = res.bins.flatMap((b) => b.placements);
  assert.equal(placed.length, 4);
  for (const pl of placed) {
    const it = items[pl.id];
    if (!it.canRotate) assert.equal(pl.rotated, false);
  }
  for (const bin of res.bins) {
    const rects = bin.placements.map((pl) => {
      const it = items[pl.id];
      return { x: pl.x, y: pl.y, w: pl.rotated ? it.h : it.w, h: pl.rotated ? it.w : it.h };
    });
    for (const r of rects) assert.ok(r.x + r.w <= 2000 && r.y + r.h <= 1000);
    assert.ok(isGuillotine(rects, 4));
  }
  // Déterministe.
  assert.deepEqual(packGuillotine(items, { lengthMm: 2000, widthMm: 1000 }, 4), res);
});

test('packGuillotine : les chutes en stock sont garnies avant d’ouvrir un panneau', () => {
  const items: PackItem[] = [
    { id: 0, w: 600, h: 300, canRotate: false },
    { id: 1, w: 400, h: 300, canRotate: false },
  ];
  const res = packGuillotine(items, { lengthMm: 2500, widthMm: 1250 }, 3, [
    { lengthMm: 1100, widthMm: 320, stock: true, ref: 0 },
  ]);
  assert.equal(res.bins.length, 1);
  assert.equal(res.bins[0].spec.stock, true);
  assert.equal(res.bins[0].placements.length, 2);
});

test('analyzeGuillotine : vraies coupes, chutes trait de scie déduit, plan non guillotine détecté', () => {
  // Panneau entier : aucune coupe.
  assert.equal(analyzeGuillotine(1000, 500, [{ x: 0, y: 0, w: 1000, h: 500 }], 3).cuts, 0);
  // Deux pièces de même largeur en bande : une refente commune, une coupe entre elles, une recoupe.
  const strip = analyzeGuillotine(2500, 600, [
    { x: 0, y: 0, w: 600, h: 440 },
    { x: 603, y: 0, w: 600, h: 440 },
  ], 3);
  assert.equal(strip.feasible, true);
  assert.equal(strip.cuts, 3);
  // La plus grande chute d'abord : le bout du panneau sur toute sa largeur, puis la rive sous les pièces.
  const big = strip.freeRects.find((r) => r.w === 1294);
  assert.ok(big && big.x === 1206 && big.h === 600, 'chute en bout de panneau');
  assert.ok(strip.freeRects.some((r) => r.y === 443 && r.h === 157 && r.w === 1203), 'chute en rive');
  // Moulinet : aucune coupe traversante possible.
  const pinwheel = analyzeGuillotine(300, 300, [
    { x: 0, y: 0, w: 200, h: 100 },
    { x: 200, y: 0, w: 100, h: 200 },
    { x: 100, y: 200, w: 200, h: 100 },
    { x: 0, y: 100, w: 100, h: 200 },
  ], 0);
  assert.equal(pinwheel.feasible, false);
  assert.ok(isUsableOffcut(250, 80) && isUsableOffcut(80, 250) && !isUsableOffcut(249, 200) && !isUsableOffcut(400, 79));
});

test('estimateBoardCuts compte les coupes du plan guillotine', () => {
  const cfg = createDefaultConfig();
  const cut = buildCutList(cfg);
  const boards = computeInteractiveNesting(cfg, cut, LM);
  for (const b of boards) {
    const rects = b.pieces.map(placedRect);
    const expected = analyzeGuillotine(b.boardLengthMm, b.boardWidthMm, rects, cfg.sawKerfMm, 1).cuts;
    assert.equal(estimateBoardCuts(b, cfg.sawKerfMm), expected);
    // Au moins une coupe par pièce à séparer.
    assert.ok(expected >= b.pieces.length - 1);
  }
  const cost = calculateProjectCost(cfg, cut, LM, undefined, boards);
  assert.equal(cost.totalCuts, boards.reduce((a, b) => a + estimateBoardCuts(b, cfg.sawKerfMm), 0));
});

test('mutualisation : pièces cachées et visibles du même matériau sur les mêmes panneaux, fil propre à chaque zone', () => {
  const cfg = createDefaultConfig();
  cfg.hiddenMaterialId = 'pin_brut';
  cfg.hiddenThicknessMm = cfg.visibleThicknessMm;
  const cut = buildCutList(cfg);
  const boards = computeInteractiveNesting(cfg, cut, LM, { grainLockByZone: LOCKS, overrides: {} });
  assertSoundLayout(boards, cfg.sawKerfMm, 'mutualisé');
  const pinBoards = boards.filter((b) => b.materialId === 'pin_brut');
  assert.ok(pinBoards.some((b) => (b.zones ?? []).includes('hidden') && (b.zones ?? []).length > 1));
  for (const p of pinBoards.flatMap((b) => b.pieces)) {
    assert.equal(p.grainLocked, p.zone !== 'hidden');
  }
  // Pas plus de panneaux qu'en débitant chaque zone à part.
  let separate = 0;
  for (const zone of ['visible', 'front', 'hidden'] as const) {
    const zoneCut = cut.filter((r) => r.zone === zone && r.materialId === 'pin_brut');
    if (zoneCut.length > 0) separate += computeInteractiveNesting(cfg, zoneCut, LM, { grainLockByZone: LOCKS, overrides: {} }).length;
  }
  assert.ok(pinBoards.length <= separate, `${pinBoards.length} > ${separate}`);

  // Prix de chaque panneau réparti entre zones au prorata des surfaces posées.
  const cost = calculateProjectCost(cfg, cut, LM, undefined, boards);
  const boardsPrice = boards.reduce((a, b) => a + LM.offers[b.materialId].pricePerBoardEur * Math.max(0.6, Math.min(1.6, b.thicknessMm / LM.offers[b.materialId].thicknessMm)), 0);
  assert.ok(Math.abs(cost.woodVisibleEur + cost.woodFrontEur + cost.woodHiddenEur - boardsPrice) < 0.03);
  assert.ok(cost.woodHiddenEur > 0 && cost.woodFrontEur > 0 && cost.woodVisibleEur > 0);

  // Déplacement à la main : même matériau et même épaisseur suffisent, quelle que soit la zone.
  const hiddenPiece = pinBoards.flatMap((b) => b.pieces).find((p) => p.zone === 'hidden');
  assert.ok(hiddenPiece);
  const target = pinBoards.find((b) => b.boardIndex !== hiddenPiece.boardIndex && !(b.zones ?? []).includes('hidden'));
  assert.ok(target);
  const moved = computeInteractiveNesting(cfg, cut, LM, {
    grainLockByZone: LOCKS,
    overrides: { [hiddenPiece.uid]: { boardIndex: target.boardIndex, xMm: 0, yMm: 0, rotated: false } },
  });
  const landed = moved.find((b) => b.boardIndex === target.boardIndex);
  assert.ok(landed?.pieces.some((p) => p.uid === hiddenPiece.uid));
  // Vers un autre matériau : refusé.
  const hdf = moved.find((b) => b.materialId === 'hdf_3mm');
  assert.ok(hdf);
  const refused = computeInteractiveNesting(cfg, cut, LM, {
    grainLockByZone: LOCKS,
    overrides: { [hiddenPiece.uid]: { boardIndex: hdf.boardIndex, xMm: 0, yMm: 0, rotated: false } },
  });
  assert.ok(!refused.find((b) => b.boardIndex === hdf.boardIndex)?.pieces.some((p) => p.uid === hiddenPiece.uid));
});

test('chutes réutilisables : dans le panneau, hors des pièces, au moins 250 × 80 mm, dans le CSV', () => {
  const cfg = withModules(6);
  const cut = buildCutList(cfg);
  const boards = computeInteractiveNesting(cfg, cut, LM);
  const all = boards.flatMap((b) => (b.offcuts ?? []).map((o) => ({ b, o })));
  assert.ok(all.length > 0);
  for (const { b, o } of all) {
    assert.ok(isUsableOffcut(o.lengthMm, o.widthMm));
    assert.ok(o.xMm >= 0 && o.yMm >= 0 && o.xMm + o.lengthMm <= b.boardLengthMm + 1e-6 && o.yMm + o.widthMm <= b.boardWidthMm + 1e-6);
    for (const p of b.pieces) {
      const r = placedRect(p);
      const apart = o.xMm >= r.x + r.w + cfg.sawKerfMm - 1e-6 || r.x >= o.xMm + o.lengthMm + cfg.sawKerfMm - 1e-6 || o.yMm >= r.y + r.h + cfg.sawKerfMm - 1e-6 || r.y >= o.yMm + o.widthMm + cfg.sawKerfMm - 1e-6;
      assert.ok(apart, `chute sur ${p.uid}`);
    }
  }
  const cost = calculateProjectCost(cfg, cut, LM, undefined, boards);
  const csv = buildCutlistCsv(cut, cfg, cost, boards);
  const rows = csv.split('\n').filter((l) => l.startsWith('CHUTE;'));
  assert.equal(rows.length, all.length);
  assert.ok(rows[0].includes(`;${all[0].o.lengthMm};${all[0].o.widthMm};`));
});

test('stock de chutes : pièces posées d’abord sur le stock, panneau marqué fromStock et hors devis', () => {
  const cfg = createDefaultConfig();
  const cut = buildCutList(cfg);
  const plain = computeInteractiveNesting(cfg, cut, LM);
  const plainCost = calculateProjectCost(cfg, cut, LM, undefined, plain);
  const withStock = computeInteractiveNesting(cfg, cut, LM, {
    grainLockByZone: LOCKS,
    overrides: {},
    offcutStock: [
      { id: 'a', materialId: 'contreplaque_bouleau', thicknessMm: 15, lengthMm: 1300, widthMm: 1250, qty: 2 },
      { id: 'b', materialId: 'chene_massif', thicknessMm: 18, lengthMm: 900, widthMm: 600, qty: 1 },
    ],
  });
  assertSoundLayout(withStock, cfg.sawKerfMm, 'stock');
  const stockBoards = withStock.filter((b) => b.fromStock);
  assert.ok(stockBoards.length >= 1);
  assert.ok(stockBoards.every((b) => b.materialId === 'contreplaque_bouleau' && b.boardLengthMm === 1300));
  // Numérotation : panneaux achetés d'abord, chutes en stock ensuite.
  const firstStock = Math.min(...stockBoards.map((b) => b.boardIndex));
  assert.ok(withStock.filter((b) => !b.fromStock).every((b) => b.boardIndex < firstStock));
  const cost = calculateProjectCost(cfg, cut, LM, undefined, withStock);
  assert.equal(cost.boardsCount, withStock.length - stockBoards.length);
  assert.equal(cost.packedBoards.length, cost.boardsCount);
  assert.ok(cost.boardsCount < plainCost.boardsCount);
  assert.ok(cost.woodHiddenEur < plainCost.woodHiddenEur);
  // Découpe à la cote : les pièces posées sur le stock ne sont pas facturées.
  const tosize = SUPPLIERS_CATALOG.tosize;
  if (tosize.pricingMode === 'cut_to_size') {
    const tsPlain = calculateProjectCost(cfg, cut, tosize, undefined, computeInteractiveNesting(cfg, cut, tosize));
    const tsStock = calculateProjectCost(cfg, cut, tosize, undefined, computeInteractiveNesting(cfg, cut, tosize, {
      grainLockByZone: LOCKS,
      overrides: {},
      offcutStock: [{ id: 'a', materialId: 'contreplaque_bouleau', thicknessMm: 15, lengthMm: 1300, widthMm: 1250, qty: 2 }],
    }));
    assert.ok(tsStock.piecesCount === tsPlain.piecesCount && tsStock.totalCuts < tsPlain.totalCuts);
    assert.ok(tsStock.woodHiddenEur < tsPlain.woodHiddenEur);
  }
});

test('veinage continu : façades d’un module côte à côte, dans l’ordre visuel, jamais pivotées', () => {
  const cfg = createDefaultConfig();
  cfg.modules[1].exterior.frontType = 'tiroirs_3';
  cfg.modules[2].exterior.frontType = 'double_porte';
  cfg.continuousGrainFronts = true;
  const cut = buildCutList(cfg);
  const kerf = cfg.sawKerfMm;
  const boards = computeInteractiveNesting(cfg, cut, LM, {
    grainLockByZone: { visible: true, front: false, hidden: false },
    overrides: {},
  });
  assertSoundLayout(boards, kerf, 'veinage');
  const pieces = boards.flatMap((b) => b.pieces);
  const drawers = ['M2-TF#1', 'M2-TF#2', 'M2-TF#3'].map((uid) => pieces.find((p) => p.uid === uid));
  assert.ok(drawers.every(Boolean));
  const [d1, d2, d3] = drawers as NonNullable<(typeof drawers)[number]>[];
  assert.ok(d1.boardIndex === d2.boardIndex && d2.boardIndex === d3.boardIndex);
  assert.ok(d1.xMm === d2.xMm && d2.xMm === d3.xMm);
  assert.equal(d2.yMm, d1.yMm + d1.widthMm + kerf);
  assert.equal(d3.yMm, d2.yMm + d2.widthMm + kerf);
  assert.ok(drawers.every((d) => d?.rotated === false && d.grainMatchGroup === 'M2-TF'));
  const leaves = ['M3-P2#1', 'M3-P2#2'].map((uid) => pieces.find((p) => p.uid === uid));
  const [l1, l2] = leaves as NonNullable<(typeof leaves)[number]>[];
  assert.ok(l1 && l2 && l1.boardIndex === l2.boardIndex && l1.yMm === l2.yMm);
  assert.equal(l2.xMm, l1.xMm + l1.lengthMm + kerf);

  // Option désactivée ou façade sans veinage (mélaminé) : pas de bloc.
  const off = computeInteractiveNesting({ ...cfg, continuousGrainFronts: false }, cut, LM);
  assert.ok(off.flatMap((b) => b.pieces).every((p) => p.grainMatchGroup === undefined));
  const mel = { ...cfg, frontMaterialId: 'melamine_blanc' as const };
  const melBoards = computeInteractiveNesting(mel, buildCutList(mel), LM);
  assert.ok(melBoards.flatMap((b) => b.pieces).every((p) => p.grainMatchGroup === undefined));
});

test('veinage continu : option optionnelle validée (valeur inconnue = défaut)', () => {
  const base = createDefaultConfig();
  assert.equal(normalizeConfig(base)?.continuousGrainFronts, undefined);
  assert.equal(normalizeConfig({ ...base, continuousGrainFronts: true })?.continuousGrainFronts, true);
  assert.equal(normalizeConfig({ ...base, continuousGrainFronts: 'oui' })?.continuousGrainFronts, false);
});
