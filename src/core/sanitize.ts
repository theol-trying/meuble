// Normalisation défensive des données venues de l'extérieur : localStorage (anciennes versions),
// liens de partage, fichiers importés et corps des requêtes API. Plutôt que de rejeter une donnée
// incomplète, on la complète avec les valeurs par défaut et on borne chaque champ : l'application
// ne doit jamais planter (écran blanc) sur une configuration abîmée ou malveillante.
import { ASSEMBLY_METHODS } from './assembly.ts';
import { createDefaultConfig } from './engine.ts';
import { HARDWARE_SUPPLIERS_CATALOG, MATERIALS_CATALOG, SUPPLIERS_CATALOG } from './materials.ts';
import { createDefaultRoomContext } from './roomCollision.ts';
import type {
  AtelierUserProfile,
  BackPanelType,
  BaseStyle,
  DoorStyle,
  EdgeBandingType,
  FloorStyle,
  FrontType,
  FurnitureConfig,
  HandleStyle,
  HardwareSupplierId,
  LayoutShape,
  MaterialId,
  ModuleConfig,
  ModuleLevel,
  ModuleWing,
  PlumbingCutout,
  ProjectCategory,
  RoomContextConfig,
  SavedProject,
  SupplierId,
} from './types.ts';

export const MAX_MODULES = 40;
export const MAX_ROOM_ITEMS = 20;
/** Photo de mur : au-delà, on l'ignore (le stockage local du navigateur est limité à ~5 Mo). */
export const MAX_PHOTO_DATA_URL_CHARS = 2_500_000;

const FRONT_TYPES: readonly FrontType[] = [
  'coffre',
  'porte_gauche',
  'porte_droite',
  'double_porte',
  'tiroirs_2',
  'tiroirs_3',
  'niche',
  'abattant',
  'coulissantes',
];
const DOOR_STYLES: readonly DoorStyle[] = ['lisse', 'gorge', 'shaker', 'tasseaux', 'verriere'];
const HANDLE_STYLES: readonly HandleStyle[] = ['push_open', 'bouton_laiton', 'barre_noir', 'cuir_cognac'];
const BASE_STYLES: readonly BaseStyle[] = ['patins', 'plinthe', 'pieds_bois', 'pieds_epingle', 'suspendu'];
const BACK_PANELS: readonly BackPanelType[] = ['none', 'hdf_3mm', 'structural_15mm'];
const EDGE_BANDINGS: readonly EdgeBandingType[] = ['brut', 'abs_match', 'placage_bois'];
const LAYOUT_SHAPES: readonly LayoutShape[] = ['linear', 'l_shape', 'u_shape'];
const WINGS: readonly ModuleWing[] = ['main', 'right', 'left'];
const LEVELS: readonly ModuleLevel[] = ['base', 'column', 'upper_wall'];
const PLUMBING: readonly PlumbingCutout[] = ['none', 'rear_left', 'rear_right', 'rear_center'];
const FLOORS: readonly FloorStyle[] = ['parquet_chene', 'beton_cire', 'carrelage'];
const CATEGORIES: readonly ProjectCategory[] = ['banc_tv', 'bibliotheque', 'dressing', 'buffet', 'sur_mesure'];
const LOAD_TARGETS = [30, 80, 150] as const;

type Rec = Record<string, unknown>;

export function isRecord(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function pick<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

function num(v: unknown, fallback: number, min: number, max: number, integer = true): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(max, Math.max(min, n));
  return integer ? Math.round(clamped) : clamped;
}

function optNum(v: unknown, min: number, max: number): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = num(v, NaN, min, max);
  return Number.isFinite(n) ? n : undefined;
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

/** Texte libre : chaîne bornée, caractères de contrôle retirés. */
export function cleanText(v: unknown, fallback: string, maxLen = 120): string {
  if (typeof v !== 'string') return fallback;
  const s = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  return s ? s.slice(0, maxLen) : fallback;
}

/** Identifiant sûr (lettres, chiffres, tirets, soulignés). */
export function cleanId(v: unknown, fallback: string, maxLen = 64): string {
  if (typeof v !== 'string') return fallback;
  return /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v.slice(0, maxLen) : fallback;
}

// Les fonds techniques (HDF) ne peuvent pas servir de matériau de face.
const MATERIAL_IDS = (Object.keys(MATERIALS_CATALOG) as MaterialId[]).filter((id) => MATERIALS_CATALOG[id].selectable !== false);
const SUPPLIER_IDS = Object.keys(SUPPLIERS_CATALOG) as SupplierId[];
const HARDWARE_IDS = ['same_as_wood', ...Object.keys(HARDWARE_SUPPLIERS_CATALOG)] as HardwareSupplierId[];

function normalizeModule(raw: unknown, index: number, template: ModuleConfig): ModuleConfig | null {
  if (!isRecord(raw)) return null;
  const c = isRecord(raw.constraints) ? raw.constraints : {};
  const ex = isRecord(raw.exterior) ? raw.exterior : {};
  const inn = isRecord(raw.interior) ? raw.interior : {};
  const t = template.constraints;

  const minWidthMm = num(c.minWidthMm, t.minWidthMm, 150, 3000);
  const maxWidthMm = num(c.maxWidthMm, t.maxWidthMm, minWidthMm, 3000);
  const minHeightMm = num(c.minHeightMm, t.minHeightMm, 150, 2800);
  const maxHeightMm = num(c.maxHeightMm, t.maxHeightMm, minHeightMm, 2800);
  const minDepthMm = num(c.minDepthMm, t.minDepthMm, 100, 1000);
  const maxDepthMm = num(c.maxDepthMm, t.maxDepthMm, minDepthMm, 1000);
  const rawLoad = num(c.loadTargetKg, t.loadTargetKg, 0, 500);
  const loadTargetKg = LOAD_TARGETS.reduce((best, v) => (Math.abs(v - rawLoad) < Math.abs(best - rawLoad) ? v : best));

  const mod: ModuleConfig = {
    id: cleanId(raw.id, `mod-${index + 1}`),
    name: cleanText(raw.name, `Module ${index + 1}`, 80),
    widthMm: num(raw.widthMm, template.widthMm, 150, 3000),
    heightMm: num(raw.heightMm, template.heightMm, 150, 2800),
    depthMm: num(raw.depthMm, template.depthMm, 100, 1000),
    constraints: {
      minWidthMm,
      maxWidthMm,
      minHeightMm,
      maxHeightMm,
      minDepthMm,
      maxDepthMm,
      loadTargetKg,
      cableAccess: bool(c.cableAccess, false),
    },
    exterior: {
      frontType: pick(ex.frontType, FRONT_TYPES, 'porte_droite'),
      doorStyle: pick(ex.doorStyle, DOOR_STYLES, 'lisse'),
      handleStyle: pick(ex.handleStyle, HANDLE_STYLES, 'push_open'),
    },
    interior: {
      shelvesCount: num(inn.shelvesCount, 0, 0, 12),
      verticalDividers: num(inn.verticalDividers, 0, 0, 8),
      innerDrawerTray: bool(inn.innerDrawerTray, false),
      ledStrip: bool(inn.ledStrip, false),
      softClose: bool(inn.softClose, true),
    },
  };
  if (inn.wardrobeRod !== undefined) mod.interior.wardrobeRod = bool(inn.wardrobeRod, false);
  if (inn.trouserRack !== undefined) mod.interior.trouserRack = bool(inn.trouserRack, false);
  if (inn.plumbingCutout !== undefined) mod.interior.plumbingCutout = pick(inn.plumbingCutout, PLUMBING, 'none');
  if (raw.wing !== undefined) mod.wing = pick(raw.wing, WINGS, 'main');
  if (raw.level !== undefined) mod.level = pick(raw.level, LEVELS, 'base');
  const elevation = optNum(raw.elevationMm, 0, 2600);
  if (elevation !== undefined) mod.elevationMm = elevation;
  if (raw.slopeEnabled !== undefined) mod.slopeEnabled = bool(raw.slopeEnabled, false);
  const sl = optNum(raw.slopeLeftHeightMm, 150, 2800);
  const sr = optNum(raw.slopeRightHeightMm, 150, 2800);
  if (sl !== undefined) mod.slopeLeftHeightMm = sl;
  if (sr !== undefined) mod.slopeRightHeightMm = sr;
  return mod;
}

/**
 * Configuration de meuble complète et bornée, ou `null` si la donnée n'en est manifestement pas une
 * (pas d'objet, aucun module exploitable).
 */
export function normalizeConfig(raw: unknown): FurnitureConfig | null {
  if (!isRecord(raw) || !Array.isArray(raw.modules)) return null;
  const d = createDefaultConfig();
  const template = d.modules[1];
  const usedIds = new Set<string>();
  const modules: ModuleConfig[] = [];
  for (const [i, m] of raw.modules.slice(0, MAX_MODULES).entries()) {
    const mod = normalizeModule(m, i, template);
    if (!mod) continue;
    while (usedIds.has(mod.id)) mod.id = `${mod.id}-${i + 1}`;
    usedIds.add(mod.id);
    modules.push(mod);
  }
  if (modules.length === 0) return null;

  const cfg: FurnitureConfig = {
    projectName: cleanText(raw.projectName, d.projectName, 100),
    totalWidthMm: num(raw.totalWidthMm, d.totalWidthMm, 200, 20000),
    defaultHeightMm: num(raw.defaultHeightMm, d.defaultHeightMm, 150, 2800),
    defaultDepthMm: num(raw.defaultDepthMm, d.defaultDepthMm, 100, 1000),
    syncDimensions: bool(raw.syncDimensions, d.syncDimensions),
    baseStyle: pick(raw.baseStyle, BASE_STYLES, d.baseStyle),
    baseHeightMm: num(raw.baseHeightMm, d.baseHeightMm, 0, 400),
    backPanelType: pick(raw.backPanelType, BACK_PANELS, d.backPanelType),
    edgeBanding: pick(raw.edgeBanding, EDGE_BANDINGS, d.edgeBanding),
    sawKerfMm: num(raw.sawKerfMm, d.sawKerfMm, 0, 10, false),
    gapMm: num(raw.gapMm, d.gapMm, 0, 10, false),
    visibleMaterialId: pick(raw.visibleMaterialId, MATERIAL_IDS, d.visibleMaterialId),
    frontMaterialId: pick(raw.frontMaterialId, MATERIAL_IDS, d.frontMaterialId),
    hiddenMaterialId: pick(raw.hiddenMaterialId, MATERIAL_IDS, d.hiddenMaterialId),
    visibleThicknessMm: num(raw.visibleThicknessMm, d.visibleThicknessMm, 6, 50),
    frontThicknessMm: num(raw.frontThicknessMm, d.frontThicknessMm, 6, 50),
    hiddenThicknessMm: num(raw.hiddenThicknessMm, d.hiddenThicknessMm, 6, 50),
    selectedSupplier: pick(raw.selectedSupplier, SUPPLIER_IDS, d.selectedSupplier),
    selectedHardwareSupplier: pick(raw.selectedHardwareSupplier, HARDWARE_IDS, d.selectedHardwareSupplier),
    modules,
  };
  if (raw.layoutShape !== undefined) cfg.layoutShape = pick(raw.layoutShape, LAYOUT_SHAPES, 'linear');
  if (raw.assemblyMethod !== undefined) cfg.assemblyMethod = pick(raw.assemblyMethod, ASSEMBLY_METHODS, 'tourillons');
  const filler = optNum(raw.cornerFillerMm, 0, 300);
  if (filler !== undefined) cfg.cornerFillerMm = filler;
  if (raw.mansardEnabled !== undefined) cfg.mansardEnabled = bool(raw.mansardEnabled, false);
  const ml = optNum(raw.mansardLeftHeightMm, 150, 2800);
  const mr = optNum(raw.mansardRightHeightMm, 150, 2800);
  if (ml !== undefined) cfg.mansardLeftHeightMm = ml;
  if (mr !== undefined) cfg.mansardRightHeightMm = mr;
  if (raw.continuousGrainFronts !== undefined) cfg.continuousGrainFronts = bool(raw.continuousGrainFronts, false);
  return cfg;
}

function normalizeList<T>(raw: unknown, map: (item: Rec, i: number) => T): T[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, MAX_ROOM_ITEMS)
    .filter(isRecord)
    .map((item, i) => map(item, i));
}

export function normalizeRoomContext(raw: unknown): RoomContextConfig {
  const d = createDefaultRoomContext();
  if (!isRecord(raw)) return d;
  const room: RoomContextConfig = {
    enabled: bool(raw.enabled, d.enabled),
    wallWidthMm: num(raw.wallWidthMm, d.wallWidthMm, 500, 20000),
    wallHeightMm: num(raw.wallHeightMm, d.wallHeightMm, 1000, 6000),
    wallColorHex: typeof raw.wallColorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.wallColorHex) ? raw.wallColorHex : d.wallColorHex,
    floorStyle: pick(raw.floorStyle, FLOORS, d.floorStyle ?? 'parquet_chene'),
    showSwingArcs: bool(raw.showSwingArcs, d.showSwingArcs ?? true),
    baseboardHeightMm: num(raw.baseboardHeightMm, d.baseboardHeightMm, 0, 300),
    baseboardDepthMm: num(raw.baseboardDepthMm, d.baseboardDepthMm, 0, 60),
    furnitureOffsetXMm: num(raw.furnitureOffsetXMm, d.furnitureOffsetXMm, -10000, 10000),
    windowEnabled: bool(raw.windowEnabled, d.windowEnabled),
    windowXMm: num(raw.windowXMm, d.windowXMm, -10000, 10000),
    windowSillHeightMm: num(raw.windowSillHeightMm, d.windowSillHeightMm, 0, 4000),
    windowWidthMm: num(raw.windowWidthMm, d.windowWidthMm, 100, 8000),
    windowHeightMm: num(raw.windowHeightMm, d.windowHeightMm, 100, 4000),
    outlets: Array.isArray(raw.outlets)
      ? normalizeList(raw.outlets, (o, i) => ({
          id: cleanId(o.id, `outlet-${i + 1}`),
          label: cleanText(o.label, `Prise ${i + 1}`, 60),
          xMm: num(o.xMm, 0, -10000, 10000),
          yMm: num(o.yMm, 300, 0, 4000),
        }))
      : d.outlets,
    radiators: Array.isArray(raw.radiators)
      ? normalizeList(raw.radiators, (r, i) => ({
          id: cleanId(r.id, `rad-${i + 1}`),
          label: cleanText(r.label, `Radiateur ${i + 1}`, 60),
          xMm: num(r.xMm, 0, -10000, 10000),
          widthMm: num(r.widthMm, 500, 50, 4000),
          heightMm: num(r.heightMm, 600, 50, 3000),
          depthMm: num(r.depthMm, 100, 10, 400),
        }))
      : d.radiators,
    switches: Array.isArray(raw.switches)
      ? normalizeList(raw.switches, (s, i) => ({
          id: cleanId(s.id, `sw-${i + 1}`),
          label: cleanText(s.label, `Interrupteur ${i + 1}`, 60),
          xMm: num(s.xMm, 0, -10000, 10000),
          yMm: num(s.yMm, 1100, 0, 4000),
        }))
      : d.switches,
  };
  if (
    typeof raw.photoDataUrl === 'string' &&
    /^data:image\/(png|jpeg|webp);base64,/.test(raw.photoDataUrl) &&
    raw.photoDataUrl.length <= MAX_PHOTO_DATA_URL_CHARS
  ) {
    room.photoDataUrl = raw.photoDataUrl;
  }
  const pw = optNum(raw.photoWallWidthMm, 200, 20000);
  if (pw !== undefined) room.photoWallWidthMm = pw;
  const px = optNum(raw.photoOffsetXMm, -10000, 10000);
  if (px !== undefined) room.photoOffsetXMm = px;
  const py = optNum(raw.photoOffsetYMm, -10000, 10000);
  if (py !== undefined) room.photoOffsetYMm = py;
  if (raw.photoOpacity !== undefined) room.photoOpacity = num(raw.photoOpacity, 0.6, 0, 1, false);
  return room;
}

/** Retire la photo du mur (lourde et personnelle) avant un partage ou un envoi au serveur. */
export function withoutRoomPhoto(room: RoomContextConfig | undefined): RoomContextConfig | undefined {
  if (!room) return room;
  const { photoDataUrl: _photo, ...rest } = room;
  return rest;
}

export function normalizeSavedProject(raw: unknown): SavedProject | null {
  if (!isRecord(raw)) return null;
  const config = normalizeConfig(raw.config);
  const id = cleanId(raw.id, '');
  if (!config || !id) return null;
  const updated = typeof raw.updatedAtIso === 'string' ? Date.parse(raw.updatedAtIso) : NaN;
  const project: SavedProject = {
    id,
    ownerId: cleanId(raw.ownerId, 'local-atelier'),
    category: pick(raw.category, CATEGORIES, 'sur_mesure'),
    name: cleanText(raw.name, config.projectName, 100),
    description: cleanText(raw.description, '', 300),
    variantLabel: cleanText(raw.variantLabel, 'v1', 60),
    updatedAtIso: Number.isFinite(updated) ? new Date(updated).toISOString() : new Date(0).toISOString(),
    config,
  };
  if (raw.roomContext !== undefined) project.roomContext = normalizeRoomContext(raw.roomContext);
  return project;
}

/** Profils d'atelier : purement locaux, sans email (donnée personnelle inutile ici). */
export function normalizeProfile(raw: unknown): AtelierUserProfile | null {
  if (!isRecord(raw)) return null;
  const id = cleanId(raw.id, '');
  if (!id) return null;
  return {
    id,
    displayName: cleanText(raw.displayName, 'Atelier', 60),
    roleLabel: cleanText(raw.roleLabel, 'Atelier', 40),
  };
}
