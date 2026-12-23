import {
  cheekMachining,
  dividerJointLengthMm,
  isSlopedTopDrillable,
  joineryBomItems,
  joineryFittingsEur,
  joineryTools,
  moduleJoinery,
  resolveAssemblyMethod,
  type JoineryCount,
} from './assembly.ts';
import { HARDWARE_SUPPLIERS_CATALOG, MATERIALS_CATALOG, SUPPLIERS_CATALOG } from './materials.ts';
import { hingeOffsetsMm, hingesPerDoor } from './hinges.ts';
import { boardZoneShares, computeInteractiveNesting, estimateBoardCuts } from './nesting.ts';
import { splitCutListByStock } from './offcuts.ts';
import {
  DEFAULT_SLIDING_DOOR_KIT_EUR,
  SLIDING_LEAF_CODE,
  SLIDING_OVERLAP_MM,
  slidingDoorChecks,
  slidingLeafSizeMm,
  slidingTrackDepthMm,
} from './slidingDoors.ts';
import type {
  BoardLayout,
  ConstraintViolation,
  ConsumablesBom,
  CostBreakdown,
  CutPiece,
  FurnitureConfig,
  HardwareBom,
  HardwareBomItem,
  ModuleConfig,
  PackedBoard,
  StructuralCheck,
  SupplierHardwareTariff,
  SupplierProfile,
} from './types.ts';

export function clampMm(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.round(Math.min(max, Math.max(min, val)));
}

export function createDefaultConfig(): FurnitureConfig {
  return {
    projectName: 'Banc Modulaire Atelier 3P',
    totalWidthMm: 2600,
    defaultHeightMm: 600,
    defaultDepthMm: 440,
    syncDimensions: true,
    baseStyle: 'patins',
    baseHeightMm: 4,
    backPanelType: 'hdf_3mm',
    edgeBanding: 'brut',
    sawKerfMm: 3,
    gapMm: 3,
    visibleMaterialId: 'pin_brut',
    frontMaterialId: 'pin_brut',
    hiddenMaterialId: 'contreplaque_bouleau',
    visibleThicknessMm: 18,
    frontThicknessMm: 18,
    hiddenThicknessMm: 15,
    selectedSupplier: 'leroy_merlin',
    selectedHardwareSupplier: 'same_as_wood',
    layoutShape: 'linear',
    cornerFillerMm: 50,
    modules: [
      {
        id: 'mod-1',
        name: 'Coffre Gauche',
        widthMm: 1100,
        heightMm: 600,
        depthMm: 440,
        constraints: {
          minWidthMm: 500,
          maxWidthMm: 1600,
          minHeightMm: 360,
          maxHeightMm: 620,
          minDepthMm: 300,
          maxDepthMm: 450,
          loadTargetKg: 80,
          cableAccess: false,
        },
        exterior: {
          frontType: 'coffre',
          doorStyle: 'lisse',
          handleStyle: 'push_open',
        },
        interior: {
          shelvesCount: 0,
          verticalDividers: 1,
          innerDrawerTray: false,
          ledStrip: false,
          softClose: true,
        },
      },
      {
        id: 'mod-2',
        name: 'Caisson Central',
        widthMm: 800,
        heightMm: 600,
        depthMm: 440,
        constraints: {
          minWidthMm: 450,
          maxWidthMm: 1200,
          minHeightMm: 360,
          maxHeightMm: 620,
          minDepthMm: 300,
          maxDepthMm: 450,
          loadTargetKg: 80,
          cableAccess: true,
        },
        exterior: {
          frontType: 'porte_droite',
          doorStyle: 'gorge',
          handleStyle: 'push_open',
        },
        interior: {
          shelvesCount: 1,
          verticalDividers: 0,
          innerDrawerTray: false,
          ledStrip: false,
          softClose: true,
        },
      },
      {
        id: 'mod-3',
        name: 'Niche Droite',
        widthMm: 700,
        heightMm: 600,
        depthMm: 440,
        constraints: {
          minWidthMm: 400,
          maxWidthMm: 1200,
          minHeightMm: 360,
          maxHeightMm: 620,
          minDepthMm: 300,
          maxDepthMm: 450,
          loadTargetKg: 30,
          cableAccess: true,
        },
        exterior: {
          frontType: 'niche',
          doorStyle: 'lisse',
          handleStyle: 'push_open',
        },
        interior: {
          shelvesCount: 1,
          verticalDividers: 0,
          innerDrawerTray: false,
          ledStrip: true,
          softClose: false,
        },
      },
    ],
  };
}

export function getEffectiveModuleDims(mod: ModuleConfig, config: FurnitureConfig) {
  const w = clampMm(mod.widthMm, mod.constraints.minWidthMm, mod.constraints.maxWidthMm);
  const independentLevel = mod.level === 'column' || mod.level === 'upper_wall';
  const h = config.syncDimensions && !independentLevel
    ? clampMm(config.defaultHeightMm, 300, 2400)
    : clampMm(mod.heightMm, 250, 2400);
  const d = config.syncDimensions && !independentLevel
    ? clampMm(config.defaultDepthMm, 200, 700)
    : clampMm(mod.depthMm, mod.constraints.minDepthMm, mod.constraints.maxDepthMm);
  return { widthMm: w, heightMm: h, depthMm: d };
}

export function getModuleSlopeHeights(mod: ModuleConfig, config: FurnitureConfig, effectiveHeightMm: number) {
  const enabled = Boolean(mod.slopeEnabled);
  const leftHeightMm = enabled ? clampMm(mod.slopeLeftHeightMm ?? effectiveHeightMm, 250, 2400) : effectiveHeightMm;
  const rightHeightMm = enabled ? clampMm(mod.slopeRightHeightMm ?? effectiveHeightMm, 250, 2400) : effectiveHeightMm;
  const diff = Math.abs(leftHeightMm - rightHeightMm);
  const isSloped = enabled && diff >= 5;
  const innerSpan = Math.max(100, mod.widthMm - 2 * config.visibleThicknessMm);
  const bevelAngleDeg = isSloped
    ? Math.round(Math.atan2(diff, innerSpan) * (180 / Math.PI) * 10) / 10
    : 0;
  return {
    isSloped,
    leftHeightMm,
    rightHeightMm,
    maxHeightMm: Math.max(leftHeightMm, rightHeightMm),
    minHeightMm: Math.min(leftHeightMm, rightHeightMm),
    bevelAngleDeg,
  };
}

/** Épaisseur du fond arrière (0 sans fond). */
export function backPanelThicknessMm(config: FurnitureConfig): number {
  return config.backPanelType === 'hdf_3mm' ? 3 : config.backPanelType === 'structural_15mm' ? config.hiddenThicknessMm : 0;
}

/**
 * Profondeur des joues : pleine profondeur pour coffre, niche et coulissantes (rails encastrés),
 * sinon retrait de la façade en applique.
 */
export function moduleCarcassDepthMm(mod: ModuleConfig, config: FurnitureConfig, depthMm: number): number {
  return mod.exterior.frontType === 'coffre' || mod.exterior.frontType === 'niche' || mod.exterior.frontType === 'coulissantes'
    ? depthMm
    : Math.max(180, depthMm - config.frontThicknessMm - config.gapMm);
}

/**
 * Coffre à couvercle relevable : pas de plateau, joues arasées sous le couvercle. Sous un rampant, le
 * couvercle ne peut pas s'ouvrir : le compartiment est débité avec un plateau, sans couvercle ni façade.
 */
export function isLidChest(mod: ModuleConfig, config: FurnitureConfig): boolean {
  return (
    mod.exterior.frontType === 'coffre' &&
    !getModuleSlopeHeights(mod, config, getEffectiveModuleDims(mod, config).heightMm).isSloped
  );
}

/** Hauteur des joues : celle du module, ou de chaque côté sous un rampant ; sous le couvercle pour un coffre. */
export function moduleCheekHeightsMm(mod: ModuleConfig, config: FurnitureConfig): { leftMm: number; rightMm: number } {
  const dims = getEffectiveModuleDims(mod, config);
  const slope = getModuleSlopeHeights(mod, config, dims.heightMm);
  if (slope.isSloped) return { leftMm: slope.leftHeightMm, rightMm: slope.rightHeightMm };
  const h = isLidChest(mod, config) ? dims.heightMm - config.frontThicknessMm : dims.heightMm;
  return { leftMm: h, rightMm: h };
}

/** Longueur du chant ferré de chaque porte battante (une valeur par porte), du bon côté sous un rampant. */
export function moduleDoorHingeEdgesMm(mod: ModuleConfig, config: FurnitureConfig): number[] {
  const dims = getEffectiveModuleDims(mod, config);
  const slope = getModuleSlopeHeights(mod, config, dims.heightMm);
  const left = Math.max(120, (slope.isSloped ? slope.leftHeightMm : dims.heightMm) - 2 * config.gapMm);
  const right = Math.max(120, (slope.isSloped ? slope.rightHeightMm : dims.heightMm) - 2 * config.gapMm);
  if (mod.exterior.frontType === 'porte_gauche') return [left];
  if (mod.exterior.frontType === 'porte_droite') return [right];
  if (mod.exterior.frontType === 'double_porte') return [left, right];
  return [];
}

/** Nombre de charnières par porte selon sa hauteur (règle des fabricants : une tous les 50 à 60 cm). */
export { hingesPerDoor };

/** Le fil d'une porte ou d'un vantail suit son grand côté : vertical, sauf sur une porte plus large que haute. */
export function isDoorGrainVertical(doorWidthMm: number, doorHeightMm: number): boolean {
  return doorHeightMm >= doorWidthMm;
}

export const STANDARD_SLIDE_LENGTHS_MM = [250, 300, 350, 400, 450, 500, 550, 600, 650] as const;

/** Plus longue coulisse standard qui tient dans la profondeur utile (250 mm au minimum). */
export function drawerSlideLengthMm(usableDepthMm: number): number {
  let best = 250;
  for (const len of STANDARD_SLIDE_LENGTHS_MM) if (len <= usableDepthMm) best = len;
  return best;
}

/** Profondeur utile pour un tiroir : joues moins fond arrière et 10 mm de jeu. */
export function moduleDrawerDepthMm(mod: ModuleConfig, config: FurnitureConfig): number {
  const dims = getEffectiveModuleDims(mod, config);
  return moduleCarcassDepthMm(mod, config, dims.depthMm) - moduleSlidingTrackMm(mod, config) - backPanelThicknessMm(config) - 10;
}

/** Profondeur prise à l'avant par le double rail des portes coulissantes (0 pour les autres façades). */
export function moduleSlidingTrackMm(mod: ModuleConfig, config: FurnitureConfig): number {
  return mod.exterior.frontType === 'coulissantes' ? slidingTrackDepthMm(config.frontThicknessMm) : 0;
}

/** Profondeur prise à l'avant du caisson : double rail, ou façade d'un coffre posée entre les joues. */
export function moduleFrontInsetMm(mod: ModuleConfig, config: FurnitureConfig): number {
  return isLidChest(mod, config) ? config.frontThicknessMm : moduleSlidingTrackMm(mod, config);
}

/** Pente du plateau (0 hors sous-pente). */
export function moduleTopSlopeDeg(mod: ModuleConfig, config: FurnitureConfig): number {
  return getModuleSlopeHeights(mod, config, getEffectiveModuleDims(mod, config).heightMm).bevelAngleDeg;
}

/** Plateau trop incliné pour une jonction percée : tracé et vissé à travers les joues au montage. */
export function isTopScrewedOnSite(mod: ModuleConfig, config: FurnitureConfig): boolean {
  return !isSlopedTopDrillable(moduleTopSlopeDeg(mod, config), config.visibleThicknessMm, resolveAssemblyMethod(config));
}

/** Vis d'un plateau rampant posé au montage : 3 par joue, 2 par séparateur. */
export function slopedTopScrewCount(mod: ModuleConfig): number {
  return 6 + 2 * mod.interior.verticalDividers;
}

/** Hauteurs des trous d'embase des charnières de porte, depuis le bas de la joue. */
export function moduleHingePlateYsMm(mod: ModuleConfig, config: FurnitureConfig): number[] {
  return moduleDoorHingeEdgesMm(mod, config).flatMap((edge) =>
    hingeOffsetsMm(edge).flatMap((o) => [o + config.gapMm - 16, o + config.gapMm + 16]),
  );
}

/** Ferrures d'assemblage d'un module (tourillons, excentriques ou vis confirmat), selon le mode choisi. */
export function countModuleJoinery(mod: ModuleConfig, config: FurnitureConfig): JoineryCount {
  const dims = getEffectiveModuleDims(mod, config);
  return moduleJoinery(
    resolveAssemblyMethod(config),
    moduleCarcassDepthMm(mod, config, dims.depthMm),
    mod.interior.verticalDividers,
    { hasTop: !isLidChest(mod, config) && !isTopScrewedOnSite(mod, config), frontInsetMm: moduleFrontInsetMm(mod, config) },
  );
}

/** Supplément de prix des excentriques ou vis confirmat (tourillons : compris dans le forfait visserie). */
export function joineryHardwareEur(config: FurnitureConfig, tariff: SupplierHardwareTariff): number {
  let cams = 0;
  let screws = 0;
  for (const mod of config.modules) {
    const j = countModuleJoinery(mod, config);
    cams += j.cams;
    screws += j.screws;
  }
  return joineryFittingsEur({ cams, screws }, tariff);
}

/** Modules posés au sol et rangées de modules voisins (même aile, même niveau). */
function moduleRows(config: FurnitureConfig): Array<{ wall: boolean; count: number }> {
  const linear = (config.layoutShape ?? 'linear') === 'linear';
  const rows = new Map<string, { wall: boolean; count: number }>();
  for (const m of config.modules) {
    const wall = m.level === 'upper_wall';
    const key = `${linear ? 'main' : (m.wing ?? 'main')}|${wall}`;
    const row = rows.get(key) ?? { wall, count: 0 };
    row.count += 1;
    rows.set(key, row);
  }
  return [...rows.values()];
}

/**
 * Liaison et piétement : quatre vis M6 entre deux caissons voisins d'une même rangée, deux pieds par joint
 * et par extrémité sous les caissons posés. Les modules muraux sont accrochés à leur rail : ni pied, ni patin.
 */
export function countBaseHardware(config: FurnitureConfig): { interModuleBolts: number; legsOrPads: number } {
  const rows = moduleRows(config);
  const interModuleBolts = rows.reduce((acc, r) => acc + (r.count - 1) * 4, 0);
  if (config.baseStyle === 'suspendu') return { interModuleBolts, legsOrPads: Math.max(4, config.modules.length * 2) };
  const legsOrPads = rows.filter((r) => !r.wall).reduce((acc, r) => acc + (r.count + 1) * 2, 0);
  return { interModuleBolts, legsOrPads };
}

/** Encombrement du meuble monté : aile principale en largeur, muraux compris en hauteur. */
export function mountedDimensionsMm(config: FurnitureConfig): { widthMm: number; heightMm: number; depthMm: number } {
  const linear = (config.layoutShape ?? 'linear') === 'linear';
  const base = config.baseStyle === 'suspendu' ? 0 : config.baseHeightMm;
  const inMain = (m: ModuleConfig) => linear || (m.wing ?? 'main') === 'main';
  const widthOf = (wall: boolean) =>
    config.modules
      .filter((m) => inMain(m) && (m.level === 'upper_wall') === wall)
      .reduce((acc, m) => acc + getEffectiveModuleDims(m, config).widthMm, 0);
  let heightMm = 0;
  let depthMm = 0;
  for (const m of config.modules) {
    const dims = getEffectiveModuleDims(m, config);
    const top = getModuleSlopeHeights(m, config, dims.heightMm).maxHeightMm;
    heightMm = Math.max(heightMm, m.level === 'upper_wall' ? (m.elevationMm ?? 1450) + top : base + top);
    depthMm = Math.max(depthMm, dims.depthMm);
  }
  return { widthMm: Math.max(widthOf(false), widthOf(true)), heightMm, depthMm };
}

export interface ModuleHardwareCount {
  hinges: number;
  doors: number;
  slidePairs: number;
  slideLengthMm: number;
  gasStrutPairs: number;
  flapStayPairs: number;
  handles: number;
  pushLatches: number;
  /** Kits double rail (un par module à portes coulissantes). */
  slidingKits: number;
  /** Poignées cuvettes encastrées des vantaux coulissants. */
  flushPulls: number;
  wallRails: number;
  antiTipBrackets: number;
}

/** Quincaillerie d'un module : source unique pour le devis et la liste d'achats (mêmes quantités). */
export function countModuleHardware(mod: ModuleConfig, config: FurnitureConfig): ModuleHardwareCount {
  const dims = getEffectiveModuleDims(mod, config);
  const hingeEdges = moduleDoorHingeEdgesMm(mod, config);
  // Un coffre sous un rampant n'a ni couvercle ni façade : il s'équipe comme une niche.
  const ft = mod.exterior.frontType === 'coffre' && !isLidChest(mod, config) ? 'niche' : mod.exterior.frontType;
  const c: ModuleHardwareCount = {
    hinges: 0,
    doors: 0,
    slidePairs: 0,
    slideLengthMm: drawerSlideLengthMm(moduleDrawerDepthMm(mod, config)),
    gasStrutPairs: 0,
    flapStayPairs: 0,
    handles: 0,
    pushLatches: 0,
    slidingKits: 0,
    flushPulls: 0,
    wallRails: 0,
    antiTipBrackets: 0,
  };
  if (ft === 'coffre') {
    c.gasStrutPairs = 1;
    c.hinges = 2;
  } else if (hingeEdges.length > 0) {
    c.doors = hingeEdges.length;
    c.hinges = hingeEdges.reduce((acc, edge) => acc + hingesPerDoor(edge), 0);
  } else if (ft === 'abattant') {
    c.doors = 1;
    c.hinges = 2;
    c.flapStayPairs = 1;
  } else if (ft === 'tiroirs_2') {
    c.slidePairs = 2;
  } else if (ft === 'tiroirs_3') {
    c.slidePairs = 3;
  }
  if (mod.interior.innerDrawerTray) c.slidePairs += 1;
  if (ft !== 'niche') {
    const faces = ft === 'double_porte' ? 2 : ft === 'tiroirs_3' ? 3 : ft === 'tiroirs_2' ? 2 : 1;
    if (mod.exterior.handleStyle === 'push_open') c.pushLatches = faces;
    else c.handles = faces;
  }
  if (ft === 'coulissantes') {
    // Deux vantaux sur double rail : pas de charnière ; poignées cuvettes, car les vantaux se croisent.
    c.doors = 2;
    c.slidingKits = 1;
    c.flushPulls = 2;
    c.handles = 0;
    c.pushLatches = 0;
  }
  if (mod.level === 'upper_wall') c.wallRails = 1;
  else if (mod.level === 'column' || dims.heightMm >= 1400) c.antiTipBrackets = 2;
  return c;
}

/** Format de panneau de référence d'un matériau (identique chez toutes les enseignes du catalogue). */
export function referenceBoardMm(materialId: CutPiece['materialId']): { lengthMm: number; widthMm: number } {
  const offer = SUPPLIERS_CATALOG.leroy_merlin.offers[materialId];
  return { lengthMm: offer.boardLengthMm, widthMm: offer.boardWidthMm };
}

export function applyMansardToConfig(
  config: FurnitureConfig,
  enabled: boolean,
  leftHeightMm: number,
  rightHeightMm: number,
): FurnitureConfig {
  const startH = clampMm(leftHeightMm, 300, 2400);
  const endH = clampMm(rightHeightMm, 300, 2400);
  const mainGroundMods = config.modules.filter((m) => (m.wing ?? 'main') === 'main' && m.level !== 'upper_wall');
  const totalW = mainGroundMods.reduce((acc, m) => acc + m.widthMm, 0) || 1;
  let cursor = 0;

  const modules = config.modules.map((m) => {
    if ((m.wing ?? 'main') !== 'main' || m.level === 'upper_wall') {
      return enabled ? m : { ...m, slopeEnabled: false };
    }
    if (!enabled) {
      return { ...m, slopeEnabled: false, slopeLeftHeightMm: undefined, slopeRightHeightMm: undefined };
    }
    const f0 = cursor / totalW;
    const f1 = (cursor + m.widthMm) / totalW;
    cursor += m.widthMm;
    const mLeft = Math.round(startH + (endH - startH) * f0);
    const mRight = Math.round(startH + (endH - startH) * f1);
    return {
      ...m,
      slopeEnabled: true,
      slopeLeftHeightMm: mLeft,
      slopeRightHeightMm: mRight,
    };
  });

  return {
    ...config,
    mansardEnabled: enabled,
    mansardLeftHeightMm: startH,
    mansardRightHeightMm: endH,
    modules,
  };
}

export function distributeTotalWidthMm(modules: ModuleConfig[], targetTotalMm: number): ModuleConfig[] {
  if (modules.length === 0) return [];
  const currentSum = modules.reduce((acc, m) => acc + Math.max(m.constraints.minWidthMm, m.widthMm), 0);
  let remaining = Math.round(targetTotalMm);

  return modules.map((mod, idx) => {
    if (idx === modules.length - 1) {
      return {
        ...mod,
        widthMm: Math.max(mod.constraints.minWidthMm, Math.min(mod.constraints.maxWidthMm, remaining)),
      };
    }
    const ratio = currentSum > 0 ? mod.widthMm / currentSum : 1 / modules.length;
    const raw = Math.round(targetTotalMm * ratio);
    const clamped = Math.max(mod.constraints.minWidthMm, Math.min(mod.constraints.maxWidthMm, raw));
    remaining -= clamped;
    return { ...mod, widthMm: clamped };
  });
}

export function getMainLinearWidthMm(config: FurnitureConfig): number {
  const shape = config.layoutShape ?? 'linear';
  const mainMods =
    shape === 'linear' ? config.modules : config.modules.filter((m) => (m.wing ?? 'main') === 'main');
  const groundMods = mainMods.filter((m) => m.level !== 'upper_wall');
  const target = groundMods.length > 0 ? groundMods : mainMods;
  return target.reduce((acc, m) => acc + getEffectiveModuleDims(m, config).widthMm, 0);
}

export function validateConstraints(config: FurnitureConfig): ConstraintViolation[] {
  const violations: ConstraintViolation[] = [];
  const shape = config.layoutShape ?? 'linear';
  const totalW = getMainLinearWidthMm(config);

  if (Math.abs(totalW - config.totalWidthMm) > 2) {
    violations.push({
      severity: 'warning',
      message: `Somme des modules principaux (${totalW} mm) différente de la cible (${config.totalWidthMm} mm).`,
    });
  }

  if (shape !== 'linear') {
    const rightCount = config.modules.filter((m) => m.wing === 'right').length;
    const leftCount = config.modules.filter((m) => m.wing === 'left').length;
    const filler = config.cornerFillerMm ?? 50;
    if (rightCount === 0 && (shape === 'l_shape' || shape === 'u_shape')) {
      violations.push({
        severity: 'warning',
        message: 'Configuration en angle active sans module sur le retour droit : assignez au moins un caisson au « Retour Droit 90° ».',
      });
    }
    if (shape === 'u_shape' && leftCount === 0) {
      violations.push({
        severity: 'warning',
        message: 'Configuration en U active sans module sur le retour gauche : assignez un caisson au « Retour Gauche 90° ».',
      });
    }
    if (filler < 35) {
      violations.push({
        severity: 'warning',
        message: `Fileur d'angle (${filler} mm) inférieur à 35 mm : risque de collision entre poignées à 90°.`,
      });
    }
  }

  for (const mod of config.modules) {
    const dims = getEffectiveModuleDims(mod, config);
    if (mod.widthMm < mod.constraints.minWidthMm || mod.widthMm > mod.constraints.maxWidthMm) {
      violations.push({
        moduleId: mod.id,
        severity: 'error',
        message: `${mod.name} : largeur ${mod.widthMm} mm hors contrainte [${mod.constraints.minWidthMm}–${mod.constraints.maxWidthMm} mm].`,
      });
    }
    if (!config.syncDimensions && (mod.heightMm < mod.constraints.minHeightMm || mod.heightMm > mod.constraints.maxHeightMm)) {
      violations.push({
        moduleId: mod.id,
        severity: 'error',
        message: `${mod.name} : hauteur ${mod.heightMm} mm hors contrainte [${mod.constraints.minHeightMm}–${mod.constraints.maxHeightMm} mm].`,
      });
    }
    if (!config.syncDimensions && (mod.depthMm < mod.constraints.minDepthMm || mod.depthMm > mod.constraints.maxDepthMm)) {
      violations.push({
        moduleId: mod.id,
        severity: 'error',
        message: `${mod.name} : profondeur ${mod.depthMm} mm hors contrainte [${mod.constraints.minDepthMm}–${mod.constraints.maxDepthMm} mm].`,
      });
    }
    if (mod.exterior.frontType === 'double_porte' && dims.widthMm < 600) {
      violations.push({
        moduleId: mod.id,
        severity: 'warning',
        message: `${mod.name} : double porte recommandée à partir de 600 mm (actuel ${dims.widthMm} mm).`,
      });
    }
    if (mod.exterior.frontType === 'coffre' && dims.heightMm > 700) {
      violations.push({
        moduleId: mod.id,
        severity: 'warning',
        message: `${mod.name} : un coffre > 700 mm rend l'accès au fond difficile.`,
      });
    }
    if (mod.exterior.frontType === 'coffre' && !isLidChest(mod, config)) {
      violations.push({
        moduleId: mod.id,
        severity: 'warning',
        message: `${mod.name} : un couvercle relevable ne s'ouvre pas sous un rampant. Le compartiment est débité ouvert ; choisissez une porte ou des tiroirs.`,
      });
    }
    if ((mod.exterior.frontType === 'tiroirs_2' || mod.exterior.frontType === 'tiroirs_3') && mod.interior.verticalDividers > 0) {
      violations.push({
        moduleId: mod.id,
        severity: 'error',
        message: `${mod.name} : les tiroirs prennent toute la largeur et traverseraient le séparateur vertical. Retirez le séparateur ou changez de façade.`,
      });
    }
    if ((mod.exterior.frontType === 'tiroirs_2' || mod.exterior.frontType === 'tiroirs_3' || mod.interior.innerDrawerTray) &&
      moduleDrawerDepthMm(mod, config) < 250) {
      violations.push({
        moduleId: mod.id,
        severity: 'error',
        message: `${mod.name} : profondeur utile ${moduleDrawerDepthMm(mod, config)} mm, trop faible pour une coulisse de tiroir (250 mm minimum).`,
      });
    }
    if (mod.exterior.frontType === 'coulissantes') {
      const slope = getModuleSlopeHeights(mod, config, dims.heightMm);
      for (const v of slidingDoorChecks({
        moduleName: mod.name,
        moduleWidthMm: dims.widthMm,
        innerWidthMm: Math.max(100, dims.widthMm - 2 * config.visibleThicknessMm),
        carcassDepthMm: moduleCarcassDepthMm(mod, config, dims.depthMm),
        backPanelMm: backPanelThicknessMm(config),
        frontThicknessMm: config.frontThicknessMm,
        wardrobeRod: Boolean(mod.interior.wardrobeRod),
        sloped: slope.isSloped,
      })) {
        violations.push({ moduleId: mod.id, ...v });
      }
      if (mod.interior.innerDrawerTray || mod.interior.trouserRack) {
        const innerW = Math.max(100, dims.widthMm - 2 * config.visibleThicknessMm);
        const divs = mod.interior.verticalDividers;
        const pulledW = Math.floor((innerW - divs * config.hiddenThicknessMm) / (divs + 1)) - 26;
        const openingW = innerW - slidingLeafSizeMm(innerW, 1000).widthMm;
        const what = mod.interior.innerDrawerTray ? 'le tiroir intérieur' : 'le porte-pantalons';
        if (pulledW > openingW) {
          violations.push({
            moduleId: mod.id,
            severity: 'error',
            message: `${mod.name} : ${what} (${pulledW} mm) ne passe pas dans l'ouverture d'une porte coulissante (${openingW} mm). Ajoutez un séparateur vertical ou retirez cet équipement.`,
          });
        }
      }
    }
  }

  // Pièces plus grandes que le panneau du commerce : impossibles à débiter d'un seul tenant.
  const seen = new Set<string>();
  for (const piece of buildCutList(config)) {
    if (seen.has(piece.code)) continue;
    seen.add(piece.code);
    const board = referenceBoardMm(piece.materialId);
    const fitsStraight = piece.lengthMm <= board.lengthMm && piece.widthMm <= board.widthMm;
    const fitsRotated = piece.widthMm <= board.lengthMm && piece.lengthMm <= board.widthMm;
    const label = `${piece.moduleName} : ${piece.partName.toLowerCase()} ${piece.lengthMm}×${piece.widthMm} mm`;
    if (!fitsStraight && !fitsRotated) {
      violations.push({
        moduleId: config.modules.some((m) => m.id === piece.moduleId) ? piece.moduleId : undefined,
        severity: 'error',
        message: `${label} plus grande que le panneau ${board.lengthMm}×${board.widthMm} mm : réduisez la pièce ou choisissez un matériau en grand format.`,
      });
    } else if (!fitsStraight && piece.zone !== 'hidden' && MATERIALS_CATALOG[piece.materialId].pattern !== 'matte_solid') {
      violations.push({
        moduleId: config.modules.some((m) => m.id === piece.moduleId) ? piece.moduleId : undefined,
        severity: 'warning',
        message: `${label} ne tient qu'en travers du fil du bois : déverrouillez le sens du fil dans le calepinage ou changez de matériau.`,
      });
    }
  }

  return violations;
}

/**
 * Flèche d'un élément horizontal sous charge uniformément répartie (Euler-Bernoulli, appuis simples) :
 * δ = 5·W·L³ / (384·E·I), I = b·h³/12, multipliée par (1 + k_def) sous charge permanente (fluage).
 *
 * Charges : « Charge cible » d'un module = charge par niveau, répartie sur ses travées au prorata de
 * leur largeur. Exception « assise » (80 kg) : une personne peut s'asseoir sur une seule travée, le
 * plateau reçoit alors toute la charge (de courte durée, sans fluage), les tablettes 30 kg de rangement.
 */
const SEAT_LOAD_KG = 80;
const STORAGE_UNDER_SEAT_KG = 30;

function deflectionMm(loadKg: number, spanMm: number, depthMm: number, thicknessMm: number, youngMPa: number): number {
  const I = (depthMm * thicknessMm ** 3) / 12;
  return (5 * loadKg * 9.81 * spanMm ** 3) / (384 * youngMPa * I);
}

export function computeStructuralChecks(config: FurnitureConfig): StructuralCheck[] {
  return config.modules.map((mod) => {
    const dims = getEffectiveModuleDims(mod, config);
    const tVis = config.visibleThicknessMm;
    const tHid = config.hiddenThicknessMm;
    const dividers = Math.max(0, mod.interior.verticalDividers);
    const bays = dividers + 1;
    const innerW = Math.max(100, dims.widthMm - 2 * tVis);
    const bayW = Math.max(100, (innerW - dividers * tHid) / bays);
    const carcassD = moduleCarcassDepthMm(mod, config, dims.depthMm);
    const isSeat = mod.constraints.loadTargetKg === SEAT_LOAD_KG;
    const isLid = isLidChest(mod, config);
    const isOpen = mod.exterior.frontType === 'niche';

    const elements: Array<{ name: string; materialId: CutPiece['materialId']; t: number; depth: number; loadKg: number; permanent: boolean }> = [
      {
        name: isLid ? 'Couvercle' : 'Plateau',
        materialId: isLid ? config.frontMaterialId : config.visibleMaterialId,
        t: isLid ? config.frontThicknessMm : tVis,
        depth: isLid ? dims.depthMm : carcassD,
        loadKg: isSeat ? mod.constraints.loadTargetKg : (mod.constraints.loadTargetKg * bayW) / innerW,
        permanent: !isSeat,
      },
    ];
    if (mod.interior.shelvesCount > 0) {
      const levelKg = isSeat ? STORAGE_UNDER_SEAT_KG : mod.constraints.loadTargetKg;
      elements.push({
        name: 'Tablette',
        materialId: isOpen ? config.visibleMaterialId : config.hiddenMaterialId,
        t: isOpen ? tVis : tHid,
        depth: Math.max(140, carcassD - moduleSlidingTrackMm(mod, config) - 30),
        loadKg: (levelKg * bayW) / innerW,
        permanent: true,
      });
    }

    let worst: (StructuralCheck & { ratio: number }) | null = null;
    for (const el of elements) {
      const mat = MATERIALS_CATALOG[el.materialId];
      const instant = deflectionMm(el.loadKg, bayW, el.depth, el.t, mat.youngModulusMPa);
      const finalSag = instant * (el.permanent ? 1 + mat.creepFactor : 1);
      const estimatedSagMm = Math.round(finalSag * 100) / 100;
      const maxAllowedSagMm = Math.round((bayW / 300) * 100) / 100;
      const ratio = finalSag / (bayW / 300);
      const loadLabel = `${Math.round(el.loadKg)} kg${el.permanent ? ', fluage inclus' : ''}`;
      let status: StructuralCheck['status'] = 'ok';
      let message = `${el.name} ${el.t} mm (${mat.name}) : flèche ${estimatedSagMm.toFixed(2)} mm ≤ limite ${maxAllowedSagMm.toFixed(2)} mm (L/300, ${loadLabel}).`;
      if (ratio > 1.35) {
        status = 'critical';
        message = `${el.name} ${el.t} mm (${mat.name}) : flèche ${estimatedSagMm.toFixed(2)} mm critique (> ${maxAllowedSagMm.toFixed(2)} mm, ${loadLabel}). Épaississez-la (≥ ${el.t + 4} mm) ou ajoutez un séparateur vertical.`;
      } else if (ratio > 1) {
        status = 'warning';
        message = `${el.name} ${el.t} mm (${mat.name}) : flèche ${estimatedSagMm.toFixed(2)} mm limite (cible ≤ ${maxAllowedSagMm.toFixed(2)} mm, ${loadLabel}). Un renfort ou un séparateur est conseillé.`;
      }
      if (!worst || ratio > worst.ratio) {
        worst = {
          moduleId: mod.id,
          moduleName: mod.name,
          elementName: el.name,
          spanMm: Math.round(bayW),
          thicknessMm: el.t,
          loadKg: Math.round(el.loadKg),
          estimatedSagMm,
          maxAllowedSagMm,
          status,
          message,
          ratio,
        };
      }
    }

    const { ratio: _ratio, ...check } = worst!;
    if (mod.level === 'upper_wall') {
      const estWallKg = Math.round(mod.constraints.loadTargetKg + (dims.widthMm * dims.heightMm) / 38000);
      check.message += ` · Fixation murale rail : ${estWallKg} kg (chevilles Ø8 obligatoires).`;
    } else if (mod.level === 'column' || dims.heightMm >= 1400) {
      check.message += ` · Colonne haute : 2 équerres anti-basculement incluses.`;
    }
    return check;
  });
}

/** Hauteur maximale d'un caisson de tiroir (la façade, elle, garde toute sa hauteur). */
export const DRAWER_BOX_MAX_HEIGHT_MM = 250;

export function buildCutList(config: FurnitureConfig): CutPiece[] {
  const pieces: CutPiece[] = [];
  const tVis = config.visibleThicknessMm;
  const tFront = config.frontThicknessMm;
  const tHid = config.hiddenThicknessMm;
  const gap = config.gapMm;

  const visName = MATERIALS_CATALOG[config.visibleMaterialId].name;
  const frontName = MATERIALS_CATALOG[config.frontMaterialId].name;
  const hidName = MATERIALS_CATALOG[config.hiddenMaterialId].name;
  const hdfName = MATERIALS_CATALOG.hdf_3mm.name;
  const edgeMult = config.edgeBanding === 'brut' ? 0 : 1;
  /** Périmètre complet d'une façade (4 chants), en mètres, pour `qty` pièces. */
  const perimeterM = (lengthMm: number, widthMm: number, qty = 1) => (edgeMult * qty * 2 * (lengthMm + widthMm)) / 1000;

  /** Caissons de tiroir réels : 2 côtés, avant + arrière, fond HDF rainuré (8 mm par côté). */
  const pushDrawerBoxes = (
    mod: ModuleConfig,
    codeBase: string,
    label: string,
    count: number,
    openingWidthMm: number,
    boxHeightMm: number,
    slideLengthMm: number,
  ) => {
    const boxW = Math.max(120, openingWidthMm - 26); // 13 mm par coulisse à billes
    const boxH = Math.max(60, Math.round(boxHeightMm));
    const common = { moduleId: mod.id, moduleName: mod.name, zone: 'hidden' as const, edgeBandingMeters: 0 };
    pieces.push({
      ...common,
      code: `${codeBase}L`,
      partName: `${label} : côtés`,
      materialId: config.hiddenMaterialId,
      materialName: hidName,
      qty: 2 * count,
      lengthMm: slideLengthMm,
      widthMm: boxH,
      thicknessMm: tHid,
      note: `Coulisses ${slideLengthMm} mm · rainure de fond 8 mm à 10 mm du bas`,
    });
    pieces.push({
      ...common,
      code: `${codeBase}A`,
      partName: `${label} : avant & arrière`,
      materialId: config.hiddenMaterialId,
      materialName: hidName,
      qty: 2 * count,
      lengthMm: Math.max(80, boxW - 2 * tHid),
      widthMm: boxH,
      thicknessMm: tHid,
      note: `Entre les côtés · caisson extérieur ${boxW} mm (jeu coulisses 13 mm/côté)`,
    });
    pieces.push({
      ...common,
      code: `${codeBase}F`,
      partName: `${label} : fonds`,
      materialId: 'hdf_3mm',
      materialName: hdfName,
      qty: count,
      lengthMm: Math.max(80, boxW - 2 * tHid + 16),
      widthMm: Math.max(80, slideLengthMm - 2 * tHid + 16),
      thicknessMm: 3,
      note: 'Glissé dans la rainure de 8 mm',
    });
  };

  config.modules.forEach((mod, idx) => {
    const prefix = `M${idx + 1}`;
    const dims = getEffectiveModuleDims(mod, config);
    const slope = getModuleSlopeHeights(mod, config, dims.heightMm);
    const effectiveMaxH = slope.maxHeightMm;
    const innerW = Math.max(100, dims.widthMm - 2 * tVis);
    const isLid = isLidChest(mod, config);
    const cheeks = moduleCheekHeightsMm(mod, config);
    const lowestCheek = Math.min(cheeks.leftMm, cheeks.rightMm);
    // Entre le fond (épaisseur cachée) et le plateau (épaisseur visible) ; jusqu'au couvercle pour un coffre.
    const topT = isLid ? 0 : tVis;
    const innerH = Math.max(100, lowestCheek - topT - tHid);
    const frontD = moduleCarcassDepthMm(mod, config, dims.depthMm);
    const cheekDrilling = (cheekMm: number) =>
      cheekMachining({
        cheekMm,
        lowestCheekMm: lowestCheek,
        depthMm: frontD,
        bottomMm: tHid,
        topMm: topT,
        trackMm: moduleSlidingTrackMm(mod, config),
        bevelAngleDeg: slope.bevelAngleDeg,
        method: resolveAssemblyMethod(config),
        avoidYsMm: moduleHingePlateYsMm(mod, config),
      });
    // Tablettes et séparateurs s'arrêtent derrière le double rail des portes coulissantes.
    const interiorD = frontD - moduleSlidingTrackMm(mod, config);
    const plumbing = mod.interior.plumbingCutout && mod.interior.plumbingCutout !== 'none' ? mod.interior.plumbingCutout : null;
    const plumbingLabel = plumbing ? ` · Encoche plomberie 140×140 mm (${plumbing})` : '';

    // 1. Side cheeks (Joues) — split left/right when mansard slope differs
    if (slope.isSloped) {
      pieces.push({
        code: `${prefix}-JG`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: 'Joue gauche sous-pente',
        zone: 'visible',
        materialId: config.visibleMaterialId,
        materialName: visName,
        qty: 1,
        lengthMm: slope.leftHeightMm,
        widthMm: frontD,
        thicknessMm: tVis,
        edgeBandingMeters: edgeMult * ((slope.leftHeightMm + frontD) / 1000),
        edgeSides: { top: edgeMult > 0, bottom: false, left: edgeMult > 0, right: false },
        bevelAngleDeg: slope.bevelAngleDeg,
        cutShape: 'mitre',
        cheek: cheekDrilling(slope.leftHeightMm),
        note: `Coupe haute biaise ${slope.bevelAngleDeg}°`,
      });
      pieces.push({
        code: `${prefix}-JD`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: 'Joue droite sous-pente',
        zone: 'visible',
        materialId: config.visibleMaterialId,
        materialName: visName,
        qty: 1,
        lengthMm: slope.rightHeightMm,
        widthMm: frontD,
        thicknessMm: tVis,
        edgeBandingMeters: edgeMult * ((slope.rightHeightMm + frontD) / 1000),
        edgeSides: { top: edgeMult > 0, bottom: false, left: edgeMult > 0, right: false },
        bevelAngleDeg: slope.bevelAngleDeg,
        cutShape: 'mitre',
        cheek: cheekDrilling(slope.rightHeightMm),
        note: `Coupe haute biaise ${slope.bevelAngleDeg}°`,
      });
    } else {
      pieces.push({
        code: `${prefix}-J`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: 'Joues verticales latérales',
        zone: 'visible',
        materialId: config.visibleMaterialId,
        materialName: visName,
        qty: 2,
        lengthMm: cheeks.leftMm,
        widthMm: frontD,
        thicknessMm: tVis,
        edgeBandingMeters: edgeMult * 2 * ((cheeks.leftMm + frontD) / 1000),
        edgeSides: { top: edgeMult > 0, bottom: false, left: edgeMult > 0, right: false },
        cheek: cheekDrilling(cheeks.leftMm),
        note: isLid ? 'Arasées sous le couvercle · arêtes poncées' : 'Arêtes poncées',
      });
    }

    // 2. Top panel or lift-up lid + front chest panel
    if (isLid) {
      // Façade fixe entre les joues, posée sur le fond, au jeu près sous le couvercle.
      const chestFrontH = Math.max(100, cheeks.leftMm - tHid - gap);
      pieces.push({
        code: `${prefix}-C`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: 'Couvercle coffre relevable',
        zone: 'front',
        materialId: config.frontMaterialId,
        materialName: frontName,
        qty: 1,
        lengthMm: dims.widthMm,
        widthMm: dims.depthMm,
        thicknessMm: tFront,
        edgeBandingMeters: edgeMult * (2 * (dims.widthMm + dims.depthMm) / 1000),
        edgeSides: { top: edgeMult > 0, bottom: edgeMult > 0, left: edgeMult > 0, right: edgeMult > 0 },
        hingeSide: 'bottom',
        note: 'Recouvrement complet sur joues',
      });
      pieces.push({
        code: `${prefix}-FA`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: 'Façade fixe coffre',
        zone: 'front',
        materialId: config.frontMaterialId,
        materialName: frontName,
        qty: 1,
        lengthMm: innerW,
        widthMm: chestFrontH,
        thicknessMm: tFront,
        edgeBandingMeters: perimeterM(innerW, chestFrontH),
        edgeSides: { top: edgeMult > 0, bottom: edgeMult > 0, left: edgeMult > 0, right: edgeMult > 0 },
        note: 'Entre les joues, posée sur le fond',
      });
    } else {
      const topHypotenuse = slope.isSloped
        ? Math.round(Math.hypot(innerW, Math.abs(slope.leftHeightMm - slope.rightHeightMm)))
        : innerW;
      pieces.push({
        code: `${prefix}-H`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: slope.isSloped ? 'Plateau rampant sous-pente' : 'Plateau supérieur',
        zone: 'visible',
        materialId: config.visibleMaterialId,
        materialName: visName,
        qty: 1,
        lengthMm: topHypotenuse,
        widthMm: frontD,
        thicknessMm: tVis,
        edgeBandingMeters: edgeMult * (topHypotenuse / 1000),
        edgeSides: { top: false, bottom: edgeMult > 0, left: false, right: false },
        bevelAngleDeg: slope.bevelAngleDeg || undefined,
        cutShape: slope.isSloped ? 'mitre' : 'rect',
        note: slope.isSloped
          ? `Coupe d'onglet ${slope.bevelAngleDeg}° (sous-pente)`
          : 'Entre 2 joues',
      });
    }

    // 3. Bottom hidden structural panel
    pieces.push({
      code: `${prefix}-F`,
      moduleId: mod.id,
      moduleName: mod.name,
      partName: 'Fond bas structurel',
      zone: 'hidden',
      materialId: config.hiddenMaterialId,
      materialName: hidName,
      qty: 1,
      lengthMm: innerW,
      widthMm: frontD,
      thicknessMm: tHid,
      edgeBandingMeters: edgeMult * (innerW / 1000),
      edgeSides: { top: false, bottom: edgeMult > 0, left: false, right: false },
      note: `Zone économique cachée${plumbingLabel}`,
    });

    // 4. Rear structural cleat
    pieces.push({
      code: `${prefix}-T`,
      moduleId: mod.id,
      moduleName: mod.name,
      partName: 'Traverse arrière de rigidité',
      zone: 'hidden',
      materialId: config.hiddenMaterialId,
      materialName: hidName,
      qty: 1,
      lengthMm: innerW,
      widthMm: 70,
      thicknessMm: tHid,
      edgeBandingMeters: 0,
      note: 'Équerrage & reprise de charge',
    });

    // 5. Optional back panel
    if (config.backPanelType !== 'none') {
      pieces.push({
        code: `${prefix}-D`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: config.backPanelType === 'hdf_3mm' ? 'Panneau fond arrière HDF 3mm' : 'Fond arrière structurel',
        zone: 'hidden',
        materialId: config.backPanelType === 'hdf_3mm' ? 'hdf_3mm' : config.hiddenMaterialId,
        materialName: config.backPanelType === 'hdf_3mm' ? hdfName : hidName,
        qty: 1,
        lengthMm: innerW + 10,
        widthMm: (isLid ? cheeks.leftMm : effectiveMaxH) - 10,
        thicknessMm: config.backPanelType === 'hdf_3mm' ? 3 : tHid,
        edgeBandingMeters: 0,
        bevelAngleDeg: slope.bevelAngleDeg || undefined,
        cutShape: slope.isSloped ? 'trapezoid' : 'rect',
        slopeLeftMm: slope.isSloped ? slope.leftHeightMm - 10 : undefined,
        slopeRightMm: slope.isSloped ? slope.rightHeightMm - 10 : undefined,
        note: `${slope.isSloped ? `Découpe trapèze ${slope.leftHeightMm}→${slope.rightHeightMm} mm (${slope.bevelAngleDeg}°) · ` : ''}${mod.constraints.cableAccess ? 'Avec perçage passe-câble Ø60 mm' : 'Cloué à l’arrière'}${plumbingLabel}`,
      });
    }

    // 6. Fronts (Doors / Drawers / Flap)
    // Sens du fil = longueur de débit : le grand côté sur les portes et les vantaux (comme dans la vue 3D),
    // horizontal sur les abattants et les façades de tiroirs.
    if (mod.exterior.frontType === 'porte_gauche' || mod.exterior.frontType === 'porte_droite' || mod.exterior.frontType === 'abattant') {
      const isFlap = mod.exterior.frontType === 'abattant';
      const doorW = Math.max(120, dims.widthMm - 2 * gap);
      const doorH = Math.max(120, effectiveMaxH - 2 * gap);
      const upright = !isFlap && isDoorGrainVertical(doorW, doorH);
      pieces.push({
        code: `${prefix}-P`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: isFlap ? 'Façade abattant' : 'Porte battante simple',
        zone: 'front',
        materialId: config.frontMaterialId,
        materialName: frontName,
        qty: 1,
        lengthMm: upright ? doorH : doorW,
        widthMm: upright ? doorW : doorH,
        thicknessMm: tFront,
        heightAlongLength: upright,
        hingeSide: isFlap ? 'bottom' : mod.exterior.frontType === 'porte_droite' ? 'right' : 'left',
        edgeBandingMeters: perimeterM(doorW, doorH),
        edgeSides: { top: edgeMult > 0, bottom: edgeMult > 0, left: edgeMult > 0, right: edgeMult > 0 },
        bevelAngleDeg: slope.bevelAngleDeg || undefined,
        cutShape: slope.isSloped ? 'trapezoid' : 'rect',
        slopeLeftMm: slope.isSloped ? Math.max(120, slope.leftHeightMm - 2 * gap) : undefined,
        slopeRightMm: slope.isSloped ? Math.max(120, slope.rightHeightMm - 2 * gap) : undefined,
        note: `${slope.isSloped ? `Façade trapèze ${slope.bevelAngleDeg}° · ` : ''}Style ${mod.exterior.doorStyle} · jeu ${gap} mm`,
      });
    } else if (mod.exterior.frontType === 'double_porte' && slope.isSloped) {
      // Sous un rampant les deux vantaux diffèrent : chacun son trapèze, du côté extérieur au milieu.
      const leafW = Math.max(120, Math.floor((dims.widthMm - 3 * gap) / 2));
      const midH = Math.round((slope.leftHeightMm + slope.rightHeightMm) / 2);
      for (const side of ['left', 'right'] as const) {
        const leftMm = Math.max(120, (side === 'left' ? slope.leftHeightMm : midH) - 2 * gap);
        const rightMm = Math.max(120, (side === 'left' ? midH : slope.rightHeightMm) - 2 * gap);
        const leafH = Math.max(leftMm, rightMm);
        const upright = isDoorGrainVertical(leafW, leafH);
        pieces.push({
          code: `${prefix}-${side === 'left' ? 'P2G' : 'P2D'}`,
          moduleId: mod.id,
          moduleName: mod.name,
          partName: side === 'left' ? 'Vantail gauche sous-pente' : 'Vantail droit sous-pente',
          zone: 'front',
          materialId: config.frontMaterialId,
          materialName: frontName,
          qty: 1,
          lengthMm: upright ? leafH : leafW,
          widthMm: upright ? leafW : leafH,
          thicknessMm: tFront,
          heightAlongLength: upright,
          hingeSide: side,
          edgeBandingMeters: perimeterM(leafW, leafH),
          edgeSides: { top: edgeMult > 0, bottom: edgeMult > 0, left: edgeMult > 0, right: edgeMult > 0 },
          bevelAngleDeg: slope.bevelAngleDeg || undefined,
          cutShape: 'trapezoid',
          slopeLeftMm: leftMm,
          slopeRightMm: rightMm,
          note: `Découpe trapèze ${leftMm}→${rightMm} mm (${slope.bevelAngleDeg}°) · Style ${mod.exterior.doorStyle} · jeu central ${gap} mm`,
        });
      }
    } else if (mod.exterior.frontType === 'double_porte') {
      const leafW = Math.max(120, Math.floor((dims.widthMm - 3 * gap) / 2));
      const leafH = Math.max(120, dims.heightMm - 2 * gap);
      const upright = isDoorGrainVertical(leafW, leafH);
      pieces.push({
        code: `${prefix}-P2`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: 'Vantaux double porte',
        zone: 'front',
        materialId: config.frontMaterialId,
        materialName: frontName,
        qty: 2,
        lengthMm: upright ? leafH : leafW,
        widthMm: upright ? leafW : leafH,
        thicknessMm: tFront,
        heightAlongLength: upright,
        hingeSide: 'left',
        edgeBandingMeters: perimeterM(leafW, leafH, 2),
        edgeSides: { top: edgeMult > 0, bottom: edgeMult > 0, left: edgeMult > 0, right: edgeMult > 0 },
        note: `Style ${mod.exterior.doorStyle} · jeu central ${gap} mm`,
      });
    } else if (mod.exterior.frontType === 'tiroirs_2' || mod.exterior.frontType === 'tiroirs_3') {
      const count = mod.exterior.frontType === 'tiroirs_3' ? 3 : 2;
      // Façades droites : sous un rampant elles s'arrêtent au côté le plus bas, comme dans la vue 3D.
      const drawerH = Math.max(90, Math.floor((slope.minHeightMm - (count + 1) * gap) / count));
      const drawerFrontW = Math.max(120, dims.widthMm - 2 * gap);
      pieces.push({
        code: `${prefix}-TF`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: `Façades tiroirs (${count}×)`,
        zone: 'front',
        materialId: config.frontMaterialId,
        materialName: frontName,
        qty: count,
        lengthMm: drawerFrontW,
        widthMm: drawerH,
        thicknessMm: tFront,
        edgeBandingMeters: perimeterM(drawerFrontW, drawerH, count),
        edgeSides: { top: edgeMult > 0, bottom: edgeMult > 0, left: edgeMult > 0, right: edgeMult > 0 },
        note: `Style ${mod.exterior.doorStyle}`,
      });
      // Caissons : hauteur limitée par la façade, par la part de hauteur intérieure de chaque tiroir et à
      // 250 mm : au-delà, un tiroir plein est trop lourd pour ses coulisses et ses côtés ne tiennent plus.
      const boxH = Math.min(drawerH - 40, innerH / count - 30, DRAWER_BOX_MAX_HEIGHT_MM);
      pushDrawerBoxes(mod, `${prefix}-TC`, 'Caissons tiroirs', count, innerW, boxH, drawerSlideLengthMm(moduleDrawerDepthMm(mod, config)));
    }
    if (mod.exterior.frontType === 'coulissantes') {
      // Vantaux droits entre les joues, calés sur la hauteur intérieure la plus basse.
      const leaf = slidingLeafSizeMm(innerW, innerH);
      const upright = isDoorGrainVertical(leaf.widthMm, leaf.heightMm);
      pieces.push({
        code: `${prefix}-${SLIDING_LEAF_CODE}`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: 'Vantaux coulissants',
        zone: 'front',
        materialId: config.frontMaterialId,
        materialName: frontName,
        qty: 2,
        lengthMm: upright ? leaf.heightMm : leaf.widthMm,
        widthMm: upright ? leaf.widthMm : leaf.heightMm,
        thicknessMm: tFront,
        heightAlongLength: upright,
        edgeBandingMeters: perimeterM(leaf.widthMm, leaf.heightMm, 2),
        edgeSides: { top: edgeMult > 0, bottom: edgeMult > 0, left: edgeMult > 0, right: edgeMult > 0 },
        note: `Style ${mod.exterior.doorStyle} · double rail ${slidingTrackDepthMm(tFront)} mm · recouvrement ${SLIDING_OVERLAP_MM} mm · poignées cuvettes`,
      });
    }

    // 7. Interior vertical dividers
    const dividers = mod.interior.verticalDividers;
    // Sous un rampant chaque séparateur s'arrête sous le plateau, à son aplomb, côté le plus haut de sa coupe biaise.
    // Le plateau s'aligne sur l'arête intérieure des joues, abaissée par le biais de la joue haute (cheekMachining).
    const slopeRad = (slope.bevelAngleDeg * Math.PI) / 180;
    const leftHigh = slope.leftHeightMm > slope.rightHeightMm;
    const topEdgeL = slope.leftHeightMm - (leftHigh ? tVis * Math.tan(slopeRad) : 0);
    const topEdgeR = slope.rightHeightMm - (leftHigh ? 0 : tVis * Math.tan(slopeRad));
    const bayW = (innerW - dividers * tHid) / (dividers + 1);
    const slopedDividerMm = (i: number) => {
      const x = leftHigh ? (i + 1) * bayW + i * tHid : (i + 1) * (bayW + tHid);
      return Math.max(100, Math.floor(topEdgeL + ((topEdgeR - topEdgeL) * x) / innerW - tVis / Math.cos(slopeRad)) - tHid);
    };
    const dividerRuns = slope.isSloped
      ? Array.from({ length: dividers }, (_, i) => ({
          code: dividers > 1 ? `${prefix}-S${i + 1}` : `${prefix}-S`,
          qty: 1,
          lengthMm: slopedDividerMm(i),
        }))
      : dividers > 0
        ? [{ code: `${prefix}-S`, qty: dividers, lengthMm: innerH }]
        : [];
    for (const run of dividerRuns) {
      pieces.push({
        code: run.code,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: 'Séparateur vertical intérieur',
        zone: 'hidden',
        materialId: config.hiddenMaterialId,
        materialName: hidName,
        qty: run.qty,
        lengthMm: run.lengthMm,
        widthMm: dividerJointLengthMm(frontD, moduleFrontInsetMm(mod, config)),
        thicknessMm: tHid,
        edgeBandingMeters: edgeMult * run.qty * (run.lengthMm / 1000),
        ...(slope.isSloped ? { bevelAngleDeg: slope.bevelAngleDeg, cutShape: 'mitre' as const } : {}),
        note: slope.isSloped ? `Coupe haute biaise ${slope.bevelAngleDeg}°` : 'Renfort de portée & compartimentage',
      });
    }

    // 8. Interior shelves
    if (mod.interior.shelvesCount > 0) {
      const shelfSpan = Math.max(100, Math.floor((innerW - mod.interior.verticalDividers * tHid) / (mod.interior.verticalDividers + 1)) - 2);
      const isOpen = mod.exterior.frontType === 'niche';
      pieces.push({
        code: `${prefix}-E`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: isOpen ? 'Tablettes visibles niche' : 'Tablettes intérieures réglables',
        zone: isOpen ? 'visible' : 'hidden',
        materialId: isOpen ? config.visibleMaterialId : config.hiddenMaterialId,
        materialName: isOpen ? visName : hidName,
        qty: mod.interior.shelvesCount * (mod.interior.verticalDividers + 1),
        lengthMm: shelfSpan,
        widthMm: Math.max(140, interiorD - 30),
        thicknessMm: isOpen ? tVis : tHid,
        edgeBandingMeters: edgeMult * mod.interior.shelvesCount * (mod.interior.verticalDividers + 1) * (shelfSpan / 1000),
        note: 'Sur taquets Ø5 mm',
      });
    }

    // 9. Inner drawer organizer tray (tiroir à l'anglaise derrière la porte)
    if (mod.interior.innerDrawerTray) {
      const bayW = Math.floor((innerW - mod.interior.verticalDividers * tHid) / (mod.interior.verticalDividers + 1));
      const behindDoor = ['porte_gauche', 'porte_droite', 'double_porte'].includes(mod.exterior.frontType);
      // Derrière une porte, des fourrures de 20 mm dégagent la coulisse des charnières.
      pushDrawerBoxes(
        mod,
        `${prefix}-TI`,
        'Tiroir intérieur à l’anglaise',
        1,
        bayW - (behindDoor ? 40 : 0),
        90,
        drawerSlideLengthMm(moduleDrawerDepthMm(mod, config)),
      );
    }
  });

  // Corner fillers for L / U layouts
  const shape = config.layoutShape ?? 'linear';
  if (shape !== 'linear') {
    const filler = clampMm(config.cornerFillerMm ?? 50, 20, 150);
    const hasRight = config.modules.some((m) => m.wing === 'right');
    const hasLeft = shape === 'u_shape' && config.modules.some((m) => m.wing === 'left');
    const wingHeight = (wing: 'right' | 'left') => {
      const heights = config.modules
        .filter((m) => m.level !== 'upper_wall' && ((m.wing ?? 'main') === wing || (m.wing ?? 'main') === 'main'))
        .map((m) => getEffectiveModuleDims(m, config).heightMm);
      return heights.length > 0 ? Math.min(...heights) : config.defaultHeightMm;
    };
    if (hasRight) {
      pieces.push({
        code: 'ANGLE-FIL-D',
        moduleId: 'corner-right',
        moduleName: 'Angle 90° Droit',
        partName: 'Fileur & tasseau d’angle droit 90°',
        zone: 'visible',
        materialId: config.visibleMaterialId,
        materialName: visName,
        qty: 2,
        lengthMm: wingHeight('right'),
        widthMm: filler,
        thicknessMm: tVis,
        edgeBandingMeters: edgeMult * (wingHeight('right') / 1000),
        note: `Jeu ouverture poignée angle (${filler} mm)`,
      });
    }
    if (hasLeft) {
      pieces.push({
        code: 'ANGLE-FIL-G',
        moduleId: 'corner-left',
        moduleName: 'Angle 90° Gauche',
        partName: 'Fileur & tasseau d’angle gauche 90°',
        zone: 'visible',
        materialId: config.visibleMaterialId,
        materialName: visName,
        qty: 2,
        lengthMm: wingHeight('left'),
        widthMm: filler,
        thicknessMm: tVis,
        edgeBandingMeters: edgeMult * (wingHeight('left') / 1000),
        note: `Jeu ouverture poignée angle (${filler} mm)`,
      });
    }
  }

  // Plinthes avant & arrière : modules posés au sol seulement (pas les meubles hauts), une par aile,
  // en plusieurs morceaux si l'aile dépasse la longueur du panneau.
  if (config.baseStyle === 'plinthe' && config.baseHeightMm >= 30) {
    const maxLen = referenceBoardMm(config.visibleMaterialId).lengthMm - 20;
    const wings: Array<{ wing: 'main' | 'right' | 'left'; code: string; label: string }> = [
      { wing: 'main', code: 'BASE-PL', label: '' },
      { wing: 'right', code: 'BASE-PL-D', label: ' (retour droit)' },
      { wing: 'left', code: 'BASE-PL-G', label: ' (retour gauche)' },
    ];
    for (const { wing, code, label } of wings) {
      const wingLen = config.modules
        .filter((m) => m.level !== 'upper_wall' && (shape === 'linear' ? true : (m.wing ?? 'main') === wing))
        .reduce((acc, m) => acc + getEffectiveModuleDims(m, config).widthMm, 0);
      if (wingLen <= 0 || (shape === 'linear' && wing !== 'main')) continue;
      const parts = Math.ceil(wingLen / maxLen);
      const partLen = Math.ceil(wingLen / parts);
      pieces.push({
        code,
        moduleId: 'base',
        moduleName: 'Socle / Plinthe',
        partName: `Plinthes avant & arrière en retrait${label}`,
        zone: 'visible',
        materialId: config.visibleMaterialId,
        materialName: visName,
        qty: 2 * parts,
        lengthMm: partLen,
        widthMm: config.baseHeightMm,
        thicknessMm: tVis,
        edgeBandingMeters: edgeMult * parts * (partLen / 1000),
        note: parts > 1 ? `En ${parts} morceaux par face (jonction sous une joue) · retrait 40 mm` : 'Retrait façade 40 mm',
      });
    }
  }

  return pieces;
}

export function calculateProjectCost(
  config: FurnitureConfig,
  cutList: CutPiece[],
  supplier: SupplierProfile = SUPPLIERS_CATALOG[config.selectedSupplier] ?? SUPPLIERS_CATALOG.leroy_merlin,
  hardwareOverride?: SupplierHardwareTariff,
  nestingBoardsOverride?: BoardLayout[],
): CostBreakdown {
  let totalEdgeMeters = 0;
  let woodMassKg = 0;
  for (const piece of cutList) {
    totalEdgeMeters += piece.edgeBandingMeters;
    const volM3 = (piece.lengthMm / 1000) * (piece.widthMm / 1000) * (piece.thicknessMm / 1000) * piece.qty;
    woodMassKg += volM3 * MATERIALS_CATALOG[piece.materialId].densityKgM3;
  }

  // Un seul algorithme de débit : le calepinage (celui affiché à l'écran) fixe le nombre de panneaux.
  const boards: BoardLayout[] =
    Array.isArray(nestingBoardsOverride) && nestingBoardsOverride.length > 0
      ? nestingBoardsOverride
      : computeInteractiveNesting(config, cutList, supplier);

  // Prix d'un panneau ajusté si l'épaisseur choisie diffère de celle vendue par l'enseigne.
  const priceScale = (selectedThick: number, offerThick: number) =>
    Math.max(0.6, Math.min(1.6, selectedThick / Math.max(1, offerThick)));
  const woodByZone = { visible: 0, front: 0, hidden: 0 };
  let totalCuts = 0;
  let cutServiceRaw = 0;
  const piecesCount = cutList.reduce((acc, p) => acc + p.qty, 0);
  const cutToSize = supplier.pricingMode === 'cut_to_size' && supplier.cutToSize ? supplier.cutToSize : null;
  if (cutToSize) {
    // Découpe à la cote : surface des pièces (minimum facturé par pièce) + part de chute + façonnage.
    // Pièces posées sur une chute en stock : bois déjà payé, ni facturé ni découpé par l'enseigne.
    let billedPieces = 0;
    for (const piece of splitCutListByStock(cutList, boards).toOrder) {
      const { qty } = piece;
      billedPieces += qty;
      const offer = supplier.offers[piece.materialId] ?? SUPPLIERS_CATALOG.leroy_merlin.offers[piece.materialId];
      const areaM2 = Math.max(cutToSize.minPieceAreaM2, (piece.lengthMm * piece.widthMm) / 1_000_000);
      woodByZone[piece.zone] +=
        qty * areaM2 * cutToSize.wasteFactor * offer.pricePerM2Eur * priceScale(piece.thicknessMm, offer.thicknessMm);
    }
    totalCuts = billedPieces;
    cutServiceRaw = billedPieces * cutToSize.perPieceEur;
  } else {
    for (const b of boards) {
      if (b.fromStock) continue;
      const offer = supplier.offers[b.materialId] ?? SUPPLIERS_CATALOG.leroy_merlin.offers[b.materialId];
      // Panneau mutualisé : son prix est réparti entre zones au prorata de la surface des pièces posées.
      const price = offer.pricePerBoardEur * priceScale(b.thicknessMm, offer.thicknessMm);
      const shares = boardZoneShares(b);
      woodByZone.visible += price * shares.visible;
      woodByZone.front += price * shares.front;
      woodByZone.hidden += price * shares.hidden;
      totalCuts += estimateBoardCuts(b, config.sawKerfMm);
    }
    cutServiceRaw = Math.max(0, totalCuts - supplier.freeCutsThreshold) * supplier.cutPricePerCutEur;
  }
  const woodVisibleEur = Math.round(woodByZone.visible * 100) / 100;
  const woodFrontEur = Math.round(woodByZone.front * 100) / 100;
  const woodHiddenEur = Math.round(woodByZone.hidden * 100) / 100;

  const totalWoodEur = Math.round((woodVisibleEur + woodFrontEur + woodHiddenEur) * 100) / 100;
  const cutServiceEur = Math.round(cutServiceRaw * 100) / 100;

  const edgeBandingEur =
    config.edgeBanding === 'brut'
      ? 0
      : Math.round(totalEdgeMeters * supplier.edgeBandingPerMeterEur * (config.edgeBanding === 'placage_bois' ? 1.35 : 1) * 100) / 100;

  const activeHwTariff: SupplierHardwareTariff =
    hardwareOverride ??
    (config.selectedHardwareSupplier && config.selectedHardwareSupplier !== 'same_as_wood'
      ? HARDWARE_SUPPLIERS_CATALOG[config.selectedHardwareSupplier]?.tariff ?? supplier.hardware
      : supplier.hardware);

  // Quincaillerie : mêmes quantités que la liste d'achats (countModuleHardware).
  let hardwareEur = activeHwTariff.screwsAndBracketsFlatEur;
  let hardwareMassKg = 1.2;

  for (const mod of config.modules) {
    const hw = countModuleHardware(mod, config);
    hardwareEur += (hw.hinges / 2) * activeHwTariff.hingePairEur;
    if (mod.interior.softClose) hardwareEur += hw.doors * activeHwTariff.softCloseUpgradeEur;
    // Compas d'abattant : prix d'une paire de vérins (pas de ligne dédiée dans les tarifs).
    hardwareEur += (hw.gasStrutPairs + hw.flapStayPairs) * activeHwTariff.gasStrutPairEur;
    hardwareEur += hw.slidePairs * activeHwTariff.drawerSlidePairEur;
    hardwareEur += hw.handles * activeHwTariff.handleUnitEur;
    hardwareMassKg += hw.hinges * 0.12 + (hw.gasStrutPairs + hw.flapStayPairs) * 0.8 + hw.slidePairs * 1.1;
    // Coulissantes : kit double rail (prix indicatif du fournisseur) + poignées cuvettes.
    hardwareEur += hw.slidingKits * (activeHwTariff.slidingDoorKitEur ?? DEFAULT_SLIDING_DOOR_KIT_EUR);
    hardwareEur += hw.flushPulls * activeHwTariff.handleUnitEur;
    hardwareMassKg += hw.slidingKits * 3.2;

    if (mod.interior.ledStrip) {
      hardwareEur += activeHwTariff.ledKitEur;
    }
    if (mod.interior.wardrobeRod) {
      hardwareEur += 18.5;
      hardwareMassKg += 0.9;
    }
    if (mod.interior.trouserRack) {
      hardwareEur += 48.0;
      hardwareMassKg += 2.4;
    }
    hardwareEur += hw.wallRails * 16.5 + (hw.antiTipBrackets / 2) * 6.5;
    hardwareMassKg += hw.wallRails * 1.1 + (hw.antiTipBrackets / 2) * 0.3;
    if (mod.exterior.doorStyle === 'verriere') {
      hardwareEur += 28; // Tempered glass insert allowance
      hardwareMassKg += 3.5;
    }
  }
  hardwareEur += joineryHardwareEur(config, activeHwTariff);

  if (config.baseStyle === 'pieds_bois' || config.baseStyle === 'pieds_epingle') {
    const legsCount = countBaseHardware(config).legsOrPads;
    hardwareEur += legsCount * activeHwTariff.legUnitEur;
    hardwareMassKg += legsCount * 0.6;
  }

  hardwareEur = Math.round(hardwareEur * 100) / 100;

  const isRawWood = MATERIALS_CATALOG[config.visibleMaterialId].category === 'bois_massif';
  const finishEur = isRawWood ? activeHwTariff.finishOilOrWaxEur : 0;

  // Panneaux à acheter (les chutes en stock sont déjà à l'atelier).
  const allBoards: PackedBoard[] = boards.filter((b) => !b.fromStock).map((b, idx) => ({
    boardIndex: idx + 1,
    zone: b.zone,
    materialId: b.materialId,
    materialName: b.materialName,
    boardLengthMm: b.boardLengthMm,
    boardWidthMm: b.boardWidthMm,
    thicknessMm: b.thicknessMm,
    usedAreaRatio: b.usedAreaRatio,
    wasteAreaRatio: b.wasteAreaRatio,
    strips: [
      {
        stripIndex: 1,
        usedLengthMm: b.boardLengthMm,
        capacityMm: b.boardLengthMm,
        items: b.pieces.map((p) => ({
          code: p.code,
          label: p.label,
          lengthMm: p.rotated ? p.widthMm : p.lengthMm,
          widthMm: p.rotated ? p.lengthMm : p.widthMm,
        })),
      },
    ],
  }));

  const totalUsedArea = boards.reduce((acc, b) => acc + b.pieces.reduce((pAcc, p) => pAcc + p.lengthMm * p.widthMm, 0), 0);
  const totalBoardArea = boards.reduce((acc, b) => acc + b.boardLengthMm * b.boardWidthMm, 0);
  const wastePercent = cutToSize
    ? Math.round((cutToSize.wasteFactor - 1) * 100)
    : totalBoardArea > 0
      ? Math.max(0, Math.round((1 - totalUsedArea / totalBoardArea) * 100))
      : 0;

  const totalProjectEur = Math.round((totalWoodEur + cutServiceEur + edgeBandingEur + hardwareEur + finishEur) * 100) / 100;

  return {
    woodVisibleEur,
    woodFrontEur,
    woodHiddenEur,
    totalWoodEur,
    totalCuts,
    cutServiceEur,
    edgeBandingEur,
    hardwareEur,
    finishEur,
    totalProjectEur,
    boardsCount: allBoards.length,
    wastePercent,
    estimatedWeightKg: Math.round((woodMassKg + hardwareMassKg) * 10) / 10,
    packedBoards: allBoards,
    cutToSize: cutToSize !== null,
    piecesCount,
  };
}

export function computeConsumablesBom(
  config: FurnitureConfig,
  cutList: CutPiece[],
  cost: CostBreakdown,
): ConsumablesBom {
  const visMat = MATERIALS_CATALOG[config.visibleMaterialId];
  const frontMat = MATERIALS_CATALOG[config.frontMaterialId];
  const needsWoodFinish =
    visMat.category === 'bois_massif' ||
    visMat.id === 'contreplaque_bouleau' ||
    frontMat.category === 'bois_massif' ||
    frontMat.id === 'laque_sauge' ||
    frontMat.id === 'laque_anthracite';

  // Exterior & front panel surfaces (2 faces for doors/shelves/visible panels)
  const finishSurfaceM2Raw = cutList
    .filter((p) => p.zone === 'visible' || p.zone === 'front')
    .reduce((acc, p) => acc + ((p.lengthMm * p.widthMm) / 1_000_000) * p.qty * 1.6, 0);
  const finishSurfaceM2 = Math.round(finishSurfaceM2Raw * 10) / 10;

  const finishCoats = needsWoodFinish ? 2 : 0;
  // Standard coverage ~ 11 m²/L per coat -> liters needed for 2 coats
  const finishLitersNeeded =
    finishCoats > 0 ? Math.round(((finishSurfaceM2 * finishCoats) / 11) * 100) / 100 : 0;
  const finishCansQty = finishLitersNeeded > 0 ? Math.max(1, Math.ceil(finishLitersNeeded / 0.75)) : 0;

  const finishLabel =
    visMat.category === 'bois_massif'
      ? 'Huile-cire mate écologique ou vernis polyuréthane'
      : visMat.id === 'contreplaque_bouleau'
        ? 'Vernis incolore satiné bois clair'
        : 'Sous-couche + laque satinée (si retouches chant)';

  const edgeBandingMeters = Math.round(cutList.reduce((acc, p) => acc + p.edgeBandingMeters, 0) * 10) / 10;
  const edgeRolls10mQty = edgeBandingMeters > 0 ? Math.ceil(edgeBandingMeters / 10) : 0;

  // Colle vinylique D3 : ~18 ml par caisson + 4 ml par tablette ou séparateur. Seuls les tourillons se collent :
  // les excentriques et les vis confirmat s'assemblent à sec (caissons démontables).
  const glueMlNeeded =
    resolveAssemblyMethod(config) === 'tourillons'
      ? Math.round(
          config.modules.length * 18 +
            config.modules.reduce((acc, m) => acc + (m.interior.verticalDividers + m.interior.shelvesCount) * 4, 0),
        )
      : 0;
  const glueBottles250mlQty = Math.ceil(glueMlNeeded / 250);

  const sandpaperSheetsQty = Math.max(3, Math.ceil(finishSurfaceM2 * 0.9) + config.modules.length);

  const estimatedConsumablesEur =
    Math.round(
      (finishCansQty * 24.5 +
        edgeRolls10mQty * (config.edgeBanding === 'placage_bois' ? 14.9 : 9.5) +
        glueBottles250mlQty * 7.9 +
        sandpaperSheetsQty * 1.2 +
        (cost.boardsCount > 0 ? 0 : 0)) *
        100,
    ) / 100;

  return {
    finishLabel,
    finishSurfaceM2,
    finishCoats,
    finishLitersNeeded,
    finishCansQty,
    finishCanSizeLabel: 'Pot 0,75 L',
    edgeBandingMeters,
    edgeRolls10mQty,
    glueMlNeeded,
    glueBottles250mlQty,
    sandpaperSheetsQty,
    estimatedConsumablesEur,
  };
}

export function computeHardwareBom(
  config: FurnitureConfig,
  cutList: CutPiece[],
  cost: CostBreakdown,
): HardwareBom {
  const totalCutPieces = cutList.reduce((acc, r) => acc + r.qty, 0);
  const totalBoards = cost.boardsCount;

  const assemblyMethod = resolveAssemblyMethod(config);
  let woodScrews4x35Qty = config.modules.length * 14;
  // Tourillons : 3 par jonction de caisson (12 par module) et 4 par séparateur, comme avant le choix du mode.
  let dowels8x30Qty = 0;
  let camLocksQty = 0;
  let confirmatScrewsQty = 0;
  let shelfPegs5mmQty = 0;
  let hingeCount = 0;
  let drawerSlidePairs = 0;
  let gasStrutPairs = 0;
  let flapStaysPairs = 0;
  let handlesCount = 0;
  let pushLatchesCount = 0;
  let ledKitsCount = 0;
  let wardrobeRodsCount = 0;
  let trouserRacksCount = 0;
  let slidingDoorKitsCount = 0;
  let flushPullsCount = 0;
  let wallCleatRailsCount = 0;
  let antiTipBracketsCount = 0;
  const slideLengths = new Set<number>();
  let slopedTopScrewsQty = 0;

  for (const mod of config.modules) {
    if (isTopScrewedOnSite(mod, config)) slopedTopScrewsQty += slopedTopScrewCount(mod);
    const bays = mod.interior.verticalDividers + 1;
    woodScrews4x35Qty += mod.interior.verticalDividers * 6;
    const joinery = countModuleJoinery(mod, config);
    dowels8x30Qty += joinery.dowels;
    camLocksQty += joinery.cams;
    confirmatScrewsQty += joinery.screws;
    shelfPegs5mmQty += mod.interior.shelvesCount * bays * 4;

    const hw = countModuleHardware(mod, config);
    hingeCount += hw.hinges;
    gasStrutPairs += hw.gasStrutPairs;
    flapStaysPairs += hw.flapStayPairs;
    drawerSlidePairs += hw.slidePairs;
    handlesCount += hw.handles;
    pushLatchesCount += hw.pushLatches;
    wallCleatRailsCount += hw.wallRails;
    antiTipBracketsCount += hw.antiTipBrackets;
    if (hw.slidePairs > 0) slideLengths.add(hw.slideLengthMm);
    woodScrews4x35Qty += (hw.gasStrutPairs > 0 ? 8 : 0) + hw.slidePairs * 8;

    if (mod.interior.ledStrip) {
      ledKitsCount += 1;
    }
    if (mod.interior.wardrobeRod) {
      wardrobeRodsCount += 1;
    }
    if (mod.interior.trouserRack) {
      trouserRacksCount += 1;
    }
    slidingDoorKitsCount += hw.slidingKits;
    flushPullsCount += hw.flushPulls;
  }

  const backNailsOrScrewsQty = config.backPanelType === 'none' ? 0 : config.modules.length * 16;
  const { interModuleBolts: interModuleBoltsQty, legsOrPads: legsOrPadsCount } = countBaseHardware(config);

  const tools: string[] = [
    'Visseuse sans fil + embouts PZ2 & PH2',
    'Mètre ruban + crayon menuisier + équerre à 90°',
    ...joineryTools(assemblyMethod),
    'Serre-joints (×2 min.) pour maintien d’équerrage',
    ...(resolveAssemblyMethod(config) === 'tourillons' ? ['Colle à bois vinylique D3 + chiffon humide'] : []),
    'Niveau à bulle',
  ];
  if (hingeCount > 0) {
    tools.push('Fraise Forstner Ø 35 mm (pour boîtiers de charnières invisibles)');
  }
  if (slidingDoorKitsCount > 0) {
    tools.push('Scie à métaux + lime (recoupe des rails alu) · Forstner Ø 35 mm ou défonceuse (poignées cuvettes)');
  }
  if (config.modules.some((m) => m.constraints.cableAccess)) {
    tools.push('Scie cloche Ø 60 mm (passe-câbles arrière)');
  }
  if (config.modules.some((m) => m.interior.plumbingCutout && m.interior.plumbingCutout !== 'none')) {
    tools.push('Scie sauteuse (découpe gaine plomberie arrière)');
  }
  if (wallCleatRailsCount > 0 || antiTipBracketsCount > 0) {
    tools.push('Perforateur + foret béton/placo Ø 8 mm (fixation murale & anti-basculement)');
  }
  if (MATERIALS_CATALOG[config.visibleMaterialId].category === 'bois_massif') {
    tools.push('Cale à poncer + abrasifs grains 120 et 180 + pinceau finition');
  }

  const items: HardwareBomItem[] = [
    { id: 'screws', label: 'Vis bois tête fraisée', spec: '4 × 35 mm (ou 4 × 40 mm)', qty: woodScrews4x35Qty, unit: 'pcs' },
    ...joineryBomItems(assemblyMethod, { dowels: dowels8x30Qty, cams: camLocksQty, screws: confirmatScrewsQty }),
  ];

  if (slopedTopScrewsQty > 0) {
    items.push({ id: 'slope_screws', label: 'Vis bois pour plateau rampant', spec: '5 × 60 mm, posées au montage (inclinaison : voir la notice)', qty: slopedTopScrewsQty, unit: 'pcs' });
  }
  if (interModuleBoltsQty > 0) {
    items.push({ id: 'inter', label: 'Vis d’assemblage inter-caissons', spec: 'Douille M6 + vis 30 mm', qty: interModuleBoltsQty, unit: 'pcs' });
  }
  if (backNailsOrScrewsQty > 0) {
    items.push({ id: 'back', label: 'Vis ou pointes fond arrière', spec: '3 × 16 mm tête large', qty: backNailsOrScrewsQty, unit: 'pcs' });
  }
  if (hingeCount > 0) {
    items.push({ id: 'hinges', label: 'Charnières invisibles Ø35 mm', spec: 'Embase cruciforme + amortisseur', qty: hingeCount, unit: 'pcs' });
  }
  if (drawerSlidePairs > 0) {
    items.push({ id: 'slides', label: 'Coulisses tiroirs sortie totale', spec: `L. ${[...slideLengths].sort((a, b) => a - b).join(' / ')} mm`, qty: drawerSlidePairs, unit: 'paires' });
  }
  if (gasStrutPairs > 0) {
    items.push({ id: 'struts', label: 'Vérins à gaz coffre relevable', spec: '80N – 100N amorti', qty: gasStrutPairs, unit: 'paires' });
  }
  if (flapStaysPairs > 0) {
    items.push({ id: 'flaps', label: 'Compas de retenue abattant', spec: 'Ouverture freinée', qty: flapStaysPairs, unit: 'paires' });
  }
  if (shelfPegs5mmQty > 0) {
    items.push({ id: 'pegs', label: 'Taquets d’étagère acier', spec: 'Ø 5 mm', qty: shelfPegs5mmQty, unit: 'pcs' });
  }
  if (handlesCount > 0) {
    items.push({ id: 'handles', label: 'Poignées / boutons de façade', spec: 'Vis M4 fournies', qty: handlesCount, unit: 'pcs' });
  }
  if (pushLatchesCount > 0) {
    items.push({ id: 'push', label: 'Loqueteaux Push-to-open', spec: 'Aimanté à ressort', qty: pushLatchesCount, unit: 'pcs' });
  }
  if (wardrobeRodsCount > 0) {
    items.push({ id: 'wardrobe_rod', label: 'Tringle penderie ovale chromée', spec: 'Tube 30×15 mm + 2 flasques vis', qty: wardrobeRodsCount, unit: 'kits' });
  }
  if (trouserRacksCount > 0) {
    items.push({ id: 'trouser_rack', label: 'Porte-pantalons coulissant', spec: 'Sortie totale sur billes (7–9 barres)', qty: trouserRacksCount, unit: 'pcs' });
  }
  if (slidingDoorKitsCount > 0) {
    items.push({ id: 'sliding_kit', label: 'Kit portes coulissantes double rail', spec: 'Rails alu haut + bas à recouper, 4 roulettes, guides', qty: slidingDoorKitsCount, unit: 'kits' });
  }
  if (flushPullsCount > 0) {
    items.push({ id: 'flush_pulls', label: 'Poignées cuvettes encastrées', spec: 'À encastrer dans les vantaux coulissants', qty: flushPullsCount, unit: 'pcs' });
  }
  if (wallCleatRailsCount > 0) {
    items.push({ id: 'wall_cleat', label: 'Rails de suspension murale alu', spec: 'Charge 90 kg/rail + 4 chevilles Ø8', qty: wallCleatRailsCount, unit: 'kits' });
  }
  if (antiTipBracketsCount > 0) {
    items.push({ id: 'anti_tip', label: 'Équerres anti-basculement murales', spec: 'Acier zingué + chevilles Fischer Ø8', qty: antiTipBracketsCount, unit: 'pcs' });
  }
  if (legsOrPadsCount > 0) items.push({
    id: 'base',
    label:
      config.baseStyle === 'suspendu'
        ? 'Équerres de suspension murale'
        : config.baseStyle === 'pieds_bois' || config.baseStyle === 'pieds_epingle'
          ? 'Pieds meuble + vis platine'
          : 'Patins feutre ou vérins plinthe',
    spec: `Hauteur ${config.baseHeightMm} mm`,
    qty: legsOrPadsCount,
    unit: 'pcs',
  });
  if (ledKitsCount > 0) {
    items.push({ id: 'led', label: 'Kit ruban LED 2700K encastrable', spec: 'Profilé alu + transfo 12V', qty: ledKitsCount, unit: 'kits' });
  }

  return {
    totalCutPieces,
    totalBoards,
    woodScrews4x35Qty,
    dowels8x30Qty,
    camLocksQty,
    confirmatScrewsQty,
    backNailsOrScrewsQty,
    interModuleBoltsQty,
    shelfPegs5mmQty,
    hingeCount,
    drawerSlidePairs,
    gasStrutPairs,
    flapStaysPairs,
    handlesCount,
    pushLatchesCount,
    legsOrPadsCount,
    ledKitsCount,
    wardrobeRodsCount,
    trouserRacksCount,
    slidingDoorKitsCount,
    flushPullsCount,
    wallCleatRailsCount,
    antiTipBracketsCount,
    tools,
    items,
  };
}

export function computeDeliveryPassageCheck(
  config: FurnitureConfig,
  cutList: CutPiece[],
  cost: CostBreakdown,
): import('./types.ts').DeliveryPassageReport {
  const maxBoardLengthMm = cost.packedBoards.length > 0 ? Math.max(...cost.packedBoards.map((b) => b.boardLengthMm)) : 2500;
  const maxBoardWidthMm = cost.packedBoards.length > 0 ? Math.max(...cost.packedBoards.map((b) => b.boardWidthMm)) : 600;
  const maxPieceLengthMm = cutList.length > 0 ? Math.max(...cutList.map((p) => Math.max(p.lengthMm, p.widthMm))) : 0;
  const maxPieceWidthMm = cutList.length > 0 ? Math.max(...cutList.map((p) => Math.min(p.lengthMm, p.widthMm))) : 0;

  let maxModW = 0;
  let maxModH = 0;
  let maxModD = 0;
  for (const mod of config.modules) {
    const d = getEffectiveModuleDims(mod, config);
    maxModW = Math.max(maxModW, d.widthMm);
    maxModH = Math.max(maxModH, d.heightMm);
    maxModD = Math.max(maxModD, d.depthMm);
  }

  const checkpoints: import('./types.ts').DeliveryCheckpoint[] = [];

  // 1. Car trunk (1800 x 950 mm flat max)
  if (maxPieceLengthMm > 1800 || maxPieceWidthMm > 950) {
    checkpoints.push({
      id: 'car_trunk',
      label: 'Coffre de voiture / Break',
      limitLabel: 'Max 1800 × 950 mm',
      status: 'critical',
      message: `Plus grande pièce (${maxPieceLengthMm} × ${maxPieceWidthMm} mm) trop encombrante pour un coffre : utilitaire ou livraison conseillée.`,
    });
  } else if (maxBoardLengthMm > 1800) {
    checkpoints.push({
      id: 'car_trunk',
      label: 'Coffre de voiture / Break',
      limitLabel: 'Max 1800 × 950 mm',
      status: 'warning',
      message: `Panneaux bruts (${maxBoardLengthMm} mm) trop longs, mais les pièces découpées (≤ ${maxPieceLengthMm} mm) rentrent en coffre si découpe en GSB.`,
    });
  } else {
    checkpoints.push({
      id: 'car_trunk',
      label: 'Coffre de voiture / Break',
      limitLabel: 'Max 1800 × 950 mm',
      status: 'ok',
      message: `Toutes les pièces (max ${maxPieceLengthMm} × ${maxPieceWidthMm} mm) tiennent à plat dans un break.`,
    });
  }

  // 2. Standard door & landing (830 x 2040 mm)
  const doorClear = Math.min(maxModW, maxModD) <= 780 && Math.max(maxModW, maxModH) <= 2020;
  if (maxPieceLengthMm > 2200 || maxPieceWidthMm > 820) {
    checkpoints.push({
      id: 'standard_door',
      label: 'Porte d’entrée & palier',
      limitLabel: 'Huisserie 2040 × 830 mm',
      status: 'warning',
      message: `Pièce (${maxPieceLengthMm} × ${maxPieceWidthMm} mm) proche de la limite de porte standard (830 mm). Vérifiez le rayon de braquage du couloir.`,
    });
  } else if (!doorClear) {
    checkpoints.push({
      id: 'standard_door',
      label: 'Porte d’entrée & palier',
      limitLabel: 'Huisserie 2040 × 830 mm',
      status: 'warning',
      message: `Caisson pré-assemblé (${maxModW}×${maxModH}×${maxModD} mm) difficile à passer monté : transportez en kit à plat et assemblez dans la pièce.`,
    });
  } else {
    checkpoints.push({
      id: 'standard_door',
      label: 'Porte d’entrée & palier',
      limitLabel: 'Huisserie 2040 × 830 mm',
      status: 'ok',
      message: `Passage porte standard dégagé (pièces à plat ≤ ${maxPieceLengthMm} × ${maxPieceWidthMm} mm).`,
    });
  }

  // 3. Stairwell & elevator (2100 x 900 mm diagonal envelope)
  if (maxPieceLengthMm > 2100 || (maxPieceLengthMm > 1900 && maxPieceWidthMm > 750)) {
    checkpoints.push({
      id: 'stairwell',
      label: 'Cage d’escalier / Ascenseur',
      limitLabel: 'Diagonale 2100 × 900 mm',
      status: 'warning',
      message: `Grande longueur (${maxPieceLengthMm} mm) : risque de blocage en demi-tour d'escalier étroit ou cabine d'ascenseur standard.`,
    });
  } else {
    checkpoints.push({
      id: 'stairwell',
      label: 'Cage d’escalier / Ascenseur',
      limitLabel: 'Diagonale 2100 × 900 mm',
      status: 'ok',
      message: `Manutention escalier et ascenseur fluide (max ${maxPieceLengthMm} mm).`,
    });
  }

  const overallStatus = checkpoints.some((c) => c.status === 'critical')
    ? 'critical'
    : checkpoints.some((c) => c.status === 'warning')
      ? 'warning'
      : 'ok';

  return {
    maxBoardLengthMm,
    maxBoardWidthMm,
    maxPieceLengthMm,
    maxPieceWidthMm,
    maxModuleDimsMm: { width: maxModW, height: maxModH, depth: maxModD },
    overallStatus,
    checkpoints,
  };
}
