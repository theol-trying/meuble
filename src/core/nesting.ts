import {
  CONFIRMAT_SPEC,
  CAM_SPEC,
  DOWEL_SPEC,
  cheekMachining,
  jointFastenerLayout,
  resolveAssemblyMethod,
  type CheekMachining,
} from './assembly.ts';
import {
  analyzeGuillotine,
  isUsableOffcut,
  packGuillotine,
  type GRect,
  type PackBinSpec,
  type PackItem,
} from './guillotine.ts';
import { HINGE_CUP_AXIS_MM, hingeOffsetsMm } from './hinges.ts';
import { MATERIALS_CATALOG, SUPPLIERS_CATALOG } from './materials.ts';
import { expandStockForMaterial, type OffcutStockItem } from './offcuts.ts';
import type {
  AssemblyMethod,
  BoardLayout,
  BoardOffcut,
  CutPiece,
  FurnitureConfig,
  ManualPieceOverride,
  MaterialId,
  PlacedCutPiece,
  SupplierProfile,
} from './types.ts';

type Zone = 'visible' | 'front' | 'hidden';
const ZONES: readonly Zone[] = ['visible', 'front', 'hidden'];

export interface NestingOptions {
  grainLockByZone: Record<Zone, boolean>;
  overrides: Record<string, ManualPieceOverride>;
  /** Chutes en stock de l'utilisateur : garnies avant d'acheter des panneaux. */
  offcutStock?: OffcutStockItem[];
  /**
   * Garder les panneaux vidés à la main (plan de travail à l'écran, où l'on peut y reposer une pièce).
   * Par défaut ils sont retirés : ni achetés, ni exportés. La numérotation des autres ne change pas.
   */
  keepEmptyBoards?: boolean;
}

export function isMaterialGrained(materialId: MaterialId): boolean {
  const mat = MATERIALS_CATALOG[materialId];
  return mat.pattern !== 'matte_solid';
}

/** Façade veinée : elle peut se débiter d'un seul tenant avec les autres façades de sa ligne de débit. */
export function isContinuousGrainCandidate(p: { zone: Zone; materialId: MaterialId }): boolean {
  return p.zone === 'front' && isMaterialGrained(p.materialId);
}

/** Repères des façades réellement débitées d'un seul tenant sur ce calepinage. */
export function continuousGrainCodes(boards: BoardLayout[]): Set<string> {
  return new Set(boards.flatMap((b) => b.pieces.filter((p) => p.grainMatchGroup).map((p) => p.code)));
}

export function getPlacedDimensions(piece: Pick<PlacedCutPiece, 'lengthMm' | 'widthMm' | 'rotated'>) {
  return {
    wMm: piece.rotated ? piece.widthMm : piece.lengthMm,
    hMm: piece.rotated ? piece.lengthMm : piece.widthMm,
  };
}

function rectsOverlap(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  minSpacingMm: number,
): boolean {
  return (
    ax < bx + bw + minSpacingMm &&
    ax + aw + minSpacingMm > bx &&
    ay < by + bh + minSpacingMm &&
    ay + ah + minSpacingMm > by
  );
}

interface ExpandablePiece {
  uid: string;
  code: string;
  rowIndex: number;
  label: string;
  zone: Zone;
  materialId: MaterialId;
  thicknessMm: number;
  lengthMm: number;
  widthMm: number;
  grainLocked: boolean;
  bevelAngleDeg?: number;
  cutShape?: 'rect' | 'trapezoid' | 'mitre';
  slopeLeftMm?: number;
  slopeRightMm?: number;
  heightAlongLength?: boolean;
  hingeSide?: CutPiece['hingeSide'];
  cheek?: CheekMachining;
  continuousGrain: boolean;
}

/** Pièces posées d'un seul tenant : une pièce seule, ou les façades d'un module à veinage continu. */
interface NestUnit {
  members: Array<{ piece: ExpandablePiece; dx: number; dy: number }>;
  w: number;
  h: number;
  canRotate: boolean;
  grainMatchGroup?: string;
}

function toPlaced(
  piece: ExpandablePiece,
  boardIndex: number,
  xMm: number,
  yMm: number,
  rotated: boolean,
  grainMatchGroup?: string,
): PlacedCutPiece {
  const placed: PlacedCutPiece = {
    uid: piece.uid,
    code: piece.code,
    label: piece.label,
    zone: piece.zone,
    materialId: piece.materialId,
    thicknessMm: piece.thicknessMm,
    boardIndex,
    xMm,
    yMm,
    lengthMm: piece.lengthMm,
    widthMm: piece.widthMm,
    rotated,
    grainLocked: piece.grainLocked,
    hasCollision: false,
    outOfBounds: false,
    bevelAngleDeg: piece.bevelAngleDeg,
    cutShape: piece.cutShape,
    slopeLeftMm: piece.slopeLeftMm,
    slopeRightMm: piece.slopeRightMm,
    heightAlongLength: piece.heightAlongLength,
    hingeSide: piece.hingeSide,
    cheek: piece.cheek,
  };
  if (grainMatchGroup) placed.grainMatchGroup = grainMatchGroup;
  return placed;
}

/**
 * Unités à ranger. Veinage continu : les façades d'une même ligne de débit (tiroirs, vantaux d'une double
 * porte ou coulissants) forment un bloc aligné dans le sens du fil, trait de scie compris, jamais pivoté.
 * Un bloc plus grand que le panneau retombe sur des pièces séparées.
 */
function buildUnits(
  items: ExpandablePiece[],
  kerf: number,
  boardLengthMm: number,
  boardWidthMm: number,
): NestUnit[] {
  const single = (piece: ExpandablePiece): NestUnit => ({
    members: [{ piece, dx: 0, dy: 0 }],
    w: piece.lengthMm,
    h: piece.widthMm,
    canRotate: !piece.grainLocked,
  });
  const units: NestUnit[] = [];
  const rows = new Map<number, ExpandablePiece[]>();
  for (const piece of items) {
    if (!piece.continuousGrain || !isContinuousGrainCandidate(piece)) {
      units.push(single(piece));
      continue;
    }
    const list = rows.get(piece.rowIndex);
    if (list) list.push(piece);
    else rows.set(piece.rowIndex, [piece]);
  }
  for (const list of rows.values()) {
    if (list.length < 2) {
      units.push(...list.map(single));
      continue;
    }
    const first = list[0];
    // Tiroirs empilés (le premier en haut) et vantaux hauts débités couchés, tête à droite (celui de gauche en
    // haut) : les pièces se suivent dans la largeur du panneau. Vantaux plus larges que hauts : bout à bout.
    const stacked = first.code.endsWith('-TF') || first.heightAlongLength === true;
    const w = stacked ? first.lengthMm : list.length * first.lengthMm + (list.length - 1) * kerf;
    const h = stacked ? list.length * first.widthMm + (list.length - 1) * kerf : first.widthMm;
    if (w > boardLengthMm || h > boardWidthMm) {
      units.push(...list.map(single));
      continue;
    }
    units.push({
      members: list.map((piece, i) => ({
        piece,
        dx: stacked ? 0 : i * (first.lengthMm + kerf),
        dy: stacked ? i * (first.widthMm + kerf) : 0,
      })),
      w,
      h,
      canRotate: false,
      grainMatchGroup: first.code,
    });
  }
  return units;
}

function mainZone(pieces: PlacedCutPiece[], fallback: Zone): { zone: Zone; zones: Zone[] } {
  const area: Record<Zone, number> = { visible: 0, front: 0, hidden: 0 };
  for (const p of pieces) area[p.zone] += p.lengthMm * p.widthMm;
  const zones = ZONES.filter((z) => area[z] > 0);
  if (zones.length === 0) return { zone: fallback, zones: [fallback] };
  const zone = zones.reduce((best, z) => (area[z] > area[best] ? z : best), zones[0]);
  return { zone, zones };
}

/** Part de chaque zone dans un panneau, au prorata de la surface des pièces posées. */
export function boardZoneShares(board: BoardLayout): Record<Zone, number> {
  const area: Record<Zone, number> = { visible: 0, front: 0, hidden: 0 };
  let total = 0;
  for (const p of board.pieces) {
    const a = p.lengthMm * p.widthMm;
    area[p.zone] += a;
    total += a;
  }
  if (total <= 0) return { visible: 0, front: 0, hidden: 0, [board.zone]: 1 };
  return { visible: area.visible / total, front: area.front / total, hidden: area.hidden / total };
}

interface GroupBoards {
  purchased: Array<Omit<BoardLayout, 'boardIndex'>>;
  stock: Array<Omit<BoardLayout, 'boardIndex'>>;
}

function nestGroup(
  items: ExpandablePiece[],
  config: FurnitureConfig,
  boardLengthMm: number,
  boardWidthMm: number,
  stockItems: OffcutStockItem[],
): GroupBoards {
  const { materialId, thicknessMm } = items[0];
  const materialName = MATERIALS_CATALOG[materialId].name;
  const kerf = Math.max(0, config.sawKerfMm);
  const units = buildUnits(items, kerf, boardLengthMm, boardWidthMm);
  const packItems: PackItem[] = units.map((u, id) => ({ id, w: u.w, h: u.h, canRotate: u.canRotate }));
  const stockUnits = expandStockForMaterial(stockItems, materialId, thicknessMm);
  const stockSpecs: PackBinSpec[] = stockUnits.map((s, ref) => ({
    lengthMm: s.item.lengthMm,
    widthMm: s.item.widthMm,
    stock: true,
    ref,
  }));
  const result = packGuillotine(packItems, { lengthMm: boardLengthMm, widthMm: boardWidthMm }, kerf, stockSpecs);

  const makeBoard = (lengthMm: number, widthMm: number, pieces: PlacedCutPiece[], fromStock: boolean) => {
    const { zone, zones } = mainZone(pieces, items[0].zone);
    const board: Omit<BoardLayout, 'boardIndex'> = {
      zone,
      zones,
      materialId,
      materialName,
      boardLengthMm: lengthMm,
      boardWidthMm: widthMm,
      thicknessMm,
      usedAreaRatio: 0,
      wasteAreaRatio: 1,
      pieces,
    };
    if (fromStock) board.fromStock = true;
    return board;
  };

  const out: GroupBoards = { purchased: [], stock: [] };
  for (const bin of result.bins) {
    const pieces: PlacedCutPiece[] = [];
    for (const pl of bin.placements) {
      const unit = units[pl.id];
      for (const m of unit.members) {
        pieces.push(toPlaced(m.piece, 0, pl.x + m.dx, pl.y + m.dy, pl.rotated, unit.grainMatchGroup));
      }
    }
    const board = makeBoard(bin.spec.lengthMm, bin.spec.widthMm, pieces, bin.spec.stock);
    (bin.spec.stock ? out.stock : out.purchased).push(board);
  }
  // Pièce plus grande que le panneau : seule sur son panneau, dimensions réelles, signalée hors panneau.
  for (const id of result.oversize) {
    const unit = units[id];
    const piece = unit.members[0].piece;
    const rotated = unit.canRotate && piece.lengthMm < piece.widthMm;
    out.purchased.push(makeBoard(boardLengthMm, boardWidthMm, [toPlaced(piece, 0, 0, 0, rotated)], false));
  }
  return out;
}

/** Tolérance de lecture d'un plan (mm) : la même que celle de la détection de chevauchement. */
function analysisTolerance(kerfMm: number): number {
  return Math.max(0.01, Math.min(1, kerfMm));
}

function analyzeBoard(board: BoardLayout, kerfMm: number) {
  return analyzeGuillotine(
    board.boardLengthMm,
    board.boardWidthMm,
    board.pieces.map((p) => {
      const { wMm, hMm } = getPlacedDimensions(p);
      return { x: p.xMm, y: p.yMm, w: wMm, h: hMm };
    }),
    Math.max(0, kerfMm),
    analysisTolerance(Math.max(0, kerfMm)),
  );
}

/** Chutes réutilisables d'un panneau (au moins 250 × 80 mm, trait de scie déduit), les plus grandes d'abord. */
export function computeBoardOffcuts(board: BoardLayout, kerfMm: number): BoardOffcut[] {
  return usableOffcuts(analyzeBoard(board, kerfMm).freeRects);
}

function usableOffcuts(freeRects: GRect[]): BoardOffcut[] {
  return freeRects
    .map((r) => ({
      xMm: Math.round(r.x * 10) / 10,
      yMm: Math.round(r.y * 10) / 10,
      lengthMm: Math.floor(r.w + 1e-6),
      widthMm: Math.floor(r.h + 1e-6),
    }))
    .filter((o) => isUsableOffcut(o.lengthMm, o.widthMm))
    .sort((a, b) => b.lengthMm * b.widthMm - a.lengthMm * a.widthMm);
}

export function computeInteractiveNesting(
  config: FurnitureConfig,
  cutList: CutPiece[],
  supplier: SupplierProfile = SUPPLIERS_CATALOG[config.selectedSupplier] ?? SUPPLIERS_CATALOG.leroy_merlin,
  options: NestingOptions = {
    grainLockByZone: {
      visible: isMaterialGrained(config.visibleMaterialId),
      front: isMaterialGrained(config.frontMaterialId),
      hidden: isMaterialGrained(config.hiddenMaterialId),
    },
    overrides: {},
  },
): BoardLayout[] {
  // Débit mutualisé : toutes les pièces d'un même matériau et d'une même épaisseur partagent leurs
  // panneaux, quelle que soit leur zone ; chacune garde son propre verrouillage de fil.
  const groups = new Map<string, ExpandablePiece[]>();
  const uidCounter: Record<string, number> = {};
  cutList.forEach((row, rowIndex) => {
    const grainLocked = options.grainLockByZone[row.zone] && isMaterialGrained(row.materialId);
    const key = `${row.materialId}|${row.thicknessMm}`;
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
    }
    for (let q = 0; q < row.qty; q++) {
      const nextNum = (uidCounter[row.code] ?? 0) + 1;
      uidCounter[row.code] = nextNum;
      list.push({
        uid: `${row.code}#${nextNum}`,
        code: row.code,
        rowIndex,
        label: row.partName,
        zone: row.zone,
        materialId: row.materialId,
        thicknessMm: row.thicknessMm,
        lengthMm: row.lengthMm,
        widthMm: row.widthMm,
        grainLocked,
        bevelAngleDeg: row.bevelAngleDeg,
        cutShape: row.cutShape,
        slopeLeftMm: row.slopeLeftMm,
        slopeRightMm: row.slopeRightMm,
        heightAlongLength: row.heightAlongLength,
        hingeSide: row.hingeSide,
        cheek: row.cheek,
        continuousGrain: row.continuousGrain ?? config.continuousGrainFronts === true,
      });
    }
  });

  // Ordre des panneaux : structure visible, puis façades, puis zones cachées (zone la plus visible du groupe).
  const zoneRank = (list: ExpandablePiece[]) => Math.min(...list.map((p) => ZONES.indexOf(p.zone)));
  const orderedGroups = [...groups.values()]
    .filter((list) => list.length > 0)
    .map((list, order) => ({ list, order, rank: zoneRank(list) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order);

  const stock = usableStock(cutList, options.offcutStock ?? []);
  const purchased: Array<Omit<BoardLayout, 'boardIndex'>> = [];
  const fromStock: Array<Omit<BoardLayout, 'boardIndex'>> = [];
  for (const { list } of orderedGroups) {
    const { materialId } = list[0];
    const offer = supplier.offers[materialId] ?? SUPPLIERS_CATALOG.leroy_merlin.offers[materialId];
    const res = nestGroup(list, config, offer.boardLengthMm, offer.boardWidthMm, stock);
    purchased.push(...res.purchased);
    fromStock.push(...res.stock);
  }
  // Panneaux achetés d'abord (numéros continus pour la liste d'achats), puis chutes en stock.
  const boards: BoardLayout[] = [...purchased, ...fromStock].map((b, i) => {
    const board = { ...b, boardIndex: i + 1 } as BoardLayout;
    for (const p of board.pieces) p.boardIndex = board.boardIndex;
    return board;
  });
  const boardByIndex = new Map<number, BoardLayout>(boards.map((b) => [b.boardIndex, b]));

  // Apply manual drag / move / rotate overrides while validating collisions and bounds
  const allPieces = boards.flatMap((b) => b.pieces);
  const brokenGroups = new Set<string>();
  for (const piece of allPieces) {
    const ov = options.overrides[piece.uid];
    if (!ov) continue;
    if (piece.grainMatchGroup) brokenGroups.add(piece.grainMatchGroup);
    piece.rotated = piece.grainLocked ? false : ov.rotated;
    piece.xMm = Math.max(0, Math.round(ov.xMm));
    piece.yMm = Math.max(0, Math.round(ov.yMm));

    // Changement de panneau : même matériau et même épaisseur suffisent (zones mutualisées).
    const targetBoard = boardByIndex.get(ov.boardIndex);
    if (
      targetBoard &&
      targetBoard.materialId === piece.materialId &&
      targetBoard.thicknessMm === piece.thicknessMm &&
      ov.boardIndex !== piece.boardIndex
    ) {
      const oldBoard = boardByIndex.get(piece.boardIndex);
      if (oldBoard) {
        oldBoard.pieces = oldBoard.pieces.filter((p) => p.uid !== piece.uid);
      }
      piece.boardIndex = ov.boardIndex;
      targetBoard.pieces.push(piece);
    }
  }

  // Façade déplacée à la main : son bloc n'est plus d'un seul tenant, le repère ≋ mentirait.
  for (const piece of allPieces) {
    if (piece.grainMatchGroup && brokenGroups.has(piece.grainMatchGroup)) delete piece.grainMatchGroup;
  }

  // En découpe à la cote, les chutes des panneaux restent chez le fournisseur.
  const supplierKeepsOffcuts = supplier.pricingMode === 'cut_to_size';

  // Recompute collisions, bounds, and board usage ratios
  const kerf = Math.max(0, config.sawKerfMm);
  for (const board of boards) {
    let usedArea = 0;
    for (let i = 0; i < board.pieces.length; i++) {
      const a = board.pieces[i];
      const dimA = getPlacedDimensions(a);
      a.outOfBounds =
        a.xMm < 0 ||
        a.yMm < 0 ||
        // Un trait de scie décimal laisse un reste d'arrondi : pas un dépassement.
        a.xMm + dimA.wMm > board.boardLengthMm + 0.01 ||
        a.yMm + dimA.hMm > board.boardWidthMm + 0.01;
      a.hasCollision = false;
      usedArea += a.lengthMm * a.widthMm;

      for (let j = 0; j < board.pieces.length; j++) {
        if (i === j) continue;
        const b = board.pieces[j];
        const dimB = getPlacedDimensions(b);
        if (rectsOverlap(a.xMm, a.yMm, dimA.wMm, dimA.hMm, b.xMm, b.yMm, dimB.wMm, dimB.hMm, Math.max(0, kerf - 1))) {
          a.hasCollision = true;
          break;
        }
      }
    }
    const boardArea = board.boardLengthMm * board.boardWidthMm;
    const ratio = boardArea > 0 ? Math.min(1, usedArea / boardArea) : 0;
    board.usedAreaRatio = Math.round(ratio * 100) / 100;
    board.wasteAreaRatio = Math.round((1 - ratio) * 100) / 100;
    const { zone, zones } = mainZone(board.pieces, board.zone);
    board.zone = zone;
    board.zones = zones;
    board.offcuts = [];
    if (board.pieces.length > 0) {
      const analysis = analyzeBoard(board, kerf);
      board.guillotineFeasible = analysis.feasible;
      if (board.fromStock || !supplierKeepsOffcuts) board.offcuts = usableOffcuts(analysis.freeRects);
    }
  }

  return options.keepEmptyBoards ? boards : boards.filter((b) => b.pieces.length > 0);
}

/** Chutes où au moins une pièce tient : les autres n'entrent ni dans le plan, ni dans son empreinte. */
function usableStock(cutList: CutPiece[], stock: OffcutStockItem[]): OffcutStockItem[] {
  return stock.filter((it) =>
    cutList.some(
      (p) =>
        p.materialId === it.materialId &&
        p.thicknessMm === it.thicknessMm &&
        Math.min(p.lengthMm, p.widthMm) <= Math.min(it.lengthMm, it.widthMm) &&
        Math.max(p.lengthMm, p.widthMm) <= Math.max(it.lengthMm, it.widthMm),
    ),
  );
}

/**
 * Empreinte de tout ce qui fixe le calepinage automatique (pièces, formats de panneau, trait de scie, fil,
 * chutes en stock). Des déplacements faits à la main ne valent que pour l'empreinte où ils ont été faits.
 */
export function nestingInputSignature(
  config: FurnitureConfig,
  cutList: CutPiece[],
  supplier: SupplierProfile,
  grainLockByZone: Record<Zone, boolean>,
  offcutStock: OffcutStockItem[] = [],
): string {
  const materials = new Set(cutList.map((p) => p.materialId));
  const formats = [...materials].map((id) => {
    const offer = supplier.offers[id] ?? SUPPLIERS_CATALOG.leroy_merlin.offers[id];
    return `${id}:${offer.boardLengthMm}x${offer.boardWidthMm}`;
  });
  const stock = usableStock(cutList, offcutStock)
    .map((it) => `${it.materialId}:${it.thicknessMm}:${it.lengthMm}x${it.widthMm}*${it.qty}`)
    .sort();
  return JSON.stringify([
    cutList.map((p) => `${p.code}*${p.qty}:${p.lengthMm}x${p.widthMm}x${p.thicknessMm}:${p.materialId}:${p.zone}`),
    formats,
    config.sawKerfMm,
    // Réglages de fil : seulement s'il y a des pièces sur lesquelles ils agissent.
    config.continuousGrainFronts === true && cutList.some((p) => p.qty > 1 && isContinuousGrainCandidate(p)),
    ZONES.map((z) => grainLockByZone[z] && cutList.some((p) => p.zone === z && isMaterialGrained(p.materialId))),
    stock,
  ]);
}

/** Question posée avant d'exporter un plan où des pièces se chevauchent ou sortent du panneau. */
export function nestingCollisionWarning(pieceCount: number): string {
  const many = pieceCount > 1;
  return `${pieceCount} pièce${many ? 's' : ''} se chevauche${many ? 'nt' : ''} ou dépasse${many ? 'nt' : ''} du panneau sur le calepinage : ce plan ne peut pas être débité tel quel. Exporter quand même ?`;
}

interface BoardPoint {
  xMm: number;
  yMm: number;
}

/** Repère de la pièce (x dans la longueur, y dans la largeur, origine en haut à gauche) → panneau. */
function toBoardPoint(p: PlacedCutPiece, x: number, y: number): BoardPoint {
  return p.rotated ? { xMm: p.xMm + p.widthMm - y, yMm: p.yMm + x } : { xMm: p.xMm + x, yMm: p.yMm + y };
}

/**
 * Contour d'une pièce sous rampant, en coordonnées panneau (origine en haut à gauche), ou null si la
 * découpe est un simple rectangle. Une façade ferrée est vue côté intérieur, la face qui reçoit les
 * cuvettes : sa gauche et sa droite sont donc inversées par rapport au meuble vu de face.
 */
export function placedPieceOutline(p: PlacedCutPiece): BoardPoint[] | null {
  if (p.cutShape !== 'trapezoid' || !p.slopeLeftMm || !p.slopeRightMm) return null;
  const mirrored = p.hingeSide !== undefined;
  const heightMm = p.heightAlongLength ? p.lengthMm : p.widthMm;
  const left = Math.min(heightMm, mirrored ? p.slopeRightMm : p.slopeLeftMm);
  const right = Math.min(heightMm, mirrored ? p.slopeLeftMm : p.slopeRightMm);
  const local: Array<[number, number]> = p.heightAlongLength
    ? // Porte couchée d'un quart de tour : pied à gauche, côté gauche en haut.
      [[0, p.widthMm], [right, p.widthMm], [left, 0], [0, 0]]
    : [[0, p.widthMm], [p.lengthMm, p.widthMm], [p.lengthMm, p.widthMm - right], [0, p.widthMm - left]];
  return local.map(([x, y]) => toBoardPoint(p, x, y));
}

/** Contour de coupe : trapèze ou rectangle, sens antihoraire vu en repère CNC, départ en bas à gauche. */
function cutContour(p: PlacedCutPiece): BoardPoint[] {
  const outline = placedPieceOutline(p);
  if (outline) return outline;
  const { wMm, hMm } = getPlacedDimensions(p);
  return [
    { xMm: p.xMm, yMm: p.yMm + hMm },
    { xMm: p.xMm + wMm, yMm: p.yMm + hMm },
    { xMm: p.xMm + wMm, yMm: p.yMm },
    { xMm: p.xMm, yMm: p.yMm },
  ];
}

/** Axes des cuvettes Ø35 d'une porte ou d'un abattant, face intérieure vers le haut. */
export function hingeCupCenters(p: PlacedCutPiece): BoardPoint[] {
  if (!p.hingeSide) return [];
  if (p.hingeSide === 'bottom') {
    return hingeOffsetsMm(p.lengthMm, 2).map((x) => toBoardPoint(p, x, p.widthMm - HINGE_CUP_AXIS_MM));
  }
  const heightMm = p.heightAlongLength ? p.lengthMm : p.widthMm;
  const slopedHeight = p.hingeSide === 'left' ? p.slopeLeftMm : p.slopeRightMm;
  const edgeMm = p.cutShape === 'trapezoid' && slopedHeight ? Math.min(heightMm, slopedHeight) : heightMm;
  const offsets = hingeOffsetsMm(edgeMm);
  // Vu de l'intérieur, le côté gauche du meuble passe à droite, donc en bas une fois la porte couchée.
  if (p.heightAlongLength) {
    const y = p.hingeSide === 'left' ? p.widthMm - HINGE_CUP_AXIS_MM : HINGE_CUP_AXIS_MM;
    return offsets.map((x) => toBoardPoint(p, x, y));
  }
  const x = p.hingeSide === 'left' ? p.lengthMm - HINGE_CUP_AXIS_MM : HINGE_CUP_AXIS_MM;
  return offsets.map((fromBottom) => toBoardPoint(p, x, p.widthMm - fromBottom));
}

/** Réglages du projet utiles aux usinages (défaut : tourillons, panneaux de 18 mm). */
export type MachiningConfig = Pick<FurnitureConfig, 'assemblyMethod' | 'visibleThicknessMm' | 'hiddenThicknessMm'>;

export interface DxfLayer {
  name: string;
  color: number;
  /** Usinage porté par le calque, pour la légende. */
  label?: string;
}

const JOINERY_LAYERS: Record<AssemblyMethod, DxfLayer[]> = {
  tourillons: [{ name: 'DRILL_DOWEL_8MM', color: 2, label: 'tourillons' }],
  excentriques: [
    { name: 'DRILL_DOWEL_8MM', color: 2, label: 'tourillons d’alignement' },
    { name: 'DRILL_CAM_BOLT_5MM', color: 30, label: 'tiges d’excentriques' },
  ],
  vis_confirmat: [{ name: 'DRILL_CONFIRMAT_7MM', color: 30, label: 'vis confirmat' }],
};

/** Calques du DXF selon le mode d'assemblage : même source pour le fichier et la légende à l'écran. */
export function nestingDxfLayers(method: AssemblyMethod): DxfLayer[] {
  return [
    { name: 'BOARD_OUTLINE', color: 7 },
    { name: 'CUT_PIECES', color: 1 },
    { name: 'POCKET_HINGE_35MM', color: 5, label: 'cuvettes Ø35' },
    { name: 'DRILL_SYS32_5MM', color: 6, label: 'Système 32' },
    ...JOINERY_LAYERS[method],
    { name: 'LABELS', color: 3 },
  ];
}

/** Perçage d'une pièce posée, dans le repère du panneau (origine en haut à gauche). */
interface BoardDrilling {
  layer: string;
  tool: string;
  diameterMm: number;
  depthMm: number;
  at: BoardPoint;
}

/**
 * Côté d'une joue dans le meuble : deux joues d'un même caisson sont symétriques, pas identiques. La première
 * de la ligne (#1) est la gauche, la seconde la droite ; sous un rampant, le code le dit.
 */
export function cheekSide(p: { code: string; uid: string }): 'gauche' | 'droite' | null {
  const suffix = p.code.split('-').pop();
  if (suffix === 'JG') return 'gauche';
  if (suffix === 'JD') return 'droite';
  if (suffix !== 'J') return null;
  return Number(p.uid.split('#').pop()) % 2 === 1 ? 'gauche' : 'droite';
}

/**
 * Tous les perçages d'une pièce : taquets, jonctions selon le mode d'assemblage et cuvettes de charnières.
 * Source unique du DXF et du G-code, aux mêmes cotes que les gabarits 1:1.
 */
function pieceDrillings(p: PlacedCutPiece, method: AssemblyMethod): BoardDrilling[] {
  const out: BoardDrilling[] = [];
  const suffix = p.code.split('-').pop() ?? '';
  if (suffix === 'J' || suffix === 'JG' || suffix === 'JD') {
    const W = p.widthMm;
    const cheek =
      p.cheek ?? cheekMachining({ cheekMm: p.lengthMm, lowestCheekMm: p.lengthMm, depthMm: W, bottomMm: 18, topMm: 18 });
    // Face intérieure dessus, pied à gauche : le chant avant est en haut sur une joue gauche, en bas sur une droite.
    const left = cheekSide(p) === 'gauche';
    const drill = (layer: string, tool: string, y: number, fromFront: number, diameterMm: number, depthMm: number) =>
      out.push({ layer, tool, diameterMm, depthMm, at: toBoardPoint(p, y, left ? fromFront : W - fromFront) });
    for (const y of cheek.shelfYsMm) {
      for (const x of cheek.shelfXsMm) drill('DRILL_SYS32_5MM', 'foret D5 (taquets)', y, x, 5, 12);
    }
    const joint = jointFastenerLayout(method, W);
    for (const y of cheek.jointYsMm) {
      for (const x of joint.dowelsMm) drill('DRILL_DOWEL_8MM', 'foret D8 (tourillons)', y, x, DOWEL_SPEC.diameterMm, DOWEL_SPEC.faceDepthMm);
      for (const x of joint.camsMm) drill('DRILL_CAM_BOLT_5MM', 'foret D5 (tiges)', y, x, CAM_SPEC.boltHoleDiameterMm, CAM_SPEC.boltHoleDepthMm);
      for (const x of joint.screwsMm) drill('DRILL_CONFIRMAT_7MM', 'foret D7 (confirmat, traversant)', y, x, CONFIRMAT_SPEC.shankHoleDiameterMm, p.thicknessMm + 0.5);
    }
  }
  for (const at of hingeCupCenters(p)) {
    out.push({ layer: 'POCKET_HINGE_35MM', tool: 'meche D35 (cuvettes, face interieure dessus)', diameterMm: 35, depthMm: 12.5, at });
  }
  return out;
}

/** Contour décalé vers l'extérieur (pièce convexe) : trajectoire de l'axe d'une fraise de rayon `d`. */
export function offsetContour(points: BoardPoint[], d: number): BoardPoint[] {
  const n = points.length;
  const area = points.reduce((acc, a, i) => {
    const b = points[(i + 1) % n];
    return acc + a.xMm * b.yMm - b.xMm * a.yMm;
  }, 0);
  const sign = area > 0 ? 1 : -1;
  const edges = points.map((a, i) => {
    const b = points[(i + 1) % n];
    const len = Math.hypot(b.xMm - a.xMm, b.yMm - a.yMm) || 1;
    const ux = (b.xMm - a.xMm) / len;
    const uy = (b.yMm - a.yMm) / len;
    return { x: a.xMm + uy * d * sign, y: a.yMm - ux * d * sign, ux, uy };
  });
  return edges.map((e, i) => {
    const prev = edges[(i + n - 1) % n];
    const det = prev.ux * e.uy - prev.uy * e.ux;
    if (Math.abs(det) < 1e-9) return { xMm: e.x, yMm: e.y };
    const t = ((e.x - prev.x) * e.uy - (e.y - prev.y) * e.ux) / det;
    return { xMm: prev.x + prev.ux * t, yMm: prev.y + prev.uy * t };
  });
}

/**
 * Nombre de traits de scie d'un panneau, lu sur son plan de coupe guillotine : coupes de séparation
 * entre pièces et coupes de mise à dimension (chute retirée). Une pièce déplacée à la main hors d'un
 * plan guillotine compte une coupe par côté qui ne touche pas le bord.
 */
export function estimateBoardCuts(board: BoardLayout, kerfMm = 0): number {
  return analyzeBoard(board, kerfMm).cuts;
}

export function generateNestingSvg(boards: BoardLayout[], kerfMm: number): string {
  const margin = 40;
  const gapY = 120;
  let currentY = margin;
  const maxBoardW = Math.max(2500, ...boards.map((b) => b.boardLengthMm));
  const totalWidth = maxBoardW + margin * 2;
  const totalHeight =
    boards.reduce((acc, b) => acc + b.boardWidthMm + gapY, margin) + margin;

  const elements: string[] = [];

  for (const board of boards) {
    elements.push(
      `<g id="board-${board.boardIndex}" transform="translate(${margin}, ${currentY})">`,
    );
    elements.push(
      `  <text x="0" y="-18" font-family="monospace" font-size="38" font-weight="bold" fill="#18181b">Panneau #${board.boardIndex}${board.fromStock ? ' (chute en stock)' : ''} - ${board.materialName} (${board.boardLengthMm} x ${board.boardWidthMm} x ${board.thicknessMm} mm | Trait ${kerfMm} mm)</text>`,
    );
    elements.push(
      `  <rect x="0" y="0" width="${board.boardLengthMm}" height="${board.boardWidthMm}" fill="#faf8f3" stroke="#18181b" stroke-width="3" />`,
    );
    // Grain arrow indicator
    elements.push(
      `  <line x1="60" y1="${board.boardWidthMm - 30}" x2="360" y2="${board.boardWidthMm - 30}" stroke="#a16207" stroke-width="2" stroke-dasharray="12 6" />`,
    );
    // Chutes réutilisables (à garder)
    for (const o of board.offcuts ?? []) {
      elements.push(
        `  <rect x="${o.xMm}" y="${o.yMm}" width="${o.lengthMm}" height="${o.widthMm}" fill="#ecfdf5" stroke="#059669" stroke-width="1.5" stroke-dasharray="10 6" />`,
        `  <text x="${o.xMm + o.lengthMm / 2}" y="${o.yMm + o.widthMm / 2 + 8}" text-anchor="middle" font-family="monospace" font-size="22" fill="#047857">Chute ${o.lengthMm} x ${o.widthMm}</text>`,
      );
    }

    for (const p of board.pieces) {
      const { wMm, hMm } = getPlacedDimensions(p);
      const fill = p.hasCollision || p.outOfBounds ? '#fecaca' : '#fef3c7';
      const stroke = p.hasCollision || p.outOfBounds ? '#dc2626' : '#92400e';
      const outline = placedPieceOutline(p);
      if (outline) {
        const pts = outline.map((pt) => `${pt.xMm},${pt.yMm}`).join(' ');
        elements.push(
          `  <rect x="${p.xMm}" y="${p.yMm}" width="${wMm}" height="${hMm}" fill="none" stroke="${stroke}" stroke-width="1" stroke-dasharray="8 6" />`,
          `  <polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="2.5" />`,
        );
      } else {
        elements.push(
          `  <rect x="${p.xMm}" y="${p.yMm}" width="${wMm}" height="${hMm}" fill="${fill}" stroke="${stroke}" stroke-width="2" />`,
        );
      }
      const cx = p.xMm + wMm / 2;
      const cy = p.yMm + hMm / 2;
      const bevelNote = p.bevelAngleDeg ? ` [Biais ${p.bevelAngleDeg}°]` : '';
      elements.push(
        `  <text x="${cx}" y="${cy - 8}" text-anchor="middle" font-family="monospace" font-size="28" font-weight="bold" fill="#18181b">${p.uid}${p.rotated ? ' [R90]' : ''}${bevelNote}</text>`,
      );
      elements.push(
        `  <text x="${cx}" y="${cy + 24}" text-anchor="middle" font-family="monospace" font-size="22" fill="#52525b">${wMm} x ${hMm} mm</text>`,
      );
    }

    elements.push('</g>');
    currentY += board.boardWidthMm + gapY;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}mm" height="${totalHeight}mm" viewBox="0 0 ${totalWidth} ${totalHeight}">
  <desc>Atelier Modul 3D - Plan de calepinage CNC / Scie a format (1 unite = 1 mm)</desc>
${elements.join('\n')}
</svg>`;
}

export function generateNestingDxf(boards: BoardLayout[], config?: MachiningConfig): string {
  const method = resolveAssemblyMethod(config ?? {});
  const layers = nestingDxfLayers(method);
  const lines: string[] = [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$INSUNITS',
    '70',
    '4', // 4 = Millimeters
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'TABLES',
    '0',
    'TABLE',
    '2',
    'LAYER',
    '70',
    String(layers.length),
    ...layers.flatMap((l) => ['0', 'LAYER', '2', l.name, '70', '0', '62', String(l.color), '6', 'CONTINUOUS']),
    '0',
    'ENDTAB',
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
  ];

  const addLine = (layer: string, x1: number, y1: number, x2: number, y2: number) => {
    lines.push(
      '0',
      'LINE',
      '8',
      layer,
      '10',
      x1.toFixed(2),
      '20',
      y1.toFixed(2),
      '30',
      '0.0',
      '11',
      x2.toFixed(2),
      '21',
      y2.toFixed(2),
      '31',
      '0.0',
    );
  };

  const addRect = (layer: string, x: number, y: number, w: number, h: number) => {
    addLine(layer, x, y, x + w, y);
    addLine(layer, x + w, y, x + w, y + h);
    addLine(layer, x + w, y + h, x, y + h);
    addLine(layer, x, y + h, x, y);
  };

  const addCircle = (layer: string, cx: number, cy: number, radius: number) => {
    lines.push(
      '0',
      'CIRCLE',
      '8',
      layer,
      '10',
      cx.toFixed(2),
      '20',
      cy.toFixed(2),
      '30',
      '0.0',
      '40',
      radius.toFixed(2),
    );
  };

  const addText = (layer: string, x: number, y: number, height: number, text: string) => {
    lines.push(
      '0',
      'TEXT',
      '8',
      layer,
      '10',
      x.toFixed(2),
      '20',
      y.toFixed(2),
      '30',
      '0.0',
      '40',
      height.toFixed(1),
      '1',
      text,
    );
  };

  let offsetY = 0;
  for (const board of boards) {
    addRect('BOARD_OUTLINE', 0, offsetY, board.boardLengthMm, board.boardWidthMm);
    addText(
      'LABELS',
      0,
      offsetY + board.boardWidthMm + 45,
      36,
      `PANNEAU #${board.boardIndex}${board.fromStock ? ' CHUTE STOCK' : ''} ${board.boardLengthMm}x${board.boardWidthMm}x${board.thicknessMm}mm`,
    );

    for (const p of board.pieces) {
      const { wMm, hMm } = getPlacedDimensions(p);
      // Convert top-origin SVG y to bottom-origin CAD y
      const cadY = offsetY + (board.boardWidthMm - p.yMm - hMm);
      const toCad = (pt: BoardPoint) => ({ x: pt.xMm, y: offsetY + board.boardWidthMm - pt.yMm });
      const contour = cutContour(p).map(toCad);
      contour.forEach((a, i) => {
        const b = contour[(i + 1) % contour.length];
        addLine('CUT_PIECES', a.x, a.y, b.x, b.y);
      });

      // CNC machining layers by part code
      for (const h of pieceDrillings(p, method)) {
        const c = toCad(h.at);
        addCircle(h.layer, c.x, c.y, h.diameterMm / 2);
      }

      const bevelTag = p.bevelAngleDeg ? ` [Biais ${p.bevelAngleDeg}deg]` : '';
      const side = cheekSide(p);
      addText('LABELS', p.xMm + 16, cadY + hMm / 2, 24, `${p.uid}${side ? ` ${side}` : ''} (${wMm}x${hMm})${bevelTag}`);
    }

    offsetY += board.boardWidthMm + 250;
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n');
}

/**
 * G-code 3 axes. Un arrêt (M05 puis M00) précède chaque changement de panneau et d'outil. Le contour est
 * décalé d'un demi-trait de scie : avec une fraise de ce diamètre, la pièce sort à sa cote.
 */
export function generateNestingGcode(boards: BoardLayout[], kerfMm: number, config?: Pick<MachiningConfig, 'assemblyMethod'>): string {
  const method = resolveAssemblyMethod(config ?? {});
  const out: string[] = [
    '(Atelier Modul 3D - G-Code 3 axes GRBL/ISO)',
    '(Unites: Millimetres | Origine XY: coin inferieur gauche panneau | Z0: dessus panneau)',
    `(Contours : fraise droite D${kerfMm} mm, trajectoire deja decalee de ${kerfMm / 2} mm : ne pas ajouter de compensation)`,
    '(M00 : pause pour changer de panneau ou d outil, refaire le Z0 puis reprendre)',
    'G21',
    'G90',
    'G17',
    'G00 Z15.000',
  ];
  /** Commentaire : GRBL et LinuxCNC refusent les parenthèses imbriquées. */
  const note = (text: string) => `(${text.replace(/\s*[()]\s*/g, ' ').trim()})`;
  const stop = (what: string) => out.push('G00 Z15.000', 'M05', 'M00', note(what), 'M03 S16000');

  for (const board of boards) {
    out.push('');
    out.push(note(`=== PANNEAU #${board.boardIndex}${board.fromStock ? ' CHUTE STOCK' : ''} : ${board.materialName} ${board.boardLengthMm}x${board.boardWidthMm}x${board.thicknessMm}mm | Trait ${kerfMm}mm ===`));
    const xy = (pt: BoardPoint) => `X${pt.xMm.toFixed(2)} Y${(board.boardWidthMm - pt.yMm).toFixed(2)}`;

    // 1. Perçages, regroupés par outil.
    const byTool = new Map<string, Array<{ uid: string; side: string; hole: BoardDrilling }>>();
    for (const p of board.pieces) {
      for (const hole of pieceDrillings(p, method)) {
        const list = byTool.get(hole.tool) ?? [];
        list.push({ uid: p.uid, side: cheekSide(p) ?? '', hole });
        byTool.set(hole.tool, list);
      }
    }
    for (const [tool, holes] of byTool) {
      stop(`Outil : ${tool} - panneau ${board.boardIndex}`);
      let uid = '';
      for (const h of holes) {
        if (h.uid !== uid) out.push(note(`Percage sur ${h.uid} ${h.side}`));
        uid = h.uid;
        out.push(`G00 ${xy(h.hole.at)}`, `G01 Z-${h.hole.depthMm.toFixed(3)} F${h.hole.diameterMm > 20 ? 300 : 450}`, 'G00 Z5.000');
      }
    }

    // 2. Contours, à pleine profondeur.
    if (board.pieces.length > 0) stop(`Outil : fraise droite D${kerfMm} (contours) - panneau ${board.boardIndex}`);
    const cutDepth = -(board.thicknessMm + 0.5);
    for (const p of board.pieces) {
      const { wMm, hMm } = getPlacedDimensions(p);
      const contour = offsetContour(cutContour(p), kerfMm / 2).map(xy);
      out.push(`(Contour ${p.uid} ${wMm}x${hMm})`);
      out.push(`G00 ${contour[0]}`);
      out.push(`G01 Z${cutDepth.toFixed(2)} F600`);
      [...contour.slice(1), contour[0]].forEach((to, i) => out.push(`G01 ${to}${i === 0 ? ' F1800' : ''}`));
      out.push('G00 Z15.000');
    }
  }

  out.push('M05');
  out.push('G00 X0.000 Y0.000');
  out.push('M30');
  return out.join('\n');
}
