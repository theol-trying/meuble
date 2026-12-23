import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAM_SPEC, DOWEL_SPEC, jointFastenerLayout } from './assembly.ts';
import { estimateAssembly } from './assemblyEstimate.ts';
import { computeModuleDrillingPlans, generate1To1DrillingSvg, generateAllDrillingTemplatePages } from './drilling.ts';
import {
  buildCutList,
  calculateProjectCost,
  computeHardwareBom,
  countModuleHardware,
  countBaseHardware,
  createDefaultConfig,
  mountedDimensionsMm,
  validateConstraints,
} from './engine.ts';
import { computeInteractiveNesting, generateNestingDxf, generateNestingGcode, offsetContour } from './nesting.ts';
import { STARTER_PROJECT_PRESETS } from './presets.ts';
import type { AssemblyMethod, FurnitureConfig } from './types.ts';

function sloped(frontType: FurnitureConfig['modules'][number]['exterior']['frontType'], leftMm = 2200, rightMm = 1200): FurnitureConfig {
  const cfg = createDefaultConfig();
  cfg.modules = [cfg.modules[1]];
  cfg.defaultHeightMm = Math.max(leftMm, rightMm);
  cfg.visibleMaterialId = 'contreplaque_bouleau';
  cfg.frontMaterialId = 'contreplaque_bouleau';
  Object.assign(cfg.modules[0], { slopeEnabled: true, slopeLeftHeightMm: leftMm, slopeRightHeightMm: rightMm });
  cfg.modules[0].exterior = { ...cfg.modules[0].exterior, frontType };
  return cfg;
}
const piece = (cfg: FurnitureConfig, code: string) => buildCutList(cfg).find((p) => p.code === code);

test('coffre : joues arasées sous le couvercle, façade posée sur le fond, séparateur entre fond et couvercle', () => {
  const cfg = createDefaultConfig();
  const [J, C, F, FA, S, D] = ['M1-J', 'M1-C', 'M1-F', 'M1-FA', 'M1-S', 'M1-D'].map((c) => piece(cfg, c));
  assert.ok(J && C && F && FA && S && D);
  assert.equal(J.lengthMm + C.thicknessMm, 600);
  assert.equal(F.widthMm, J.widthMm);
  assert.equal(FA.widthMm + F.thicknessMm + cfg.gapMm, J.lengthMm);
  assert.equal(S.lengthMm + F.thicknessMm, J.lengthMm);
  assert.ok(D.widthMm <= J.lengthMm);
  // Les embases ne sont pas sur la joue : aucun perçage hors des pièces.
  const plan = computeModuleDrillingPlans(cfg)[0];
  assert.equal(plan.hingePlatePart, 'TRAVERSE ARRIERE');
  assert.ok(plan.hingePlateHoles.every((h) => h.yMm < 70 && h.xMm > 0 && h.xMm < F.lengthMm));
});

test('séparateur et vantaux : hauteur entre un fond et un plateau d’épaisseurs différentes', () => {
  for (const [vis, hid] of [[18, 15], [15, 18], [18, 18]]) {
    const cfg = createDefaultConfig();
    cfg.visibleThicknessMm = vis;
    cfg.hiddenThicknessMm = hid;
    cfg.modules[1].interior.verticalDividers = 1;
    assert.equal(piece(cfg, 'M2-S')?.lengthMm, 600 - vis - hid);
  }
  const cfg = sloped('niche');
  cfg.modules[0].interior.verticalDividers = 2;
  // Deux séparateurs sous le rampant : à leur aplomb, sous un plateau abaissé par le biais de la joue haute.
  const lengths = ['M1-S1', 'M1-S2'].map((c) => piece(cfg, c)?.lengthMm);
  assert.deepEqual(lengths, [1819, 1487]);
});

test('sous un rampant : perçages dans chaque joue, charnières du côté ferré, tiroirs sous le côté bas', () => {
  for (const method of ['tourillons', 'excentriques', 'vis_confirmat'] as AssemblyMethod[]) {
    const cfg = sloped('porte_droite');
    cfg.assemblyMethod = method;
    const [plan] = computeModuleDrillingPlans(cfg);
    assert.deepEqual(plan.cheekHeightsMm, { left: 2200, right: 1200 });
    assert.ok(Math.max(...plan.system32Holes.map((h) => h.yMm)) < 1200 - 18);
    const ys = [...plan.dowelHoles, ...plan.joineryHoles.filter((h) => h.label.startsWith('Joue'))].map((h) => h.yMm);
    // 21,7° : le plateau rampant se trace et se visse au montage, seul le fond est percé d'avance.
    assert.deepEqual([...new Set(ys)], [7.5]);
    assert.equal(plan.topJointYsMm, null);
    assert.ok(computeHardwareBom(cfg, buildCutList(cfg), calculateProjectCost(cfg, buildCutList(cfg))).items.some((i) => i.id === 'slope_screws' && i.qty === 6));
    assert.ok(generateAllDrillingTemplatePages(cfg).some((p) => p.svg.includes('ne pas percer sa jonction')));
    const cups = plan.hingeCups.filter((h) => h.diameterMm === 35);
    assert.equal(cups.length, countModuleHardware(cfg.modules[0], cfg).hinges);
    assert.ok(cups.every((h) => h.yMm < 1200) && plan.hingePlateHoles.every((h) => h.yMm < 1200));
  }
  const drawers = piece(sloped('tiroirs_2', 600, 450), 'M1-TF');
  assert.ok(drawers && 2 * drawers.widthMm + 3 * 3 <= 450);
});

test('double porte sous un rampant : deux vantaux différents, autant de charnières au devis et au gabarit', () => {
  const cfg = sloped('double_porte');
  const [g, d] = ['M1-P2G', 'M1-P2D'].map((c) => piece(cfg, c));
  assert.ok(g && d && !piece(cfg, 'M1-P2'));
  assert.deepEqual([g.slopeLeftMm, g.slopeRightMm, d.slopeLeftMm, d.slopeRightMm], [2194, 1694, 1694, 1194]);
  assert.deepEqual([g.hingeSide, d.hingeSide], ['left', 'right']);
  const cups = computeModuleDrillingPlans(cfg)[0].hingeCups.filter((h) => h.diameterMm === 35).length;
  assert.equal(cups, countModuleHardware(cfg.modules[0], cfg).hinges);
});

test('coffre sous un rampant : débité ouvert, sans ferrure de couvercle, et signalé', () => {
  const cfg = sloped('coffre', 600, 450);
  assert.ok(piece(cfg, 'M1-H') && !piece(cfg, 'M1-C'));
  const hw = countModuleHardware(cfg.modules[0], cfg);
  assert.deepEqual([hw.gasStrutPairs, hw.hinges, hw.handles, hw.pushLatches], [0, 0, 0, 0]);
  assert.ok(validateConstraints(cfg).some((v) => v.message.includes('couvercle relevable')));
});

test('tiroirs impossibles à monter ou à sortir : signalés', () => {
  const cfg = createDefaultConfig();
  cfg.modules[0].exterior.frontType = 'tiroirs_2';
  assert.ok(validateConstraints(cfg).some((v) => v.severity === 'error' && v.message.includes('traverseraient')));
  cfg.modules[0].interior.verticalDividers = 0;
  assert.ok(!validateConstraints(cfg).some((v) => v.message.includes('traverseraient')));

  cfg.modules[1].exterior.frontType = 'coulissantes';
  cfg.modules[1].interior.innerDrawerTray = true;
  assert.ok(validateConstraints(cfg).some((v) => v.severity === 'error' && v.message.includes('tiroir intérieur')));
  cfg.modules[1].interior.verticalDividers = 2;
  assert.ok(!validateConstraints(cfg).some((v) => v.message.includes('tiroir intérieur')));
});

test('tourillon : perçages plus longs que la cheville, sans traverser une joue de 15 mm', () => {
  assert.ok(DOWEL_SPEC.edgeDepthMm + DOWEL_SPEC.faceDepthMm > DOWEL_SPEC.lengthMm);
  assert.ok(DOWEL_SPEC.faceDepthMm < 15);
  const plan = computeModuleDrillingPlans(createDefaultConfig())[1];
  assert.ok(plan.dowelHoles.every((h) => h.depthMm === DOWEL_SPEC.faceDepthMm));
});

/** Cercles d'un gabarit de rayon donné : [x depuis le chant avant, y de page]. */
function circles(svg: string, r: number, ox = 25): Array<[number, number]> {
  return [...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/g)]
    .filter((m) => Number(m[3]) === r)
    .map((m) => [Number(m[1]) - ox, Number(m[2])]);
}

test('livret 1:1 : jonctions et taquets à leur cote réelle, depuis le bas puis depuis le haut de la joue', () => {
  const cfg = createDefaultConfig();
  cfg.defaultHeightMm = 900;
  const plan = computeModuleDrillingPlans(cfg)[2];
  const [low, high] = generateAllDrillingTemplatePages(cfg).filter((p) => p.moduleId === plan.moduleId);
  // Feuille A : bas de la joue à y = 270 ; feuille B : haut de la joue à y = 46.
  assert.deepEqual(circles(low.svg, 4), [[32, 270 - 7.5]]);
  assert.deepEqual(circles(high.svg, 4), [[32, 46 + 9]]);
  const lowYs = circles(low.svg, 2.5).map(([x, y]) => [x, 270 - y]);
  assert.deepEqual(lowYs, plan.shelfYsMm.filter((y) => y <= 221).map((y) => [37, y]));
  const highYs = circles(high.svg, 2.5).map(([x, y]) => [x, 900 - (y - 46)]);
  assert.deepEqual(highYs, plan.shelfYsMm.filter((y) => y >= 900 - 221).map((y) => [37, y]));
  assert.ok(high.svg.includes('676 mm du bas'));
});

test('portes coulissantes : même recul des taquets au gabarit, au livret, au DXF et dans la table', () => {
  const cfg = createDefaultConfig();
  cfg.modules = [cfg.modules[1]];
  cfg.modules[0].exterior.frontType = 'coulissantes';
  cfg.defaultDepthMm = 600;
  cfg.modules[0].constraints.maxDepthMm = 700;
  const plan = computeModuleDrillingPlans(cfg)[0];
  assert.equal(plan.shelfRowsMm.front, 37 + 56);
  assert.ok(circles(generate1To1DrillingSvg(plan, 'system_32', 18), 2.5).every(([x]) => x === 93));
  assert.ok(circles(generateAllDrillingTemplatePages(cfg)[0].svg, 2.5).every(([x]) => x === 93));
  const cut = buildCutList(cfg);
  assert.deepEqual(cut.find((p) => p.code === 'M1-J')?.cheek?.shelfXsMm, [93, 600 - 37]);
  const board = computeInteractiveNesting(cfg, cut).find((b) => b.pieces.some((p) => p.code === 'M1-J'));
  const cheek = board?.pieces.find((p) => p.code === 'M1-J');
  assert.ok(board && cheek);
  const dxf = generateNestingDxf([{ ...board, pieces: [cheek] }], cfg).split('\n');
  const rows = dxf.flatMap((l, i) => (l === 'DRILL_SYS32_5MM' && dxf[i - 2] === 'CIRCLE' ? [[Number(dxf[i + 2]), Number(dxf[i + 4])]] : []));
  assert.equal(rows.length, plan.system32Holes.length);
  // La première joue est la gauche : retournée, son chant avant est de l'autre côté que sur la droite.
  const side = (uid: string) => {
    const b = computeInteractiveNesting(cfg, cut).find((x) => x.pieces.some((p) => p.uid === uid));
    const p = b?.pieces.find((x) => x.uid === uid);
    assert.ok(b && p);
    const out = generateNestingDxf([{ ...b, pieces: [p] }], cfg).split('\n');
    const ds = out.flatMap((l, i) => {
      if (l !== 'DRILL_SYS32_5MM' || out[i - 2] !== 'CIRCLE') return [];
      return [p.rotated ? Number(out[i + 2]) - p.xMm : Number(out[i + 4]) - (b.boardWidthMm - p.yMm - p.widthMm)];
    });
    return { rotated: p.rotated, depths: [...new Set(ds)].sort((x, y) => x - y) };
  };
  const [l, d] = [side('M1-J#1'), side('M1-J#2')];
  assert.deepEqual(d.depths, d.rotated ? [37, 507] : [93, 563]);
  assert.deepEqual(l.depths, l.rotated ? [93, 563] : [37, 507]);
});

test('tourillons d’alignement : le gabarit porte la position calculée, pas 32 / 96 / 128 mm', () => {
  const cfg = createDefaultConfig();
  cfg.assemblyMethod = 'excentriques';
  cfg.defaultDepthMm = 600;
  cfg.modules.forEach((m) => { m.constraints.maxDepthMm = 700; });
  const plan = computeModuleDrillingPlans(cfg)[2];
  assert.deepEqual(plan.jointLayout.dowelsMm, [300]);
  const svg = generate1To1DrillingSvg(plan, 'dowels_8', 18);
  assert.equal(circles(svg, 4).length, 1);
  assert.ok(svg.includes('X = 300 mm') && !svg.includes('>96 mm<'));
});

test('DXF : perçages des jonctions identiques à ceux du plan, pour les trois modes', () => {
  for (const [method, layer] of [['tourillons', 'DRILL_DOWEL_8MM'], ['excentriques', 'DRILL_CAM_BOLT_5MM'], ['vis_confirmat', 'DRILL_CONFIRMAT_7MM']] as const) {
    const cfg = { ...createDefaultConfig(), assemblyMethod: method };
    const dxf = generateNestingDxf(computeInteractiveNesting(cfg, buildCutList(cfg)), cfg).split('\n');
    const n = dxf.filter((l, i) => l === layer && dxf[i - 2] === 'CIRCLE').length;
    // Deux joues par module ; le coffre n'a pas de jonction haute.
    const expected = computeModuleDrillingPlans(cfg).reduce((acc, p) => {
      const l = p.jointLayout;
      const row = method === 'tourillons' ? l.dowelsMm : method === 'excentriques' ? l.camsMm : l.screwsMm;
      return acc + 2 * row.length * (p.hasTop ? 2 : 1);
    }, 0);
    assert.equal(n, expected, method);
  }
  assert.equal(jointFastenerLayout('excentriques', 440).camsMm.length, 2);
  assert.equal(CAM_SPEC.boltHoleDepthMm, 11);
});

test('contour décalé : rectangle et trapèze agrandis du rayon, quel que soit le sens', () => {
  const rect = [{ xMm: 0, yMm: 0 }, { xMm: 100, yMm: 0 }, { xMm: 100, yMm: 50 }, { xMm: 0, yMm: 50 }];
  const grown = [{ xMm: -2, yMm: -2 }, { xMm: 102, yMm: -2 }, { xMm: 102, yMm: 52 }, { xMm: -2, yMm: 52 }];
  assert.deepEqual(offsetContour(rect, 2), grown);
  const back = offsetContour([...rect].reverse(), 2);
  for (const pt of grown) assert.ok(back.some((b) => Math.hypot(b.xMm - pt.xMm, b.yMm - pt.yMm) < 1e-9));
});

test('modules muraux au-dessus : largeur au sol, hauteur totale, ni pied ni vis entre les deux rangées', () => {
  const cfg = createDefaultConfig();
  const wall = structuredClone(cfg.modules).map((m) => ({ ...m, id: `${m.id}-haut`, level: 'upper_wall' as const, elevationMm: 1500, heightMm: 400 }));
  const ground = mountedDimensionsMm(cfg);
  const bolts = countBaseHardware(cfg);
  cfg.modules = [...cfg.modules, ...wall];
  assert.equal(mountedDimensionsMm(cfg).widthMm, ground.widthMm);
  assert.equal(mountedDimensionsMm(cfg).heightMm, 1900);
  assert.deepEqual(countBaseHardware(cfg), { interModuleBolts: 2 * bolts.interModuleBolts, legsOrPads: bolts.legsOrPads });
});

test('rampant doux : la jonction du plateau est percée dans son axe réel, abaissé par le biais de la joue haute', () => {
  const cfg = sloped('niche', 1000, 940);
  const [plan] = computeModuleDrillingPlans(cfg);
  assert.ok(plan.topSlopeDeg > 0 && plan.topSlopeDeg <= 8 && plan.topJointYsMm);
  const a = (plan.topSlopeDeg * Math.PI) / 180;
  const t = cfg.visibleThicknessMm;
  // Joue haute : arête intérieure à h − t·tan a, puis demi-épaisseur du plateau mesurée à la verticale.
  assert.ok(Math.abs(plan.topJointYsMm.left - (1000 - t * Math.tan(a) - t / (2 * Math.cos(a)))) < 0.1);
  assert.ok(Math.abs(plan.topJointYsMm.right - (940 - t / (2 * Math.cos(a)))) < 0.1);
  assert.deepEqual(piece(cfg, 'M1-JG')?.cheek?.jointYsMm, [7.5, plan.topJointYsMm.left]);

  // Confirmat : le gabarit de la joue donne les mêmes cotes que les feuilles « Partie Haute » du livret.
  const conf = { ...cfg, assemblyMethod: 'vis_confirmat' as AssemblyMethod };
  const pages = generateAllDrillingTemplatePages(conf);
  const template = pages.find((p) => p.svg.includes('VIS CONFIRMAT 7x50'));
  const up = String(Math.round((1000 - plan.topJointYsMm.left) * 10) / 10).replace('.', ',');
  assert.ok(template?.svg.includes('BORD BAS') && template.svg.includes(`En haut : ${up} mm joue gauche`));
  assert.ok(pages.some((p) => p.svg.includes(`Jonction du plateau a ${up} mm du haut`)));

  // Excentriques : la tige manquerait le boîtier, le plateau est vissé au montage.
  const cams = { ...cfg, assemblyMethod: 'excentriques' as AssemblyMethod };
  assert.equal(computeModuleDrillingPlans(cams)[0].topJointYsMm, null);
  assert.deepEqual(piece(cams, 'M1-JG')?.cheek?.jointYsMm, [7.5]);
  const cut = buildCutList(cams);
  assert.equal(computeHardwareBom(cams, cut, calculateProjectCost(cams, cut)).items.find((i) => i.id === 'slope_screws')?.qty, 6);
});

test('taquets et embases de charnière : jamais deux trous qui se mordent', () => {
  for (const preset of STARTER_PROJECT_PRESETS) {
    for (const plan of computeModuleDrillingPlans(preset.config)) {
      if (plan.hingePlatePart !== 'JOUE') continue;
      for (const h of plan.hingePlateHoles) {
        assert.ok(plan.shelfYsMm.every((y) => Math.abs(y - h.yMm) >= 8), `${preset.id} ${plan.moduleName} Y=${h.yMm}`);
      }
    }
  }
});

test('coffre : le séparateur tient entre la façade et la traverse arrière', () => {
  const cfg = createDefaultConfig();
  const [J, FA, S, T] = ['M1-J', 'M1-FA', 'M1-S', 'M1-T'].map((c) => piece(cfg, c));
  assert.ok(J && FA && S && T);
  assert.ok(S.widthMm <= J.widthMm - FA.thicknessMm - T.thicknessMm);
});

test('G-code : aucun commentaire imbriqué, côté de la joue écrit', () => {
  for (const preset of STARTER_PROJECT_PRESETS) {
    const cut = buildCutList(preset.config);
    const nc = generateNestingGcode(computeInteractiveNesting(preset.config, cut), 3, preset.config);
    for (const line of nc.split('\n')) assert.doesNotMatch(line, /\([^)]*\(|\)[^(]+\)/, line);
    assert.match(nc, /\(Percage sur M\d+-J#1 gauche\)/);
  }
});

test('plateau rampant vissé au montage : jamais annoncé plus rapide qu’un caisson droit', () => {
  const carcass = (cfg: FurnitureConfig) => estimateAssembly(cfg, buildCutList(cfg)).stages.find((s) => s.id === 'carcass')?.minutes ?? 0;
  for (const assemblyMethod of ['tourillons', 'excentriques', 'vis_confirmat'] as AssemblyMethod[]) {
    for (const dividers of [0, 2]) {
      const steep = { ...sloped('niche', 1200, 800), assemblyMethod };
      steep.modules[0].interior.verticalDividers = dividers;
      const straight = structuredClone(steep);
      straight.modules[0].slopeEnabled = false;
      assert.ok(carcass(steep) >= carcass(straight), `${assemblyMethod} ${dividers}`);
    }
  }
});
