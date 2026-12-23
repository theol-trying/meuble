import {
  ASSEMBLY_METHOD_INFO,
  CAM_SPEC,
  CONFIRMAT_SPEC,
  DOWEL_SPEC,
  camHousingDepthMm,
  cheekMachining,
  confirmatPilotDepthMm,
  jointFastenerLayout,
  resolveAssemblyMethod,
  type JointLayout,
} from './assembly.ts';
import {
  getEffectiveModuleDims,
  isLidChest,
  moduleCarcassDepthMm,
  moduleCheekHeightsMm,
  moduleDoorHingeEdgesMm,
  moduleHingePlateYsMm,
  moduleSlidingTrackMm,
  moduleTopSlopeDeg,
} from './engine.ts';
import { HINGE_CUP_AXIS_MM, hingeOffsetsMm } from './hinges.ts';
import type { AssemblyMethod, FurnitureConfig } from './types.ts';
import { escapeHtml } from './escape.ts';

export interface DrillingHole {
  xMm: number;
  yMm: number;
  diameterMm: number;
  depthMm: number;
  label: string;
}

export interface ModuleDrillingPlan {
  moduleId: string;
  moduleName: string;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  /** System 32 shelf & slide grid holes on side cheek (origin: front-bottom corner of side panel) */
  system32Holes: DrillingHole[];
  /** Tourillons Ø8×30 le long des jonctions haute et basse (tourillons d'alignement avec les excentriques). */
  dowelHoles: DrillingHole[];
  /** Mode d'assemblage des caissons (tourillons par défaut). */
  assemblyMethod: AssemblyMethod;
  /** Profondeur des joues = longueur d'une jonction joue / plateau. */
  carcassDepthMm: number;
  /** Positions des ferrures le long d'une jonction (mm depuis le chant avant). */
  jointLayout: JointLayout;
  /** Excentriques ou vis confirmat : perçages des joues, plateaux, fonds et chants (vide en tourillons). */
  joineryHoles: DrillingHole[];
  cheekThicknessMm: number;
  topThicknessMm: number;
  bottomThicknessMm: number;
  /** Ø35 mm Euro hinge cups on door inner face (origin: hinge edge x=0, bottom y=0) */
  hingeCups: DrillingHole[];
  /** Embases des charnières : sur la joue pour les portes, sur le fond (abattant) ou la traverse arrière (coffre). */
  hingePlateHoles: DrillingHole[];
  /** Pièce qui reçoit les embases, pour les légendes. */
  hingePlatePart: 'JOUE' | 'FOND' | 'TRAVERSE ARRIERE';
  /** Hauteur des joues : arasée sous le couvercle d'un coffre, différente à gauche et à droite sous un rampant. */
  cheekHeightsMm: { left: number; right: number };
  /** Faux pour un coffre à couvercle : pas de plateau, donc aucun perçage en haut des joues. */
  hasTop: boolean;
  /** Axe de la jonction du plateau sur chaque joue, depuis le bas ; null s'il n'y a rien à percer en haut. */
  topJointYsMm: { left: number; right: number } | null;
  /** Pente du plateau, en degrés (0 hors sous-pente). */
  topSlopeDeg: number;
  /** Rangées de taquets depuis le chant avant (la rangée avant recule derrière un double rail). */
  shelfRowsMm: { front: number; rear: number };
  /** Hauteurs des taquets depuis le bas de la joue. */
  shelfYsMm: number[];
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function computeModuleDrillingPlans(config: FurnitureConfig): ModuleDrillingPlan[] {
  const tVis = config.visibleThicknessMm;
  const tHid = config.hiddenThicknessMm;
  const gap = config.gapMm;
  const method = resolveAssemblyMethod(config);

  return config.modules.map((mod) => {
    const dims = getEffectiveModuleDims(mod, config);
    const carcassD = moduleCarcassDepthMm(mod, config, dims.depthMm);
    const hasTop = !isLidChest(mod, config);
    const cheeks = moduleCheekHeightsMm(mod, config);
    const cheek = (cheekMm: number) =>
      cheekMachining({
        cheekMm,
        lowestCheekMm: Math.min(cheeks.leftMm, cheeks.rightMm),
        depthMm: carcassD,
        bottomMm: tHid,
        topMm: hasTop ? tVis : 0,
        trackMm: moduleSlidingTrackMm(mod, config),
        bevelAngleDeg: moduleTopSlopeDeg(mod, config),
        method,
        avoidYsMm: moduleHingePlateYsMm(mod, config),
      });
    const left = cheek(cheeks.leftMm);
    const right = cheek(cheeks.rightMm);
    const [frontRowX, rearRowX] = left.shelfXsMm;

    const system32Holes: DrillingHole[] = [];
    for (const y of left.shelfYsMm) {
      system32Holes.push(
        { xMm: frontRowX, yMm: y, diameterMm: 5, depthMm: 12, label: `Sys32 Avant Y=${y}` },
        { xMm: rearRowX, yMm: y, diameterMm: 5, depthMm: 12, label: `Sys32 Arrière Y=${y}` },
      );
    }

    // Jonctions de la joue : le fond (épaisseur tHid) en bas, le plateau (épaisseur tVis) en haut s'il existe.
    // Sous un rampant, les deux joues n'ont pas la même hauteur : une cote haute par joue.
    const jointLayout = jointFastenerLayout(method, carcassD);
    const yBottom = left.jointYsMm[0];
    // Rien en haut d'un coffre, ni sous un plateau trop incliné (vissé au montage).
    const topJointYsMm = left.jointYsMm.length > 1 ? { left: left.jointYsMm[1], right: right.jointYsMm[1] } : null;
    const topRows: Array<{ yMm: number; name: string }> = !topJointYsMm
      ? []
      : cheeks.leftMm === cheeks.rightMm
        ? [{ yMm: topJointYsMm.left, name: 'haut' }]
        : [
            { yMm: topJointYsMm.left, name: 'haut (joue gauche)' },
            { yMm: topJointYsMm.right, name: 'haut (joue droite)' },
          ];
    const cheekRows = [{ yMm: yBottom, name: 'bas' }, ...topRows];
    const dowelHoles: DrillingHole[] = [];
    const dowelName = method === 'excentriques' ? 'Tourillon d’alignement' : 'Tourillon';
    for (const dx of jointLayout.dowelsMm) {
      for (const row of cheekRows) {
        dowelHoles.push({
          xMm: dx,
          yMm: row.yMm,
          diameterMm: DOWEL_SPEC.diameterMm,
          depthMm: DOWEL_SPEC.faceDepthMm,
          label: `${dowelName} ${row.name} X=${dx}`,
        });
      }
    }

    const joineryHoles: DrillingHole[] = [];
    /** Pièces posées entre les joues et percées : le fond, et le plateau s'il a une jonction. */
    const spans = [
      { name: 'Fond', edge: 'Chant du fond', t: tHid },
      ...(topJointYsMm ? [{ name: 'Plateau', edge: 'Chant du plateau', t: tVis }] : []),
    ];
    if (method === 'excentriques') {
      // Joue : tiges (Y le long de la joue) ; plateau et fond : boîtiers à B du chant (Y = B) et passages dans le chant.
      for (const x of jointLayout.camsMm) {
        for (const row of cheekRows) {
          joineryHoles.push({ xMm: x, yMm: row.yMm, diameterMm: CAM_SPEC.boltHoleDiameterMm, depthMm: CAM_SPEC.boltHoleDepthMm, label: `Joue : tige ${row.name} X=${x}` });
        }
        for (const s of spans) {
          joineryHoles.push(
            { xMm: x, yMm: CAM_SPEC.distanceBMm, diameterMm: CAM_SPEC.housingDiameterMm, depthMm: camHousingDepthMm(s.t), label: `${s.name} : boîtier X=${x}` },
            { xMm: x, yMm: round1(s.t / 2), diameterMm: CAM_SPEC.edgeBoreDiameterMm, depthMm: CAM_SPEC.edgeBoreDepthMm, label: `${s.edge} : passage X=${x}` },
          );
        }
      }
    } else if (method === 'vis_confirmat') {
      // Joue traversée (Ø7 + fraisure Ø10), puis avant-trou Ø5 à mi-épaisseur dans le chant de la pièce assemblée.
      for (const x of jointLayout.screwsMm) {
        for (const row of cheekRows) {
          joineryHoles.push({ xMm: x, yMm: row.yMm, diameterMm: CONFIRMAT_SPEC.shankHoleDiameterMm, depthMm: tVis, label: `Joue : confirmat ${row.name} X=${x}` });
        }
        for (const s of spans) {
          joineryHoles.push({ xMm: x, yMm: round1(s.t / 2), diameterMm: CONFIRMAT_SPEC.pilotDiameterMm, depthMm: confirmatPilotDepthMm(tVis), label: `${s.edge} : avant-trou X=${x}` });
        }
      }
    }

    const hingeCups: DrillingHole[] = [];
    const hingePlateHoles: DrillingHole[] = [];
    const ft = mod.exterior.frontType;
    const isLid = ft === 'coffre' && !hasTop;
    const isFlap = ft === 'abattant';
    const pushCup = (offset: number, where: string) => {
      // K = 5 mm + 17,5 mm de rayon : axe à 22,5 mm du chant, vis à 9,5 mm de l'axe et ±24 mm.
      hingeCups.push(
        { xMm: HINGE_CUP_AXIS_MM, yMm: offset, diameterMm: 35, depthMm: 12.5, label: `Cuvette Ø35 (K=5)${where} @ ${offset} mm` },
        { xMm: HINGE_CUP_AXIS_MM + 9.5, yMm: offset - 24, diameterMm: 4, depthMm: 10, label: 'Vis boîtier -24' },
        { xMm: HINGE_CUP_AXIS_MM + 9.5, yMm: offset + 24, diameterMm: 4, depthMm: 10, label: 'Vis boîtier +24' },
      );
    };
    if (isLid || isFlap) {
      // Charnières le long de la largeur : embases sur la traverse arrière (couvercle) ou sur le fond (abattant).
      const edgeMm = isLid ? dims.widthMm : Math.max(120, dims.widthMm - 2 * gap);
      const part = isLid ? 'Traverse arrière' : 'Fond';
      for (const o of hingeOffsetsMm(edgeMm, 2)) {
        pushCup(o, '');
        // Du chant de la façade au bord de la pièce posée entre les joues.
        const x = o + (isLid ? 0 : gap) - tVis;
        for (const dx of [-16, 16]) {
          hingePlateHoles.push({ xMm: x + dx, yMm: 37, diameterMm: 5, depthMm: 12, label: `${part} : embase X=${x + dx}` });
        }
      }
    } else {
      const edges = moduleDoorHingeEdgesMm(mod, config);
      // Deux vantaux identiques : un seul relevé. Sous un rampant, un relevé par vantail.
      const doors = edges.length === 2 && edges[0] === edges[1] ? [edges[0]] : edges;
      doors.forEach((edgeMm, i) => {
        const where = doors.length === 2 ? (i === 0 ? ' vantail gauche' : ' vantail droit') : '';
        for (const o of hingeOffsetsMm(edgeMm)) {
          pushCup(o, where);
          // Sur la joue, le bas de la porte est au jeu près : embase décalée d'autant.
          for (const dy of [-16, 16]) {
            hingePlateHoles.push({ xMm: 37, yMm: o + gap + dy, diameterMm: 5, depthMm: 12, label: `Joue : embase${where} Y=${o + gap + dy}` });
          }
        }
      });
    }

    return {
      moduleId: mod.id,
      moduleName: mod.name,
      widthMm: dims.widthMm,
      heightMm: dims.heightMm,
      depthMm: dims.depthMm,
      system32Holes,
      dowelHoles,
      assemblyMethod: method,
      carcassDepthMm: carcassD,
      jointLayout,
      joineryHoles,
      cheekThicknessMm: tVis,
      topThicknessMm: tVis,
      bottomThicknessMm: tHid,
      hingeCups,
      hingePlateHoles,
      hingePlatePart: isLid ? 'TRAVERSE ARRIERE' : isFlap ? 'FOND' : 'JOUE',
      cheekHeightsMm: { left: cheeks.leftMm, right: cheeks.rightMm },
      hasTop,
      topJointYsMm,
      topSlopeDeg: moduleTopSlopeDeg(mod, config),
      shelfRowsMm: { front: frontRowX, rear: rearRowX },
      shelfYsMm: left.shelfYsMm,
    };
  });
}

export type DrillingTemplateKind = 'hinge_35' | 'system_32' | 'dowels_8' | 'cam_15' | 'confirmat_7';

/** Gabarit d'assemblage 1:1 correspondant au mode choisi. */
export function joineryTemplateKind(method: AssemblyMethod): DrillingTemplateKind {
  return method === 'excentriques' ? 'cam_15' : method === 'vis_confirmat' ? 'confirmat_7' : 'dowels_8';
}

/** Positions qui tiennent sur l'échantillon imprimé de 150 mm (les autres sont listées en clair). */
function sampleMarks(positionsMm: number[], maxMm = 140): number[] {
  return positionsMm.filter((x) => x <= maxMm);
}

const frNum = (n: number) => String(n).replace('.', ',');

const shelfRowsNote = (plan: ModuleDrillingPlan) =>
  plan.shelfYsMm.length === 0
    ? 'Joue trop basse pour une rangée de taquets.'
    : `Rangée avant X=${plan.shelfRowsMm.front} mm, arrière X=${plan.shelfRowsMm.rear} mm, tous les 32 mm de Y=${plan.shelfYsMm[0]} à Y=${plan.shelfYsMm[plan.shelfYsMm.length - 1]} mm${plan.shelfYsMm.some((y, i) => i > 0 && y - plan.shelfYsMm[i - 1] > 32) ? ', sauf au droit des embases' : ''}`;

/** Ce qu'il faut faire en haut de la joue quand aucune jonction n'y est percée ; null sinon. */
export function topJointNote(plan: Pick<ModuleDrillingPlan, 'hasTop' | 'topJointYsMm' | 'topSlopeDeg'>): string | null {
  if (plan.topJointYsMm) return null;
  return plan.hasTop
    ? `Plateau rampant (${frNum(plan.topSlopeDeg)}°) : ne pas percer sa jonction, le tracer et le visser au montage`
    : 'Coffre sans plateau : aucun perçage de jonction en haut';
}

/**
 * Bande de joue à l'échelle 1:1, chant avant à gauche et haut du meuble en haut : elle couvre les hauteurs
 * `baseMm` à `baseMm + heightMm`. Tous les perçages viennent du plan, à leur cote réelle.
 */
/**
 * Axe des jonctions sur les gabarits de joue (excentriques, confirmat). Le même gabarit sert au bord haut et au bord
 * bas quand les deux joues se percent à la même cote en haut ; sinon il est dessiné pour le bord bas.
 */
function cheekEdgeAxis(plan: ModuleDrillingPlan): { axisMm: number; bothEdges: boolean; edgeName: string; topLine: string | null } {
  const top = plan.topJointYsMm && {
    left: round1(plan.cheekHeightsMm.left - plan.topJointYsMm.left),
    right: round1(plan.cheekHeightsMm.right - plan.topJointYsMm.right),
  };
  if (top && top.left === top.right) return { axisMm: top.left, bothEdges: true, edgeName: 'BORD HAUT OU BAS', topLine: null };
  return {
    axisMm: plan.bottomThicknessMm / 2,
    bothEdges: false,
    edgeName: 'BORD BAS',
    topLine: top && `En haut : ${frNum(top.left)} mm joue gauche, ${frNum(top.right)} mm joue droite (feuilles Partie Haute)`,
  };
}

function cheekStrip(
  plan: ModuleDrillingPlan,
  o: { ox: number; oy: number; widthMm: number; heightMm: number; baseMm: number; joints: boolean; topJointMm?: number },
): string[] {
  const out: string[] = [];
  const yOf = (y: number) => o.oy + o.heightMm - (y - o.baseMm);
  const visible = (y: number, r: number) => y - r >= o.baseMm && y + r <= o.baseMm + o.heightMm;
  const front = plan.shelfRowsMm.front;
  out.push(`<rect x="${o.ox}" y="${o.oy}" width="${o.widthMm}" height="${o.heightMm}" fill="#fafafa" stroke="#18181b" stroke-width="0.6" />`);
  out.push(`<line x1="${o.ox + front}" y1="${o.oy}" x2="${o.ox + front}" y2="${o.oy + o.heightMm}" stroke="#1d4ed8" stroke-width="0.3" stroke-dasharray="2 2" />`);
  for (const y of plan.shelfYsMm.filter((v) => visible(v, 2.5))) {
    const hx = o.ox + front;
    const hy = yOf(y);
    out.push(`<circle cx="${hx}" cy="${hy}" r="2.5" fill="#fef3c7" stroke="#18181b" stroke-width="0.45" />`);
    out.push(`<line x1="${hx - 4.5}" y1="${hy}" x2="${hx + 4.5}" y2="${hy}" stroke="#dc2626" stroke-width="0.25" />`);
    out.push(`<line x1="${hx}" y1="${hy - 4.5}" x2="${hx}" y2="${hy + 4.5}" stroke="#dc2626" stroke-width="0.25" />`);
    out.push(`<text x="${hx + 7}" y="${hy + 1}" font-family="monospace" font-size="2.9" fill="#18181b">Ø5 · Y=${y} mm (X=${front})</text>`);
  }
  if (!o.joints) return out;

  const rows = [plan.bottomThicknessMm / 2, ...(o.topJointMm === undefined ? [] : [o.topJointMm])];
  const isCam = plan.assemblyMethod === 'excentriques';
  for (const y of rows.filter((v) => visible(v, 5))) {
    const hy = yOf(y);
    out.push(`<line x1="${o.ox}" y1="${hy}" x2="${o.ox + o.widthMm}" y2="${hy}" stroke="#dc2626" stroke-width="0.2" stroke-dasharray="2 1.5" />`);
    for (const dx of sampleMarks(plan.jointLayout.dowelsMm, o.widthMm - 5)) {
      out.push(`<circle cx="${o.ox + dx}" cy="${hy}" r="4" fill="#ffffff" stroke="#18181b" stroke-width="0.5" />`);
      out.push(`<circle cx="${o.ox + dx}" cy="${hy}" r="0.7" fill="#dc2626" />`);
    }
    for (const dx of sampleMarks(isCam ? plan.jointLayout.camsMm : plan.jointLayout.screwsMm, o.widthMm - 5)) {
      if (!isCam) {
        out.push(`<circle cx="${o.ox + dx}" cy="${hy}" r="5" fill="none" stroke="#1d4ed8" stroke-width="0.35" stroke-dasharray="1.2 0.8" />`);
      }
      out.push(`<circle cx="${o.ox + dx}" cy="${hy}" r="${isCam ? 2.5 : 3.5}" fill="#dbeafe" stroke="#1d4ed8" stroke-width="0.45" />`);
      out.push(`<circle cx="${o.ox + dx}" cy="${hy}" r="0.6" fill="#dc2626" />`);
    }
  }
  return out;
}

/**
 * Generates a true 1:1 physical-scale A4 printable SVG (210mm x 297mm, 1 SVG unit = 1 mm)
 * with a 100 mm calibration rule and exact hole centers.
 */
export function generate1To1DrillingSvg(
  plan: ModuleDrillingPlan,
  kind: DrillingTemplateKind,
  thicknessMm: number,
): string {
  const items: string[] = [];

  // A4 frame 210 x 297 mm
  items.push(`<rect x="5" y="5" width="200" height="287" fill="#ffffff" stroke="#18181b" stroke-width="0.4" />`);
  items.push(
    `<text x="12" y="16" font-family="sans-serif" font-size="4.8" font-weight="bold" fill="#18181b">GABARIT PERCAGE 1:1 — ${escapeHtml(plan.moduleName.toUpperCase())}</text>`,
  );
  items.push(
    `<text x="12" y="22" font-family="monospace" font-size="3.2" fill="#52525b">Imprimer a ECHELLE 100% (Taille reelle / Sans ajustement) · Epaisseur ${thicknessMm} mm</text>`,
  );

  // 100 mm calibration bar (exact 100 SVG units = 100 mm)
  items.push(`<rect x="12" y="27" width="100" height="6" fill="none" stroke="#dc2626" stroke-width="0.45" />`);
  for (let t = 0; t <= 100; t += 10) {
    const h = t % 50 === 0 ? 6 : 3.5;
    items.push(`<line x1="${12 + t}" y1="27" x2="${12 + t}" y2="${27 + h}" stroke="#dc2626" stroke-width="0.35" />`);
  }
  items.push(
    `<text x="115" y="31.5" font-family="monospace" font-size="3" font-weight="bold" fill="#dc2626">REGLE TEST 100 mm EXACTS</text>`,
  );

  // Reference corner origin at (25, 55) in mm
  const ox = 25;
  const oy = 55;

  if (kind === 'hinge_35') {
    // Chant ferré de la porte en X = 0, bout de la porte en Y = 0 ; première cuvette à sa cote réelle.
    const firstCup = plan.hingeCups.find((h) => h.diameterMm === 35)?.yMm ?? 100;
    items.push(
      `<text x="${ox}" y="${oy - 5}" font-family="sans-serif" font-size="4" font-weight="bold" fill="#18181b">CUVETTE CHARNIERE Ø35 mm (Entraxe K = 5 mm -> centre a 22,5 mm du chant)</text>`,
    );
    items.push(`<rect x="${ox}" y="${oy}" width="140" height="140" fill="#fafafa" stroke="#18181b" stroke-width="0.6" stroke-dasharray="3 2" />`);
    items.push(`<line x1="${ox}" y1="${oy}" x2="${ox}" y2="${oy + 140}" stroke="#18181b" stroke-width="0.9" />`);
    items.push(`<line x1="${ox}" y1="${oy}" x2="${ox + 140}" y2="${oy}" stroke="#18181b" stroke-width="0.9" />`);
    items.push(`<text x="${ox + 60}" y="${oy + 5}" font-family="monospace" font-size="3" fill="#18181b">Y = 0 : BOUT DE LA PORTE</text>`);
    items.push(`<text x="${ox - 3}" y="${oy + 100}" transform="rotate(-90 ${ox - 3} ${oy + 100})" font-family="monospace" font-size="3" fill="#18181b">ALIGNER SUR CHANT PORTE (X = 0)</text>`);

    const cy = oy + firstCup;
    const cx = ox + HINGE_CUP_AXIS_MM;
    items.push(`<circle cx="${cx}" cy="${cy}" r="17.5" fill="#fef3c7" fill-opacity="0.55" stroke="#18181b" stroke-width="0.5" />`);
    items.push(`<line x1="${cx - 21}" y1="${cy}" x2="${cx + 21}" y2="${cy}" stroke="#dc2626" stroke-width="0.3" />`);
    items.push(`<line x1="${cx}" y1="${cy - 21}" x2="${cx}" y2="${cy + 21}" stroke="#dc2626" stroke-width="0.3" />`);
    items.push(`<circle cx="${cx}" cy="${cy}" r="1.2" fill="#dc2626" />`);
    items.push(`<circle cx="${cx + 9.5}" cy="${cy - 24}" r="2" fill="none" stroke="#18181b" stroke-width="0.45" />`);
    items.push(`<circle cx="${cx + 9.5}" cy="${cy + 24}" r="2" fill="none" stroke="#18181b" stroke-width="0.45" />`);
    items.push(`<text x="${cx + 24}" y="${cy - 23}" font-family="monospace" font-size="3" fill="#18181b">Vis Ø4 (-24 mm)</text>`);
    items.push(`<text x="${cx + 24}" y="${cy + 1}" font-family="monospace" font-size="3.2" font-weight="bold" fill="#18181b">Forstner Ø35 · prof. 12,5 mm (X=22,5 · Y=${firstCup})</text>`);
    items.push(`<text x="${cx + 24}" y="${cy + 25}" font-family="monospace" font-size="3" fill="#18181b">Vis Ø4 (+24 mm)</text>`);
    const cups = plan.hingeCups.filter((h) => h.diameterMm === 35).map((h) => h.yMm);
    if (cups.length > 0) {
      items.push(`<text x="${ox}" y="${oy + 146}" font-family="monospace" font-size="3" fill="#18181b">Cuvettes de ce compartiment : Y = ${cups.join(' · ')} mm</text>`);
    }

    // Embase : deux trous Ø5 à 37 mm du bord, 32 mm d'entraxe le long du chant.
    const py = oy + 158;
    items.push(
      `<text x="${ox}" y="${py - 4}" font-family="sans-serif" font-size="3.6" font-weight="bold" fill="#18181b">EMBASE DE CHARNIERE SUR ${plan.hingePlatePart} (recul 37 mm · entraxe 32 mm)</text>`,
    );
    items.push(`<rect x="${ox}" y="${py}" width="140" height="64" fill="#fafafa" stroke="#18181b" stroke-width="0.4" stroke-dasharray="3 2" />`);
    items.push(`<line x1="${ox}" y1="${py}" x2="${ox}" y2="${py + 64}" stroke="#18181b" stroke-width="0.9" />`);
    items.push(`<line x1="${ox}" y1="${py + 32}" x2="${ox + 60}" y2="${py + 32}" stroke="#dc2626" stroke-width="0.3" stroke-dasharray="2 1.5" />`);
    items.push(`<line x1="${ox + 37}" y1="${py + 6}" x2="${ox + 37}" y2="${py + 58}" stroke="#1d4ed8" stroke-width="0.3" stroke-dasharray="2 2" />`);
    for (const dy of [-16, 16]) {
      items.push(`<circle cx="${ox + 37}" cy="${py + 32 + dy}" r="2.5" fill="#dbeafe" stroke="#1d4ed8" stroke-width="0.45" />`);
      items.push(`<circle cx="${ox + 37}" cy="${py + 32 + dy}" r="0.6" fill="#dc2626" />`);
    }
    const refEdge = plan.hingePlatePart === 'TRAVERSE ARRIERE' ? 'bord haut' : 'chant avant';
    items.push(`<text x="${ox + 44}" y="${py + 17}" font-family="monospace" font-size="3" fill="#1d4ed8">Ø5 mm, a 37 mm du ${refEdge}</text>`);
    items.push(`<text x="${ox + 62}" y="${py + 33}" font-family="monospace" font-size="3" fill="#dc2626">axe de la cuvette</text>`);
    const plates = plan.hingePlateHoles.map((h) => (plan.hingePlatePart === 'JOUE' ? h.yMm : h.xMm));
    if (plates.length > 0) {
      items.push(
        `<text x="${ox}" y="${py + 70}" font-family="monospace" font-size="2.7" fill="#18181b">${plan.hingePlatePart === 'JOUE' ? 'Depuis le bas de la joue : Y' : 'Depuis le bout de la piece : X'} = ${plates.join(' · ')} mm</text>`,
      );
    }
  } else if (kind === 'system_32') {
    items.push(
      `<text x="${ox}" y="${oy - 5}" font-family="sans-serif" font-size="4" font-weight="bold" fill="#18181b">GABARIT SYSTEME 32 mm (Recul ${plan.shelfRowsMm.front} mm · Pas vertical 32 mm · Ø5 mm)</text>`,
    );
    items.push(...cheekStrip(plan, { ox, oy, widthMm: 150, heightMm: 216, baseMm: 0, joints: false }));
    items.push(`<text x="${ox + 60}" y="${oy + 214}" font-family="monospace" font-size="3" fill="#18181b">Y = 0 : BAS DE LA JOUE</text>`);
    items.push(`<text x="${ox - 3}" y="${oy + 120}" transform="rotate(-90 ${ox - 3} ${oy + 120})" font-family="monospace" font-size="3" fill="#18181b">CHANT AVANT (X = 0)</text>`);
    items.push(`<text x="${ox}" y="${oy + 222}" font-family="monospace" font-size="2.9" fill="#18181b">${escapeHtml(shelfRowsNote(plan))}</text>`);
  } else if (kind === 'cam_15') {
    const B = CAM_SPEC.distanceBMm;
    const tTop = plan.topThicknessMm;
    const tBottom = plan.bottomThicknessMm;
    const cams = sampleMarks(plan.jointLayout.camsMm);
    const dowels = sampleMarks(plan.jointLayout.dowelsMm);
    items.push(
      `<text x="${ox}" y="${oy - 5}" font-family="sans-serif" font-size="4" font-weight="bold" fill="#18181b">EXCENTRIQUES Ø15 TYPE MINIFIX (B = ${B} mm · tige Ø5 · passage Ø8)</text>`,
    );
    // 1. Plateau / fond vu de la face intérieure : chant de jonction en haut (Y = 0), chant avant à gauche (X = 0).
    const py = oy + 7;
    items.push(`<text x="${ox}" y="${py - 2}" font-family="sans-serif" font-size="3.2" font-weight="bold" fill="#18181b">1. PLATEAU ET FOND, FACE INTERIEURE : BOITIERS Ø15</text>`);
    items.push(`<rect x="${ox}" y="${py}" width="150" height="62" fill="#fafafa" stroke="#18181b" stroke-width="0.4" stroke-dasharray="3 2" />`);
    items.push(`<line x1="${ox}" y1="${py}" x2="${ox + 150}" y2="${py}" stroke="#18181b" stroke-width="0.9" />`);
    items.push(`<line x1="${ox}" y1="${py}" x2="${ox}" y2="${py + 62}" stroke="#18181b" stroke-width="0.9" />`);
    items.push(`<text x="${ox + 90}" y="${py + 4.5}" font-family="monospace" font-size="2.8" fill="#18181b">Y = 0 : CHANT DE JONCTION</text>`);
    items.push(`<text x="${ox - 3}" y="${py + 58}" transform="rotate(-90 ${ox - 3} ${py + 58})" font-family="monospace" font-size="2.8" fill="#18181b">CHANT AVANT (X = 0)</text>`);
    cams.forEach((x, i) => {
      const cx = ox + x;
      const cy = py + B;
      items.push(`<rect x="${cx - 4}" y="${py}" width="8" height="${B}" fill="none" stroke="#1d4ed8" stroke-width="0.35" stroke-dasharray="1.5 1" />`);
      items.push(`<circle cx="${cx}" cy="${cy}" r="7.5" fill="#fef3c7" fill-opacity="0.6" stroke="#18181b" stroke-width="0.5" />`);
      items.push(`<line x1="${cx - 10}" y1="${cy}" x2="${cx + 10}" y2="${cy}" stroke="#dc2626" stroke-width="0.25" />`);
      items.push(`<line x1="${cx}" y1="${cy - 10}" x2="${cx}" y2="${cy + 10}" stroke="#dc2626" stroke-width="0.25" />`);
      items.push(`<circle cx="${cx}" cy="${cy}" r="0.7" fill="#dc2626" />`);
      if (i > 0) return; // cotes écrites une fois (jonctions peu profondes : deux boîtiers sur l'échantillon)
      items.push(`<text x="${cx + 11}" y="${cy - 1}" font-family="monospace" font-size="2.8" font-weight="bold" fill="#18181b">X=${x} · Y=${B} · Forstner Ø15</text>`);
      items.push(`<text x="${cx + 11}" y="${cy + 3}" font-family="monospace" font-size="2.6" fill="#18181b">prof. ${frNum(camHousingDepthMm(tTop))} mm (plateau ${tTop}) / ${frNum(camHousingDepthMm(tBottom))} mm (fond ${tBottom})</text>`);
    });
    for (const x of dowels) {
      items.push(`<rect x="${ox + x - 4}" y="${py}" width="8" height="${DOWEL_SPEC.edgeDepthMm}" fill="none" stroke="#18181b" stroke-width="0.35" stroke-dasharray="1 1" />`);
      items.push(`<text x="${ox + x + 6}" y="${py + 10}" font-family="monospace" font-size="2.6" fill="#18181b">Tourillon Ø8 (chant, prof. ${DOWEL_SPEC.edgeDepthMm} mm)</text>`);
    }
    items.push(`<text x="${ox + 4}" y="${py + 50}" font-family="monospace" font-size="2.8" fill="#1d4ed8">Pointilles bleus : passage Ø8 dans le chant, a mi-epaisseur, prof. ${CAM_SPEC.edgeBoreDepthMm} mm</text>`);

    // 2. Joue vue de la face intérieure : bord haut (ou bas) en haut du gabarit.
    const edge = cheekEdgeAxis(plan);
    const jy = py + 80;
    items.push(`<text x="${ox}" y="${jy - 2}" font-family="sans-serif" font-size="3.2" font-weight="bold" fill="#18181b">2. JOUE, FACE INTERIEURE : TIGES Ø5 (${edge.edgeName})</text>`);
    items.push(`<rect x="${ox}" y="${jy}" width="150" height="40" fill="#fafafa" stroke="#18181b" stroke-width="0.4" stroke-dasharray="3 2" />`);
    items.push(`<line x1="${ox}" y1="${jy}" x2="${ox + 150}" y2="${jy}" stroke="#18181b" stroke-width="0.9" />`);
    items.push(`<line x1="${ox}" y1="${jy}" x2="${ox}" y2="${jy + 40}" stroke="#18181b" stroke-width="0.9" />`);
    const axisY = jy + edge.axisMm;
    items.push(`<line x1="${ox}" y1="${axisY}" x2="${ox + 150}" y2="${axisY}" stroke="#dc2626" stroke-width="0.25" stroke-dasharray="2 1.5" />`);
    for (const x of cams) {
      items.push(`<circle cx="${ox + x}" cy="${axisY}" r="2.5" fill="#dbeafe" stroke="#1d4ed8" stroke-width="0.45" />`);
      items.push(`<circle cx="${ox + x}" cy="${axisY}" r="0.6" fill="#dc2626" />`);
    }
    for (const x of dowels) {
      items.push(`<circle cx="${ox + x}" cy="${axisY}" r="4" fill="#ffffff" stroke="#18181b" stroke-width="0.45" />`);
    }
    const dowelNote = dowels.length > 0 ? ' · tourillon Ø8 prof. 12' : '';
    const rodLines = edge.bothEdges
      ? [
          `Tige : Ø${CAM_SPEC.boltHoleDiameterMm} prof. ${CAM_SPEC.boltHoleDepthMm} mm, axe a ${frNum(edge.axisMm)} mm du bord haut`,
          `(a ${frNum(tBottom / 2)} mm du bord bas, mi-epaisseur du fond)${dowelNote}`,
        ]
      : [
          `Tige : Ø${CAM_SPEC.boltHoleDiameterMm} prof. ${CAM_SPEC.boltHoleDepthMm} mm, axe a ${frNum(edge.axisMm)} mm du bord bas (mi-epaisseur du fond)${dowelNote}`,
          ...(edge.topLine ? [edge.topLine] : []),
        ];
    rodLines.forEach((l, i) => {
      items.push(`<text x="${ox + 4}" y="${jy + 24 + i * 5}" font-family="monospace" font-size="2.8" fill="#18181b">${escapeHtml(l)}</text>`);
    });

    // 3. Positions réelles du module (gabarit symétrique).
    const ty = jy + 54;
    const lines = [
      `Jonction de ${plan.carcassDepthMm} mm, positions depuis le chant avant :`,
      `excentriques X = ${plan.jointLayout.camsMm.join(' · ')} mm${plan.jointLayout.dowelsMm.length > 0 ? ` ; tourillons X = ${plan.jointLayout.dowelsMm.join(' · ')} mm (${DOWEL_SPEC.edgeDepthMm} mm dans le chant)` : ''}`,
      'Gabarit symetrique : le retourner contre le chant arriere pour les derniers points.',
      'Ordre : boitiers Ø15 (butee de profondeur), passages Ø8, tiges, puis 1/2 tour.',
      'Cotes usuelles Minifix 15 : verifier la notice des ferrures achetees.',
    ];
    lines.forEach((l, i) => {
      items.push(`<text x="${ox}" y="${ty + i * 6}" font-family="monospace" font-size="2.9" fill="#18181b">${escapeHtml(l)}</text>`);
    });
  } else if (kind === 'confirmat_7') {
    const tTop = plan.topThicknessMm;
    const tBottom = plan.bottomThicknessMm;
    const screws = sampleMarks(plan.jointLayout.screwsMm);
    const pilot = confirmatPilotDepthMm(plan.cheekThicknessMm);
    items.push(
      `<text x="${ox}" y="${oy - 5}" font-family="sans-serif" font-size="4" font-weight="bold" fill="#18181b">VIS CONFIRMAT 7x50 (foret etage Ø5 / Ø7 + fraisure Ø10)</text>`,
    );
    // 1. Joue vue de l'extérieur : bord haut (ou bas) en haut, chant avant à gauche.
    const edge = cheekEdgeAxis(plan);
    const py = oy + 7;
    items.push(`<text x="${ox}" y="${py - 2}" font-family="sans-serif" font-size="3.2" font-weight="bold" fill="#18181b">1. JOUE, FACE EXTERIEURE : PERCAGE TRAVERSANT (${edge.edgeName})</text>`);
    items.push(`<rect x="${ox}" y="${py}" width="150" height="50" fill="#fafafa" stroke="#18181b" stroke-width="0.4" stroke-dasharray="3 2" />`);
    items.push(`<line x1="${ox}" y1="${py}" x2="${ox + 150}" y2="${py}" stroke="#18181b" stroke-width="0.9" />`);
    items.push(`<line x1="${ox}" y1="${py}" x2="${ox}" y2="${py + 50}" stroke="#18181b" stroke-width="0.9" />`);
    items.push(`<text x="${ox - 3}" y="${py + 48}" transform="rotate(-90 ${ox - 3} ${py + 48})" font-family="monospace" font-size="2.8" fill="#18181b">CHANT AVANT (X = 0)</text>`);
    const axisY = py + edge.axisMm;
    items.push(`<line x1="${ox}" y1="${axisY}" x2="${ox + 150}" y2="${axisY}" stroke="#dc2626" stroke-width="0.25" stroke-dasharray="2 1.5" />`);
    for (const x of screws) {
      const cx = ox + x;
      items.push(`<circle cx="${cx}" cy="${axisY}" r="${CONFIRMAT_SPEC.countersinkDiameterMm / 2}" fill="none" stroke="#1d4ed8" stroke-width="0.35" stroke-dasharray="1.2 0.8" />`);
      items.push(`<circle cx="${cx}" cy="${axisY}" r="${CONFIRMAT_SPEC.shankHoleDiameterMm / 2}" fill="#fef3c7" stroke="#18181b" stroke-width="0.5" />`);
      items.push(`<line x1="${cx - 7}" y1="${axisY}" x2="${cx + 7}" y2="${axisY}" stroke="#dc2626" stroke-width="0.25" />`);
      items.push(`<line x1="${cx}" y1="${axisY - 7}" x2="${cx}" y2="${axisY + 7}" stroke="#dc2626" stroke-width="0.25" />`);
      items.push(`<circle cx="${cx}" cy="${axisY}" r="0.6" fill="#dc2626" />`);
      items.push(`<text x="${cx + 7}" y="${axisY + 9}" font-family="monospace" font-size="2.8" font-weight="bold" fill="#18181b">X=${x} · Ø7 traversant + fraisure Ø10</text>`);
    }
    const axisLines = edge.bothEdges
      ? [
          `Axe a ${frNum(edge.axisMm)} mm du bord haut (mi-epaisseur du plateau ${tTop} mm)`,
          `et a ${frNum(tBottom / 2)} mm du bord bas (mi-epaisseur du fond ${tBottom} mm)`,
        ]
      : [
          `Axe a ${frNum(edge.axisMm)} mm du bord bas (mi-epaisseur du fond ${tBottom} mm)`,
          ...(edge.topLine ? [edge.topLine] : []),
        ];
    axisLines.forEach((l, i) => {
      items.push(`<text x="${ox + 4}" y="${py + 30 + i * 5}" font-family="monospace" font-size="2.8" fill="#18181b">${escapeHtml(l)}</text>`);
    });

    // 2. Chant de la pièce assemblée, à l'échelle de son épaisseur.
    const ey = py + 68;
    const stripH = Math.max(12, tTop);
    items.push(`<text x="${ox}" y="${ey - 2}" font-family="sans-serif" font-size="3.2" font-weight="bold" fill="#18181b">2. CHANT DU PLATEAU OU DU FOND : AVANT-TROU Ø5</text>`);
    items.push(`<rect x="${ox}" y="${ey}" width="150" height="${stripH}" fill="#fef3c7" fill-opacity="0.4" stroke="#18181b" stroke-width="0.6" />`);
    items.push(`<line x1="${ox}" y1="${ey + stripH / 2}" x2="${ox + 150}" y2="${ey + stripH / 2}" stroke="#dc2626" stroke-width="0.3" stroke-dasharray="2 1.5" />`);
    for (const x of screws) {
      items.push(`<circle cx="${ox + x}" cy="${ey + stripH / 2}" r="${CONFIRMAT_SPEC.pilotDiameterMm / 2}" fill="#ffffff" stroke="#18181b" stroke-width="0.5" />`);
      items.push(`<circle cx="${ox + x}" cy="${ey + stripH / 2}" r="0.6" fill="#dc2626" />`);
    }
    items.push(`<text x="${ox + 4}" y="${ey + stripH + 6}" font-family="monospace" font-size="2.8" fill="#18181b">Ø5 a mi-epaisseur, prof. ${pilot} mm (vis de ${CONFIRMAT_SPEC.lengthMm} mm - joue de ${plan.cheekThicknessMm} mm + 2)</text>`);

    // 3. Positions réelles du module (gabarit symétrique).
    const ty = ey + stripH + 20;
    const lines = [
      `Jonction de ${plan.carcassDepthMm} mm, positions depuis le chant avant :`,
      `vis X = ${plan.jointLayout.screwsMm.join(' · ')} mm (${CONFIRMAT_SPEC.edgeMarginMm} mm des bords, entraxe ${CONFIRMAT_SPEC.maxSpacingMm} mm max)`,
      'Gabarit symetrique : le retourner contre le chant arriere pour les derniers points.',
      'Serrer les deux pieces d’equerre, percer d’une seule passe au foret etage.',
      'Poser un cache-vis sur chaque tete visible.',
    ];
    lines.forEach((l, i) => {
      items.push(`<text x="${ox}" y="${ty + i * 6}" font-family="monospace" font-size="2.9" fill="#18181b">${escapeHtml(l)}</text>`);
    });
  } else {
    // Positions réelles le long de la jonction, depuis le chant avant.
    const positions = plan.jointLayout.dowelsMm;
    const drawn = sampleMarks(positions);
    items.push(
      `<text x="${ox}" y="${oy - 5}" font-family="sans-serif" font-size="4" font-weight="bold" fill="#18181b">GABARIT TOURILLONS Ø8x30 mm (chant de ${thicknessMm} mm, axe a ${frNum(thicknessMm / 2)} mm)</text>`,
    );
    const stripH = Math.max(12, thicknessMm);
    const mid = oy + 20 + stripH / 2;
    const mark = (hx: number, label: string) => {
      items.push(`<circle cx="${hx}" cy="${mid}" r="4" fill="#ffffff" stroke="#18181b" stroke-width="0.5" />`);
      items.push(`<circle cx="${hx}" cy="${mid}" r="0.7" fill="#dc2626" />`);
      items.push(`<text x="${hx}" y="${oy + 14}" text-anchor="middle" font-family="monospace" font-size="3" fill="#18181b">${label}</text>`);
    };
    items.push(`<rect x="${ox}" y="${oy + 20}" width="160" height="${stripH}" fill="#fef3c7" fill-opacity="0.4" stroke="#18181b" stroke-width="0.6" />`);
    items.push(`<line x1="${ox}" y1="${mid}" x2="${ox + 160}" y2="${mid}" stroke="#dc2626" stroke-width="0.3" stroke-dasharray="2 1.5" />`);
    if (drawn.length > 0) {
      for (const dx of drawn) mark(ox + dx, `${dx} mm`);
      items.push(`<text x="${ox - 3}" y="${oy + 34}" transform="rotate(-90 ${ox - 3} ${oy + 34})" font-family="monospace" font-size="2.6" fill="#18181b">AVANT</text>`);
    } else {
      // Aucune position sur les 140 premiers millimètres : un repère centré, à poser sur le tracé.
      items.push(`<line x1="${ox + 80}" y1="${oy + 16}" x2="${ox + 80}" y2="${oy + 24 + stripH}" stroke="#dc2626" stroke-width="0.35" />`);
      mark(ox + 80, `trait à poser à X = ${positions.join(' puis ')} mm`);
    }
    const notes = [
      `Jonction de ${plan.carcassDepthMm} mm, positions depuis le chant avant : X = ${positions.join(' · ')} mm`,
      ...(drawn.length > 0 && drawn.length < positions.length
        ? ['Gabarit symetrique : le retourner contre le chant arriere, tracer le milieu au metre.']
        : []),
      `Foret bois Ø${DOWEL_SPEC.diameterMm} mm avec butee a ${DOWEL_SPEC.edgeDepthMm} mm (chant) et ${DOWEL_SPEC.faceDepthMm} mm (face)`,
    ];
    notes.forEach((l, i) => {
      items.push(`<text x="${ox}" y="${oy + 32 + stripH + i * 6}" font-family="monospace" font-size="3" fill="#52525b">${escapeHtml(l)}</text>`);
    });
  }

  // Gabarits de jonction : le haut de la joue ne se perce pas toujours.
  const topNote = kind === 'hinge_35' || kind === 'system_32' ? null : topJointNote(plan);
  if (topNote) {
    items.push(`<text x="12" y="286" font-family="monospace" font-size="2.9" font-weight="bold" fill="#dc2626">${escapeHtml(topNote)}</text>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297">
${items.join('\n')}
</svg>`;
}

export interface DrillingBookletPage {
  pageNumber: number;
  title: string;
  subtitle: string;
  moduleId: string;
  spliceMark?: 'Repère A (Bas)' | 'Repère B (Haut)';
  svg: string;
}

/** Hauteur de joue couverte par une feuille du livret. */
const SHEET_STRIP_MM = 224;

/**
 * Generates a full multi-page A4 1:1 drilling booklet covering all modules : une feuille calée sur le bas
 * de la joue (repère A) et une feuille calée sur le haut (repère B), par joue si leurs hauteurs diffèrent.
 */
export function generateAllDrillingTemplatePages(config: FurnitureConfig): DrillingBookletPage[] {
  const plans = computeModuleDrillingPlans(config);
  const pages: DrillingBookletPage[] = [];
  let pageCounter = 1;

  for (const plan of plans) {
    const { left, right } = plan.cheekHeightsMm;
    const uppers =
      left === right ? [{ cheekMm: left, side: '' }] : [{ cheekMm: left, side: ' gauche' }, { cheekMm: right, side: ' droite' }];
    const tall = uppers.filter((u) => u.cheekMm > SHEET_STRIP_MM);

    // Feuille du bas, commune aux deux joues.
    pages.push({
      pageNumber: pageCounter++,
      title: `${plan.moduleName} — Joues Système 32 & ${ASSEMBLY_METHOD_INFO[plan.assemblyMethod].shortLabel}${tall.length > 0 ? ` (Feuille 1/${tall.length + 1})` : ''}`,
      subtitle: `${plan.widthMm} × ${plan.heightMm} × ${plan.depthMm} mm · Caler sur le bas de la joue`,
      moduleId: plan.moduleId,
      spliceMark: tall.length > 0 ? 'Repère A (Bas)' : undefined,
      svg: buildCheekSheetSvg(plan, config.visibleThicknessMm, 'A', Math.min(left, right), tall.length > 0, ''),
    });

    tall.forEach((u, i) => {
      pages.push({
        pageNumber: pageCounter++,
        title: `${plan.moduleName} — Joue${u.side || 's'} Partie Haute (Feuille ${i + 2}/${tall.length + 1})`,
        subtitle: `Caler sur le haut de la joue · Joue de ${u.cheekMm} mm${plan.hasTop ? (plan.topJointYsMm ? '' : ' (plateau rampant vissé au montage)') : ' (coffre sans plateau)'}`,
        moduleId: plan.moduleId,
        spliceMark: 'Repère B (Haut)',
        svg: buildCheekSheetSvg(plan, config.visibleThicknessMm, 'B', u.cheekMm, true, u.side),
      });
    });

    // Excentriques ou confirmat : gabarit dédié (plateau, fond, joues et chants)
    if (plan.assemblyMethod !== 'tourillons') {
      const isCam = plan.assemblyMethod === 'excentriques';
      const perJoint = isCam ? plan.jointLayout.camsMm.length : plan.jointLayout.screwsMm.length;
      pages.push({
        pageNumber: pageCounter++,
        title: `${plan.moduleName} — ${isCam ? 'Excentriques Ø15 (plateau, fond & joues)' : 'Vis confirmat 7×50 (joues & chants)'}`,
        subtitle: `${perJoint} ${isCam ? 'excentrique(s)' : 'vis'} par jonction de ${plan.carcassDepthMm} mm`,
        moduleId: plan.moduleId,
        svg: generate1To1DrillingSvg(plan, joineryTemplateKind(plan.assemblyMethod), config.visibleThicknessMm),
      });
    }

    // Hinge page when module has hinges
    if (plan.hingeCups.length > 0) {
      pages.push({
        pageNumber: pageCounter++,
        title: `${plan.moduleName} — Charnières Ø35 mm & Embase 32 mm`,
        subtitle: `${plan.hingeCups.length / 3} boîtier(s) · K=5 mm (centre à 22,5 mm du chant)`,
        moduleId: plan.moduleId,
        svg: generate1To1DrillingSvg(plan, 'hinge_35', config.frontThicknessMm),
      });
    }
  }

  return pages;
}

function buildCheekSheetSvg(
  plan: ModuleDrillingPlan,
  thicknessMm: number,
  half: 'A' | 'B',
  cheekMm: number,
  withMark: boolean,
  side: string,
): string {
  const items: string[] = [];
  items.push(`<rect x="5" y="5" width="200" height="287" fill="#ffffff" stroke="#18181b" stroke-width="0.4" />`);
  items.push(
    `<text x="12" y="16" font-family="sans-serif" font-size="4.6" font-weight="bold" fill="#18181b">LIVRET 1:1 — ${escapeHtml(plan.moduleName.toUpperCase())} (${half === 'A' ? 'BAS DE JOUE' : `HAUT DE JOUE${side.toUpperCase()}`})</text>`,
  );
  items.push(
    `<text x="12" y="22" font-family="monospace" font-size="3" fill="#52525b">Imprimer 100% Echelle Reelle · Joue de ${cheekMm} mm · Module ${plan.widthMm}x${plan.heightMm}x${plan.depthMm} mm · Epaisseur ${thicknessMm} mm</text>`,
  );

  // 100 mm calibration rule
  items.push(`<rect x="12" y="26" width="100" height="5.5" fill="none" stroke="#dc2626" stroke-width="0.4" />`);
  for (let t = 0; t <= 100; t += 10) {
    items.push(`<line x1="${12 + t}" y1="26" x2="${12 + t}" y2="${26 + (t % 50 === 0 ? 5.5 : 3)}" stroke="#dc2626" stroke-width="0.3" />`);
  }
  items.push(`<text x="115" y="30" font-family="monospace" font-size="2.9" font-weight="bold" fill="#dc2626">TEST 100 mm</text>`);

  const ox = 25;
  const oy = 46;
  const heightMm = Math.min(SHEET_STRIP_MM, cheekMm);
  const baseMm = half === 'A' ? 0 : cheekMm - heightMm;
  const topJointMm = plan.topJointYsMm
    ? cheekMm === plan.cheekHeightsMm.left
      ? plan.topJointYsMm.left
      : plan.topJointYsMm.right
    : undefined;
  items.push(...cheekStrip(plan, { ox, oy, widthMm: 150, heightMm, baseMm, joints: true, topJointMm }));

  // Le bord réel de la joue, sur lequel la feuille se cale.
  const edgeY = half === 'A' ? oy + heightMm : oy;
  items.push(`<line x1="${ox}" y1="${edgeY}" x2="${ox + 150}" y2="${edgeY}" stroke="#18181b" stroke-width="1" />`);
  items.push(
    `<text x="${ox + 80}" y="${half === 'A' ? edgeY - 19 : edgeY + 22}" font-family="monospace" font-size="2.8" font-weight="bold" fill="#18181b">${half === 'A' ? 'BAS DE LA JOUE (Y = 0)' : `HAUT DE LA JOUE (Y = ${cheekMm} mm)`}</text>`,
  );
  items.push(`<text x="${ox - 3}" y="${oy + 130}" transform="rotate(-90 ${ox - 3} ${oy + 130})" font-family="monospace" font-size="2.8" fill="#18181b">CHANT AVANT (X = 0)</text>`);

  const layout = plan.jointLayout;
  const joints = [
    layout.dowelsMm.length > 0 ? `tourillons Ø8 X = ${layout.dowelsMm.join(' · ')}` : '',
    layout.camsMm.length > 0 ? `tiges Ø5 X = ${layout.camsMm.join(' · ')}` : '',
    layout.screwsMm.length > 0 ? `confirmat Ø7 X = ${layout.screwsMm.join(' · ')}` : '',
  ].filter(Boolean);
  const jointRow =
    half === 'A'
      ? `Jonction du fond a ${frNum(plan.bottomThicknessMm / 2)} mm du bas`
      : topJointMm !== undefined
        ? `Jonction du plateau a ${frNum(round1(cheekMm - topJointMm))} mm du haut`
        : (topJointNote(plan) ?? '');
  const noteY = oy + SHEET_STRIP_MM + 10;
  [half === 'B' && topJointMm === undefined ? jointRow : `${jointRow} : ${joints.join(' ; ')} mm`, shelfRowsNote(plan)].forEach((l, i) => {
    items.push(`<text x="${ox}" y="${noteY + i * 4.5}" font-family="monospace" font-size="2.6" fill="#18181b">${escapeHtml(l)}</text>`);
  });

  // Repère à reporter au crayon sur la joue : contrôle du calage entre les deux feuilles.
  if (withMark) {
    const markMm = half === 'A' ? heightMm : baseMm;
    const markY = half === 'A' ? oy : oy + heightMm;
    items.push(`<line x1="${ox - 6}" y1="${markY}" x2="${ox + 156}" y2="${markY}" stroke="#059669" stroke-width="0.5" stroke-dasharray="3 1.5" />`);
    items.push(
      `<text x="${ox + 76}" y="${half === 'A' ? markY - 2.5 : markY + 4.5}" text-anchor="middle" font-family="monospace" font-size="3" font-weight="bold" fill="#059669">REPERE ${half} : ce trait tombe a ${markMm} mm du bas de la joue</text>`,
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297">
${items.join('\n')}
</svg>`;
}
