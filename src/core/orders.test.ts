import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatForGsbCounterHtml, formatForIlicut } from './assistantExport.ts';
import { buildCutList, calculateProjectCost, createDefaultConfig, distributeTotalWidthMm } from './engine.ts';
import { buildGroupedCounterHtml, buildGroupedOrder } from './groupedOrder.ts';
import { packGuillotine } from './guillotine.ts';
import { SUPPLIERS_CATALOG } from './materials.ts';
import { computeInteractiveNesting, continuousGrainCodes, nestingInputSignature } from './nesting.ts';
import {
  applyProjectToStock,
  collectProjectOffcuts,
  normalizeOffcutStock,
  projectPiecesFingerprint,
  splitCutListByStock,
  type OffcutStockItem,
} from './offcuts.ts';
import { STARTER_PROJECT_PRESETS } from './presets.ts';
import type { BoardLayout, CutPiece, FurnitureConfig, SupplierProfile } from './types.ts';
import { buildWorkshopLabels } from './workshopLabels.ts';
import { buildCompleteProjectZip, buildCutlistCsv } from './zipExport.ts';

const LM = SUPPLIERS_CATALOG.leroy_merlin;
const CUT_TO_SIZE = Object.values(SUPPLIERS_CATALOG).find((s) => s.pricingMode === 'cut_to_size') as SupplierProfile;
const LOCK = { visible: true, front: true, hidden: false };
const qtyOf = (list: CutPiece[]) => list.reduce((acc, p) => acc + p.qty, 0);

/** Banc par défaut avec deux grandes chutes de contreplaqué 15 mm en stock. */
function withStock(supplier: SupplierProfile = LM) {
  const cfg = createDefaultConfig();
  const cut = buildCutList(cfg);
  const stock = normalizeOffcutStock([
    { id: 's', materialId: 'contreplaque_bouleau', thicknessMm: 15, lengthMm: 1300, widthMm: 700, qty: 2 },
  ]).items;
  const boards = computeInteractiveNesting(cfg, cut, supplier, { grainLockByZone: LOCK, overrides: {}, offcutStock: stock });
  return { cfg, cut, stock, boards };
}

test('partage de la commande : ce qui est posé sur une chute en stock ne se commande pas', () => {
  const { cut, boards } = withStock();
  const placedOnStock = boards.filter((b) => b.fromStock).reduce((acc, b) => acc + b.pieces.length, 0);
  assert.ok(placedOnStock > 0);
  const { toOrder, onStock } = splitCutListByStock(cut, boards);
  assert.equal(qtyOf(onStock), placedOnStock);
  assert.equal(qtyOf(toOrder) + qtyOf(onStock), qtyOf(cut));
  const meters = (list: CutPiece[]) => list.reduce((acc, p) => acc + p.edgeBandingMeters, 0);
  assert.ok(Math.abs(meters(toOrder) + meters(onStock) - meters(cut)) < 1e-9);
  assert.ok(toOrder.every((p) => p.qty > 0) && onStock.every((p) => p.qty > 0));
  // Sans stock, la liste est rendue telle quelle.
  assert.equal(splitCutListByStock(cut, boards.filter((b) => !b.fromStock)).toOrder, cut);
});

test('partage : une ligne de plusieurs pièces peut être coupée en deux', () => {
  const { cut } = withStock();
  const row = cut.find((p) => p.qty === 2) as CutPiece;
  const board = { fromStock: true, pieces: [{ code: row.code }] } as unknown as BoardLayout;
  const { toOrder, onStock } = splitCutListByStock(cut, [board]);
  assert.equal(onStock.length, 1);
  assert.equal(onStock[0].qty, 1);
  assert.equal(toOrder.find((p) => p.code === row.code)?.qty, 1);
  assert.equal(onStock[0].edgeBandingMeters, row.edgeBandingMeters / 2);
  assert.equal(row.qty, 2);
});

test('devis à la cote et bons : même partage, pièces des chutes ni facturées ni commandées', () => {
  const { cfg, cut, boards } = withStock(CUT_TO_SIZE);
  const { toOrder, onStock } = splitCutListByStock(cut, boards);
  const cost = calculateProjectCost(cfg, cut, CUT_TO_SIZE, undefined, boards);
  assert.equal(cost.totalCuts, qtyOf(toOrder));
  assert.equal(cost.piecesCount, qtyOf(cut));
  const rows = formatForIlicut(toOrder, cfg).split('\n').slice(1);
  assert.equal(rows.length, toOrder.length);
  const html = formatForGsbCounterHtml(cfg, toOrder, cost, CUT_TO_SIZE.name, onStock);
  assert.match(html, /À ne pas couper/);
  assert.ok(html.includes(onStock[0].code));
  assert.ok(html.includes(`<strong>${qtyOf(toOrder)} pièces</strong>`));

  // Dossier ZIP : le fichier d'import ne contient que la commande, la liste d'atelier garde tout.
  const zip = new TextDecoder().decode(
    buildCompleteProjectZip({ config: cfg, cutList: cut, cost, nestingBoards: boards, supplierName: CUT_TO_SIZE.name }),
  );
  assert.ok(zip.includes(formatForIlicut(toOrder, cfg)));
  const csv = buildCutlistCsv(cut, cfg, cost, boards, 'Magasin');
  assert.equal(csv.split('\n').filter((l) => l.startsWith('PANNEAU;')).length, cut.length);
  assert.match(csv, /dans vos chutes en stock/);
  assert.match(csv, /QUINCAILLERIE;[^;]+;"?Magasin"?;/);

  const labels = buildWorkshopLabels(cfg, cut, boards);
  assert.equal(labels.filter((l) => l.fromStock).length, qtyOf(onStock));
});

test('découpe à la cote : les chutes des panneaux restent chez le fournisseur', () => {
  const { stock, boards } = withStock(CUT_TO_SIZE);
  assert.ok(boards.some((b) => !b.fromStock));
  for (const b of boards) if (!b.fromStock) assert.deepEqual(b.offcuts, []);
  for (const o of collectProjectOffcuts(boards)) assert.equal(o.thicknessMm, 15);
  // Le projet débité ne verse que les restes de ses propres chutes, et sort celles qu'il a employées.
  const next = applyProjectToStock(stock, boards, (i) => `n${i}`);
  const used = boards.filter((b) => b.fromStock).length;
  assert.equal(next.find((it) => it.id === 's')?.qty ?? 0, 2 - used);
  assert.ok(next.every((it) => it.materialId === 'contreplaque_bouleau' && it.thicknessMm === 15));
});

test('chutes versées au stock : empreinte du projet gardée, la même avec ou sans stock', () => {
  const { cfg, cut, boards } = withStock();
  const alone = computeInteractiveNesting(cfg, cut, LM);
  assert.equal(projectPiecesFingerprint(boards), projectPiecesFingerprint(alone));
  const wider: FurnitureConfig = { ...cfg, modules: distributeTotalWidthMm(cfg.modules, cfg.totalWidthMm + 10) };
  assert.notEqual(
    projectPiecesFingerprint(computeInteractiveNesting(wider, buildCutList(wider), LM)),
    projectPiecesFingerprint(alone),
  );
  const lastAdded = projectPiecesFingerprint(alone);
  assert.equal(normalizeOffcutStock({ useStock: false, items: [], lastAdded }).lastAdded, lastAdded);
  assert.equal(normalizeOffcutStock({ items: [], lastAdded: '<b>' }).lastAdded, undefined);
});

test('déplacements manuels : l’empreinte change avec les pièces, le format, le fil et le stock, pas avec le nom', () => {
  const { cfg, cut, stock } = withStock();
  const base = nestingInputSignature(cfg, cut, LM, LOCK, stock);
  const sig = (c: FurnitureConfig, supplier = LM, lock = LOCK, items = stock) =>
    nestingInputSignature(c, buildCutList(c), supplier, lock, items);
  assert.equal(sig({ ...cfg, projectName: 'Autre nom' }), base);
  assert.notEqual(sig({ ...cfg, defaultDepthMm: cfg.defaultDepthMm + 10, modules: cfg.modules }), base);
  assert.notEqual(sig({ ...cfg, sawKerfMm: cfg.sawKerfMm + 1 }), base);
  assert.notEqual(sig(cfg, LM, { ...LOCK, hidden: true }), base);
  assert.notEqual(sig(cfg, LM, LOCK, []), base);
  // Une chute d'un autre matériau ne change rien à ce plan.
  const other = normalizeOffcutStock([{ id: 'x', materialId: 'osb_3', thicknessMm: 12, lengthMm: 900, widthMm: 900 }]).items;
  assert.equal(sig(cfg, LM, LOCK, [...stock, ...other]), base);
  // Ni une chute trop petite pour la moindre pièce, ni un veinage continu sans façades à grouper.
  const tiny = normalizeOffcutStock([{ id: 't', materialId: 'contreplaque_bouleau', thicknessMm: 15, lengthMm: 90, widthMm: 60 }]).items;
  assert.equal(sig(cfg, LM, LOCK, [...stock, ...tiny]), base);
  assert.equal(sig({ ...cfg, continuousGrainFronts: true }), base);
  // Même nombreuses, les bandes trop étroites n'évincent pas la bonne chute du plan.
  const strips = normalizeOffcutStock([
    { id: 'b1', materialId: 'contreplaque_bouleau', thicknessMm: 15, lengthMm: 5000, widthMm: 60, qty: 50 },
    { id: 'b2', materialId: 'contreplaque_bouleau', thicknessMm: 15, lengthMm: 4900, widthMm: 60, qty: 50 },
  ]).items;
  const plan = (offcutStock: OffcutStockItem[]) =>
    computeInteractiveNesting(cfg, buildCutList(cfg), LM, { grainLockByZone: LOCK, overrides: {}, offcutStock });
  assert.ok(plan(stock).some((b) => b.fromStock));
  assert.equal(sig(cfg, LM, LOCK, [...stock, ...strips]), base);
  assert.deepEqual(plan([...stock, ...strips]), plan(stock));
});

test('façade déplacée à la main : son bloc perd le repère de veinage continu', () => {
  const cfg = createDefaultConfig();
  cfg.frontMaterialId = 'contreplaque_bouleau';
  cfg.continuousGrainFronts = true;
  cfg.modules[1].exterior.frontType = 'tiroirs_3';
  const cut = buildCutList(cfg);
  const auto = computeInteractiveNesting(cfg, cut, LM, { grainLockByZone: LOCK, overrides: {} });
  assert.ok(continuousGrainCodes(auto).has('M2-TF'));
  const front = auto.flatMap((b) => b.pieces).find((p) => p.code === 'M2-TF');
  assert.ok(front);
  const moved = computeInteractiveNesting(cfg, cut, LM, {
    grainLockByZone: LOCK,
    overrides: { [front.uid]: { boardIndex: front.boardIndex, xMm: front.xMm + 40, yMm: front.yMm, rotated: false } },
  });
  assert.ok(!continuousGrainCodes(moved).has('M2-TF'));
});

test('commande groupée : le veinage continu suit le réglage de chaque projet', () => {
  const make = (id: string, continuous: boolean) => {
    const preset = structuredClone(STARTER_PROJECT_PRESETS[0]);
    const config = createDefaultConfig();
    config.frontMaterialId = 'contreplaque_bouleau';
    config.continuousGrainFronts = continuous;
    config.modules[1].exterior.frontType = 'tiroirs_3';
    return { ...preset, id, name: id, config };
  };
  const order = buildGroupedOrder([make('p1', true), make('p2', false)], LM, { kerfMm: 3 });
  assert.deepEqual([...continuousGrainCodes(order.boards)], ['A-M2-TF']);
  assert.match(buildGroupedCounterHtml(order), /Veinage continu.*A-M2-TF/s);
  const without = buildGroupedOrder([make('p1', false), make('p2', false)], LM, { kerfMm: 3 });
  assert.doesNotMatch(buildGroupedCounterHtml(without), /Veinage continu/);
});

test('guillotine : pièce plus grande que le panneau, posée sur une chute assez grande, jamais perdue', () => {
  const stock = [{ lengthMm: 2600, widthMm: 400, stock: true, ref: 0 }];
  const item = (id: number) => ({ id, w: 2550, h: 380, canRotate: false });
  const small = { id: 9, w: 300, h: 200, canRotate: true };
  const one = packGuillotine([item(0), small], { lengthMm: 2440, widthMm: 1220 }, 3, stock);
  assert.deepEqual(one.oversize, []);
  assert.ok(one.bins.some((b) => b.spec.stock && b.placements.some((p) => p.id === 0)));
  // Deux pièces pour une seule chute : la seconde est signalée trop grande, pas oubliée.
  const two = packGuillotine([item(0), item(1), small], { lengthMm: 2440, widthMm: 1220 }, 3, stock);
  assert.equal(two.oversize.length, 1);
  assert.equal(two.bins.reduce((acc, b) => acc + b.placements.length, 0), 2);
});

test('chutes de même surface : le plan ne dépend pas de leur identifiant', () => {
  const cfg = createDefaultConfig();
  const cut = buildCutList(cfg);
  const plan = (first: string) => {
    const stock = normalizeOffcutStock([
      { id: first, materialId: 'contreplaque_bouleau', thicknessMm: 15, lengthMm: 1200, widthMm: 500, qty: 1 },
      { id: 'm', materialId: 'contreplaque_bouleau', thicknessMm: 15, lengthMm: 1000, widthMm: 600, qty: 1 },
    ]).items;
    return computeInteractiveNesting(cfg, cut, LM, { grainLockByZone: LOCK, overrides: {}, offcutStock: stock }).map(
      (b) => `${b.boardLengthMm}:${b.pieces.map((p) => `${p.uid}@${p.xMm},${p.yMm}`).join(' ')}`,
    );
  };
  assert.deepEqual(plan('a'), plan('z'));
});

test('découpe à la cote : la notice du ZIP n’annonce aucun panneau à acheter', () => {
  const { cfg, cut, boards } = withStock(CUT_TO_SIZE);
  const cost = calculateProjectCost(cfg, cut, CUT_TO_SIZE, undefined, boards);
  const zip = new TextDecoder().decode(
    buildCompleteProjectZip({ config: cfg, cutList: cut, cost, nestingBoards: boards, supplierName: CUT_TO_SIZE.name }),
  );
  assert.match(zip, new RegExp(`Découpe à la cote : ${cost.totalCuts} pièces à commander, aucun panneau`));
  assert.doesNotMatch(zip, /panneaux à acheter/);
});

test('trait de scie décimal : pas de fausse alerte au bord du panneau', () => {
  const preset = STARTER_PROJECT_PRESETS.find((p) => p.id === 'preset-dressing');
  assert.ok(preset);
  const base = preset.config;
  const cfg = { ...base, sawKerfMm: 2.4, modules: distributeTotalWidthMm(base.modules, base.totalWidthMm - 60) };
  const boards = computeInteractiveNesting(cfg, buildCutList(cfg), LM);
  assert.ok(boards.flatMap((b) => b.pieces).every((p) => !p.outOfBounds && !p.hasCollision));
});
