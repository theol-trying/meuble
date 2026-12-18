import test from 'node:test';
import assert from 'node:assert/strict';
import { assemblyEstimateHtml, estimateAssembly, formatMinutes, type AssemblyEstimate } from './assemblyEstimate.ts';
import { buildCutList, calculateProjectCost, createDefaultConfig } from './engine.ts';
import { computeInteractiveNesting } from './nesting.ts';
import { buildCompleteProjectZip } from './zipExport.ts';
import type { AssemblyMethod, FurnitureConfig } from './types.ts';

function estimate(mutate?: (cfg: FurnitureConfig) => void): AssemblyEstimate {
  const cfg = createDefaultConfig();
  mutate?.(cfg);
  return estimateAssembly(cfg, buildCutList(cfg));
}

const stage = (e: AssemblyEstimate, id: string) => e.stages.find((s) => s.id === id)?.minutes ?? 0;

test('estimation cohérente : étapes additionnées, séchage à part, difficulté de 1 à 5', () => {
  const e = estimate();
  assert.equal(e.method, 'tourillons');
  assert.equal(e.totalMinutes, e.stages.reduce((acc, s) => acc + s.minutes, 0));
  assert.ok(e.stages.every((s) => s.minutes > 0 && s.minutes % 5 === 0));
  assert.ok(e.totalMinutes > 120 && e.totalMinutes < 24 * 60, `durée plausible : ${e.totalMinutes} min`);
  // Pin massif : 2 couches de finition ; tourillons : prise de la colle.
  assert.equal(e.waitingMinutes, 60 + 2 * 240);
  assert.ok(stage(e, 'finish') > 0);
  assert.ok(e.difficulty >= 1 && e.difficulty <= 5);
  assert.ok(e.difficultyLabel.length > 0);
  assert.ok(e.reasons.length > 0);
});

test('plus de modules : montage plus long', () => {
  const base = estimate();
  const more = estimate((cfg) => {
    cfg.modules.push({ ...structuredClone(cfg.modules[1]), id: 'mod-4', name: 'Caisson 4' });
    cfg.modules.push({ ...structuredClone(cfg.modules[1]), id: 'mod-5', name: 'Caisson 5' });
  });
  assert.ok(more.totalMinutes > base.totalMinutes);
  assert.ok(stage(more, 'carcass') > stage(base, 'carcass'));
  assert.ok(more.difficulty >= base.difficulty);
});

test('confirmat plus rapide que les excentriques, eux-mêmes plus rapides que les tourillons', () => {
  const by = (m: AssemblyMethod) => estimate((cfg) => (cfg.assemblyMethod = m));
  const dowels = by('tourillons');
  const cams = by('excentriques');
  const confirmat = by('vis_confirmat');
  assert.ok(stage(confirmat, 'carcass') < stage(cams, 'carcass'));
  assert.ok(stage(cams, 'carcass') < stage(dowels, 'carcass'));
  assert.ok(confirmat.totalMinutes < dowels.totalMinutes);
  // Pas de colle à attendre sans tourillons.
  assert.ok(confirmat.waitingMinutes < dowels.waitingMinutes);
  assert.ok(confirmat.difficulty <= dowels.difficulty);
  assert.ok(confirmat.stages.some((s) => s.label.includes('vis confirmat')));
});

test('chants, tiroirs et finition comptés là où ils s’appliquent', () => {
  const raw = estimate();
  assert.equal(stage(raw, 'edges'), 0);
  const banded = estimate((cfg) => (cfg.edgeBanding = 'abs_match'));
  assert.ok(stage(banded, 'edges') > 0);
  assert.ok(banded.totalMinutes > raw.totalMinutes);
  assert.ok(banded.reasons.some((r) => r.includes('chants')));

  const drawers = estimate((cfg) => (cfg.modules[2].exterior.frontType = 'tiroirs_3'));
  assert.equal(stage(drawers, 'drawers'), 3 * 50);
  assert.ok(drawers.difficulty >= raw.difficulty);

  const melamine = estimate((cfg) => {
    cfg.visibleMaterialId = 'melamine_blanc';
    cfg.frontMaterialId = 'melamine_blanc';
    cfg.assemblyMethod = 'vis_confirmat';
  });
  assert.equal(stage(melamine, 'finish'), 0);
  assert.equal(melamine.waitingMinutes, 0);
});

test('durées lisibles et bloc HTML échappé pour la notice ZIP', () => {
  assert.equal(formatMinutes(45), '45 min');
  assert.equal(formatMinutes(60), '1 h');
  assert.equal(formatMinutes(185), '3 h 05');
  const html = assemblyEstimateHtml(estimate((cfg) => (cfg.assemblyMethod = 'excentriques')));
  assert.ok(html.includes('Temps de montage') && html.includes('Difficulté') && html.includes('Excentriques'));
  assert.ok(!html.includes('<script'));
});

test('dossier ZIP : la notice affiche le temps de montage et le livret le gabarit du mode choisi', () => {
  const cfg = createDefaultConfig();
  cfg.assemblyMethod = 'vis_confirmat';
  const cutList = buildCutList(cfg);
  const boards = computeInteractiveNesting(cfg, cutList);
  const cost = calculateProjectCost(cfg, cutList, undefined, undefined, boards);
  const zip = buildCompleteProjectZip({ config: cfg, cutList, cost, nestingBoards: boards, supplierName: 'Enseigne' });
  const text = new TextDecoder().decode(zip);
  assert.ok(text.includes('Temps de montage &amp; difficulté'));
  assert.ok(text.includes('Vis d’assemblage confirmat'));
  assert.ok(text.includes('VIS CONFIRMAT 7x50'));
});

test('portes coulissantes : la pose des rails compte dans l’étape des portes', () => {
  const sansFacade = estimate((cfg) => {
    cfg.modules = cfg.modules.slice(0, 1);
    cfg.modules[0].exterior.frontType = 'niche';
  });
  const coulissant = estimate((cfg) => {
    cfg.modules = cfg.modules.slice(0, 1);
    cfg.modules[0].exterior.frontType = 'coulissantes';
  });
  assert.equal(stage(sansFacade, 'doors'), 0);
  assert.ok(stage(coulissant, 'doors') >= 45);
});
