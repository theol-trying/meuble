// Temps de montage et difficulté estimés à partir du débit, de la quincaillerie et du mode d'assemblage.
// Durées indicatives pour un amateur soigneux équipé d'une visseuse, découpe des panneaux non comprise
// (faite en magasin ou en ligne). Le séchage (colle, finition) est compté à part : il n'occupe pas l'atelier.
import { ASSEMBLY_METHOD_INFO, resolveAssemblyMethod } from './assembly.ts';
import {
  countBaseHardware,
  countModuleHardware,
  countModuleJoinery,
  getModuleSlopeHeights,
  getEffectiveModuleDims,
  isTopScrewedOnSite,
  slopedTopScrewCount,
} from './engine.ts';
import { escapeHtml } from './escape.ts';
import { MATERIALS_CATALOG } from './materials.ts';
import type { AssemblyMethod, CutPiece, FurnitureConfig } from './types.ts';

export interface AssemblyStage {
  id: string;
  label: string;
  minutes: number;
}

export interface AssemblyEstimate {
  method: AssemblyMethod;
  /** Temps de travail effectif (somme des étapes). */
  totalMinutes: number;
  /** Attente de séchage (colle, couches de finition), à part du temps de travail. */
  waitingMinutes: number;
  waitingDetails: AssemblyStage[];
  stages: AssemblyStage[];
  difficulty: number;
  difficultyLabel: string;
  reasons: string[];
}

/** Durées unitaires en minutes. */
export const ASSEMBLY_TIMES = {
  setup: 20, // déballage, tri, repérage des étiquettes
  perPiece: 1.5,
  edgePerMeter: { brut: 0, abs_match: 4, placage_bois: 6 }, // pose au fer, arasage, ponçage du chant
  dowel: 2.5, // marquage, deux perçages en vis-à-vis, encollage, insertion
  glueUpPerModule: 15, // serrage et contrôle des diagonales
  cam: 3, // boîtier Forstner, passage Ø8, tige vissée, serrage
  alignDowel: 1.5, // posé à sec
  confirmat: 1.5, // une passe au foret étagé + vissage
  dryFitPerModule: 5,
  slopedTopFit: 10, // plateau rampant présenté et tracé sur place
  slopedTopScrew: 4, // avant-trou incliné, fraisure, vis
  rearRailPerModule: 5,
  backPanel: { none: 0, hdf_3mm: 10, structural_15mm: 15 },
  shelf: 6, // 4 perçages Ø5, taquets, pose
  drawer: 50, // caisson (20) + coulisses (20) + façade alignée (10)
  hinge: 8, // cuvette Ø35, embase, montage
  doorAdjust: 10,
  slidingKit: 45, // rails haut et bas, vantaux, réglage des galets
  strutOrStayPair: 20,
  handleOrLatch: 5,
  ledKit: 30,
  wardrobeRod: 15,
  trouserRack: 20,
  leg: 3,
  interModuleBolt: 3,
  wallRail: 30,
  antiTipBracket: 10,
  plinthPiece: 15,
  sandPerM2: 10,
  coatPerM2: 6,
  glueSet: 60, // prise de la colle vinylique avant de desserrer
  coatDry: 240, // séchage d'une couche avant la suivante (ou avant usage)
} as const;

export const DIFFICULTY_LABELS = ['Très facile', 'Facile', 'Intermédiaire', 'Avancé', 'Expert'] as const;

/** Étape arrondie aux 5 minutes (5 minutes au minimum dès qu'il y a quelque chose à faire). */
function roundStage(minutes: number): number {
  return minutes <= 0 ? 0 : Math.max(5, Math.round(minutes / 5) * 5);
}

/** Durée lisible : « 45 min », « 3 h », « 3 h 05 ». */
export function formatMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest === 0 ? `${h} h` : `${h} h ${String(rest).padStart(2, '0')}`;
}

/** Surface et couches de finition : même règle que computeConsumablesBom (à passer si déjà calculées). */
export interface FinishInput {
  surfaceM2: number;
  coats: number;
}

function defaultFinish(config: FurnitureConfig, cutList: CutPiece[]): FinishInput {
  const vis = MATERIALS_CATALOG[config.visibleMaterialId];
  const front = MATERIALS_CATALOG[config.frontMaterialId];
  const needsWoodFinish =
    vis.category === 'bois_massif' ||
    vis.id === 'contreplaque_bouleau' ||
    front.category === 'bois_massif' ||
    front.id === 'laque_sauge' ||
    front.id === 'laque_anthracite';
  const surfaceM2 = cutList
    .filter((p) => p.zone === 'visible' || p.zone === 'front')
    .reduce((acc, p) => acc + ((p.lengthMm * p.widthMm) / 1_000_000) * p.qty * 1.6, 0);
  return { surfaceM2: Math.round(surfaceM2 * 10) / 10, coats: needsWoodFinish ? 2 : 0 };
}

export function estimateAssembly(config: FurnitureConfig, cutList: CutPiece[], finish?: FinishInput): AssemblyEstimate {
  const T = ASSEMBLY_TIMES;
  const method = resolveAssemblyMethod(config);
  const modulesCount = config.modules.length;
  const piecesCount = cutList.reduce((acc, p) => acc + p.qty, 0);
  const edgeMeters = cutList.reduce((acc, p) => acc + p.edgeBandingMeters, 0);

  let dowels = 0;
  let cams = 0;
  let screws = 0;
  let shelves = 0;
  let drawers = 0;
  let hinges = 0;
  let doors = 0;
  let slidingKits = 0;
  let strutOrStayPairs = 0;
  let handlesAndLatches = 0;
  let ledKits = 0;
  let wardrobeRods = 0;
  let trouserRacks = 0;
  let wallRails = 0;
  let antiTipBrackets = 0;
  let slopedModules = 0;
  let onSiteTopMinutes = 0;
  let tallModules = 0;
  for (const mod of config.modules) {
    const j = countModuleJoinery(mod, config);
    dowels += j.dowels;
    cams += j.cams;
    screws += j.screws;
    const hw = countModuleHardware(mod, config);
    drawers += hw.slidePairs;
    hinges += hw.hinges;
    doors += hw.doors;
    slidingKits += hw.slidingKits;
    strutOrStayPairs += hw.gasStrutPairs + hw.flapStayPairs;
    handlesAndLatches += hw.handles + hw.pushLatches;
    wallRails += hw.wallRails;
    antiTipBrackets += hw.antiTipBrackets;
    shelves += mod.interior.shelvesCount * (mod.interior.verticalDividers + 1);
    if (mod.interior.ledStrip) ledKits += 1;
    if (mod.interior.wardrobeRod) wardrobeRods += 1;
    if (mod.interior.trouserRack) trouserRacks += 1;
    if (isTopScrewedOnSite(mod, config)) onSiteTopMinutes += T.slopedTopFit + T.slopedTopScrew * slopedTopScrewCount(mod);
    const dims = getEffectiveModuleDims(mod, config);
    if (getModuleSlopeHeights(mod, config, dims.heightMm).isSloped) slopedModules += 1;
    if (dims.heightMm >= 1800 || mod.level === 'upper_wall') tallModules += 1;
  }
  const { legsOrPads: legs, interModuleBolts } = countBaseHardware(config);
  const plinthPieces = cutList.filter((p) => p.code.startsWith('BASE-PL')).reduce((acc, p) => acc + p.qty, 0);
  const fin = finish ?? defaultFinish(config, cutList);

  const carcassMinutes =
    method === 'excentriques'
      ? cams * T.cam + dowels * T.alignDowel + modulesCount * T.dryFitPerModule
      : method === 'vis_confirmat'
        ? screws * T.confirmat + modulesCount * T.dryFitPerModule
        : dowels * T.dowel + modulesCount * T.glueUpPerModule;

  const raw: Array<[string, string, number]> = [
    ['prep', 'Préparation & tri des pièces', T.setup + piecesCount * T.perPiece],
    ['edges', `Pose des chants (${Math.round(edgeMeters * 10) / 10} m)`, edgeMeters * T.edgePerMeter[config.edgeBanding]],
    [
      'carcass',
      `Perçages & montage des caissons (${ASSEMBLY_METHOD_INFO[method].shortLabel.toLowerCase()})`,
      carcassMinutes + onSiteTopMinutes,
    ],
    ['back', 'Traverses & fonds arrière', modulesCount * (T.rearRailPerModule + T.backPanel[config.backPanelType])],
    ['shelves', `Tablettes & taquets (${shelves})`, shelves * T.shelf],
    ['drawers', `Tiroirs : caissons & coulisses (${drawers})`, drawers * T.drawer],
    [
      'doors',
      'Portes, abattants & réglages',
      hinges * T.hinge + doors * T.doorAdjust + strutOrStayPairs * T.strutOrStayPair + slidingKits * T.slidingKit,
    ],
    ['handles', 'Poignées & push-open', handlesAndLatches * T.handleOrLatch],
    ['led', 'Éclairage LED', ledKits * T.ledKit],
    ['wardrobe', 'Penderie & accessoires', wardrobeRods * T.wardrobeRod + trouserRacks * T.trouserRack],
    [
      'base',
      'Piétement, liaison des modules & fixation',
      legs * T.leg +
        interModuleBolts * T.interModuleBolt +
        plinthPieces * T.plinthPiece +
        wallRails * T.wallRail +
        antiTipBrackets * T.antiTipBracket,
    ],
    [
      'finish',
      `Finition : ponçage + ${fin.coats} couche${fin.coats > 1 ? 's' : ''}`,
      fin.coats > 0 ? fin.surfaceM2 * (T.sandPerM2 + fin.coats * T.coatPerM2) : 0,
    ],
  ];
  const stages: AssemblyStage[] = raw
    .map(([id, label, minutes]) => ({ id, label, minutes: roundStage(minutes) }))
    .filter((s) => s.minutes > 0);
  const totalMinutes = stages.reduce((acc, s) => acc + s.minutes, 0);

  const waitingDetails: AssemblyStage[] = [];
  if (method === 'tourillons') {
    waitingDetails.push({ id: 'glue', label: 'Prise de la colle (serre-joints en place)', minutes: T.glueSet });
  }
  if (fin.coats > 0) {
    waitingDetails.push({
      id: 'finish_dry',
      label: `Séchage de la finition (${fin.coats} × ${formatMinutes(T.coatDry)})`,
      minutes: fin.coats * T.coatDry,
    });
  }
  const waitingMinutes = waitingDetails.reduce((acc, s) => acc + s.minutes, 0);

  // Difficulté : 1 point de base, puis ce qui demande de la précision ou des réglages.
  let score = 1;
  const reasons: string[] = [];
  if (method === 'tourillons') {
    score += 0.75;
    reasons.push('Tourillons : perçages en vis-à-vis à aligner au demi-millimètre, collage sous serre-joints.');
  } else if (method === 'excentriques') {
    score += 0.5;
    reasons.push('Excentriques : trois perçages par point, profondeur des boîtiers à respecter.');
  } else {
    score += 0.25;
    reasons.push('Vis confirmat : une seule passe au foret étagé, pièces tenues d’équerre.');
  }
  if (drawers > 0) {
    score += drawers >= 6 ? 1.5 : 1;
    reasons.push(`${drawers} tiroir${drawers > 1 ? 's' : ''} : caissons d’équerre et coulisses à régler de niveau.`);
  }
  if (hinges > 0) {
    score += 0.5;
    reasons.push(`${hinges} charnière${hinges > 1 ? 's' : ''} à régler (hauteur, profondeur, latéral).`);
  }
  if (strutOrStayPairs > 0) {
    score += 0.25;
    reasons.push('Vérins ou compas d’abattant : tension et ouverture à régler.');
  }
  if (edgeMeters > 0) {
    score += 0.5;
    reasons.push(`${Math.round(edgeMeters)} m de chants à plaquer au fer et à araser.`);
  }
  if (slopedModules > 0) {
    score += 1;
    reasons.push('Coupes biaises sous-pente à ajuster sur place.');
  }
  if ((config.layoutShape ?? 'linear') !== 'linear') {
    score += 0.5;
    reasons.push('Meuble d’angle : retours à aligner et à relier.');
  }
  if (tallModules > 0 || wallRails > 0) {
    score += 0.5;
    reasons.push('Caissons hauts ou suspendus : fixation murale, montage à deux.');
  }
  if (modulesCount >= 5) {
    score += 0.5;
    reasons.push(`${modulesCount} caissons à aligner et à relier entre eux.`);
  }
  if (ledKits > 0) {
    score += 0.25;
    reasons.push('Câblage de l’éclairage LED basse tension.');
  }
  if (fin.coats > 0) {
    score += 0.25;
    reasons.push(`Finition en ${fin.coats} couches avec égrenage entre les couches.`);
  }
  const difficulty = Math.min(5, Math.max(1, Math.round(score)));

  return {
    method,
    totalMinutes,
    waitingMinutes,
    waitingDetails,
    stages,
    difficulty,
    difficultyLabel: DIFFICULTY_LABELS[difficulty - 1],
    reasons,
  };
}

/** Bloc HTML autonome pour la notice du dossier ZIP (textes échappés). */
export function assemblyEstimateHtml(estimate: AssemblyEstimate): string {
  const rows = estimate.stages
    .map(
      (s) =>
        `<tr><td style="padding:4px 6px;border-bottom:1px solid #e4e4e7;">${escapeHtml(s.label)}</td><td style="padding:4px 6px;border-bottom:1px solid #e4e4e7;text-align:right;font-family:monospace;">${escapeHtml(formatMinutes(s.minutes))}</td></tr>`,
    )
    .join('');
  const waiting = estimate.waitingDetails
    .map((w) => `${escapeHtml(w.label)} : ${escapeHtml(formatMinutes(w.minutes))}`)
    .join(' · ');
  const reasons = estimate.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('');
  return `<h2>Temps de montage &amp; difficulté</h2>
  <p style="font-size:13px;"><strong>≈ ${escapeHtml(formatMinutes(estimate.totalMinutes))} de travail</strong>${estimate.waitingMinutes > 0 ? ` + ${escapeHtml(formatMinutes(estimate.waitingMinutes))} de séchage (à part)` : ''} · Difficulté <strong>${estimate.difficulty}/5 (${escapeHtml(estimate.difficultyLabel)})</strong> · Assemblage : ${escapeHtml(ASSEMBLY_METHOD_INFO[estimate.method].label)}</p>
  <table style="width:100%;max-width:520px;border-collapse:collapse;font-size:12px;">
    <thead><tr style="background:#f4f4f5;"><th style="text-align:left;padding:6px;">Étape</th><th style="text-align:right;padding:6px;">Durée</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  ${waiting ? `<p style="font-size:12px;color:#52525b;">Séchage : ${waiting}</p>` : ''}
  <ul style="font-size:12px;">${reasons}</ul>
  <p style="font-size:11px;color:#71717a;">Estimation pour un amateur soigneux équipé d’une visseuse, découpe des panneaux non comprise.</p>`;
}
