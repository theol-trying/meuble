import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMansardToConfig,
  buildCutList,
  calculateProjectCost,
  computeConsumablesBom,
  computeDeliveryPassageCheck,
  computeHardwareBom,
  computeStructuralChecks,
  createDefaultConfig,
  distributeTotalWidthMm,
  getEffectiveModuleDims,
  getMainLinearWidthMm,
  validateConstraints,
} from './engine.ts';
import {
  formatForBoutiqueDuBois,
  formatForGsbCounterHtml,
  formatForIlicut,
  formatForTosize,
} from './assistantExport.ts';
import {
  computeModuleDrillingPlans,
  generate1To1DrillingSvg,
  generateAllDrillingTemplatePages,
} from './drilling.ts';
import { HARDWARE_SUPPLIERS_CATALOG, SUPPLIERS_CATALOG } from './materials.ts';
import {
  computeInteractiveNesting,
  generateNestingDxf,
  generateNestingGcode,
  generateNestingSvg,
} from './nesting.ts';
import { createDefaultRoomContext, evaluateRoomCollisions } from './roomCollision.ts';
import {
  buildWorkshopLabels,
  encodeQrMatrix,
  generateWorkshopLabelsHtml,
} from './workshopLabels.ts';
import { buildCompleteProjectZip, createZipArchive } from './zipExport.ts';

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
  assert.equal(bom.dowels8x30Qty, 32); // coffre sans plateau : moitié moins de jonctions
  assert.equal(bom.gasStrutPairs, 1); // Mod 1 is coffre
  assert.equal(bom.hingeCount, 4); // 2 coffre lid + 2 mod-2 right door
  assert.equal(bom.ledKitsCount, 1); // Mod 3 ledStrip
  assert.ok(bom.tools.some((t) => t.includes('35 mm')));
});

test('interactive CNC nesting enforces grainLock, flags manual overlaps, and builds valid SVG + DXF', () => {
  const cfg = createDefaultConfig();
  const cutList = buildCutList(cfg);
  const supplier = SUPPLIERS_CATALOG.leroy_merlin;

  const lockedBoards = computeInteractiveNesting(cfg, cutList, supplier, {
    grainLockByZone: { visible: true, front: true, hidden: true },
    overrides: {},
  });
  assert.ok(lockedBoards.length >= 2);
  const firstPiece = lockedBoards[0].pieces[0];
  assert.equal(firstPiece.rotated, false);

  // Move two pieces onto exact same origin to verify collision detection
  const secondPiece = lockedBoards[0].pieces[1] ?? lockedBoards[1]?.pieces[0];
  assert.ok(secondPiece);
  const collisionBoards = computeInteractiveNesting(cfg, cutList, supplier, {
    grainLockByZone: { visible: true, front: true, hidden: true },
    overrides: {
      [firstPiece.uid]: { boardIndex: lockedBoards[0].boardIndex, xMm: 0, yMm: 0, rotated: true },
      [secondPiece.uid]: { boardIndex: lockedBoards[0].boardIndex, xMm: 0, yMm: 0, rotated: false },
    },
  });
  // Grain lock must override rotated: true back to false
  const movedFirst = collisionBoards[0].pieces.find((p) => p.uid === firstPiece.uid);
  assert.ok(movedFirst);
  assert.equal(movedFirst.rotated, false);
  assert.equal(movedFirst.hasCollision, true);

  const svg = generateNestingSvg(lockedBoards, cfg.sawKerfMm);
  assert.ok(svg.includes('<svg') && svg.includes(lockedBoards[0].materialName));

  const dxf = generateNestingDxf(lockedBoards);
  assert.ok(dxf.includes('SECTION') && dxf.includes('CUT_PIECES') && dxf.includes('EOF'));
});

test('drilling plans generate System 32, Euro Ø35 hinge cups, and 1:1 A4 physical SVG with 100mm bar', () => {
  const cfg = createDefaultConfig();
  const plans = computeModuleDrillingPlans(cfg);
  assert.equal(plans.length, 3);
  assert.ok(plans[1].hingeCups.some((h) => h.diameterMm === 35 && h.xMm === 22.5));
  assert.ok(plans[1].system32Holes.some((h) => h.xMm === 37 && h.diameterMm === 5));
  assert.ok(plans[1].dowelHoles.length >= 6);

  const svg = generate1To1DrillingSvg(plans[1], 'hinge_35', cfg.frontThicknessMm);
  assert.ok(svg.includes('width="210mm" height="297mm" viewBox="0 0 210 297"'));
  assert.ok(svg.includes('width="100"'));
});

test('room collision engine flags outlet overlap without cableAccess and tall window sill interference', () => {
  const cfg = createDefaultConfig();
  // Remove cableAccess from module 1 so left outlet (-650 mm, H 340 mm) collides
  cfg.modules[0].constraints.cableAccess = false;
  cfg.defaultHeightMm = 1100;
  const room = createDefaultRoomContext();
  room.enabled = true;
  room.windowEnabled = true;
  room.windowSillHeightMm = 900;

  const warnings = evaluateRoomCollisions(cfg, room);
  assert.ok(warnings.some((w) => w.id.startsWith('outlet-')));
  assert.ok(warnings.some((w) => w.id.startsWith('win-static-')));
});

test('L/U corner layout generates corner filler cutlist pieces and adjusts main linear width', () => {
  const cfg = createDefaultConfig();
  cfg.layoutShape = 'u_shape';
  cfg.cornerFillerMm = 60;
  cfg.modules[0].wing = 'left';
  cfg.modules[2].wing = 'right';

  assert.equal(getMainLinearWidthMm(cfg), cfg.modules[1].widthMm);
  const cuts = buildCutList(cfg);
  const rightFiller = cuts.find((c) => c.code === 'ANGLE-FIL-D');
  const leftFiller = cuts.find((c) => c.code === 'ANGLE-FIL-G');
  assert.ok(rightFiller);
  assert.ok(leftFiller);
  assert.equal(rightFiller.widthMm, 60);
  assert.equal(leftFiller.qty, 2);
});

test('calculateProjectCost syncs wood cost and board count directly from live CNC nesting boards', () => {
  const cfg = createDefaultConfig();
  const cutList = buildCutList(cfg);
  const sup = SUPPLIERS_CATALOG.leroy_merlin;
  const boards = computeInteractiveNesting(cfg, cutList, sup, {
    grainLockByZone: { visible: true, front: true, hidden: false },
    overrides: {},
  });
  const baseCost = calculateProjectCost(cfg, cutList, sup, undefined, boards);

  // Move one visible piece onto a new extra visible board to simulate manual/grain-lock split
  const extraBoard = {
    ...boards[0],
    boardIndex: boards.length + 1,
    pieces: [boards[0].pieces[0]],
  };
  const syncedCost = calculateProjectCost(cfg, cutList, sup, undefined, [...boards, extraBoard]);
  assert.equal(syncedCost.boardsCount, baseCost.boardsCount + 1);
  assert.ok(syncedCost.totalWoodEur > baseCost.totalWoodEur);
  assert.ok(syncedCost.totalProjectEur > baseCost.totalProjectEur);
});

test('computeConsumablesBom calculates 2-coat finish cans, glue bottles, edge rolls, and sandpaper', () => {
  const cfg = createDefaultConfig();
  cfg.edgeBanding = 'abs_match';
  const cutList = buildCutList(cfg);
  const cost = calculateProjectCost(cfg, cutList);
  const bom = computeConsumablesBom(cfg, cutList, cost);

  assert.equal(bom.finishCoats, 2);
  assert.ok(bom.finishCansQty >= 1);
  assert.ok(bom.edgeRolls10mQty >= 1);
  assert.ok(bom.glueBottles250mlQty >= 1);
  assert.ok(bom.sandpaperSheetsQty >= 4);
});

test('assistantExport formats valid outputs for Ilicut, Tosize, La Boutique du Bois, and GSB counter HTML', () => {
  const cfg = createDefaultConfig();
  const cutList = buildCutList(cfg);
  const cost = calculateProjectCost(cfg, cutList);

  const ilicut = formatForIlicut(cutList, cfg);
  assert.ok(ilicut.includes('Nom;Longueur (mm);Largeur (mm);Epaisseur (mm)'));
  assert.ok(ilicut.includes('M1-J'));

  const tosize = formatForTosize(cutList, cfg);
  assert.ok(tosize.includes('Désignation\tLongueur (mm)\tLargeur (mm)'));

  const boutique = formatForBoutiqueDuBois(cutList, cfg);
  assert.ok(boutique.includes('Code | Panneau | Essence / Support'));

  const html = formatForGsbCounterHtml(cfg, cutList, cost, 'Leroy Merlin');
  assert.ok(html.includes('BON DE DÉCOUPE ATELIER') && html.includes('LEROY MERLIN'));
});

test('generateAllDrillingTemplatePages outputs multi-page booklet with A/B splice marks on tall modules', () => {
  const cfg = createDefaultConfig();
  cfg.defaultHeightMm = 900;
  cfg.modules.forEach((m) => {
    m.heightMm = 900;
  });

  const pages = generateAllDrillingTemplatePages(cfg);
  assert.ok(pages.length >= cfg.modules.length * 2);
  assert.ok(pages.some((p) => p.spliceMark?.includes('Repère A')));
  assert.ok(pages.some((p) => p.spliceMark?.includes('Repère B')));
});

test('room collision engine detects radiator interference and light switch overlap', () => {
  const cfg = createDefaultConfig();
  cfg.defaultHeightMm = 1200;
  const room = createDefaultRoomContext();
  room.enabled = true;
  room.radiators = [
    { id: 'rad-test', label: 'Radiateur test', xMm: 0, widthMm: 800, heightMm: 650, depthMm: 120 },
  ];
  room.switches = [{ id: 'sw-test', label: 'Inter test', xMm: 200, yMm: 1050 }];

  const warnings = evaluateRoomCollisions(cfg, room);
  assert.ok(warnings.some((w) => w.id.startsWith('rad-')));
  assert.ok(warnings.some((w) => w.id.startsWith('switch-')));
});

test('applyMansardToConfig splits cheeks JG/JD, adds bevel angle to top, and marks trapezoid back in cutlist & SVG', () => {
  const cfg = applyMansardToConfig(createDefaultConfig(), true, 1800, 900);
  assert.equal(cfg.mansardEnabled, true);
  assert.ok(cfg.modules.every((m) => m.slopeEnabled === true));

  const cuts = buildCutList(cfg);
  const leftCheek = cuts.find((c) => c.code === 'M1-JG');
  const rightCheek = cuts.find((c) => c.code === 'M1-JD');
  const topPanel = cuts.find((c) => c.code === 'M1-H');
  const backPanel = cuts.find((c) => c.code === 'M1-D');

  assert.ok(leftCheek && rightCheek && topPanel && backPanel);
  assert.ok(leftCheek.lengthMm > rightCheek.lengthMm);
  assert.ok((topPanel.bevelAngleDeg ?? 0) > 0);
  assert.equal(backPanel.cutShape, 'trapezoid');

  const boards = computeInteractiveNesting(cfg, cuts);
  const svg = generateNestingSvg(boards, cfg.sawKerfMm);
  assert.ok(svg.includes('<polygon'));
});

test('multi-level upper_wall and column modules bypass syncDimensions, exclude upper_wall from linear width, and add wall rails/anti-tip BOM', () => {
  const cfg = createDefaultConfig();
  cfg.modules[0].level = 'column';
  cfg.modules[0].heightMm = 2100;
  cfg.modules[2].level = 'upper_wall';
  cfg.modules[2].heightMm = 420;
  cfg.modules[2].depthMm = 320;
  cfg.modules[2].elevationMm = 1480;

  assert.equal(getEffectiveModuleDims(cfg.modules[0], cfg).heightMm, 2100);
  assert.equal(getEffectiveModuleDims(cfg.modules[2], cfg).depthMm, 320);
  // upper_wall does not add to floor linear span
  assert.equal(getMainLinearWidthMm(cfg), cfg.modules[0].widthMm + cfg.modules[1].widthMm);

  const cutList = buildCutList(cfg);
  const cost = calculateProjectCost(cfg, cutList);
  const bom = computeHardwareBom(cfg, cutList, cost);
  assert.equal(bom.wallCleatRailsCount, 1);
  assert.ok((bom.antiTipBracketsCount ?? 0) >= 2);
});

test('specialized dressing and laundry options add wardrobe rod, trouser rack, and plumbing chase notes', () => {
  const cfg = createDefaultConfig();
  cfg.modules[1].interior.wardrobeRod = true;
  cfg.modules[1].interior.trouserRack = true;
  cfg.modules[1].interior.plumbingCutout = 'rear_right';

  const cutList = buildCutList(cfg);
  const backMod2 = cutList.find((c) => c.code === 'M2-D');
  assert.ok(backMod2 && backMod2.note.includes('plomberie'));

  const cost = calculateProjectCost(cfg, cutList);
  const bom = computeHardwareBom(cfg, cutList, cost);
  assert.equal(bom.wardrobeRodsCount, 1);
  assert.equal(bom.trouserRacksCount, 1);
});

test('generateNestingDxf emits its machining layers and generateNestingGcode builds valid GRBL .nc toolpaths', () => {
  const cfg = createDefaultConfig();
  const cutList = buildCutList(cfg);
  const boards = computeInteractiveNesting(cfg, cutList);

  const dxf = generateNestingDxf(boards);
  // Le fond est cloué par l'arrière : aucune rainure à usiner.
  assert.ok(!dxf.includes('DADO'));
  assert.ok(dxf.includes('POCKET_HINGE_35MM'));
  assert.ok(dxf.includes('DRILL_SYS32_5MM'));
  assert.ok(dxf.includes('DRILL_DOWEL_8MM'));

  const nc = generateNestingGcode(boards, cfg.sawKerfMm);
  assert.ok(nc.includes('G21') && nc.includes('G90') && nc.includes('M30'));
});

test('computeDeliveryPassageCheck reports 3 checkpoints and flags oversized panels', () => {
  const cfg = createDefaultConfig();
  cfg.modules[0].widthMm = 1950;
  cfg.modules[0].constraints.maxWidthMm = 2000;
  const cutList = buildCutList(cfg);
  const cost = calculateProjectCost(cfg, cutList);
  const report = computeDeliveryPassageCheck(cfg, cutList, cost);

  assert.equal(report.checkpoints.length, 3);
  const trunk = report.checkpoints.find((c) => c.id === 'car_trunk');
  assert.ok(trunk && trunk.status === 'critical');
});

test('workshop QR labels encode valid ISO-18004 matrix and printable HTML sheet', () => {
  const cfg = createDefaultConfig();
  const cutList = buildCutList(cfg);
  const boards = computeInteractiveNesting(cfg, cutList);
  const labels = buildWorkshopLabels(cfg, cutList, boards, 'https://example.com/');

  assert.ok(labels.length >= 15);
  assert.ok(labels[0].qrPayload.includes('step='));

  const mat = encodeQrMatrix(labels[0].qrPayload);
  assert.ok(mat.length >= 25 && mat.length === mat[0].length);
  // Top-left finder corner must be dark
  assert.equal(mat[0][0], true);
  assert.equal(mat[0][6], true);

  const html = generateWorkshopLabelsHtml(cfg, labels);
  assert.ok(html.includes('<svg') && html.includes(labels[0].uid));
});

test('buildCompleteProjectZip emits valid PKZIP archive containing notice, DXF, G-Code, labels, and GSB files', () => {
  const cfg = createDefaultConfig();
  const cutList = buildCutList(cfg);
  const boards = computeInteractiveNesting(cfg, cutList);
  const cost = calculateProjectCost(cfg, cutList, SUPPLIERS_CATALOG.leroy_merlin, undefined, boards);

  const single = createZipArchive([{ path: 'hello.txt', content: 'Atelier Modul3D' }]);
  assert.equal(single[0], 0x50);
  assert.equal(single[1], 0x4b);

  const zipBytes = buildCompleteProjectZip({
    config: cfg,
    cutList,
    cost,
    nestingBoards: boards,
    supplierName: 'Leroy Merlin',
    shareBaseUrl: 'https://example.com/',
  });
  assert.equal(zipBytes[0], 0x50);
  assert.equal(zipBytes[1], 0x4b);
  assert.ok(zipBytes.length > 20000);
  const decodedText = new TextDecoder().decode(zipBytes);
  assert.ok(decodedText.includes('01-Notice-Montage-Quincaillerie.html'));
  assert.ok(decodedText.includes('04-Calepinage-CNC-Calques.dxf'));
  assert.ok(decodedText.includes('05-Usinage-CNC-3Axes.nc'));
  assert.ok(decodedText.includes('06-Etiquettes-Atelier-QR.html'));
});




