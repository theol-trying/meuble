import {
  ASSEMBLY_METHOD_INFO,
  CAM_SPEC,
  CONFIRMAT_SPEC,
  camHousingDepthMm,
  confirmatPilotDepthMm,
  jointFastenerLayout,
  resolveAssemblyMethod,
  type JointLayout,
} from './assembly.ts';
import { getEffectiveModuleDims, hingesPerDoor } from './engine.ts';
import type { AssemblyMethod, FurnitureConfig } from './types.ts';
import { escapeHtml } from './escape.ts';
import { slidingTrackDepthMm } from './slidingDoors.ts';

/** Positions des charnières : à 100 mm des bords, les autres réparties régulièrement. */
function evenlySpacedHinges(doorHeightMm: number): number[] {
  const n = hingesPerDoor(doorHeightMm);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.round(100 + (i * (doorHeightMm - 200)) / (n - 1)));
  return out;
}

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
  /** Matching 32 mm cruciform mounting plate holes on side cheek */
  hingePlateHoles: DrillingHole[];
}

export function computeModuleDrillingPlans(config: FurnitureConfig): ModuleDrillingPlan[] {
  const tVis = config.visibleThicknessMm;
  const tHid = config.hiddenThicknessMm;
  const tFront = config.frontThicknessMm;
  const gap = config.gapMm;
  const method = resolveAssemblyMethod(config);

  return config.modules.map((mod) => {
    const dims = getEffectiveModuleDims(mod, config);
    const isSliding = mod.exterior.frontType === 'coulissantes';
    const carcassD =
      mod.exterior.frontType === 'coffre' || mod.exterior.frontType === 'niche' || isSliding
        ? dims.depthMm
        : Math.max(180, dims.depthMm - tFront - gap);

    const system32Holes: DrillingHole[] = [];
    // Coulissantes : la rangée avant des taquets recule derrière le double rail encastré.
    const frontRowX = 37 + (isSliding ? slidingTrackDepthMm(tFront) : 0);
    const rearRowX = Math.max(frontRowX + 96, carcassD - 37);
    const startY = tHid + 64;
    const maxY = dims.heightMm - tVis - 64;

    for (let y = startY; y <= maxY; y += 32) {
      system32Holes.push(
        { xMm: frontRowX, yMm: y, diameterMm: 5, depthMm: 12, label: `Sys32 Avant Y=${y}` },
        { xMm: rearRowX, yMm: y, diameterMm: 5, depthMm: 12, label: `Sys32 Arrière Y=${y}` },
      );
    }

    // Ferrures le long des jonctions basse (fond, épaisseur tHid) et haute (plateau, épaisseur tVis) de la joue.
    const jointLayout = jointFastenerLayout(method, carcassD);
    const yBottom = Math.round(tHid / 2);
    const yTop = dims.heightMm - Math.round(tVis / 2);
    const dowelHoles: DrillingHole[] = [];
    const dowelName = method === 'excentriques' ? 'Tourillon d’alignement' : 'Tourillon';
    for (const dx of jointLayout.dowelsMm) {
      dowelHoles.push(
        { xMm: dx, yMm: yBottom, diameterMm: 8, depthMm: 15, label: `${dowelName} bas X=${dx}` },
        { xMm: dx, yMm: yTop, diameterMm: 8, depthMm: 15, label: `${dowelName} haut X=${dx}` },
      );
    }

    const joineryHoles: DrillingHole[] = [];
    if (method === 'excentriques') {
      // Joue : tiges (Y le long de la joue) ; plateau et fond : boîtiers à B du chant (Y = B) et passages dans le chant.
      for (const x of jointLayout.camsMm) {
        joineryHoles.push(
          { xMm: x, yMm: yBottom, diameterMm: CAM_SPEC.boltHoleDiameterMm, depthMm: CAM_SPEC.boltHoleDepthMm, label: `Joue : tige bas X=${x}` },
          { xMm: x, yMm: yTop, diameterMm: CAM_SPEC.boltHoleDiameterMm, depthMm: CAM_SPEC.boltHoleDepthMm, label: `Joue : tige haut X=${x}` },
          { xMm: x, yMm: CAM_SPEC.distanceBMm, diameterMm: CAM_SPEC.housingDiameterMm, depthMm: camHousingDepthMm(tHid), label: `Fond : boîtier X=${x}` },
          { xMm: x, yMm: CAM_SPEC.distanceBMm, diameterMm: CAM_SPEC.housingDiameterMm, depthMm: camHousingDepthMm(tVis), label: `Plateau : boîtier X=${x}` },
          { xMm: x, yMm: Math.round((tHid / 2) * 10) / 10, diameterMm: CAM_SPEC.edgeBoreDiameterMm, depthMm: CAM_SPEC.edgeBoreDepthMm, label: `Chant du fond : passage X=${x}` },
          { xMm: x, yMm: Math.round((tVis / 2) * 10) / 10, diameterMm: CAM_SPEC.edgeBoreDiameterMm, depthMm: CAM_SPEC.edgeBoreDepthMm, label: `Chant du plateau : passage X=${x}` },
        );
      }
    } else if (method === 'vis_confirmat') {
      // Joue traversée (Ø7 + fraisure Ø10), puis avant-trou Ø5 à mi-épaisseur dans le chant de la pièce assemblée.
      for (const x of jointLayout.screwsMm) {
        joineryHoles.push(
          { xMm: x, yMm: yBottom, diameterMm: CONFIRMAT_SPEC.shankHoleDiameterMm, depthMm: tVis, label: `Joue : confirmat bas X=${x}` },
          { xMm: x, yMm: yTop, diameterMm: CONFIRMAT_SPEC.shankHoleDiameterMm, depthMm: tVis, label: `Joue : confirmat haut X=${x}` },
          { xMm: x, yMm: Math.round((tHid / 2) * 10) / 10, diameterMm: CONFIRMAT_SPEC.pilotDiameterMm, depthMm: confirmatPilotDepthMm(tVis), label: `Chant du fond : avant-trou X=${x}` },
          { xMm: x, yMm: Math.round((tVis / 2) * 10) / 10, diameterMm: CONFIRMAT_SPEC.pilotDiameterMm, depthMm: confirmatPilotDepthMm(tVis), label: `Chant du plateau : avant-trou X=${x}` },
        );
      }
    }

    const hingeCups: DrillingHole[] = [];
    const hingePlateHoles: DrillingHole[] = [];
    const ft = mod.exterior.frontType;
    const hasEuroHinges =
      ft === 'porte_gauche' || ft === 'porte_droite' || ft === 'double_porte' || ft === 'abattant' || ft === 'coffre';

    if (hasEuroHinges) {
      const doorH = Math.max(120, dims.heightMm - 2 * gap);
      const yOffsets =
        ft === 'abattant' || ft === 'coffre'
          ? [100, Math.max(180, dims.widthMm - 100)]
          : evenlySpacedHinges(doorH);

      for (const hy of yOffsets) {
        // K = 5 mm margin + 17.5 mm radius = 22.5 mm from door edge
        hingeCups.push({
          xMm: 22.5,
          yMm: hy,
          diameterMm: 35,
          depthMm: 12.5,
          label: `Cuvette Ø35 (K=5) @ ${hy} mm`,
        });
        // Two screw holes at 9.5 mm inset & +/-24 mm
        hingeCups.push(
          { xMm: 22.5 + 9.5, yMm: hy - 24, diameterMm: 4, depthMm: 10, label: 'Vis boîtier -24' },
          { xMm: 22.5 + 9.5, yMm: hy + 24, diameterMm: 4, depthMm: 10, label: 'Vis boîtier +24' },
        );
        // Carcass mounting plate holes at 37 mm setback, +/-16 mm around hinge Y (32 mm pitch)
        hingePlateHoles.push(
          { xMm: 37, yMm: hy - 16, diameterMm: 5, depthMm: 12, label: `Embase 32mm @ ${hy - 16}` },
          { xMm: 37, yMm: hy + 16, diameterMm: 5, depthMm: 12, label: `Embase 32mm @ ${hy + 16}` },
        );
      }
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
    // 1:1 Door corner edge + Ø35 mm cup at x=22.5 mm from door edge, y=100 mm from door bottom/top
    items.push(
      `<text x="${ox}" y="${oy - 5}" font-family="sans-serif" font-size="4" font-weight="bold" fill="#18181b">CUVETTE CHARNIERE Ø35 mm (Entraxe K = 5 mm -> centre a 22,5 mm du chant)</text>`,
    );
    // Corner corner boundary (140 mm wide x 180 mm tall corner sample at 1:1)
    items.push(`<rect x="${ox}" y="${oy}" width="140" height="190" fill="#fafafa" stroke="#18181b" stroke-width="0.6" stroke-dasharray="3 2" />`);
    items.push(`<line x1="${ox}" y1="${oy}" x2="${ox}" y2="${oy + 190}" stroke="#18181b" stroke-width="0.9" />`);
    items.push(`<text x="${ox - 3}" y="${oy + 95}" transform="rotate(-90 ${ox - 3} ${oy + 95})" font-family="monospace" font-size="3" fill="#18181b">ALIGNER SUR CHANT PORTE (X = 0)</text>`);

    const cy = oy + 100;
    const cx = ox + 22.5;
    // Ø35 mm circle (r = 17.5 mm)
    items.push(`<circle cx="${cx}" cy="${cy}" r="17.5" fill="#fef3c7" fill-opacity="0.55" stroke="#18181b" stroke-width="0.5" />`);
    items.push(`<line x1="${cx - 21}" y1="${cy}" x2="${cx + 21}" y2="${cy}" stroke="#dc2626" stroke-width="0.3" />`);
    items.push(`<line x1="${cx}" y1="${cy - 21}" x2="${cx}" y2="${cy + 21}" stroke="#dc2626" stroke-width="0.3" />`);
    items.push(`<circle cx="${cx}" cy="${cy}" r="1.2" fill="#dc2626" />`);
    // Screw holes at x = ox + 32, y = cy ± 24
    items.push(`<circle cx="${cx + 9.5}" cy="${cy - 24}" r="2" fill="none" stroke="#18181b" stroke-width="0.45" />`);
    items.push(`<circle cx="${cx + 9.5}" cy="${cy + 24}" r="2" fill="none" stroke="#18181b" stroke-width="0.45" />`);
    items.push(`<text x="${cx + 24}" y="${cy - 23}" font-family="monospace" font-size="3" fill="#18181b">Vis Ø4 (-24 mm)</text>`);
    items.push(`<text x="${cx + 24}" y="${cy + 1}" font-family="monospace" font-size="3.2" font-weight="bold" fill="#18181b">Forstner Ø35 · prof. 12,5 mm (X=22,5 · Y=100)</text>`);
    items.push(`<text x="${cx + 24}" y="${cy + 25}" font-family="monospace" font-size="3" fill="#18181b">Vis Ø4 (+24 mm)</text>`);

    // Carcass mounting plate 37 mm template on the lower half
    const py = oy + 205;
    items.push(
      `<text x="${ox}" y="${py - 4}" font-family="sans-serif" font-size="3.6" font-weight="bold" fill="#18181b">EMBASE CRUCIFORME SUR JOUE (Recul 37 mm · entraxe 32 mm)</text>`,
    );
    items.push(`<circle cx="${ox + 37}" cy="${py + 12}" r="2.5" fill="#dbeafe" stroke="#1d4ed8" stroke-width="0.45" />`);
    items.push(`<circle cx="${ox + 37 + 32}" cy="${py + 12}" r="2.5" fill="#dbeafe" stroke="#1d4ed8" stroke-width="0.45" />`);
    items.push(`<line x1="${ox + 37}" y1="${py + 12}" x2="${ox + 37 + 32}" y2="${py + 12}" stroke="#1d4ed8" stroke-width="0.3" />`);
    items.push(`<text x="${ox + 76}" y="${py + 13}" font-family="monospace" font-size="3" fill="#1d4ed8">X1=37 mm · X2=69 mm (Ø5 mm)</text>`);
  } else if (kind === 'system_32') {
    items.push(
      `<text x="${ox}" y="${oy - 5}" font-family="sans-serif" font-size="4" font-weight="bold" fill="#18181b">GABARIT SYSTEME 32 mm (Recul 37 mm · Pas vertical 32 mm · Ø5 mm)</text>`,
    );
    // 1:1 cheek edge strip (120 mm x 224 mm)
    items.push(`<rect x="${ox}" y="${oy}" width="120" height="224" fill="#fafafa" stroke="#18181b" stroke-width="0.6" />`);
    items.push(`<line x1="${ox + 37}" y1="${oy}" x2="${ox + 37}" y2="${oy + 224}" stroke="#1d4ed8" stroke-width="0.3" stroke-dasharray="2 2" />`);
    for (let i = 0; i < 6; i++) {
      const hy = oy + 24 + i * 32;
      const hx = ox + 37;
      items.push(`<circle cx="${hx}" cy="${hy}" r="2.5" fill="#fef3c7" stroke="#18181b" stroke-width="0.45" />`);
      items.push(`<line x1="${hx - 5}" y1="${hy}" x2="${hx + 5}" y2="${hy}" stroke="#dc2626" stroke-width="0.25" />`);
      items.push(`<line x1="${hx}" y1="${hy - 5}" x2="${hx}" y2="${hy + 5}" stroke="#dc2626" stroke-width="0.25" />`);
      items.push(`<text x="${hx + 8}" y="${hy + 1}" font-family="monospace" font-size="3" fill="#18181b">Ø5 mm · P=${i * 32} mm (X=37 mm)</text>`);
    }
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
      items.push(`<rect x="${ox + x - 4}" y="${py}" width="8" height="15" fill="none" stroke="#18181b" stroke-width="0.35" stroke-dasharray="1 1" />`);
      items.push(`<text x="${ox + x + 6}" y="${py + 10}" font-family="monospace" font-size="2.6" fill="#18181b">Tourillon Ø8 (chant)</text>`);
    }
    items.push(`<text x="${ox + 4}" y="${py + 50}" font-family="monospace" font-size="2.8" fill="#1d4ed8">Pointilles bleus : passage Ø8 dans le chant, a mi-epaisseur, prof. ${CAM_SPEC.edgeBoreDepthMm} mm</text>`);

    // 2. Joue vue de la face intérieure : bord haut (ou bas) en haut du gabarit.
    const jy = py + 80;
    items.push(`<text x="${ox}" y="${jy - 2}" font-family="sans-serif" font-size="3.2" font-weight="bold" fill="#18181b">2. JOUE, FACE INTERIEURE : TIGES Ø5 (BORD HAUT OU BAS)</text>`);
    items.push(`<rect x="${ox}" y="${jy}" width="150" height="40" fill="#fafafa" stroke="#18181b" stroke-width="0.4" stroke-dasharray="3 2" />`);
    items.push(`<line x1="${ox}" y1="${jy}" x2="${ox + 150}" y2="${jy}" stroke="#18181b" stroke-width="0.9" />`);
    items.push(`<line x1="${ox}" y1="${jy}" x2="${ox}" y2="${jy + 40}" stroke="#18181b" stroke-width="0.9" />`);
    const axisY = jy + tTop / 2;
    items.push(`<line x1="${ox}" y1="${axisY}" x2="${ox + 150}" y2="${axisY}" stroke="#dc2626" stroke-width="0.25" stroke-dasharray="2 1.5" />`);
    for (const x of cams) {
      items.push(`<circle cx="${ox + x}" cy="${axisY}" r="2.5" fill="#dbeafe" stroke="#1d4ed8" stroke-width="0.45" />`);
      items.push(`<circle cx="${ox + x}" cy="${axisY}" r="0.6" fill="#dc2626" />`);
    }
    for (const x of dowels) {
      items.push(`<circle cx="${ox + x}" cy="${axisY}" r="4" fill="#ffffff" stroke="#18181b" stroke-width="0.45" />`);
    }
    items.push(`<text x="${ox + 4}" y="${jy + 24}" font-family="monospace" font-size="2.8" fill="#18181b">Tige : Ø${CAM_SPEC.boltHoleDiameterMm} prof. ${CAM_SPEC.boltHoleDepthMm} mm, axe a ${frNum(tTop / 2)} mm du bord haut</text>`);
    items.push(`<text x="${ox + 4}" y="${jy + 29}" font-family="monospace" font-size="2.8" fill="#18181b">(a ${frNum(tBottom / 2)} mm du bord bas, mi-epaisseur du fond)${dowels.length > 0 ? ' · tourillon Ø8 prof. 12' : ''}</text>`);

    // 3. Positions réelles du module (gabarit symétrique).
    const ty = jy + 54;
    const lines = [
      `Jonction de ${plan.carcassDepthMm} mm, positions depuis le chant avant :`,
      `excentriques X = ${plan.jointLayout.camsMm.join(' · ')} mm${plan.jointLayout.dowelsMm.length > 0 ? ` ; tourillons X = ${plan.jointLayout.dowelsMm.join(' · ')} mm` : ''}`,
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
    const py = oy + 7;
    items.push(`<text x="${ox}" y="${py - 2}" font-family="sans-serif" font-size="3.2" font-weight="bold" fill="#18181b">1. JOUE, FACE EXTERIEURE : PERCAGE TRAVERSANT</text>`);
    items.push(`<rect x="${ox}" y="${py}" width="150" height="50" fill="#fafafa" stroke="#18181b" stroke-width="0.4" stroke-dasharray="3 2" />`);
    items.push(`<line x1="${ox}" y1="${py}" x2="${ox + 150}" y2="${py}" stroke="#18181b" stroke-width="0.9" />`);
    items.push(`<line x1="${ox}" y1="${py}" x2="${ox}" y2="${py + 50}" stroke="#18181b" stroke-width="0.9" />`);
    items.push(`<text x="${ox - 3}" y="${py + 48}" transform="rotate(-90 ${ox - 3} ${py + 48})" font-family="monospace" font-size="2.8" fill="#18181b">CHANT AVANT (X = 0)</text>`);
    const axisY = py + tTop / 2;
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
    items.push(`<text x="${ox + 4}" y="${py + 30}" font-family="monospace" font-size="2.8" fill="#18181b">Axe a ${frNum(tTop / 2)} mm du bord haut (mi-epaisseur du plateau ${tTop} mm)</text>`);
    items.push(`<text x="${ox + 4}" y="${py + 35}" font-family="monospace" font-size="2.8" fill="#18181b">et a ${frNum(tBottom / 2)} mm du bord bas (mi-epaisseur du fond ${tBottom} mm)</text>`);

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
    items.push(
      `<text x="${ox}" y="${oy - 5}" font-family="sans-serif" font-size="4" font-weight="bold" fill="#18181b">GABARIT TOURILLONS Ø8x30 mm (Axe = ${thicknessMm / 2} mm · Pas 32/96 mm)</text>`,
    );
    // 1:1 edge profile strip (160 mm wide x thicknessMm tall)
    const stripH = Math.max(12, thicknessMm);
    items.push(`<rect x="${ox}" y="${oy + 20}" width="160" height="${stripH}" fill="#fef3c7" fill-opacity="0.4" stroke="#18181b" stroke-width="0.6" />`);
    items.push(`<line x1="${ox}" y1="${oy + 20 + stripH / 2}" x2="${ox + 160}" y2="${oy + 20 + stripH / 2}" stroke="#dc2626" stroke-width="0.3" stroke-dasharray="2 1.5" />`);
    const xs = [32, 96, 128];
    for (const dx of xs) {
      const hx = ox + dx;
      const hy = oy + 20 + stripH / 2;
      items.push(`<circle cx="${hx}" cy="${hy}" r="4" fill="#ffffff" stroke="#18181b" stroke-width="0.5" />`);
      items.push(`<circle cx="${hx}" cy="${hy}" r="0.7" fill="#dc2626" />`);
      items.push(`<text x="${hx}" y="${oy + 14}" text-anchor="middle" font-family="monospace" font-size="3" fill="#18181b">${dx} mm</text>`);
    }
    items.push(
      `<text x="${ox}" y="${oy + 32 + stripH}" font-family="monospace" font-size="3" fill="#52525b">Foret bois Ø8 mm avec butee a 15 mm (chant) et 12 mm (face)</text>`,
    );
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

/**
 * Generates a full multi-page A4 1:1 drilling booklet covering all modules
 * with A/B splice alignment marks for panels taller than one A4 sheet (> 297 mm).
 */
export function generateAllDrillingTemplatePages(config: FurnitureConfig): DrillingBookletPage[] {
  const plans = computeModuleDrillingPlans(config);
  const pages: DrillingBookletPage[] = [];
  let pageCounter = 1;

  for (const plan of plans) {
    const needsSplice = plan.heightMm > 297;

    // Page A: Lower / Base System 32 + Dowels + Optional Repère A
    pages.push({
      pageNumber: pageCounter++,
      title: `${plan.moduleName} — Joues Système 32 & ${ASSEMBLY_METHOD_INFO[plan.assemblyMethod].shortLabel}${needsSplice ? ' (Feuille 1/2)' : ''}`,
      subtitle: `${plan.widthMm} × ${plan.heightMm} × ${plan.depthMm} mm · Raccord A`,
      moduleId: plan.moduleId,
      spliceMark: needsSplice ? 'Repère A (Bas)' : undefined,
      svg: buildSpliceCheekPageSvg(plan, config.visibleThicknessMm, 'A', needsSplice),
    });

    // Page B: Upper splice sheet for tall modules (> 297 mm)
    if (needsSplice) {
      pages.push({
        pageNumber: pageCounter++,
        title: `${plan.moduleName} — Joues Partie Haute (Feuille 2/2)`,
        subtitle: `Aligner Repère B sur Repère A (+224 mm) · Hauteur totale ${plan.heightMm} mm`,
        moduleId: plan.moduleId,
        spliceMark: 'Repère B (Haut)',
        svg: buildSpliceCheekPageSvg(plan, config.visibleThicknessMm, 'B', true),
      });
    }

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

function buildSpliceCheekPageSvg(
  plan: ModuleDrillingPlan,
  thicknessMm: number,
  half: 'A' | 'B',
  needsSplice: boolean,
): string {
  const items: string[] = [];
  items.push(`<rect x="5" y="5" width="200" height="287" fill="#ffffff" stroke="#18181b" stroke-width="0.4" />`);
  items.push(
    `<text x="12" y="16" font-family="sans-serif" font-size="4.6" font-weight="bold" fill="#18181b">LIVRET 1:1 — ${escapeHtml(plan.moduleName.toUpperCase())} (${half === 'A' ? 'BAS / ORIGINE' : 'HAUT / RACCORD'})</text>`,
  );
  items.push(
    `<text x="12" y="22" font-family="monospace" font-size="3" fill="#52525b">Imprimer 100% Echelle Reelle · Module ${plan.widthMm}x${plan.heightMm}x${plan.depthMm} mm · Epaisseur ${thicknessMm} mm</text>`,
  );

  // 100 mm calibration rule
  items.push(`<rect x="12" y="26" width="100" height="5.5" fill="none" stroke="#dc2626" stroke-width="0.4" />`);
  for (let t = 0; t <= 100; t += 10) {
    items.push(`<line x1="${12 + t}" y1="26" x2="${12 + t}" y2="${26 + (t % 50 === 0 ? 5.5 : 3)}" stroke="#dc2626" stroke-width="0.3" />`);
  }
  items.push(`<text x="115" y="30" font-family="monospace" font-size="2.9" font-weight="bold" fill="#dc2626">TEST 100 mm</text>`);

  const ox = 25;
  const oy = 46;
  const stripH = 224;

  // 1:1 cheek panel sample
  items.push(`<rect x="${ox}" y="${oy}" width="150" height="${stripH}" fill="#fafafa" stroke="#18181b" stroke-width="0.6" />`);
  items.push(`<line x1="${ox + 37}" y1="${oy}" x2="${ox + 37}" y2="${oy + stripH}" stroke="#1d4ed8" stroke-width="0.3" stroke-dasharray="2 2" />`);

  // System 32 vertical holes
  const baseOffset = half === 'A' ? 0 : 224;
  for (let i = 0; i < 6; i++) {
    const hy = oy + 32 + i * 32;
    const hx = ox + 37;
    items.push(`<circle cx="${hx}" cy="${hy}" r="2.5" fill="#fef3c7" stroke="#18181b" stroke-width="0.45" />`);
    items.push(`<line x1="${hx - 4.5}" y1="${hy}" x2="${hx + 4.5}" y2="${hy}" stroke="#dc2626" stroke-width="0.25" />`);
    items.push(`<line x1="${hx}" y1="${hy - 4.5}" x2="${hx}" y2="${hy + 4.5}" stroke="#dc2626" stroke-width="0.25" />`);
    items.push(`<text x="${hx + 8}" y="${hy + 1}" font-family="monospace" font-size="2.9" fill="#18181b">Ø5 · Y=${baseOffset + 64 + i * 32} mm (X=37)</text>`);
  }

  // Dowel row (top origin on A, bottom end on B)
  const dowelY = half === 'A' ? oy + 13 : oy + stripH - 13;
  const rowLabel = half === 'A' ? 'Traverse basse' : 'Plateau haut';
  if (plan.assemblyMethod === 'tourillons') {
    for (const dx of [32, 84, 128]) {
      items.push(`<circle cx="${ox + dx}" cy="${dowelY}" r="4" fill="#ffffff" stroke="#18181b" stroke-width="0.5" />`);
      items.push(`<circle cx="${ox + dx}" cy="${dowelY}" r="0.7" fill="#dc2626" />`);
    }
    items.push(
      `<text x="${ox + 4}" y="${half === 'A' ? dowelY - 6 : dowelY + 8}" font-family="monospace" font-size="2.8" fill="#18181b">Tourillons Ø8x30 mm (${rowLabel})</text>`,
    );
  } else {
    // Rangée réelle de la joue (positions qui tiennent sur l'échantillon de 150 mm).
    const isCam = plan.assemblyMethod === 'excentriques';
    for (const dx of sampleMarks(isCam ? plan.jointLayout.camsMm : plan.jointLayout.screwsMm, 146)) {
      if (!isCam) {
        items.push(`<circle cx="${ox + dx}" cy="${dowelY}" r="5" fill="none" stroke="#1d4ed8" stroke-width="0.35" stroke-dasharray="1.2 0.8" />`);
      }
      items.push(`<circle cx="${ox + dx}" cy="${dowelY}" r="${isCam ? 2.5 : 3.5}" fill="#dbeafe" stroke="#1d4ed8" stroke-width="0.45" />`);
      items.push(`<circle cx="${ox + dx}" cy="${dowelY}" r="0.6" fill="#dc2626" />`);
    }
    for (const dx of sampleMarks(plan.jointLayout.dowelsMm, 146)) {
      items.push(`<circle cx="${ox + dx}" cy="${dowelY}" r="4" fill="#ffffff" stroke="#18181b" stroke-width="0.5" />`);
      items.push(`<circle cx="${ox + dx}" cy="${dowelY}" r="0.7" fill="#dc2626" />`);
    }
    const what = isCam ? 'Tiges excentriques Ø5 + tourillons Ø8' : 'Vis confirmat : Ø7 traversant + fraisure Ø10';
    items.push(
      `<text x="${ox + 4}" y="${half === 'A' ? dowelY - 6 : dowelY + 8}" font-family="monospace" font-size="2.8" fill="#18181b">${what} (${rowLabel})</text>`,
    );
  }

  // Splice alignment targets A/B along the shared seam (bottom of A <-> top of B)
  if (needsSplice) {
    const markY = half === 'A' ? oy + stripH : oy;
    const labelY = half === 'A' ? markY + 5.5 : markY - 3;
    const label = half === 'A' ? 'REPERE RACCORD A (COLLER ICI FEUILLE B)' : 'REPERE RACCORD B (SUPERPOSER SUR A)';
    items.push(`<line x1="${ox - 6}" y1="${markY}" x2="${ox + 156}" y2="${markY}" stroke="#059669" stroke-width="0.5" stroke-dasharray="3 1.5" />`);
    items.push(`<circle cx="${ox + 12}" cy="${markY}" r="3.2" fill="#ffffff" stroke="#059669" stroke-width="0.45" />`);
    items.push(`<circle cx="${ox + 140}" cy="${markY}" r="3.2" fill="#ffffff" stroke="#059669" stroke-width="0.45" />`);
    items.push(`<text x="${ox + 76}" y="${labelY}" text-anchor="middle" font-family="monospace" font-size="3" font-weight="bold" fill="#059669">${label}</text>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297">
${items.join('\n')}
</svg>`;
}
