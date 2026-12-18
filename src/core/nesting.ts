import { analyzeGuillotine, isUsableOffcut, packGuillotine, type PackBinSpec, type PackItem } from './guillotine.ts';
import { MATERIALS_CATALOG, SUPPLIERS_CATALOG } from './materials.ts';
import { expandStockForMaterial, type OffcutStockItem } from './offcuts.ts';
import type {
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
}

export function isMaterialGrained(materialId: MaterialId): boolean {
  const mat = MATERIALS_CATALOG[materialId];
  return mat.pattern !== 'matte_solid';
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
  };
  if (grainMatchGroup) placed.grainMatchGroup = grainMatchGroup;
  return placed;
}

/**
 * Unités à ranger. Veinage continu : les façades d'une même ligne de débit (tiroirs empilés, vantaux
 * d'une double porte) forment un bloc posé tel qu'il apparaît sur le meuble, trait de scie compris,
 * jamais pivoté. Un bloc plus grand que le panneau retombe sur des pièces séparées.
 */
function buildUnits(
  items: ExpandablePiece[],
  continuousFronts: boolean,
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
  if (!continuousFronts) return items.map(single);

  const units: NestUnit[] = [];
  const rows = new Map<number, ExpandablePiece[]>();
  for (const piece of items) {
    if (piece.zone !== 'front' || !isMaterialGrained(piece.materialId)) {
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
    // Tiroirs : façades empilées (la première en haut) ; vantaux : côte à côte (le premier à gauche).
    const stacked = first.code.endsWith('-TF');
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
  const continuous = config.continuousGrainFronts === true;
  const units = buildUnits(items, continuous, kerf, boardLengthMm, boardWidthMm);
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
  return analyzeBoard(board, kerfMm)
    .freeRects.map((r) => ({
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
      });
    }
  });

  // Ordre des panneaux : structure visible, puis façades, puis zones cachées (zone la plus visible du groupe).
  const zoneRank = (list: ExpandablePiece[]) => Math.min(...list.map((p) => ZONES.indexOf(p.zone)));
  const orderedGroups = [...groups.values()]
    .filter((list) => list.length > 0)
    .map((list, order) => ({ list, order, rank: zoneRank(list) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order);

  const purchased: Array<Omit<BoardLayout, 'boardIndex'>> = [];
  const fromStock: Array<Omit<BoardLayout, 'boardIndex'>> = [];
  for (const { list } of orderedGroups) {
    const { materialId } = list[0];
    const offer = supplier.offers[materialId] ?? SUPPLIERS_CATALOG.leroy_merlin.offers[materialId];
    const res = nestGroup(list, config, offer.boardLengthMm, offer.boardWidthMm, options.offcutStock ?? []);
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
  for (const piece of allPieces) {
    const ov = options.overrides[piece.uid];
    if (!ov) continue;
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
        a.xMm + dimA.wMm > board.boardLengthMm ||
        a.yMm + dimA.hMm > board.boardWidthMm;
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
    board.offcuts = computeBoardOffcuts(board, kerf);
  }

  return boards;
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
      if (p.cutShape === 'trapezoid' && p.slopeLeftMm && p.slopeRightMm && !p.rotated) {
        const hL = Math.min(hMm, p.slopeLeftMm);
        const hR = Math.min(hMm, p.slopeRightMm);
        const yBot = p.yMm + hMm;
        const pts = `${p.xMm},${yBot} ${p.xMm + wMm},${yBot} ${p.xMm + wMm},${yBot - hR} ${p.xMm},${yBot - hL}`;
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

export function generateNestingDxf(boards: BoardLayout[]): string {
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
    '7',
    '0',
    'LAYER',
    '2',
    'BOARD_OUTLINE',
    '70',
    '0',
    '62',
    '7',
    '6',
    'CONTINUOUS',
    '0',
    'LAYER',
    '2',
    'CUT_PIECES',
    '70',
    '0',
    '62',
    '1',
    '6',
    'CONTINUOUS',
    '0',
    'LAYER',
    '2',
    'DADO_BACK_3X8',
    '70',
    '0',
    '62',
    '4',
    '6',
    'CONTINUOUS',
    '0',
    'LAYER',
    '2',
    'POCKET_HINGE_35MM',
    '70',
    '0',
    '62',
    '5',
    '6',
    'CONTINUOUS',
    '0',
    'LAYER',
    '2',
    'DRILL_SYS32_5MM',
    '70',
    '0',
    '62',
    '6',
    '6',
    'CONTINUOUS',
    '0',
    'LAYER',
    '2',
    'DRILL_DOWEL_8MM',
    '70',
    '0',
    '62',
    '2',
    '6',
    'CONTINUOUS',
    '0',
    'LAYER',
    '2',
    'LABELS',
    '70',
    '0',
    '62',
    '3',
    '6',
    'CONTINUOUS',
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

      if (p.cutShape === 'trapezoid' && p.slopeLeftMm && p.slopeRightMm && !p.rotated) {
        const hL = Math.min(hMm, p.slopeLeftMm);
        const hR = Math.min(hMm, p.slopeRightMm);
        addLine('CUT_PIECES', p.xMm, cadY, p.xMm + wMm, cadY);
        addLine('CUT_PIECES', p.xMm + wMm, cadY, p.xMm + wMm, cadY + hR);
        addLine('CUT_PIECES', p.xMm + wMm, cadY + hR, p.xMm, cadY + hL);
        addLine('CUT_PIECES', p.xMm, cadY + hL, p.xMm, cadY);
      } else {
        addRect('CUT_PIECES', p.xMm, cadY, wMm, hMm);
      }

      // CNC machining layers by part code
      const suffix = p.code.split('-')[1] ?? '';
      if (suffix === 'J' || suffix === 'JG' || suffix === 'JD') {
        // Back panel dado groove (12 mm from rear edge, 4 mm wide, 8 mm deep)
        addRect('DADO_BACK_3X8', p.xMm + 10, cadY + hMm - 16, Math.max(40, wMm - 20), 4);
        // System 32 shelf holes Ø5 mm along front & rear rows
        const stepCount = Math.max(2, Math.floor((wMm - 128) / 32));
        for (let s = 0; s < Math.min(18, stepCount); s++) {
          const hx = p.xMm + 64 + s * 32;
          addCircle('DRILL_SYS32_5MM', hx, cadY + 37, 2.5);
          if (hMm > 140) addCircle('DRILL_SYS32_5MM', hx, cadY + hMm - 37, 2.5);
        }
        // Ø8 mm dowel centers along bottom/top edges
        addCircle('DRILL_DOWEL_8MM', p.xMm + 9, cadY + 32, 4);
        addCircle('DRILL_DOWEL_8MM', p.xMm + 9, cadY + Math.max(64, hMm - 32), 4);
        addCircle('DRILL_DOWEL_8MM', p.xMm + Math.max(30, wMm - 9), cadY + 32, 4);
        addCircle('DRILL_DOWEL_8MM', p.xMm + Math.max(30, wMm - 9), cadY + Math.max(64, hMm - 32), 4);
      } else if (suffix === 'P' || suffix === 'P2') {
        // Euro hinge cups Ø35 mm (K=5 -> center 22.5 mm from hinge edge)
        const cupY1 = cadY + Math.min(100, hMm * 0.25);
        const cupY2 = cadY + Math.max(hMm - 100, hMm * 0.75);
        addCircle('POCKET_HINGE_35MM', p.xMm + 22.5, cupY1, 17.5);
        addCircle('POCKET_HINGE_35MM', p.xMm + 22.5, cupY2, 17.5);
      } else if (suffix === 'H' || suffix === 'F') {
        addRect('DADO_BACK_3X8', p.xMm + 5, cadY + hMm - 16, Math.max(40, wMm - 10), 4);
      }

      const bevelTag = p.bevelAngleDeg ? ` [Biais ${p.bevelAngleDeg}deg]` : '';
      addText('LABELS', p.xMm + 16, cadY + hMm / 2, 24, `${p.uid} (${wMm}x${hMm})${bevelTag}`);
    }

    offsetY += board.boardWidthMm + 250;
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n');
}

export function generateNestingGcode(boards: BoardLayout[], kerfMm: number): string {
  const out: string[] = [
    '(Atelier Modul 3D - G-Code 3 axes GRBL/ISO)',
    '(Unites: Millimetres | Origine XY: coin inferieur gauche panneau | Z0: dessus panneau)',
    'G21',
    'G90',
    'G17',
    'G00 Z15.000',
  ];

  for (const board of boards) {
    out.push('');
    out.push(`(=== PANNEAU #${board.boardIndex}${board.fromStock ? ' CHUTE STOCK' : ''} : ${board.materialName} ${board.boardLengthMm}x${board.boardWidthMm}x${board.thicknessMm}mm | Trait ${kerfMm}mm ===)`);
    out.push('M03 S16000');

    // Pass 1: Drilling Ø5 mm System 32 & Ø35 mm hinge pockets
    for (const p of board.pieces) {
      const { wMm, hMm } = getPlacedDimensions(p);
      const cadY = board.boardWidthMm - p.yMm - hMm;
      const suffix = p.code.split('-')[1] ?? '';

      if (suffix === 'J' || suffix === 'JG' || suffix === 'JD') {
        out.push(`(Percage Sys32 sur ${p.uid})`);
        const steps = Math.min(10, Math.max(2, Math.floor((wMm - 128) / 32)));
        for (let s = 0; s < steps; s++) {
          const hx = p.xMm + 64 + s * 32;
          out.push(`G00 X${hx.toFixed(2)} Y${(cadY + 37).toFixed(2)}`);
          out.push('G01 Z-12.000 F450');
          out.push('G00 Z5.000');
        }
      } else if (suffix === 'P' || suffix === 'P2') {
        out.push(`(Cuvette charniere Ø35 prof 12.5mm sur ${p.uid})`);
        for (const hy of [cadY + Math.min(100, hMm * 0.25), cadY + Math.max(hMm - 100, hMm * 0.75)]) {
          out.push(`G00 X${(p.xMm + 22.5).toFixed(2)} Y${hy.toFixed(2)}`);
          out.push('G01 Z-12.500 F300');
          out.push('G00 Z5.000');
        }
      }
    }

    // Pass 2: Full-depth contour cutting
    const cutDepth = -(board.thicknessMm + 0.5);
    for (const p of board.pieces) {
      const { wMm, hMm } = getPlacedDimensions(p);
      const cadY = board.boardWidthMm - p.yMm - hMm;
      out.push(`(Contour ${p.uid} ${wMm}x${hMm})`);
      out.push(`G00 X${p.xMm.toFixed(2)} Y${cadY.toFixed(2)}`);
      out.push(`G01 Z${cutDepth.toFixed(2)} F600`);
      out.push(`G01 X${(p.xMm + wMm).toFixed(2)} Y${cadY.toFixed(2)} F1800`);
      out.push(`G01 X${(p.xMm + wMm).toFixed(2)} Y${(cadY + hMm).toFixed(2)}`);
      out.push(`G01 X${p.xMm.toFixed(2)} Y${(cadY + hMm).toFixed(2)}`);
      out.push(`G01 X${p.xMm.toFixed(2)} Y${cadY.toFixed(2)}`);
      out.push('G00 Z15.000');
    }
  }

  out.push('M05');
  out.push('G00 X0.000 Y0.000');
  out.push('M30');
  return out.join('\n');
}
