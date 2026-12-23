import type { CheekMachining } from './assembly.ts';

export type MaterialId =
  | 'pin_brut'
  | 'chene_massif'
  | 'noyer_massif'
  | 'contreplaque_bouleau'
  | 'sapin_epicea'
  | 'melamine_blanc'
  | 'laque_sauge'
  | 'laque_anthracite'
  | 'osb_3'
  | 'hdf_3mm';

export type FrontType =
  | 'coffre'
  | 'porte_gauche'
  | 'porte_droite'
  | 'double_porte'
  | 'tiroirs_2'
  | 'tiroirs_3'
  | 'niche'
  | 'abattant'
  | 'coulissantes';

export type DoorStyle = 'lisse' | 'gorge' | 'shaker' | 'tasseaux' | 'verriere';

export type HandleStyle = 'push_open' | 'bouton_laiton' | 'barre_noir' | 'cuir_cognac';

export type BaseStyle = 'patins' | 'plinthe' | 'pieds_bois' | 'pieds_epingle' | 'suspendu';

export type BackPanelType = 'none' | 'hdf_3mm' | 'structural_15mm';

export type EdgeBandingType = 'brut' | 'abs_match' | 'placage_bois';

/** Assemblage des caissons : tourillons collés (défaut), excentriques Ø15 ou vis confirmat 7 × 50. */
export type AssemblyMethod = 'tourillons' | 'excentriques' | 'vis_confirmat';

export type SupplierCategory = 'gsb' | 'online_custom' | 'pro_network';

export type SupplierId =
  | 'leroy_merlin'
  | 'castorama'
  | 'brico_depot'
  | 'bricoman'
  | 'bauhaus'
  | 'tosize'
  | 'boutique_bois'
  | 'ilicut'
  | 'dispano';

export type HardwareSupplierId =
  | 'same_as_wood'
  | 'foussier'
  | 'bricozor'
  | 'manomano'
  | 'lmc'
  | 'hafele';

export interface MaterialSpec {
  id: MaterialId;
  name: string;
  category: 'bois_massif' | 'panneau' | 'finition';
  colorHex: string;
  grainHex: string;
  roughness: number;
  metalness: number;
  clearcoat: number;
  pattern: 'wood_soft' | 'wood_hard' | 'plywood' | 'osb' | 'matte_solid';
  youngModulusMPa: number;
  densityKgM3: number;
  defaultThicknessMm: number;
  /** Indicative reference price per m² in EUR (overridden by live supplier catalog) */
  basePricePerM2: number;
  /**
   * Coefficient de fluage k_def (Eurocode 5, classe de service 1) : sous charge permanente, la flèche
   * finale vaut la flèche instantanée × (1 + k_def).
   */
  creepFactor: number;
  /** false : matériau technique (fonds HDF, fonds de tiroir) non proposé pour les faces du meuble. */
  selectable?: boolean;
}

export interface ModuleConstraints {
  minWidthMm: number;
  maxWidthMm: number;
  minHeightMm: number;
  maxHeightMm: number;
  minDepthMm: number;
  maxDepthMm: number;
  loadTargetKg: 30 | 80 | 150;
  cableAccess: boolean;
}

export interface ModuleExteriorStyle {
  frontType: FrontType;
  doorStyle: DoorStyle;
  handleStyle: HandleStyle;
}

export type PlumbingCutout = 'none' | 'rear_left' | 'rear_right' | 'rear_center';

export interface ModuleInteriorConfig {
  shelvesCount: number;
  verticalDividers: number;
  innerDrawerTray: boolean;
  ledStrip: boolean;
  softClose: boolean;
  wardrobeRod?: boolean;
  trouserRack?: boolean;
  plumbingCutout?: PlumbingCutout;
}

export type LayoutShape = 'linear' | 'l_shape' | 'u_shape';

export type ModuleWing = 'main' | 'right' | 'left';

export type ModuleLevel = 'base' | 'column' | 'upper_wall';

export type FloorStyle = 'parquet_chene' | 'beton_cire' | 'carrelage';

export interface ModuleConfig {
  id: string;
  name: string;
  wing?: ModuleWing;
  level?: ModuleLevel;
  elevationMm?: number;
  slopeEnabled?: boolean;
  slopeLeftHeightMm?: number;
  slopeRightHeightMm?: number;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  constraints: ModuleConstraints;
  exterior: ModuleExteriorStyle;
  interior: ModuleInteriorConfig;
}

export interface FurnitureConfig {
  projectName: string;
  totalWidthMm: number;
  defaultHeightMm: number;
  defaultDepthMm: number;
  syncDimensions: boolean;
  baseStyle: BaseStyle;
  baseHeightMm: number;
  backPanelType: BackPanelType;
  edgeBanding: EdgeBandingType;
  /** Absent : tourillons (configurations enregistrées avant ce choix). */
  assemblyMethod?: AssemblyMethod;
  sawKerfMm: number;
  gapMm: number;
  visibleMaterialId: MaterialId;
  frontMaterialId: MaterialId;
  hiddenMaterialId: MaterialId;
  visibleThicknessMm: number;
  frontThicknessMm: number;
  hiddenThicknessMm: number;
  selectedSupplier: SupplierId;
  selectedHardwareSupplier: HardwareSupplierId;
  layoutShape?: LayoutShape;
  cornerFillerMm?: number;
  mansardEnabled?: boolean;
  mansardLeftHeightMm?: number;
  mansardRightHeightMm?: number;
  /** Veinage continu : façades d'un même module débitées côte à côte, dans l'ordre visuel (défaut false). */
  continuousGrainFronts?: boolean;
  modules: ModuleConfig[];
}

export interface SupplierBoardOffer {
  materialId: MaterialId;
  sku: string;
  productName: string;
  boardLengthMm: number;
  boardWidthMm: number;
  thicknessMm: number;
  pricePerBoardEur: number;
  pricePerM2Eur: number;
  inStock: boolean;
  productUrl: string;
  /** 'catalog' : prix indicatif de l'application ; 'user' : prix saisi par l'utilisateur. */
  sourceMode: 'catalog' | 'user';
  fetchedAt: string;
}

export interface SupplierHardwareTariff {
  hingePairEur: number;
  /** Kit portes coulissantes (double rail haut + bas, roulettes, guides) ; absent : prix indicatif par défaut. */
  slidingDoorKitEur?: number;
  softCloseUpgradeEur: number;
  drawerSlidePairEur: number;
  gasStrutPairEur: number;
  handleUnitEur: number;
  legUnitEur: number;
  ledKitEur: number;
  screwsAndBracketsFlatEur: number;
  /** Jeu excentrique Ø15 + tige, à l'unité (absent : prix par défaut du moteur). */
  camLockSetEur?: number;
  /** Vis confirmat 7 × 50 avec son cache-vis, à l'unité (absent : prix par défaut du moteur). */
  confirmatScrewEur?: number;
  finishOilOrWaxEur: number;
}

export interface SupplierProfile {
  id: SupplierId;
  name: string;
  category: SupplierCategory;
  country: 'FR' | 'EU';
  tagline: string;
  websiteUrl: string;
  cutPricePerCutEur: number;
  freeCutsThreshold: number;
  edgeBandingPerMeterEur: number;
  deliveryBaseEur: number;
  lastUpdatedIso: string;
  offers: Record<MaterialId, SupplierBoardOffer>;
  hardware: SupplierHardwareTariff;
  /**
   * 'board' (défaut) : on achète des panneaux entiers puis on paie chaque coupe (GSB, négoce).
   * 'cut_to_size' : service de découpe à la cote en ligne, facturé à la surface des pièces + par pièce.
   */
  pricingMode?: 'board' | 'cut_to_size';
  cutToSize?: {
    /** Majoration de surface facturée pour la chute (1,15 = +15 %). */
    wasteFactor: number;
    /** Prix de façonnage par pièce découpée. */
    perPieceEur: number;
    /** Surface minimale facturée par pièce (m²). */
    minPieceAreaM2: number;
  };
}

export interface HardwareSupplierProfile {
  id: Exclude<HardwareSupplierId, 'same_as_wood'>;
  name: string;
  category: 'quincaillerie_pro' | 'marketplace' | 'fabricant_eu';
  country: 'FR' | 'EU';
  tagline: string;
  websiteUrl: string;
  deliveryBaseEur: number;
  tariff: SupplierHardwareTariff;
}

export interface CutPiece {
  code: string;
  moduleId: string;
  moduleName: string;
  partName: string;
  zone: 'visible' | 'front' | 'hidden';
  materialId: MaterialId;
  materialName: string;
  qty: number;
  lengthMm: number;
  widthMm: number;
  thicknessMm: number;
  edgeBandingMeters: number;
  edgeSides?: { top: boolean; bottom: boolean; left: boolean; right: boolean };
  bevelAngleDeg?: number;
  cutShape?: 'rect' | 'trapezoid' | 'mitre';
  slopeLeftMm?: number;
  slopeRightMm?: number;
  /** Pièce debout débitée couchée : sa hauteur est portée par la longueur (sens du fil). Portes et vantaux. */
  heightAlongLength?: boolean;
  /** Chant ferré, meuble vu de face (cuvettes Ø35 percées sur la face intérieure). */
  hingeSide?: 'left' | 'right' | 'bottom';
  /** Joues : perçages de la face intérieure (taquets, jonctions). */
  cheek?: CheekMachining;
  /** Façade à débiter d'un seul tenant avec ses voisines ; absent : réglage du projet (commande groupée). */
  continuousGrain?: boolean;
  note: string;
}

export interface PackedBoard {
  boardIndex: number;
  zone: 'visible' | 'front' | 'hidden';
  materialId: MaterialId;
  materialName: string;
  boardLengthMm: number;
  boardWidthMm: number;
  thicknessMm: number;
  usedAreaRatio: number;
  wasteAreaRatio: number;
  strips: Array<{
    stripIndex: number;
    usedLengthMm: number;
    capacityMm: number;
    items: Array<{ code: string; label: string; lengthMm: number; widthMm: number }>;
  }>;
}

export interface StructuralCheck {
  moduleId: string;
  moduleName: string;
  /** Élément le plus sollicité du module (plateau, couvercle, tablette). */
  elementName?: string;
  spanMm: number;
  thicknessMm: number;
  loadKg: number;
  estimatedSagMm: number;
  maxAllowedSagMm: number;
  status: 'ok' | 'warning' | 'critical';
  message: string;
}

export interface ConstraintViolation {
  moduleId?: string;
  severity: 'warning' | 'error';
  message: string;
}

export interface HardwareBomItem {
  id: string;
  label: string;
  spec: string;
  qty: number;
  unit: string;
}

export interface HardwareBom {
  totalCutPieces: number;
  totalBoards: number;
  woodScrews4x35Qty: number;
  dowels8x30Qty: number;
  camLocksQty?: number;
  confirmatScrewsQty?: number;
  backNailsOrScrewsQty: number;
  interModuleBoltsQty: number;
  shelfPegs5mmQty: number;
  hingeCount: number;
  drawerSlidePairs: number;
  gasStrutPairs: number;
  flapStaysPairs: number;
  handlesCount: number;
  pushLatchesCount: number;
  legsOrPadsCount: number;
  ledKitsCount: number;
  wardrobeRodsCount?: number;
  trouserRacksCount?: number;
  slidingDoorKitsCount?: number;
  flushPullsCount?: number;
  wallCleatRailsCount?: number;
  antiTipBracketsCount?: number;
  tools: string[];
  items: HardwareBomItem[];
}

export interface CostBreakdown {
  woodVisibleEur: number;
  woodFrontEur: number;
  woodHiddenEur: number;
  totalWoodEur: number;
  totalCuts: number;
  cutServiceEur: number;
  edgeBandingEur: number;
  hardwareEur: number;
  finishEur: number;
  totalProjectEur: number;
  boardsCount: number;
  wastePercent: number;
  estimatedWeightKg: number;
  packedBoards: PackedBoard[];
  /** Découpe à la cote : bois facturé au m² des pièces, pas de panneaux entiers à acheter. */
  cutToSize: boolean;
  piecesCount: number;
}

export interface ManualPieceOverride {
  boardIndex: number;
  xMm: number;
  yMm: number;
  rotated: boolean;
}

export interface PlacedCutPiece {
  uid: string;
  code: string;
  label: string;
  zone: 'visible' | 'front' | 'hidden';
  materialId: MaterialId;
  thicknessMm: number;
  boardIndex: number;
  xMm: number;
  yMm: number;
  lengthMm: number;
  widthMm: number;
  rotated: boolean;
  grainLocked: boolean;
  hasCollision: boolean;
  outOfBounds: boolean;
  bevelAngleDeg?: number;
  cutShape?: 'rect' | 'trapezoid' | 'mitre';
  slopeLeftMm?: number;
  slopeRightMm?: number;
  /** Pièce debout débitée couchée : sa hauteur est portée par la longueur (sens du fil). Portes et vantaux. */
  heightAlongLength?: boolean;
  /** Chant ferré, meuble vu de face (cuvettes Ø35 percées sur la face intérieure). */
  hingeSide?: 'left' | 'right' | 'bottom';
  cheek?: CheekMachining;
  /** Façades débitées d'un seul tenant pour que le fil se suive (repère de la ligne de débit). */
  grainMatchGroup?: string;
}

/** Chute réutilisable d'un panneau (trait de scie déduit), longueur dans le sens du panneau. */
export interface BoardOffcut {
  xMm: number;
  yMm: number;
  lengthMm: number;
  widthMm: number;
}

export interface BoardLayout {
  boardIndex: number;
  /** Zone principale (plus grande surface posée) : un panneau peut mêler plusieurs zones. */
  zone: 'visible' | 'front' | 'hidden';
  /** Zones présentes sur le panneau (débit mutualisé par matériau et épaisseur). */
  zones?: Array<'visible' | 'front' | 'hidden'>;
  /** Chute du stock de l'utilisateur : déjà payée, hors devis. */
  fromStock?: boolean;
  /** Chutes réutilisables restant après débit (au moins 250 × 80 mm) ; aucune en découpe à la cote. */
  offcuts?: BoardOffcut[];
  /** false : pièces imbriquées sans coupe traversante possible (plan modifié à la main). */
  guillotineFeasible?: boolean;
  materialId: MaterialId;
  materialName: string;
  boardLengthMm: number;
  boardWidthMm: number;
  thicknessMm: number;
  usedAreaRatio: number;
  wasteAreaRatio: number;
  pieces: PlacedCutPiece[];
}

export interface RoomOutlet {
  id: string;
  label: string;
  xMm: number;
  yMm: number;
}

export interface RoomRadiator {
  id: string;
  label: string;
  xMm: number;
  widthMm: number;
  heightMm: number;
  depthMm: number;
}

export interface RoomSwitch {
  id: string;
  label: string;
  xMm: number;
  yMm: number;
}

export interface RoomContextConfig {
  enabled: boolean;
  wallWidthMm: number;
  wallHeightMm: number;
  wallColorHex: string;
  floorStyle?: FloorStyle;
  showSwingArcs?: boolean;
  baseboardHeightMm: number;
  baseboardDepthMm: number;
  furnitureOffsetXMm: number;
  windowEnabled: boolean;
  windowXMm: number;
  windowSillHeightMm: number;
  windowWidthMm: number;
  windowHeightMm: number;
  outlets: RoomOutlet[];
  radiators?: RoomRadiator[];
  switches?: RoomSwitch[];
  photoDataUrl?: string;
  photoWallWidthMm?: number;
  photoOffsetXMm?: number;
  photoOffsetYMm?: number;
  photoOpacity?: number;
}

export interface DeliveryCheckpoint {
  id: 'car_trunk' | 'standard_door' | 'stairwell';
  label: string;
  limitLabel: string;
  status: 'ok' | 'warning' | 'critical';
  message: string;
}

export interface DeliveryPassageReport {
  maxBoardLengthMm: number;
  maxBoardWidthMm: number;
  maxPieceLengthMm: number;
  maxPieceWidthMm: number;
  maxModuleDimsMm: { width: number; height: number; depth: number };
  overallStatus: 'ok' | 'warning' | 'critical';
  checkpoints: DeliveryCheckpoint[];
}

export interface ConsumablesBom {
  finishLabel: string;
  finishSurfaceM2: number;
  finishCoats: number;
  finishLitersNeeded: number;
  finishCansQty: number;
  finishCanSizeLabel: string;
  edgeBandingMeters: number;
  edgeRolls10mQty: number;
  glueMlNeeded: number;
  glueBottles250mlQty: number;
  sandpaperSheetsQty: number;
  estimatedConsumablesEur: number;
}

export interface RoomCollisionWarning {
  id: string;
  severity: 'warning' | 'error';
  moduleId?: string;
  message: string;
}

export type ProjectCategory = 'banc_tv' | 'bibliotheque' | 'dressing' | 'buffet' | 'sur_mesure';

/** Profil d'atelier purement local (nom affiché sur les liens de partage), sans donnée personnelle. */
export interface AtelierUserProfile {
  id: string;
  displayName: string;
  roleLabel: string;
}

export interface SavedProject {
  id: string;
  ownerId: string;
  category: ProjectCategory;
  name: string;
  description: string;
  variantLabel: string;
  updatedAtIso: string;
  config: FurnitureConfig;
  roomContext?: RoomContextConfig;
}

export interface SharedProjectSnapshot {
  shareId: string;
  title: string;
  authorName: string;
  createdAtIso: string;
  /** Lien court : date après laquelle le serveur l'efface (absente pour les liens autonomes #p=). */
  expiresAtIso?: string;
  readOnly: true;
  config: FurnitureConfig;
  roomContext?: RoomContextConfig;
}

