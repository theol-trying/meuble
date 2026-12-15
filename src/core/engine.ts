import { HARDWARE_SUPPLIERS_CATALOG, MATERIALS_CATALOG, SUPPLIERS_CATALOG } from './materials.ts';
import type {
  BoardLayout,
  ConstraintViolation,
  ConsumablesBom,
  CostBreakdown,
  CutPiece,
  FurnitureConfig,
  HardwareBom,
  HardwareBomItem,
  MaterialId,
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
  const h = config.syncDimensions
    ? clampMm(config.defaultHeightMm, 300, 2400)
    : clampMm(mod.heightMm, mod.constraints.minHeightMm, mod.constraints.maxHeightMm);
  const d = config.syncDimensions
    ? clampMm(config.defaultDepthMm, 200, 700)
    : clampMm(mod.depthMm, mod.constraints.minDepthMm, mod.constraints.maxDepthMm);
  return { widthMm: w, heightMm: h, depthMm: d };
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
  return mainMods.reduce((acc, m) => acc + getEffectiveModuleDims(m, config).widthMm, 0);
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
  }

  return violations;
}

/**
 * Euler-Bernoulli uniformly distributed load deflection check:
 * delta_max = (5 * W_total_N * L^3) / (384 * E * I)
 * where I = (b * h^3) / 12 in mm^4, E in MPa (N/mm^2), L in mm.
 */
export function computeStructuralChecks(config: FurnitureConfig): StructuralCheck[] {
  const visMat = MATERIALS_CATALOG[config.visibleMaterialId];
  const E = visMat.youngModulusMPa;
  const t = config.visibleThicknessMm;

  return config.modules.map((mod) => {
    const dims = getEffectiveModuleDims(mod, config);
    const dividers = Math.max(0, mod.interior.verticalDividers);
    // Effective span is divided if internal vertical structural dividers support the top
    const effectiveSpanMm = Math.max(150, (dims.widthMm - 2 * t) / (dividers + 1));
    const b = dims.depthMm;
    const I = (b * Math.pow(t, 3)) / 12;
    const loadN = mod.constraints.loadTargetKg * 9.81;
    const sagRaw = (5 * loadN * Math.pow(effectiveSpanMm, 3)) / (384 * E * I);
    const estimatedSagMm = Math.round(sagRaw * 100) / 100;
    const maxAllowedSagMm = Math.round((effectiveSpanMm / 300) * 100) / 100;

    let status: StructuralCheck['status'] = 'ok';
    let message = `Flèche ${estimatedSagMm.toFixed(2)} mm ≤ limite ${maxAllowedSagMm.toFixed(2)} mm (L/300).`;

    if (estimatedSagMm > maxAllowedSagMm * 1.35) {
      status = 'critical';
      message = `Flèche ${estimatedSagMm.toFixed(2)} mm critique (> ${maxAllowedSagMm.toFixed(2)} mm). Passez à ≥ ${t + 4} mm ou ajoutez un séparateur vertical.`;
    } else if (estimatedSagMm > maxAllowedSagMm) {
      status = 'warning';
      message = `Flèche ${estimatedSagMm.toFixed(2)} mm limite (cible ≤ ${maxAllowedSagMm.toFixed(2)} mm). Un renfort ou séparateur est conseillé.`;
    }

    return {
      moduleId: mod.id,
      moduleName: mod.name,
      spanMm: Math.round(effectiveSpanMm),
      thicknessMm: t,
      loadKg: mod.constraints.loadTargetKg,
      estimatedSagMm,
      maxAllowedSagMm,
      status,
      message,
    };
  });
}

export function buildCutList(config: FurnitureConfig): CutPiece[] {
  const pieces: CutPiece[] = [];
  const tVis = config.visibleThicknessMm;
  const tFront = config.frontThicknessMm;
  const tHid = config.hiddenThicknessMm;
  const gap = config.gapMm;

  const visName = MATERIALS_CATALOG[config.visibleMaterialId].name;
  const frontName = MATERIALS_CATALOG[config.frontMaterialId].name;
  const hidName = MATERIALS_CATALOG[config.hiddenMaterialId].name;
  const edgeMult = config.edgeBanding === 'brut' ? 0 : 1;

  config.modules.forEach((mod, idx) => {
    const prefix = `M${idx + 1}`;
    const dims = getEffectiveModuleDims(mod, config);
    const innerW = Math.max(100, dims.widthMm - 2 * tVis);
    const innerH = Math.max(100, dims.heightMm - 2 * tVis);
    const frontD = mod.exterior.frontType === 'coffre' || mod.exterior.frontType === 'niche'
      ? dims.depthMm
      : Math.max(180, dims.depthMm - tFront - gap);

    // 1. Side cheeks (Joues)
    pieces.push({
      code: `${prefix}-J`,
      moduleId: mod.id,
      moduleName: mod.name,
      partName: 'Joues verticales latérales',
      zone: 'visible',
      materialId: config.visibleMaterialId,
      materialName: visName,
      qty: 2,
      lengthMm: dims.heightMm,
      widthMm: frontD,
      thicknessMm: tVis,
      edgeBandingMeters: edgeMult * 2 * ((dims.heightMm + frontD) / 1000),
      note: 'Arêtes poncées',
    });

    // 2. Top panel or lift-up lid + front chest panel
    if (mod.exterior.frontType === 'coffre') {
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
        widthMm: Math.max(100, dims.heightMm - tFront - gap),
        thicknessMm: tFront,
        edgeBandingMeters: edgeMult * (2 * (innerW + dims.heightMm) / 1000),
        note: 'Fermeture avant du coffre',
      });
    } else {
      pieces.push({
        code: `${prefix}-H`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: 'Plateau supérieur',
        zone: 'visible',
        materialId: config.visibleMaterialId,
        materialName: visName,
        qty: 1,
        lengthMm: innerW,
        widthMm: frontD,
        thicknessMm: tVis,
        edgeBandingMeters: edgeMult * (innerW / 1000),
        note: 'Entre 2 joues',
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
      note: 'Zone économique cachée',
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
        materialId: config.hiddenMaterialId,
        materialName: hidName,
        qty: 1,
        lengthMm: innerW + 10,
        widthMm: dims.heightMm - 10,
        thicknessMm: config.backPanelType === 'hdf_3mm' ? 3 : tHid,
        edgeBandingMeters: 0,
        note: mod.constraints.cableAccess ? 'Avec perçage passe-câble Ø60 mm' : 'Cloué / rainuré',
      });
    }

    // 6. Fronts (Doors / Drawers / Flap)
    if (mod.exterior.frontType === 'porte_gauche' || mod.exterior.frontType === 'porte_droite' || mod.exterior.frontType === 'abattant') {
      pieces.push({
        code: `${prefix}-P`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: mod.exterior.frontType === 'abattant' ? 'Façade abattant' : 'Porte battante simple',
        zone: 'front',
        materialId: config.frontMaterialId,
        materialName: frontName,
        qty: 1,
        lengthMm: Math.max(120, dims.widthMm - 2 * gap),
        widthMm: Math.max(120, dims.heightMm - 2 * gap),
        thicknessMm: tFront,
        edgeBandingMeters: edgeMult * (2 * (dims.widthMm + dims.heightMm) / 1000),
        note: `Style ${mod.exterior.doorStyle} · jeu ${gap} mm`,
      });
    } else if (mod.exterior.frontType === 'double_porte') {
      const leafW = Math.max(120, Math.floor((dims.widthMm - 3 * gap) / 2));
      pieces.push({
        code: `${prefix}-P2`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: 'Vantaux double porte',
        zone: 'front',
        materialId: config.frontMaterialId,
        materialName: frontName,
        qty: 2,
        lengthMm: leafW,
        widthMm: Math.max(120, dims.heightMm - 2 * gap),
        thicknessMm: tFront,
        edgeBandingMeters: edgeMult * 4 * ((leafW + dims.heightMm) / 1000),
        note: `Style ${mod.exterior.doorStyle} · jeu central ${gap} mm`,
      });
    } else if (mod.exterior.frontType === 'tiroirs_2' || mod.exterior.frontType === 'tiroirs_3') {
      const count = mod.exterior.frontType === 'tiroirs_3' ? 3 : 2;
      const drawerH = Math.max(90, Math.floor((dims.heightMm - (count + 1) * gap) / count));
      pieces.push({
        code: `${prefix}-TF`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: `Façades tiroirs (${count}×)`,
        zone: 'front',
        materialId: config.frontMaterialId,
        materialName: frontName,
        qty: count,
        lengthMm: Math.max(120, dims.widthMm - 2 * gap),
        widthMm: drawerH,
        thicknessMm: tFront,
        edgeBandingMeters: edgeMult * count * (2 * (dims.widthMm + drawerH) / 1000),
        note: `Style ${mod.exterior.doorStyle}`,
      });
      // Drawer boxes in hidden material
      pieces.push({
        code: `${prefix}-TC`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: `Caissons tiroirs (${count}× fond + côtés)`,
        zone: 'hidden',
        materialId: config.hiddenMaterialId,
        materialName: hidName,
        qty: count * 2,
        lengthMm: Math.max(120, innerW - 26),
        widthMm: Math.max(150, frontD - 50),
        thicknessMm: tHid,
        edgeBandingMeters: 0,
        note: 'Jeu coulisses 13 mm/côté',
      });
    }

    // 7. Interior vertical dividers
    if (mod.interior.verticalDividers > 0) {
      pieces.push({
        code: `${prefix}-S`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: 'Séparateur vertical intérieur',
        zone: 'hidden',
        materialId: config.hiddenMaterialId,
        materialName: hidName,
        qty: mod.interior.verticalDividers,
        lengthMm: innerH,
        widthMm: Math.max(120, frontD - 25),
        thicknessMm: tHid,
        edgeBandingMeters: edgeMult * mod.interior.verticalDividers * (innerH / 1000),
        note: 'Renfort de portée & compartimentage',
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
        widthMm: Math.max(140, frontD - 30),
        thicknessMm: isOpen ? tVis : tHid,
        edgeBandingMeters: edgeMult * mod.interior.shelvesCount * (shelfSpan / 1000),
        note: 'Sur taquets Ø5 mm',
      });
    }

    // 9. Inner drawer organizer tray
    if (mod.interior.innerDrawerTray) {
      pieces.push({
        code: `${prefix}-TI`,
        moduleId: mod.id,
        moduleName: mod.name,
        partName: 'Tiroir intérieur à l’anglaise',
        zone: 'hidden',
        materialId: config.hiddenMaterialId,
        materialName: hidName,
        qty: 1,
        lengthMm: Math.max(120, innerW - 30),
        widthMm: Math.max(150, frontD - 60),
        thicknessMm: tHid,
        edgeBandingMeters: 0,
        note: 'Coulisse sortie totale',
      });
    }
  });

  // Corner fillers for L / U layouts
  const shape = config.layoutShape ?? 'linear';
  if (shape !== 'linear') {
    const filler = clampMm(config.cornerFillerMm ?? 50, 20, 150);
    const hasRight = config.modules.some((m) => m.wing === 'right');
    const hasLeft = shape === 'u_shape' && config.modules.some((m) => m.wing === 'left');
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
        lengthMm: config.defaultHeightMm,
        widthMm: filler,
        thicknessMm: tVis,
        edgeBandingMeters: edgeMult * (config.defaultHeightMm / 1000),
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
        lengthMm: config.defaultHeightMm,
        widthMm: filler,
        thicknessMm: tVis,
        edgeBandingMeters: edgeMult * (config.defaultHeightMm / 1000),
        note: `Jeu ouverture poignée angle (${filler} mm)`,
      });
    }
  }

  // Plinth front/back if plinth base selected
  if (config.baseStyle === 'plinthe' && config.baseHeightMm >= 30) {
    const totalW = config.modules.reduce((acc, m) => acc + getEffectiveModuleDims(m, config).widthMm, 0);
    pieces.push({
      code: 'BASE-PL',
      moduleId: 'base',
      moduleName: 'Socle / Plinthe',
      partName: 'Plinthes avant & arrière en retrait',
      zone: 'visible',
      materialId: config.visibleMaterialId,
      materialName: visName,
      qty: 2,
      lengthMm: totalW,
      widthMm: config.baseHeightMm,
      thicknessMm: tVis,
      edgeBandingMeters: edgeMult * (totalW / 1000),
      note: 'Retrait façade 40 mm',
    });
  }

  return pieces;
}

interface PackableRect {
  code: string;
  label: string;
  lengthMm: number;
  widthMm: number;
}

function packZone(
  zone: 'visible' | 'front' | 'hidden',
  materialId: MaterialId,
  thicknessMm: number,
  rects: PackableRect[],
  boardLengthMm: number,
  boardWidthMm: number,
  kerfMm: number,
): { boards: PackedBoard[]; cuts: number; usedAreaMm2: number; totalBoardAreaMm2: number } {
  if (rects.length === 0) {
    return { boards: [], cuts: 0, usedAreaMm2: 0, totalBoardAreaMm2: 0 };
  }

  const matName = MATERIALS_CATALOG[materialId].name;
  const maxStripWidth = Math.min(boardWidthMm, Math.max(...rects.map((r) => Math.min(r.widthMm, boardWidthMm))));
  const stripWidth = Math.max(200, Math.min(boardWidthMm, Math.max(maxStripWidth, 450)));
  const stripsPerBoard = Math.max(1, Math.floor((boardWidthMm + kerfMm) / (stripWidth + kerfMm)));

  // Sort longest first for FFD packing
  const sorted = [...rects].sort((a, b) => b.lengthMm - a.lengthMm);
  const strips: Array<{
    usedLengthMm: number;
    capacityMm: number;
    items: Array<{ code: string; label: string; lengthMm: number; widthMm: number }>;
  }> = [];

  let cuts = 0;

  for (const r of sorted) {
    // Handle pieces that might exceed a single board by clamping for packing math while still counting cuts
    const pieceLen = Math.min(boardLengthMm, Math.max(40, r.lengthMm));
    let placed = false;
    for (const s of strips) {
      const needed = s.items.length > 0 ? pieceLen + kerfMm : pieceLen;
      if (s.usedLengthMm + needed <= boardLengthMm) {
        s.usedLengthMm += needed;
        s.items.push({ code: r.code, label: r.label, lengthMm: r.lengthMm, widthMm: r.widthMm });
        cuts += 1;
        placed = true;
        break;
      }
    }
    if (!placed) {
      strips.push({
        usedLengthMm: pieceLen,
        capacityMm: boardLengthMm,
        items: [{ code: r.code, label: r.label, lengthMm: r.lengthMm, widthMm: r.widthMm }],
      });
      cuts += pieceLen < boardLengthMm - 10 ? 1 : 0;
    }
  }

  const boards: PackedBoard[] = [];
  for (let i = 0; i < strips.length; i += stripsPerBoard) {
    const group = strips.slice(i, i + stripsPerBoard);
    const boardArea = boardLengthMm * boardWidthMm;
    const usedArea = group.reduce(
      (acc, st) => acc + st.items.reduce((sAcc, it) => sAcc + it.lengthMm * it.widthMm, 0),
      0,
    );
    const usedRatio = Math.min(1, usedArea / boardArea);
    boards.push({
      boardIndex: boards.length + 1,
      zone,
      materialId,
      materialName: matName,
      boardLengthMm,
      boardWidthMm,
      thicknessMm,
      usedAreaRatio: Math.round(usedRatio * 100) / 100,
      wasteAreaRatio: Math.round((1 - usedRatio) * 100) / 100,
      strips: group.map((st, sIdx) => ({
        stripIndex: sIdx + 1,
        usedLengthMm: st.usedLengthMm,
        capacityMm: st.capacityMm,
        items: st.items,
      })),
    });
    // Rip cuts when multiple strips per wide sheet
    if (group.length > 1) {
      cuts += group.length - 1;
    }
  }

  const usedAreaMm2 = rects.reduce((acc, r) => acc + r.lengthMm * r.widthMm, 0);
  const totalBoardAreaMm2 = boards.length * boardLengthMm * boardWidthMm;

  return { boards, cuts, usedAreaMm2, totalBoardAreaMm2 };
}

export function calculateProjectCost(
  config: FurnitureConfig,
  cutList: CutPiece[],
  supplier: SupplierProfile = SUPPLIERS_CATALOG[config.selectedSupplier] ?? SUPPLIERS_CATALOG.leroy_merlin,
  hardwareOverride?: SupplierHardwareTariff,
  nestingBoardsOverride?: BoardLayout[],
): CostBreakdown {
  const zoneRects: Record<'visible' | 'front' | 'hidden', PackableRect[]> = {
    visible: [],
    front: [],
    hidden: [],
  };

  let totalEdgeMeters = 0;
  let totalVolumeM3 = 0;
  let woodMassKg = 0;

  for (const piece of cutList) {
    totalEdgeMeters += piece.edgeBandingMeters;
    const mat = MATERIALS_CATALOG[piece.materialId];
    const volM3 = (piece.lengthMm / 1000) * (piece.widthMm / 1000) * (piece.thicknessMm / 1000) * piece.qty;
    totalVolumeM3 += volM3;
    woodMassKg += volM3 * mat.densityKgM3;

    for (let q = 0; q < piece.qty; q++) {
      zoneRects[piece.zone].push({
        code: piece.code,
        label: piece.partName,
        lengthMm: piece.lengthMm,
        widthMm: piece.widthMm,
      });
    }
  }

  // If visible & front share the exact same material + thickness, pack them together to avoid artificial waste!
  const mergeFrontIntoVisible =
    config.visibleMaterialId === config.frontMaterialId &&
    config.visibleThicknessMm === config.frontThicknessMm;

  if (mergeFrontIntoVisible) {
    zoneRects.visible = [...zoneRects.visible, ...zoneRects.front];
    zoneRects.front = [];
  }

  const visOffer = supplier.offers[config.visibleMaterialId];
  const frontOffer = supplier.offers[config.frontMaterialId];
  const hidOffer = supplier.offers[config.hiddenMaterialId];

  const visPack = packZone(
    'visible',
    config.visibleMaterialId,
    config.visibleThicknessMm,
    zoneRects.visible,
    visOffer.boardLengthMm,
    visOffer.boardWidthMm,
    config.sawKerfMm,
  );
  const frontPack = packZone(
    'front',
    config.frontMaterialId,
    config.frontThicknessMm,
    zoneRects.front,
    frontOffer.boardLengthMm,
    frontOffer.boardWidthMm,
    config.sawKerfMm,
  );
  const hidPack = packZone(
    'hidden',
    config.hiddenMaterialId,
    config.hiddenThicknessMm,
    zoneRects.hidden,
    hidOffer.boardLengthMm,
    hidOffer.boardWidthMm,
    config.sawKerfMm,
  );

  // Use live CNC nesting board counts when provided (Price <-> CNC Nesting sync)
  const useNestingSync = Array.isArray(nestingBoardsOverride) && nestingBoardsOverride.length > 0;
  const visBoardsCount = useNestingSync
    ? nestingBoardsOverride.filter((b) => b.zone === 'visible').length
    : visPack.boards.length;
  const frontBoardsCount = useNestingSync
    ? nestingBoardsOverride.filter((b) => b.zone === 'front').length
    : frontPack.boards.length;
  const hidBoardsCount = useNestingSync
    ? nestingBoardsOverride.filter((b) => b.zone === 'hidden').length
    : hidPack.boards.length;

  // Adjust board price proportionally if user overrides thickness away from catalog thickness
  const priceScale = (selectedThick: number, offerThick: number) =>
    Math.max(0.7, Math.min(1.6, selectedThick / Math.max(10, offerThick)));

  const woodVisibleEur =
    Math.round(visBoardsCount * visOffer.pricePerBoardEur * priceScale(config.visibleThicknessMm, visOffer.thicknessMm) * 100) / 100;
  const woodFrontEur =
    Math.round(frontBoardsCount * frontOffer.pricePerBoardEur * priceScale(config.frontThicknessMm, frontOffer.thicknessMm) * 100) / 100;
  const woodHiddenEur =
    Math.round(hidBoardsCount * hidOffer.pricePerBoardEur * priceScale(config.hiddenThicknessMm, hidOffer.thicknessMm) * 100) / 100;

  const totalWoodEur = Math.round((woodVisibleEur + woodFrontEur + woodHiddenEur) * 100) / 100;
  const totalCuts = visPack.cuts + frontPack.cuts + hidPack.cuts;
  const billableCuts = Math.max(0, totalCuts - supplier.freeCutsThreshold);
  const cutServiceEur = Math.round(billableCuts * supplier.cutPricePerCutEur * 100) / 100;

  const edgeBandingEur =
    config.edgeBanding === 'brut'
      ? 0
      : Math.round(totalEdgeMeters * supplier.edgeBandingPerMeterEur * (config.edgeBanding === 'placage_bois' ? 1.35 : 1) * 100) / 100;

  const activeHwTariff: SupplierHardwareTariff =
    hardwareOverride ??
    (config.selectedHardwareSupplier && config.selectedHardwareSupplier !== 'same_as_wood'
      ? HARDWARE_SUPPLIERS_CATALOG[config.selectedHardwareSupplier]?.tariff ?? supplier.hardware
      : supplier.hardware);

  // Hardware BOM calculation
  let hardwareEur = activeHwTariff.screwsAndBracketsFlatEur;
  let hardwareMassKg = 1.2;

  for (const mod of config.modules) {
    const ft = mod.exterior.frontType;
    if (ft === 'coffre') {
      hardwareEur += activeHwTariff.gasStrutPairEur;
      hardwareMassKg += 0.8;
    } else if (ft === 'porte_gauche' || ft === 'porte_droite' || ft === 'abattant') {
      hardwareEur += activeHwTariff.hingePairEur + (mod.interior.softClose ? activeHwTariff.softCloseUpgradeEur : 0);
      hardwareMassKg += 0.5;
    } else if (ft === 'double_porte') {
      hardwareEur += 2 * (activeHwTariff.hingePairEur + (mod.interior.softClose ? activeHwTariff.softCloseUpgradeEur : 0));
      hardwareMassKg += 1.0;
    } else if (ft === 'tiroirs_2') {
      hardwareEur += 2 * activeHwTariff.drawerSlidePairEur;
      hardwareMassKg += 2.2;
    } else if (ft === 'tiroirs_3') {
      hardwareEur += 3 * activeHwTariff.drawerSlidePairEur;
      hardwareMassKg += 3.3;
    }

    if (mod.exterior.handleStyle !== 'push_open' && ft !== 'niche') {
      const count = ft === 'double_porte' ? 2 : ft === 'tiroirs_3' ? 3 : ft === 'tiroirs_2' ? 2 : 1;
      hardwareEur += count * activeHwTariff.handleUnitEur;
    }
    if (mod.interior.innerDrawerTray) {
      hardwareEur += activeHwTariff.drawerSlidePairEur;
      hardwareMassKg += 1.0;
    }
    if (mod.interior.ledStrip) {
      hardwareEur += activeHwTariff.ledKitEur;
    }
    if (mod.exterior.doorStyle === 'verriere') {
      hardwareEur += 28; // Tempered glass insert allowance
      hardwareMassKg += 3.5;
    }
  }

  if (config.baseStyle === 'pieds_bois' || config.baseStyle === 'pieds_epingle') {
    const legsCount = Math.max(4, config.modules.length * 2 + 2);
    hardwareEur += legsCount * activeHwTariff.legUnitEur;
    hardwareMassKg += legsCount * 0.6;
  }

  hardwareEur = Math.round(hardwareEur * 100) / 100;

  const isRawWood = MATERIALS_CATALOG[config.visibleMaterialId].category === 'bois_massif';
  const finishEur = isRawWood ? activeHwTariff.finishOilOrWaxEur : 0;

  const allBoards: PackedBoard[] = useNestingSync
    ? nestingBoardsOverride.map((b, idx) => ({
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
      }))
    : [...visPack.boards, ...frontPack.boards, ...hidPack.boards].map((b, idx) => ({
        ...b,
        boardIndex: idx + 1,
      }));

  const totalUsedArea = useNestingSync
    ? nestingBoardsOverride.reduce(
        (acc, b) => acc + b.pieces.reduce((pAcc, p) => pAcc + p.lengthMm * p.widthMm, 0),
        0,
      )
    : visPack.usedAreaMm2 + frontPack.usedAreaMm2 + hidPack.usedAreaMm2;
  const totalBoardArea = useNestingSync
    ? nestingBoardsOverride.reduce((acc, b) => acc + b.boardLengthMm * b.boardWidthMm, 0)
    : visPack.totalBoardAreaMm2 + frontPack.totalBoardAreaMm2 + hidPack.totalBoardAreaMm2;
  const wastePercent = totalBoardArea > 0 ? Math.max(0, Math.round((1 - totalUsedArea / totalBoardArea) * 100)) : 0;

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

  // PVA D3 wood glue: ~18 ml per module + 4 ml per shelf/divider + 3 ml per dowel joint
  const glueMlNeeded = Math.round(
    config.modules.length * 18 +
      config.modules.reduce((acc, m) => acc + (m.interior.verticalDividers + m.interior.shelvesCount) * 4, 0),
  );
  const glueBottles250mlQty = Math.max(1, Math.ceil(glueMlNeeded / 250));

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

  let woodScrews4x35Qty = config.modules.length * 14;
  let dowels8x30Qty = config.modules.length * 12;
  let shelfPegs5mmQty = 0;
  let hingeCount = 0;
  let drawerSlidePairs = 0;
  let gasStrutPairs = 0;
  let flapStaysPairs = 0;
  let handlesCount = 0;
  let pushLatchesCount = 0;
  let ledKitsCount = 0;

  for (const mod of config.modules) {
    const dims = getEffectiveModuleDims(mod, config);
    const ft = mod.exterior.frontType;
    const bays = mod.interior.verticalDividers + 1;
    woodScrews4x35Qty += mod.interior.verticalDividers * 6;
    dowels8x30Qty += mod.interior.verticalDividers * 4;
    shelfPegs5mmQty += mod.interior.shelvesCount * bays * 4;

    if (ft === 'coffre') {
      gasStrutPairs += 1;
      hingeCount += 2;
      woodScrews4x35Qty += 8;
    } else if (ft === 'porte_gauche' || ft === 'porte_droite') {
      hingeCount += dims.heightMm > 1000 ? 3 : 2;
    } else if (ft === 'double_porte') {
      hingeCount += dims.heightMm > 1000 ? 6 : 4;
    } else if (ft === 'abattant') {
      hingeCount += 2;
      flapStaysPairs += 1;
    } else if (ft === 'tiroirs_2') {
      drawerSlidePairs += 2;
      woodScrews4x35Qty += 16;
    } else if (ft === 'tiroirs_3') {
      drawerSlidePairs += 3;
      woodScrews4x35Qty += 24;
    }

    if (ft !== 'niche') {
      const mobileFaces = ft === 'double_porte' ? 2 : ft === 'tiroirs_3' ? 3 : ft === 'tiroirs_2' ? 2 : 1;
      if (mod.exterior.handleStyle === 'push_open') {
        pushLatchesCount += mobileFaces;
      } else {
        handlesCount += mobileFaces;
      }
    }

    if (mod.interior.innerDrawerTray) {
      drawerSlidePairs += 1;
      woodScrews4x35Qty += 8;
    }
    if (mod.interior.ledStrip) {
      ledKitsCount += 1;
    }
  }

  const backNailsOrScrewsQty = config.backPanelType === 'none' ? 0 : config.modules.length * 16;
  const interModuleBoltsQty = Math.max(0, config.modules.length - 1) * 4;
  const legsOrPadsCount =
    config.baseStyle === 'suspendu'
      ? Math.max(4, config.modules.length * 2)
      : Math.max(4, (config.modules.length + 1) * 2);

  const tools: string[] = [
    'Visseuse sans fil + embouts PZ2 & PH2',
    'Mètre ruban + crayon menuisier + équerre à 90°',
    'Forets bois Ø 3 mm (pré-perçage), Ø 5 mm (taquets) & Ø 8 mm (tourillons)',
    'Serre-joints (×2 min.) pour maintien d’équerrage',
    'Colle à bois vinylique D3 + chiffon humide',
    'Niveau à bulle',
  ];
  if (hingeCount > 0) {
    tools.push('Fraise Forstner Ø 35 mm (pour boîtiers de charnières invisibles)');
  }
  if (config.modules.some((m) => m.constraints.cableAccess)) {
    tools.push('Scie cloche Ø 60 mm (passe-câbles arrière)');
  }
  if (MATERIALS_CATALOG[config.visibleMaterialId].category === 'bois_massif') {
    tools.push('Cale à poncer + abrasifs grains 120 et 180 + pinceau finition');
  }

  const items: HardwareBomItem[] = [
    { id: 'screws', label: 'Vis bois tête fraisée', spec: '4 × 35 mm (ou 4 × 40 mm)', qty: woodScrews4x35Qty, unit: 'pcs' },
    { id: 'dowels', label: 'Tourillons bois cannelés', spec: 'Ø 8 × 30 mm', qty: dowels8x30Qty, unit: 'pcs' },
  ];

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
    items.push({ id: 'slides', label: 'Coulisses tiroirs sortie totale', spec: `L. ${Math.max(250, config.defaultDepthMm - 50)} mm`, qty: drawerSlidePairs, unit: 'paires' });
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
  items.push({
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
    tools,
    items,
  };
}
