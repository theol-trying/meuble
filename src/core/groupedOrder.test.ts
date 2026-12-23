import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCutList, calculateProjectCost, computeHardwareBom, distributeTotalWidthMm } from './engine.ts';
import {
  DEFAULT_GRAIN_LOCK,
  buildGroupedCounterHtml,
  buildGroupedCutlistCsv,
  buildGroupedOrder,
  buildGroupedSupplierFile,
  projectPrefix,
} from './groupedOrder.ts';
import { SUPPLIERS_CATALOG } from './materials.ts';
import { computeInteractiveNesting } from './nesting.ts';
import { STARTER_PROJECT_PRESETS } from './presets.ts';
import type { FurnitureConfig, SavedProject, SupplierId } from './types.ts';

const [bancTv, bibliotheque, dressing, buffet] = STARTER_PROJECT_PRESETS;
const round2 = (v: number) => Math.round(v * 100) / 100;

function asProject(base: SavedProject, id: string, patch: Partial<SavedProject> = {}): SavedProject {
  return { ...structuredClone(base), id, ...patch };
}

const COMBOS: SavedProject[][] = [
  [asProject(bancTv, 'p1'), asProject(bancTv, 'p2')],
  [asProject(bibliotheque, 'p1'), asProject(dressing, 'p2')],
  [asProject(bancTv, 'p1'), asProject(buffet, 'p2'), asProject(dressing, 'p3')],
  STARTER_PROJECT_PRESETS.map((p, i) => asProject(p, `p${i}`)),
];

test('commande groupée : lettres de repère A… Z puis AA', () => {
  assert.equal(projectPrefix(0), 'A');
  assert.equal(projectPrefix(25), 'Z');
  assert.equal(projectPrefix(26), 'AA');
  assert.equal(projectPrefix(27), 'AB');
  assert.equal(projectPrefix(701), 'ZZ');
  assert.equal(projectPrefix(702), 'AAA');
});

test('commande groupée : panneaux groupés ≤ somme des panneaux séparés, pour chaque fournisseur', () => {
  for (const supplierId of Object.keys(SUPPLIERS_CATALOG) as SupplierId[]) {
    const supplier = SUPPLIERS_CATALOG[supplierId];
    for (const projects of COMBOS) {
      const order = buildGroupedOrder(projects, supplier, { kerfMm: 3 });
      const where = `${supplierId} / ${projects.map((p) => p.name).join(' + ')}`;
      assert.ok(order.grouped.boardsCount <= order.separate.boardsCount, where);
      assert.equal(order.boardsSaved, order.separate.boardsCount - order.grouped.boardsCount, where);
      for (const m of order.materials) assert.ok(m.groupedBoards <= m.separateBoards, `${where} / ${m.materialId}`);
      // « Séparé » = ce que le calepinage du projet seul donne (même trait de scie, réglage du fil par défaut).
      projects.forEach((project, i) => {
        const cfg: FurnitureConfig = { ...project.config, sawKerfMm: 3 };
        const alone = computeInteractiveNesting(cfg, buildCutList(cfg), supplier, {
          grainLockByZone: DEFAULT_GRAIN_LOCK,
          overrides: {},
        });
        assert.equal(order.projects[i].cost.boardsCount, alone.length, where);
      });
    }
  }
});

test('commande groupée : garantie groupé ≤ séparé sur des meubles de toutes tailles', () => {
  // Tirage déterministe : avec l'algorithme actuel, certains cas font mieux en calepinages séparés
  // pour un matériau ; la commande garde alors ceux-ci au lieu du calepinage commun.
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let t = 0; t < 60; t++) {
    const projects = Array.from({ length: 2 + Math.floor(rnd() * 2) }, (_, i) => {
      const base = structuredClone(STARTER_PROJECT_PRESETS[Math.floor(rnd() * 4)]);
      const widthMm = 600 + Math.round(rnd() * 240) * 10;
      const config: FurnitureConfig = {
        ...base.config,
        totalWidthMm: widthMm,
        defaultHeightMm: 400 + Math.round(rnd() * 180) * 10,
        defaultDepthMm: 300 + Math.round(rnd() * 30) * 10,
        modules: distributeTotalWidthMm(base.config.modules, widthMm),
      };
      return asProject(base, `r${i}`, { config });
    });
    const order = buildGroupedOrder(projects, SUPPLIERS_CATALOG.leroy_merlin, { kerfMm: 3 });
    assert.ok(order.grouped.boardsCount <= order.separate.boardsCount, `tirage ${t}`);
    assert.ok(order.grouped.woodEur <= order.separate.woodEur + 0.01, `tirage ${t}`);
    const placed = order.boards.reduce((acc, b) => acc + b.pieces.length, 0);
    assert.equal(placed, order.piecesCount, `tirage ${t}`);
  }
});

test('commande groupée : les chutes servent à un autre meuble (deux dressings en mélaminé)', () => {
  // Largeur 2 400 mm : chaque dressing seul laisse une demi-planche de mélaminé perdue.
  const config: FurnitureConfig = {
    ...dressing.config,
    totalWidthMm: 2400,
    modules: distributeTotalWidthMm(dressing.config.modules, 2400),
  };
  const projects = [asProject(dressing, 'p1', { config }), asProject(dressing, 'p2', { config })];
  const order = buildGroupedOrder(projects, SUPPLIERS_CATALOG.leroy_merlin, { kerfMm: 3 });
  const melamine = order.materials.filter((m) => m.materialId === 'melamine_blanc');
  assert.ok(melamine.length > 0 && melamine.every((m) => m.shared && m.groupedBoards < m.separateBoards));
  assert.ok(order.mixedBoardsCount > 0);
  assert.ok(order.boards.some((b) => b.projectPrefixes.join() === 'A,B'));
  assert.ok(order.grouped.woodEur < order.separate.woodEur);
  assert.ok(order.savingEur > 0);
});

test('commande groupée : repères préfixés et uniques, quantités conservées, toutes les pièces posées', () => {
  // Le même meuble deux fois : les repères restent distincts grâce à la lettre.
  for (const projects of [...COMBOS, [asProject(dressing, 'x'), asProject(dressing, 'x')]]) {
    const order = buildGroupedOrder(projects, SUPPLIERS_CATALOG.castorama, { kerfMm: 4 });
    const codes = order.pieces.map((p) => p.code);
    assert.equal(new Set(codes).size, codes.length);

    let expectedQty = 0;
    projects.forEach((project, i) => {
      const prefix = projectPrefix(i);
      const original = buildCutList(project.config);
      const mine = order.pieces.filter((p) => p.projectPrefix === prefix);
      assert.equal(mine.length, original.length);
      mine.forEach((p, k) => {
        assert.ok(p.code.startsWith(`${prefix}-`));
        assert.equal(p.originalCode, original[k].code);
        assert.equal(p.qty, original[k].qty);
        assert.equal(p.lengthMm, original[k].lengthMm);
      });
      expectedQty += original.reduce((acc, p) => acc + p.qty, 0);
    });
    assert.equal(order.piecesCount, expectedQty);

    // Chaque exemplaire de chaque pièce est posé une fois et une seule sur le calepinage commun.
    const placed = new Map<string, number>();
    for (const b of order.boards) for (const p of b.pieces) placed.set(p.code, (placed.get(p.code) ?? 0) + 1);
    for (const p of order.pieces) assert.equal(placed.get(p.code), p.qty, p.code);
    assert.deepEqual(
      order.boards.map((b) => b.boardIndex),
      order.boards.map((_, i) => i + 1),
    );
  }
});

test('commande groupée : quincaillerie, chants et finition = somme des projets', () => {
  const withHafele = asProject(buffet, 'h', { config: { ...structuredClone(buffet.config), selectedHardwareSupplier: 'hafele' } });
  const projects = [asProject(bancTv, 'a'), withHafele, asProject(bibliotheque, 'c')];
  const supplier = SUPPLIERS_CATALOG.bricoman;
  const order = buildGroupedOrder(projects, supplier, { kerfMm: 3 });

  // Chaque meuble chiffré seul, avec le même verrouillage du fil que la commande groupée.
  const costs = projects.map((p) => {
    const cutList = buildCutList(p.config);
    const boards = computeInteractiveNesting(p.config, cutList, supplier, { grainLockByZone: DEFAULT_GRAIN_LOCK, overrides: {} });
    return calculateProjectCost(p.config, cutList, supplier, undefined, boards);
  });
  assert.equal(order.grouped.hardwareEur, round2(costs.reduce((acc, c) => acc + c.hardwareEur, 0)));
  assert.equal(order.grouped.edgeBandingEur, round2(costs.reduce((acc, c) => acc + c.edgeBandingEur, 0)));
  assert.equal(order.grouped.finishEur, round2(costs.reduce((acc, c) => acc + c.finishEur, 0)));
  assert.equal(order.separate.hardwareEur, order.grouped.hardwareEur);

  const bomQty = projects.reduce(
    (acc, p, i) => acc + computeHardwareBom(p.config, buildCutList(p.config), costs[i]).items.reduce((s, it) => s + it.qty, 0),
    0,
  );
  assert.equal(order.hardware.reduce((acc, row) => acc + row.qty, 0), bomQty);
  assert.ok(order.hardware.some((row) => row.projectPrefixes.length === 3));

  const g = order.grouped;
  assert.equal(g.totalEur, round2(g.woodEur + g.cutServiceEur + g.edgeBandingEur + g.hardwareEur + g.finishEur));
  assert.equal(order.separate.totalEur, round2(costs.reduce((acc, c) => acc + c.totalProjectEur, 0)));
  assert.equal(order.savingEur, round2(order.separate.totalEur - g.totalEur));
  assert.equal(order.deliverySavedEur, round2(2 * supplier.deliveryBaseEur));
});

test('commande groupée : découpe à la cote facturée à la pièce, trait de scie du projet actif', () => {
  const projects = [asProject(bancTv, 'a', { config: { ...structuredClone(bancTv.config), sawKerfMm: 8 } }), asProject(buffet, 'b')];
  const order = buildGroupedOrder(projects, SUPPLIERS_CATALOG.tosize, { kerfMm: 2 });
  assert.equal(order.cutToSize, true);
  assert.equal(order.kerfMm, 2);
  assert.ok(order.projects.every((p) => p.config.sawKerfMm === 2));
  assert.ok(Math.abs(order.grouped.woodEur - order.separate.woodEur) < 0.05);
  assert.equal(order.grouped.totalCuts, order.piecesCount);

  const empty = buildGroupedOrder([], SUPPLIERS_CATALOG.leroy_merlin, { kerfMm: Number.NaN });
  assert.equal(empty.grouped.totalEur, 0);
  assert.equal(empty.boards.length, 0);
  assert.equal(empty.kerfMm, 3);
  assert.equal(buildGroupedCutlistCsv(empty).split('\n').length, 1);
});

test('commande groupée : exports — colonnes, un seul en-tête, textes saisis neutralisés', () => {
  const trapped = structuredClone(bancTv);
  trapped.name = '<img src=x onerror=alert(1)>';
  trapped.variantLabel = '=HYPERLINK("http://x")';
  trapped.config.modules[0].name = '=cmd|calc';
  const projects = [asProject(trapped, 'a'), asProject(bibliotheque, 'b', { name: '<script>alert(2)</script>' })];
  const order = buildGroupedOrder(projects, SUPPLIERS_CATALOG.leroy_merlin, { kerfMm: 3 });

  const csv = buildGroupedCutlistCsv(order);
  const lines = csv.replace(/^\uFEFF/, '').split('\n');
  assert.equal(
    lines[0],
    'Section;Repere;Compartiment;Designation;Materiau;Quantite;Longueur_mm;Largeur_mm;Epaisseur_mm;Chants_m;Remarque;Projet',
  );
  assert.equal(lines.length, 1 + order.pieces.length + order.hardware.length);
  assert.ok(!/(^|;)"?[=+@]/m.test(csv), 'aucune cellule ne commence par une formule');
  assert.ok(csv.includes("'=cmd|calc"));
  const pieceLines = lines.slice(1, 1 + order.pieces.length);
  assert.ok(pieceLines.every((l) => /;"?[A-Z]+ - /.test(l)), 'colonne Projet des pièces');
  assert.ok(lines.slice(1 + order.pieces.length).every((l) => /;"?[A-Z]+(, [A-Z]+)*"?$/.test(l)), 'colonne Projet de la quincaillerie');

  const html = buildGroupedCounterHtml(order);
  assert.ok(!html.includes('<img') && !html.includes('<script'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('A-M1-'));
  assert.ok(html.includes('Plan de débit par panneau'));

  for (const target of ['ilicut', 'tosize', 'boutique_bois'] as const) {
    const text = buildGroupedSupplierFile(order, target);
    const rows = text.split('\n');
    assert.equal(rows.length, 1 + order.pieces.length, target);
    assert.ok(rows.slice(1).every((r) => r.includes('A-') || r.includes('B-')), target);
    assert.equal(rows.filter((r) => r === rows[0]).length, 1, `${target} : un seul en-tête`);
  }
  assert.equal(buildGroupedSupplierFile(buildGroupedOrder([], SUPPLIERS_CATALOG.ilicut, { kerfMm: 3 }), 'ilicut').split('\n').length, 1);
});
