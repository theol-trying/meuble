import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCutList, createDefaultConfig } from './engine.ts';
import { SUPPLIERS_CATALOG } from './materials.ts';
import { computeInteractiveNesting } from './nesting.ts';
import {
  addOffcutsToStock,
  applyProjectToStock,
  collectProjectOffcuts,
  expandStockForMaterial,
  MAX_STOCK_ITEMS,
  normalizeOffcutStock,
} from './offcuts.ts';

test('stock de chutes : lecture défensive (lignes abîmées ignorées, valeurs bornées)', () => {
  assert.deepEqual(normalizeOffcutStock(null), { useStock: true, items: [] });
  assert.deepEqual(normalizeOffcutStock('{"x":1}'), { useStock: true, items: [] });
  const s = normalizeOffcutStock({
    useStock: false,
    items: [
      { id: 'a', materialId: 'pin_brut', thicknessMm: 18, lengthMm: 900, widthMm: 300, qty: 2 },
      { id: 'a', materialId: 'pin_brut', thicknessMm: '18', lengthMm: 99999, widthMm: 300.6, qty: 0 },
      { id: 'x', materialId: 'inconnu', thicknessMm: 18, lengthMm: 900, widthMm: 300, qty: 1 },
      { materialId: 'hdf_3mm', thicknessMm: 3, lengthMm: 'abc', widthMm: 300, qty: 1 },
      'texte',
    ],
  });
  assert.equal(s.useStock, false);
  assert.equal(s.items.length, 2);
  assert.notEqual(s.items[0].id, s.items[1].id);
  assert.deepEqual(
    { l: s.items[1].lengthMm, w: s.items[1].widthMm, t: s.items[1].thicknessMm, q: s.items[1].qty },
    { l: 5000, w: 301, t: 18, q: 1 },
  );
  // Ancien format : simple tableau.
  assert.equal(normalizeOffcutStock([{ materialId: 'osb_3', thicknessMm: 12, lengthMm: 500, widthMm: 400 }]).items.length, 1);
  const many = Array.from({ length: MAX_STOCK_ITEMS + 30 }, () => ({ materialId: 'osb_3', thicknessMm: 12, lengthMm: 500, widthMm: 400 }));
  assert.equal(normalizeOffcutStock(many).items.length, MAX_STOCK_ITEMS);
});

test('chutes du projet : regroupées, ajoutées au stock en cumulant les quantités', () => {
  const cfg = createDefaultConfig();
  const boards = computeInteractiveNesting(cfg, buildCutList(cfg), SUPPLIERS_CATALOG.leroy_merlin);
  const offcuts = collectProjectOffcuts(boards);
  const total = boards.reduce((a, b) => a + (b.offcuts?.length ?? 0), 0);
  assert.ok(offcuts.length > 0);
  assert.equal(offcuts.reduce((a, o) => a + o.qty, 0), total);
  const once = addOffcutsToStock([], offcuts, (i) => `n${i}`);
  assert.equal(once.length, offcuts.length);
  const twice = addOffcutsToStock(once, offcuts, (i) => `m${i}`);
  assert.equal(twice.length, once.length);
  assert.ok(twice.every((it, i) => it.qty === Math.min(99, once[i].qty * 2)));
});

test('stock : une entrée par chute physique, pour le bon matériau et la bonne épaisseur', () => {
  const items = normalizeOffcutStock([
    { id: 'p', materialId: 'pin_brut', thicknessMm: 18, lengthMm: 900, widthMm: 300, qty: 3 },
    { id: 'q', materialId: 'pin_brut', thicknessMm: 22, lengthMm: 900, widthMm: 300, qty: 1 },
    { id: 'r', materialId: 'pin_brut', thicknessMm: 18, lengthMm: 1200, widthMm: 400, qty: 1 },
  ]).items;
  const units = expandStockForMaterial(items, 'pin_brut', 18);
  assert.deepEqual(units.map((u) => u.item.id), ['r', 'p', 'p', 'p']);
});

test('stock : le projet consomme ses chutes en stock et y verse les siennes', () => {
  const cfg = createDefaultConfig();
  const stock = normalizeOffcutStock([
    { id: 's', materialId: 'contreplaque_bouleau', thicknessMm: 15, lengthMm: 1300, widthMm: 1250, qty: 2 },
  ]).items;
  const boards = computeInteractiveNesting(cfg, buildCutList(cfg), SUPPLIERS_CATALOG.leroy_merlin, {
    grainLockByZone: { visible: true, front: true, hidden: false },
    overrides: {},
    offcutStock: stock,
  });
  const usedStock = boards.filter((b) => b.fromStock).length;
  assert.ok(usedStock >= 1);
  const next = applyProjectToStock(stock, boards, (i) => `k${i}`);
  const left = next.find((it) => it.id === 's')?.qty ?? 0;
  assert.equal(left, 2 - usedStock);
  const added = collectProjectOffcuts(boards).reduce((a, o) => a + o.qty, 0);
  assert.equal(next.filter((it) => it.id !== 's').reduce((a, it) => a + it.qty, 0), added);
});
