// Modes d'assemblage des caissons : cotes de perçage standard, quantités de ferrures, outillage,
// prix et textes de notice. Module pur, sans dépendance au moteur (pas d'import circulaire) :
// le moteur lui passe la profondeur des joues de chaque module.
import type { AssemblyMethod, HardwareBomItem, SupplierHardwareTariff } from './types.ts';

export const DEFAULT_ASSEMBLY_METHOD: AssemblyMethod = 'tourillons';
export const ASSEMBLY_METHODS: readonly AssemblyMethod[] = ['tourillons', 'excentriques', 'vis_confirmat'];

/** Mode d'assemblage effectif : les configurations anciennes (sans le champ) restent en tourillons. */
export function resolveAssemblyMethod(config: { assemblyMethod?: AssemblyMethod }): AssemblyMethod {
  const m = config.assemblyMethod;
  return m && ASSEMBLY_METHODS.includes(m) ? m : DEFAULT_ASSEMBLY_METHOD;
}

export const ASSEMBLY_METHOD_INFO: Record<
  AssemblyMethod,
  { label: string; shortLabel: string; summary: string; pros: string; cons: string }
> = {
  tourillons: {
    label: 'Tourillons Ø8 × 30 collés',
    shortLabel: 'Tourillons',
    summary: 'Chevilles bois encollées dans des perçages en vis-à-vis.',
    pros: 'Invisible, très solide une fois la colle prise, quincaillerie bon marché.',
    cons: 'Perçages à aligner au demi-millimètre, serrage et séchage, non démontable.',
  },
  excentriques: {
    label: 'Excentriques Ø15 (type Minifix)',
    shortLabel: 'Excentriques',
    summary: 'Boîtier rotatif dans la face, tige vissée dans la joue : serrage d’un demi-tour.',
    pros: 'Démontable (déménagement), sans colle ni serre-joint, invisible de l’extérieur.',
    cons: 'Trois perçages par point, boîtiers visibles à l’intérieur, panneau de 15 mm minimum.',
  },
  vis_confirmat: {
    label: 'Vis confirmat 7 × 50',
    shortLabel: 'Vis confirmat',
    summary: 'Vis d’assemblage traversant la joue, posée au foret étagé en une passe.',
    pros: 'Le plus rapide, très rigide, démontable, un seul foret.',
    cons: 'Têtes visibles sur les joues (cache-vis), chant d’aggloméré fragile si le foret dévie.',
  },
};

/**
 * Tourillons bois cannelés Ø8 × 30 mm : perçage Ø8 à mi-épaisseur, 20 mm dans le chant et 12 mm
 * dans la face, soit 2 mm de réserve de colle au fond (32 mm percés pour 30 mm de tourillon).
 */
export const DOWEL_SPEC = { diameterMm: 8, lengthMm: 30, edgeDepthMm: 20, faceDepthMm: 12 } as const;

/**
 * Excentrique Ø15 type Minifix 15.
 * - Boîtier : Ø15 mm percé dans la face de la pièce assemblée (plateau, fond), profondeur 12,5 (+0,5) mm
 *   à partir de 16 mm d'épaisseur (boîtier Häfele Minifix 15R/16), 12 mm pour 15 mm, boîtiers de 13,5 mm
 *   pour les panneaux de 19 mm (Riex JC15) : soit mi-épaisseur + 4,5 mm, bornée entre 12 et 13,5 mm.
 * - Distance B entre l'axe du boîtier et le chant de jonction : 24 mm (ou 34 mm selon la tige choisie).
 * - Passage de la tige : Ø8 mm dans le chant, à mi-épaisseur, jusqu'au centre du boîtier (24 mm).
 * - Tige à visser : avant-trou Ø5 mm, 11 mm de profondeur, dans la face intérieure de la joue.
 * Sources : fiches produit Häfele « Minifix 15 » (boîtier 15R/16, gabarit de perçage 24/34),
 * fiche technique Riex JC15. Cotes usuelles : vérifier la notice du fabricant des ferrures achetées.
 */
export const CAM_SPEC = {
  housingDiameterMm: 15,
  distanceBMm: 24,
  edgeBoreDiameterMm: 8,
  edgeBoreDepthMm: 24,
  boltHoleDiameterMm: 5,
  boltHoleDepthMm: 11,
  /** Recul du premier et du dernier excentrique par rapport aux chants avant et arrière. */
  edgeMarginMm: 50,
  /** Au-delà de cette longueur de jonction, un troisième excentrique. */
  thirdCamAboveMm: 600,
  minPanelThicknessMm: 15,
} as const;

/** Profondeur du boîtier Ø15 selon l'épaisseur du panneau qui le reçoit. */
export function camHousingDepthMm(panelThicknessMm: number): number {
  const d = panelThicknessMm / 2 + 4.5;
  return Math.round(Math.min(13.5, Math.max(12, d)) * 10) / 10;
}

/**
 * Vis d'assemblage confirmat 7 × 50 mm, posée au foret étagé dédié : Ø5 mm pour le filet dans le chant
 * de la pièce assemblée (à mi-épaisseur), Ø7 mm pour le collet à travers la joue, fraisure Ø10 mm pour
 * la tête (six pans creux de 4 mm). Recul de 50 mm aux bords, 200 mm d'entraxe au plus (pratique
 * courante en agencement).
 * Sources : fiches Häfele et Hettich « vis d'assemblage, perçage Ø5 mm », foret étagé Spax
 * « confirmat 7,0 × 50 » (étage Ø5 pour le filet, étages suivants pour le collet et la tête).
 */
export const CONFIRMAT_SPEC = {
  lengthMm: 50,
  threadDiameterMm: 7,
  pilotDiameterMm: 5,
  shankHoleDiameterMm: 7,
  countersinkDiameterMm: 10,
  edgeMarginMm: 50,
  maxSpacingMm: 200,
  minPanelThicknessMm: 15,
} as const;

/** Profondeur de l'avant-trou Ø5 dans le chant : longueur de vis moins la joue traversée, + 2 mm de garde. */
export function confirmatPilotDepthMm(cheekThicknessMm: number): number {
  return Math.max(20, CONFIRMAT_SPEC.lengthMm - cheekThicknessMm + 2);
}

/** Positions (mm depuis le chant avant) le long d'une jonction. */
export interface JointLayout {
  dowelsMm: number[];
  camsMm: number[];
  screwsMm: number[];
}

function evenly(count: number, fromMm: number, toMm: number): number[] {
  if (count <= 1) return [Math.round((fromMm + toMm) / 2)];
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(Math.round(fromMm + (i * (toMm - fromMm)) / (count - 1)));
  return out;
}

/**
 * Ferrures le long d'une jonction joue / plateau (ou séparateur / plateau) de longueur `jointLengthMm`.
 * Tourillons : 3 par jonction de caisson (à 32 mm des bords et au milieu), 2 par séparateur.
 * Excentriques : 2 (3 au-delà de 600 mm) répartis de 50 mm à L − 50 mm, un tourillon d'alignement entre deux.
 * Confirmat : de 50 mm à L − 50 mm, 200 mm d'entraxe au plus, 2 au minimum.
 */
export function jointFastenerLayout(
  method: AssemblyMethod,
  jointLengthMm: number,
  role: 'carcass' | 'divider' = 'carcass',
): JointLayout {
  const len = Math.max(120, Math.round(jointLengthMm));
  if (method === 'excentriques') {
    const n = len > CAM_SPEC.thirdCamAboveMm ? 3 : 2;
    const camsMm = evenly(n, CAM_SPEC.edgeMarginMm, len - CAM_SPEC.edgeMarginMm);
    const dowelsMm: number[] = [];
    for (let i = 1; i < camsMm.length; i++) dowelsMm.push(Math.round((camsMm[i - 1] + camsMm[i]) / 2));
    return { dowelsMm, camsMm, screwsMm: [] };
  }
  if (method === 'vis_confirmat') {
    const span = len - 2 * CONFIRMAT_SPEC.edgeMarginMm;
    const n = Math.max(2, Math.ceil(span / CONFIRMAT_SPEC.maxSpacingMm) + 1);
    return { dowelsMm: [], camsMm: [], screwsMm: evenly(n, CONFIRMAT_SPEC.edgeMarginMm, len - CONFIRMAT_SPEC.edgeMarginMm) };
  }
  const dowelsMm =
    role === 'divider' ? [32, Math.max(64, len - 32)] : [32, Math.round(len / 2), Math.max(64, len - 32)];
  return { dowelsMm, camsMm: [], screwsMm: [] };
}

export interface JoineryCount {
  /** Jonctions assemblées (4 par caisson : plateau et fond sur deux joues, 2 par séparateur). */
  joints: number;
  dowels: number;
  cams: number;
  screws: number;
}

/** Profondeur des séparateurs : 25 mm de retrait, derrière un double rail ou une façade de coffre encastrée. */
export function dividerJointLengthMm(carcassDepthMm: number, frontInsetMm = 0): number {
  return Math.max(120, carcassDepthMm - frontInsetMm - 25);
}

/**
 * Pente la plus forte d'un plateau rampant dont la jonction se perce encore. Au-delà, une cheville horizontale
 * ressortirait par sa face, et une tige d'excentrique manquerait son boîtier (24 mm · tan de la pente : 0,4 mm
 * à 1°). Le plateau est alors tracé puis vissé à travers les joues au montage.
 */
export function isSlopedTopDrillable(bevelAngleDeg: number, topMm: number, method: AssemblyMethod = 'tourillons'): boolean {
  if (method === 'excentriques') return bevelAngleDeg <= 1;
  return bevelAngleDeg <= (topMm >= 18 ? 8 : 5);
}

export interface CarcassJoineryOptions {
  /** Faux sans jonction haute à percer : coffre à couvercle, plateau trop incliné. */
  hasTop?: boolean;
  /** Profondeur prise à l'avant : double rail des portes coulissantes, façade d'un coffre. */
  frontInsetMm?: number;
}

/** Ferrures d'un module : 4 jonctions de caisson à pleine profondeur + 2 par séparateur (moitié sans plateau). */
export function moduleJoinery(
  method: AssemblyMethod,
  carcassDepthMm: number,
  verticalDividers: number,
  { hasTop = true, frontInsetMm = 0 }: CarcassJoineryOptions = {},
): JoineryCount {
  const carcass = jointFastenerLayout(method, carcassDepthMm, 'carcass');
  const divider = jointFastenerLayout(method, dividerJointLengthMm(carcassDepthMm, frontInsetMm), 'divider');
  const levels = hasTop ? 2 : 1;
  const carcassJoints = 2 * levels;
  const dividerJoints = levels * Math.max(0, verticalDividers);
  return {
    joints: carcassJoints + dividerJoints,
    dowels: carcassJoints * carcass.dowelsMm.length + dividerJoints * divider.dowelsMm.length,
    cams: carcassJoints * carcass.camsMm.length + dividerJoints * divider.camsMm.length,
    screws: carcassJoints * carcass.screwsMm.length + dividerJoints * divider.screwsMm.length,
  };
}

/** Perçages de la face intérieure d'une joue : même source pour les gabarits 1:1, le DXF et le G-code. */
export interface CheekMachining {
  /** Rangées de taquets Ø5 (avant, arrière), depuis le chant avant. */
  shelfXsMm: number[];
  /** Hauteurs des taquets depuis le bas de la joue, au pas de 32 mm. */
  shelfYsMm: number[];
  /** Axe des jonctions depuis le bas de la joue : fond, puis plateau s'il y en a un à percer. */
  jointYsMm: number[];
}

export function cheekMachining(input: {
  cheekMm: number;
  /** Joue la plus courte du caisson (sous-pente) : une tablette a besoin de taquets des deux côtés. */
  lowestCheekMm: number;
  depthMm: number;
  bottomMm: number;
  /** Épaisseur du plateau, 0 sans plateau (coffre). */
  topMm: number;
  trackMm?: number;
  /** Pente du plateau sous un rampant. */
  bevelAngleDeg?: number;
  method?: AssemblyMethod;
  /** Hauteurs des trous d'embase de charnière, sur la même ligne que les taquets avant. */
  avoidYsMm?: number[];
}): CheekMachining {
  const { cheekMm, lowestCheekMm, depthMm, bottomMm, topMm, trackMm = 0, bevelAngleDeg = 0, method, avoidYsMm = [] } = input;
  // Coulissantes : la rangée avant recule derrière le double rail encastré.
  const front = 37 + trackMm;
  const shelfYsMm: number[] = [];
  for (let y = bottomMm + 64; y <= lowestCheekMm - topMm - 64; y += 32) {
    // Deux trous Ø5 à moins de 8 mm d'axe se mordraient : ce niveau est sauté.
    if (avoidYsMm.every((v) => Math.abs(v - y) >= 8)) shelfYsMm.push(y);
  }
  // Sous un rampant, le biais de la joue haute abaisse l'arête intérieure, sur laquelle s'aligne le plateau.
  const slope = (bevelAngleDeg * Math.PI) / 180;
  const topAxisMm = topMm / (2 * Math.cos(slope)) + (cheekMm > lowestCheekMm ? topMm * Math.tan(slope) : 0);
  return {
    shelfXsMm: [front, Math.max(front + 96, depthMm - 37)],
    shelfYsMm,
    jointYsMm:
      topMm > 0 && isSlopedTopDrillable(bevelAngleDeg, topMm, method)
        ? [bottomMm / 2, Math.round((cheekMm - topAxisMm) * 10) / 10]
        : [bottomMm / 2],
  };
}

/** Prix indicatifs de repli si un tarif ne précise pas les ferrures d'assemblage. */
export const DEFAULT_CAM_LOCK_SET_EUR = 0.7;
export const DEFAULT_CONFIRMAT_SCREW_EUR = 0.2;

/** Supplément des ferrures (les tourillons et la colle restent dans le forfait visserie). */
export function joineryFittingsEur(
  totals: Pick<JoineryCount, 'cams' | 'screws'>,
  tariff: Pick<SupplierHardwareTariff, 'camLockSetEur' | 'confirmatScrewEur'>,
): number {
  return (
    totals.cams * (tariff.camLockSetEur ?? DEFAULT_CAM_LOCK_SET_EUR) +
    totals.screws * (tariff.confirmatScrewEur ?? DEFAULT_CONFIRMAT_SCREW_EUR)
  );
}

/** Lignes de la liste d'achats propres au mode d'assemblage. */
export function joineryBomItems(
  method: AssemblyMethod,
  totals: Pick<JoineryCount, 'dowels' | 'cams' | 'screws'>,
): HardwareBomItem[] {
  if (method === 'excentriques') {
    const items: HardwareBomItem[] = [
      {
        id: 'cams',
        label: 'Excentriques Ø15 + tiges (type Minifix)',
        spec: `Boîtier Ø15 · tige à visser Ø5 · B = ${CAM_SPEC.distanceBMm} mm`,
        qty: totals.cams,
        unit: 'jeux',
      },
    ];
    if (totals.dowels > 0) {
      items.push({ id: 'dowels', label: 'Tourillons d’alignement', spec: 'Ø 8 × 30 mm (posés sans colle)', qty: totals.dowels, unit: 'pcs' });
    }
    return items;
  }
  if (method === 'vis_confirmat') {
    return [
      { id: 'confirmat', label: 'Vis d’assemblage confirmat', spec: '7 × 50 mm · six pans creux 4 mm', qty: totals.screws, unit: 'pcs' },
      { id: 'confirmat_caps', label: 'Cache-vis adhésifs', spec: 'Ø 13 mm, teinte du panneau', qty: totals.screws, unit: 'pcs' },
    ];
  }
  return [{ id: 'dowels', label: 'Tourillons bois cannelés', spec: 'Ø 8 × 30 mm', qty: totals.dowels, unit: 'pcs' }];
}

/** Forets et outils propres au mode d'assemblage (remplacent la ligne « forets » de l'outillage). */
export function joineryTools(method: AssemblyMethod): string[] {
  if (method === 'excentriques') {
    return [
      'Forets bois Ø 3 mm (pré-perçage), Ø 5 mm (taquets & tiges) & Ø 8 mm (passage des tiges, tourillons)',
      'Mèche Forstner Ø 15 mm + butée de profondeur (boîtiers d’excentriques)',
    ];
  }
  if (method === 'vis_confirmat') {
    return [
      'Forets bois Ø 3 mm (pré-perçage) & Ø 5 mm (taquets)',
      'Foret étagé confirmat 7 × 50 (Ø 5 / Ø 7 + fraisure Ø 10)',
      'Embout six pans 4 mm (serrage des vis confirmat)',
    ];
  }
  return ['Forets bois Ø 3 mm (pré-perçage), Ø 5 mm (taquets) & Ø 8 mm (tourillons)'];
}

const fr = (n: number) => String(n).replace('.', ',');

/** Étape 1 de la notice (tri et perçages) et première phrase de l'étape 2 (montage des caissons). */
export function joineryNoticeTexts(
  method: AssemblyMethod,
  totals: Pick<JoineryCount, 'dowels' | 'cams' | 'screws'>,
  thickness: { visibleMm: number; hiddenMm: number },
): { title: string; hardwareUsed: string; drillingSentence: string; tip: string; carcassSentence: string } {
  if (method === 'excentriques') {
    const depths = [...new Set([camHousingDepthMm(thickness.visibleMm), camHousingDepthMm(thickness.hiddenMm)])].map(fr).join(' / ');
    return {
      title: 'Tri des panneaux & perçage des excentriques',
      hardwareUsed: `${totals.cams} excentriques Ø15 + tiges${totals.dowels > 0 ? ` · ${totals.dowels} tourillons d’alignement` : ''}`,
      drillingSentence: `Percez au gabarit les boîtiers Ø15 mm (profondeur ${depths} mm, axe à ${CAM_SPEC.distanceBMm} mm du chant) dans la face intérieure des plateaux et fonds, le passage Ø8 mm dans leur chant à mi-épaisseur, puis vissez les tiges dans les avant-trous Ø5 mm des joues.`,
      tip: 'Percez les boîtiers avec une butée de profondeur : un boîtier trop profond ne serre plus.',
      carcassSentence:
        'Engagez les tiges des joues dans les passages Ø8 mm, posez les tourillons d’alignement à sec, puis serrez chaque excentrique d’un demi-tour : le caisson se resserre sans colle et reste démontable. Vissez la traverse arrière (4×35 mm).',
    };
  }
  if (method === 'vis_confirmat') {
    return {
      title: 'Tri des panneaux & perçage confirmat',
      hardwareUsed: `${totals.screws} vis confirmat 7×50 mm · ${totals.screws} cache-vis`,
      drillingSentence: `Pièces maintenues d’équerre au serre-joint, percez d’une seule passe au foret étagé : Ø7 mm à travers la joue (fraisure Ø10 mm), puis Ø5 mm dans le chant de la pièce assemblée, à mi-épaisseur, sur ${confirmatPilotDepthMm(thickness.visibleMm)} mm.`,
      tip: 'Pointez chaque perçage au gabarit 1:1 : un foret qui dévie fait éclater le chant.',
      carcassSentence:
        'Vissez les vis confirmat à l’embout six pans 4 mm, sans forcer en fin de course (le filet foire vite dans l’aggloméré), puis la traverse arrière (4×35 mm). Posez les cache-vis une fois le meuble d’équerre.',
    };
  }
  return {
    title: 'Tri des panneaux, pré-perçage & tourillons',
    hardwareUsed: `${totals.dowels} tourillons Ø8×30 mm · colle D3`,
    drillingSentence: 'Réalisez les avant-trous Ø3 mm dans les joues et insérez les tourillons Ø8×30 mm légèrement encollés.',
    tip: 'Poncez légèrement les arêtes au grain 180 avant assemblage pour éviter tout éclat.',
    carcassSentence:
      'Assemblez à blanc puis vissez les joues latérales sur le fond bas structurel et la traverse haute arrière (4×35 mm).',
  };
}

/** Avertissements propres au mode choisi (épaisseurs trop faibles, têtes visibles…). */
export function assemblyWarnings(
  method: AssemblyMethod,
  thickness: { visibleMm: number; hiddenMm: number },
): string[] {
  const out: string[] = [];
  const thinnest = Math.min(thickness.visibleMm, thickness.hiddenMm);
  if (method === 'excentriques' && thinnest < CAM_SPEC.minPanelThicknessMm) {
    out.push(`Panneau de ${thinnest} mm : un excentrique Ø15 demande au moins ${CAM_SPEC.minPanelThicknessMm} mm d’épaisseur.`);
  }
  if (method === 'vis_confirmat') {
    if (thinnest < CONFIRMAT_SPEC.minPanelThicknessMm) {
      out.push(`Panneau de ${thinnest} mm : le chant risque d’éclater, ${CONFIRMAT_SPEC.minPanelThicknessMm} mm au moins pour une vis Ø7.`);
    }
    out.push('Les têtes de vis restent visibles sur les joues extérieures : prévoir des cache-vis (comptés dans la liste d’achats).');
  }
  return out;
}
