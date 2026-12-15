export type MaterialId =
  | 'pin_brut'
  | 'chene_massif'
  | 'noyer_massif'
  | 'contreplaque_bouleau'
  | 'sapin_epicea'
  | 'melamine_blanc'
  | 'laque_sauge'
  | 'laque_anthracite'
  | 'osb_3';

export type FrontType =
  | 'coffre'
  | 'porte_gauche'
  | 'porte_droite'
  | 'double_porte'
  | 'tiroirs_2'
  | 'tiroirs_3'
  | 'niche'
  | 'abattant';

export type DoorStyle = 'lisse' | 'gorge' | 'shaker' | 'tasseaux' | 'verriere';

export type HandleStyle = 'push_open' | 'bouton_laiton' | 'barre_noir' | 'cuir_cognac';

export type BaseStyle = 'patins' | 'plinthe' | 'pieds_bois' | 'pieds_epingle' | 'suspendu';

export type BackPanelType = 'none' | 'hdf_3mm' | 'structural_15mm';

export type EdgeBandingType = 'brut' | 'abs_match' | 'placage_bois';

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
  sourceMode: 'live_fetch' | 'verified_catalog';
  fetchedAt: string;
}

export interface SupplierHardwareTariff {
  hingePairEur: number;
  softCloseUpgradeEur: number;
  drawerSlidePairEur: number;
  gasStrutPairEur: number;
  handleUnitEur: number;
  legUnitEur: number;
  ledKitEur: number;
  screwsAndBracketsFlatEur: number;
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
  liveStatus: 'live' | 'catalog';
  offers: Record<MaterialId, SupplierBoardOffer>;
  hardware: SupplierHardwareTariff;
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
}

export interface BoardLayout {
  boardIndex: number;
  zone: 'visible' | 'front' | 'hidden';
  materialId: MaterialId;
  materialName: string;
  boardLengthMm: number;
  boardWidthMm: number;
  thicknessMm: number;
  usedAreaRatio: number;
  wasteAreaRatio: number;
  pieces: PlacedCutPiece[];
}

export type StockStatus = 'in_stock' | 'low_stock' | 'on_order';

export interface StoreStockInfo {
  status: StockStatus;
  qtyAvailable: number;
  delayLabel: string;
}

export interface LocalStoreProfile {
  storeId: string;
  supplierId: SupplierId;
  supplierName: string;
  storeName: string;
  city: string;
  postalCode: string;
  distanceKm: number;
  priceMultiplier: number;
  pickupDelay: string;
  stockByMaterial: Record<MaterialId, StoreStockInfo>;
}

export interface RefreshQueueJob {
  jobId: string;
  postalCode: string;
  storeId?: string;
  status: 'queued' | 'running' | 'completed';
  progressPercent: number;
  totalTasks: number;
  completedTasks: number;
  startedAtIso: string;
  completedAtIso?: string;
  notes: string[];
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

export interface AtelierUserProfile {
  id: string;
  displayName: string;
  email: string;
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
  readOnly: true;
  config: FurnitureConfig;
  roomContext?: RoomContextConfig;
}

