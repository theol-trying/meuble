// « Remplir une niche » : à partir des cotes d'une niche (alcôve, renfoncement, entre deux murs) et
// d'un usage, propose une composition linéaire complète : nombre et largeur des modules (partage au
// millimètre), hauteurs, façades et tablettes. Les matériaux, l'enseigne et les épaisseurs du projet
// en cours sont conservés ; seuls l'enveloppe et les modules sont remplacés.
import { computeStructuralChecks, moduleDrawerDepthMm, referenceBoardMm, validateConstraints } from './engine.ts';
import type { FrontType, FurnitureConfig, ModuleConfig, ModuleLevel } from './types.ts';

export type NicheUsage = 'rangement_bas' | 'bibliotheque' | 'dressing' | 'meuble_tv';

export interface NicheInput {
  widthMm: number;
  heightMm: number;
  depthMm: number;
  usage: NicheUsage;
}

export interface NichePlan {
  config: FurnitureConfig;
  /** Aperçu court : « 4 colonnes de 650 mm… ». */
  summary: string;
  /** Ajustements à signaler (cote bornée, hauteur ou profondeur réduite…). */
  notes: string[];
}

export const NICHE_USAGES: ReadonlyArray<{ id: NicheUsage; label: string }> = [
  { id: 'rangement_bas', label: 'Rangement bas' },
  { id: 'bibliotheque', label: 'Bibliothèque' },
  { id: 'dressing', label: 'Dressing' },
  { id: 'meuble_tv', label: 'Meuble TV' },
];

export const NICHE_LIMITS = {
  minWidthMm: 300,
  maxWidthMm: 6000,
  minHeightMm: 400,
  maxHeightMm: 3000,
  minDepthMm: 200,
  maxDepthMm: 800,
} as const;

/** Jeux de pose : murs rarement d'aplomb, plafond rarement de niveau. */
export const NICHE_SIDE_CLEARANCE_MM = 5;
export const NICHE_TOP_CLEARANCE_MM = 10;

const IDEAL_MIN_MODULE_MM = 400;
const IDEAL_MAX_MODULE_MM = 900;
/** Hauteur maximale d'un caisson (le moteur borne à 2400 mm, longueur courante des panneaux). */
const MAX_CARCASS_HEIGHT_MM = 2400;
const PLINTH_MM = 80;
/** Une tablette environ tous les 300 à 350 mm. */
const SHELF_PITCH_MM = 325;
/** Espace laissé libre pour l'écran entre le meuble TV et les étagères murales. */
const TV_CLEARANCE_MM = 1000;

const USAGE_DEPTH_MM: Record<NicheUsage, number> = {
  rangement_bas: 600,
  bibliotheque: 400,
  dressing: 650,
  meuble_tv: 450,
};

interface ModuleSpec {
  name: string;
  level: ModuleLevel;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  frontType: FrontType;
  shelves: number;
  loadKg: 30 | 80 | 150;
  wardrobeRod?: boolean;
  cableAccess?: boolean;
  elevationMm?: number;
}

function clampInt(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.round(Math.min(max, Math.max(min, v)));
}

/** Nombre de tablettes pour une hauteur intérieure : compartiments d'environ 325 mm. */
export function shelvesForHeight(innerHeightMm: number): number {
  return clampInt(Math.round(innerHeightMm / SHELF_PITCH_MM) - 1, 0, 12);
}

/** Partage au millimètre : la somme des largeurs vaut exactement `totalMm`. */
export function splitWidthMm(totalMm: number, count: number): number[] {
  const n = Math.max(1, Math.floor(count));
  const base = Math.floor(totalMm / n);
  const rest = totalMm - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < rest ? 1 : 0));
}

function toModule(spec: ModuleSpec, id: string, style: ModuleConfig['exterior']): ModuleConfig {
  const mod: ModuleConfig = {
    id,
    name: spec.name,
    wing: 'main',
    level: spec.level,
    widthMm: spec.widthMm,
    heightMm: spec.heightMm,
    depthMm: spec.depthMm,
    constraints: {
      minWidthMm: Math.min(IDEAL_MIN_MODULE_MM, spec.widthMm),
      maxWidthMm: Math.max(1200, spec.widthMm),
      minHeightMm: Math.min(300, spec.heightMm),
      maxHeightMm: Math.max(MAX_CARCASS_HEIGHT_MM, spec.heightMm),
      minDepthMm: Math.min(250, spec.depthMm),
      maxDepthMm: Math.max(650, spec.depthMm),
      loadTargetKg: spec.loadKg,
      cableAccess: Boolean(spec.cableAccess),
    },
    exterior: { frontType: spec.frontType, doorStyle: style.doorStyle, handleStyle: style.handleStyle },
    interior: {
      shelvesCount: spec.shelves,
      verticalDividers: 0,
      innerDrawerTray: false,
      ledStrip: false,
      softClose: spec.frontType !== 'niche',
    },
  };
  if (spec.wardrobeRod) mod.interior.wardrobeRod = true;
  if (spec.elevationMm !== undefined) mod.elevationMm = spec.elevationMm;
  return mod;
}

/** Porte pour un module seul : double à partir de 600 mm, sinon charnières côté mur. */
function doorFront(widthMm: number, index: number, count: number): FrontType {
  if (widthMm >= 600) return 'double_porte';
  return index < count / 2 ? 'porte_gauche' : 'porte_droite';
}

interface Layout {
  usableWidthMm: number;
  floorHeightMm: number;
  depthMm: number;
  level: ModuleLevel;
  upper: { heightMm: number; depthMm: number; elevationMm: number } | null;
}

function buildModules(input: NicheInput, layout: Layout, count: number, config: FurnitureConfig): ModuleSpec[] {
  const widths = splitWidthMm(layout.usableWidthMm, count);
  const innerH = layout.floorHeightMm - 2 * config.visibleThicknessMm;
  const specs: ModuleSpec[] = [];
  const probe = (frontType: FrontType): ModuleConfig =>
    toModule(
      { name: '', level: layout.level, widthMm: 600, heightMm: layout.floorHeightMm, depthMm: layout.depthMm, frontType, shelves: 0, loadKg: 80 },
      'probe',
      { frontType, doorStyle: 'lisse', handleStyle: 'push_open' },
    );
  const probeCfg = { ...config, defaultHeightMm: layout.floorHeightMm, defaultDepthMm: layout.depthMm, syncDimensions: true };
  const drawersFit = moduleDrawerDepthMm(probe('tiroirs_2'), probeCfg) >= 250;
  const base = { level: layout.level, heightMm: layout.floorHeightMm, depthMm: layout.depthMm };

  widths.forEach((w, i) => {
    const n = i + 1;
    if (input.usage === 'rangement_bas') {
      const drawers = drawersFit && layout.floorHeightMm >= 350 && (count === 1 ? false : i === Math.floor((count - 1) / 2));
      specs.push(
        drawers
          ? { ...base, name: `Tiroirs ${n}`, widthMm: w, frontType: layout.floorHeightMm >= 600 ? 'tiroirs_3' : 'tiroirs_2', shelves: 0, loadKg: 80 }
          : { ...base, name: `Caisson ${n}`, widthMm: w, frontType: doorFront(w, i, count), shelves: shelvesForHeight(innerH), loadKg: 80 },
      );
    } else if (input.usage === 'bibliotheque') {
      specs.push({ ...base, name: `Colonne ${n}`, widthMm: w, frontType: 'niche', shelves: shelvesForHeight(innerH), loadKg: 80 });
    } else if (input.usage === 'dressing') {
      // Penderie et étagères en alternance ; la penderie demande de la largeur et ~500 mm de profondeur.
      const hanging = i % 2 === 0 && w >= 450 && layout.depthMm >= 500;
      specs.push(
        hanging
          ? { ...base, name: `Penderie ${n}`, widthMm: w, frontType: doorFront(w, i, count), shelves: 0, loadKg: 80, wardrobeRod: true }
          : { ...base, name: `Étagères ${n}`, widthMm: w, frontType: doorFront(w, i, count), shelves: shelvesForHeight(innerH), loadKg: 80 },
      );
    } else {
      // Niche TV au centre (deux niches centrales si le nombre est pair, une seule sur deux modules).
      const centers = count % 2 === 1 ? [Math.floor(count / 2)] : count === 2 ? [0] : [count / 2 - 1, count / 2];
      if (centers.includes(i)) {
        specs.push({ ...base, name: `Niche TV ${n}`, widthMm: w, frontType: 'niche', shelves: innerH >= 400 ? 1 : 0, loadKg: 30, cableAccess: true });
      } else {
        const front: FrontType = drawersFit && layout.floorHeightMm >= 350 ? 'tiroirs_2' : 'abattant';
        specs.push({ ...base, name: `${front === 'abattant' ? 'Abattant' : 'Tiroirs'} ${n}`, widthMm: w, frontType: front, shelves: 0, loadKg: 30 });
      }
    }
  });

  if (layout.upper) {
    const up = layout.upper;
    widths.forEach((w, i) => {
      specs.push({
        name: `Étagère murale ${i + 1}`,
        level: 'upper_wall',
        widthMm: w,
        heightMm: up.heightMm,
        depthMm: up.depthMm,
        frontType: 'niche',
        shelves: shelvesForHeight(up.heightMm - 2 * config.visibleThicknessMm),
        loadKg: 30,
        elevationMm: up.elevationMm,
      });
    });
  }
  return specs;
}

function describeWidths(widths: number[], noun: string): string {
  const groups = new Map<number, number>();
  for (const w of widths) groups.set(w, (groups.get(w) ?? 0) + 1);
  const parts = [...groups.entries()]
    .sort((a, b) => b[1] - a[1] || b[0] - a[0])
    .map(([w, k], idx) => (idx === 0 ? `${k} ${noun}${k > 1 ? 's' : ''} de ${w} mm` : `${k} de ${w} mm`));
  return parts.join(' et ');
}

/**
 * Compose une configuration linéaire qui remplit la niche. Le nombre de modules est le plus petit qui
 * garde des largeurs de 400 à 900 mm, sans erreur de contrôle ni flèche critique quand c'est possible.
 */
export function planNicheLayout(input: NicheInput, config: FurnitureConfig): NichePlan {
  const notes: string[] = [];
  const widthMm = clampInt(input.widthMm, NICHE_LIMITS.minWidthMm, NICHE_LIMITS.maxWidthMm);
  const heightMm = clampInt(input.heightMm, NICHE_LIMITS.minHeightMm, NICHE_LIMITS.maxHeightMm);
  const depthMm = clampInt(input.depthMm, NICHE_LIMITS.minDepthMm, NICHE_LIMITS.maxDepthMm);
  if (widthMm !== Math.round(input.widthMm) || heightMm !== Math.round(input.heightMm) || depthMm !== Math.round(input.depthMm)) {
    notes.push(
      `Cotes ramenées à ${widthMm} × ${heightMm} × ${depthMm} mm (niche de ${NICHE_LIMITS.minWidthMm} à ${NICHE_LIMITS.maxWidthMm} mm de large, ${NICHE_LIMITS.minHeightMm} à ${NICHE_LIMITS.maxHeightMm} mm de haut, ${NICHE_LIMITS.minDepthMm} à ${NICHE_LIMITS.maxDepthMm} mm de profondeur).`,
    );
  }
  const usage: NicheUsage = NICHE_USAGES.some((u) => u.id === input.usage) ? input.usage : 'rangement_bas';
  const nicheInput: NicheInput = { widthMm, heightMm, depthMm, usage };

  const usableWidthMm = widthMm - 2 * NICHE_SIDE_CLEARANCE_MM;
  const usableHeightMm = heightMm - NICHE_TOP_CLEARANCE_MM;
  const availableMm = usableHeightMm - PLINTH_MM;

  // Profondeur : selon l'usage, sans dépasser la largeur des panneaux (joues, plateau et fond d'un seul tenant).
  const boardWidthMm = Math.min(
    referenceBoardMm(config.visibleMaterialId).widthMm,
    referenceBoardMm(config.hiddenMaterialId).widthMm,
  );
  const moduleDepthMm = Math.min(depthMm, USAGE_DEPTH_MM[usage], boardWidthMm);
  if (moduleDepthMm < depthMm) {
    notes.push(`Profondeur ${moduleDepthMm} mm sur ${depthMm} mm de niche (${moduleDepthMm === boardWidthMm && boardWidthMm < USAGE_DEPTH_MM[usage] ? 'largeur des panneaux' : 'usage'}).`);
  }

  let floorHeightMm: number;
  let level: ModuleLevel = 'base';
  let upper: Layout['upper'] = null;
  if (usage === 'rangement_bas') {
    floorHeightMm = Math.min(availableMm, 900);
  } else if (usage === 'meuble_tv') {
    floorHeightMm = Math.min(availableMm, 500);
    const spare = usableHeightMm - PLINTH_MM - floorHeightMm - TV_CLEARANCE_MM;
    if (spare >= 300) {
      const upperH = Math.min(450, spare);
      upper = {
        heightMm: upperH,
        depthMm: Math.min(moduleDepthMm, 350),
        elevationMm: usableHeightMm - upperH,
      };
    }
  } else {
    floorHeightMm = Math.min(availableMm, MAX_CARCASS_HEIGHT_MM);
    level = floorHeightMm >= 1400 ? 'column' : 'base';
    if (availableMm - MAX_CARCASS_HEIGHT_MM >= 30) {
      notes.push(`Caissons limités à ${MAX_CARCASS_HEIGHT_MM} mm (longueur des panneaux) : ${availableMm - MAX_CARCASS_HEIGHT_MM} mm libres en haut, à fermer par un bandeau.`);
    }
  }
  floorHeightMm = Math.max(300, floorHeightMm);

  const layout: Layout = { usableWidthMm, floorHeightMm, depthMm: moduleDepthMm, level, upper };
  const style = config.modules[0]?.exterior ?? { frontType: 'porte_droite', doorStyle: 'lisse', handleStyle: 'push_open' };

  const usageLabel = NICHE_USAGES.find((u) => u.id === usage)?.label ?? 'Meuble';
  const { mansardLeftHeightMm: _ml, mansardRightHeightMm: _mr, ...rest } = config;
  const makeConfig = (count: number): FurnitureConfig => ({
    ...rest,
    projectName: `${usageLabel} en niche ${widthMm} mm`,
    totalWidthMm: usableWidthMm,
    defaultHeightMm: floorHeightMm,
    defaultDepthMm: moduleDepthMm,
    syncDimensions: true,
    baseStyle: 'plinthe',
    baseHeightMm: PLINTH_MM,
    layoutShape: 'linear',
    mansardEnabled: false,
    modules: buildModules(nicheInput, layout, count, config).map((spec, i) =>
      toModule(spec, spec.level === 'upper_wall' ? `niche-h${i + 1}` : `niche-${i + 1}`, style),
    ),
  });

  // Plus petit nombre de modules sans erreur ni flèche critique, sinon sans erreur, sinon le minimum.
  const minCount = Math.max(1, Math.ceil(usableWidthMm / IDEAL_MAX_MODULE_MM));
  const maxCount = Math.max(minCount, Math.floor(usableWidthMm / IDEAL_MIN_MODULE_MM));
  let chosen: FurnitureConfig | null = null;
  let fallback: FurnitureConfig | null = null;
  for (let count = minCount; count <= maxCount && !chosen; count++) {
    const candidate = makeConfig(count);
    if (validateConstraints(candidate).some((v) => v.severity === 'error')) continue;
    if (!computeStructuralChecks(candidate).some((c) => c.status === 'critical')) chosen = candidate;
    else if (!fallback) fallback = candidate;
  }
  const result = chosen ?? fallback ?? makeConfig(minCount);
  if (!chosen) notes.push('Aucune répartition ne supprime toutes les alertes : vérifiez les contrôles avant de commander.');

  const floorMods = result.modules.filter((m) => m.level !== 'upper_wall');
  const upperMods = result.modules.filter((m) => m.level === 'upper_wall');
  const noun = usage === 'meuble_tv' || usage === 'rangement_bas' || level === 'base' ? 'caisson' : 'colonne';
  const maxShelves = Math.max(...floorMods.map((m) => m.interior.shelvesCount));
  const shelfText =
    (usage === 'bibliotheque' || usage === 'rangement_bas') && maxShelves > 0
      ? `, ${maxShelves} tablette${maxShelves > 1 ? 's' : ''} par ${noun}${usage === 'rangement_bas' ? ' à portes' : ''}`
      : '';
  const extras: string[] = [];
  if (usage === 'dressing') {
    const hanging = floorMods.filter((m) => m.interior.wardrobeRod).length;
    if (hanging > 0) extras.push(`${hanging} penderie${hanging > 1 ? 's' : ''}`, `${floorMods.length - hanging} à étagères`);
    else notes.push('Profondeur ou largeur trop faible pour une penderie (500 mm de profondeur, 450 mm de large) : étagères seulement.');
  }
  if (usage === 'rangement_bas') {
    const drawers = floorMods.filter((m) => m.exterior.frontType.startsWith('tiroirs')).length;
    if (drawers > 0) extras.push(`${drawers} à tiroirs`);
  }
  if (usage === 'meuble_tv') {
    const open = floorMods.filter((m) => m.exterior.frontType === 'niche').length;
    extras.push(`${open} niche${open > 1 ? 's' : ''} TV passe-câble`);
  }
  let summary = `${usageLabel} : ${describeWidths(floorMods.map((m) => m.widthMm), noun)} (H ${floorHeightMm} × P ${moduleDepthMm} mm)${shelfText}`;
  if (extras.length > 0) summary += ` dont ${extras.join(', ')}`;
  if (upperMods.length > 0) {
    summary += ` + ${upperMods.length} étagère${upperMods.length > 1 ? 's' : ''} murale${upperMods.length > 1 ? 's' : ''} de ${upperMods[0].heightMm} mm posée${upperMods.length > 1 ? 's' : ''} à ${upperMods[0].elevationMm} mm`;
  }
  summary += `, sur plinthe ${PLINTH_MM} mm. Jeux de pose : ${NICHE_SIDE_CLEARANCE_MM} mm par côté, ${NICHE_TOP_CLEARANCE_MM} mm en haut.`;

  return { config: result, summary, notes };
}
