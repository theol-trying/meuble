import { MATERIALS_CATALOG, SUPPLIERS_CATALOG } from './materials.ts';
import type {
  BoardLayout,
  CutPiece,
  FurnitureConfig,
  ManualPieceOverride,
  MaterialId,
  PlacedCutPiece,
  SupplierProfile,
} from './types.ts';

export interface NestingOptions {
  grainLockByZone: Record<'visible' | 'front' | 'hidden', boolean>;
  overrides: Record<string, ManualPieceOverride>;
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
  label: string;
  zone: 'visible' | 'front' | 'hidden';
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

function autoNestZone(
  zone: 'visible' | 'front' | 'hidden',
  materialId: MaterialId,
  thicknessMm: number,
  items: ExpandablePiece[],
  boardLengthMm: number,
  boardWidthMm: number,
  kerfMm: number,
  grainLock: boolean,
  startBoardIndex: number,
): { boards: BoardLayout[]; autoPlaced: Map<string, PlacedCutPiece> } {
  const autoPlaced = new Map<string, PlacedCutPiece>();
  if (items.length === 0) {
    return { boards: [], autoPlaced };
  }

  const matName = MATERIALS_CATALOG[materialId].name;

  // Shelf / Guillotine 2D bin packing respecting optional grain-lock
  interface Shelf {
    yMm: number;
    heightMm: number;
    usedXMm: number;
  }
  interface TempBoard {
    boardIndex: number;
    shelves: Shelf[];
    pieces: PlacedCutPiece[];
  }

  const sorted = [...items].sort((a, b) => {
    const hA = grainLock || a.grainLocked ? a.widthMm : Math.min(a.widthMm, a.lengthMm);
    const hB = grainLock || b.grainLocked ? b.widthMm : Math.min(b.widthMm, b.lengthMm);
    if (hB !== hA) return hB - hA;
    const wDiff = b.lengthMm - a.lengthMm;
    if (wDiff !== 0) return wDiff;
    return b.lengthMm * b.widthMm - a.lengthMm * a.widthMm;
  });

  const tempBoards: TempBoard[] = [];

  const createBoard = (): TempBoard => ({
    boardIndex: startBoardIndex + tempBoards.length,
    shelves: [],
    pieces: [],
  });

  for (const item of sorted) {
    const canRotate = !grainLock && !item.grainLocked;
    // Dimensions réelles (jamais rognées) : une pièce plus grande que le panneau doit apparaître
    // comme telle au lieu d'être silencieusement « casée ».
    const orientations: Array<{ w: number; h: number; rotated: boolean }> = [
      { w: item.lengthMm, h: item.widthMm, rotated: false },
    ];
    if (canRotate) {
      orientations.push({ w: item.widthMm, h: item.lengthMm, rotated: true });
    }
    const fitting = orientations.filter((o) => o.w <= boardLengthMm && o.h <= boardWidthMm);
    if (fitting.length > 0) orientations.splice(0, orientations.length, ...fitting);
    // Prefer orientation with smaller shelf height if rotation allowed
    if (orientations.length > 1) {
      orientations.sort((a, b) => a.h - b.h);
    }

    let placedPiece: PlacedCutPiece | null = null;

    for (const board of tempBoards) {
      for (const ori of orientations) {
        for (const shelf of board.shelves) {
          const xStart = shelf.usedXMm > 0 ? shelf.usedXMm + kerfMm : 0;
          if (ori.h <= shelf.heightMm && xStart + ori.w <= boardLengthMm) {
            placedPiece = {
              uid: item.uid,
              code: item.code,
              label: item.label,
              zone,
              materialId,
              thicknessMm,
              boardIndex: board.boardIndex,
              xMm: xStart,
              yMm: shelf.yMm,
              lengthMm: item.lengthMm,
              widthMm: item.widthMm,
              rotated: ori.rotated,
              grainLocked: grainLock,
              hasCollision: false,
              outOfBounds: false,
              bevelAngleDeg: item.bevelAngleDeg,
              cutShape: item.cutShape,
              slopeLeftMm: item.slopeLeftMm,
              slopeRightMm: item.slopeRightMm,
            };
            shelf.usedXMm = xStart + ori.w;
            board.pieces.push(placedPiece);
            break;
          }
        }
        if (placedPiece) break;
      }
      if (placedPiece) break;

      // Try creating a new shelf on existing board
      const lastShelf = board.shelves[board.shelves.length - 1];
      const nextY = lastShelf ? lastShelf.yMm + lastShelf.heightMm + kerfMm : 0;
      for (const ori of orientations) {
        if (nextY + ori.h <= boardWidthMm && ori.w <= boardLengthMm) {
          const newShelf: Shelf = { yMm: nextY, heightMm: ori.h, usedXMm: ori.w };
          board.shelves.push(newShelf);
          placedPiece = {
            uid: item.uid,
            code: item.code,
            label: item.label,
            zone,
            materialId,
            thicknessMm,
            boardIndex: board.boardIndex,
            xMm: 0,
            yMm: nextY,
            lengthMm: item.lengthMm,
            widthMm: item.widthMm,
            rotated: ori.rotated,
            grainLocked: grainLock,
            hasCollision: false,
            outOfBounds: false,
            bevelAngleDeg: item.bevelAngleDeg,
            cutShape: item.cutShape,
            slopeLeftMm: item.slopeLeftMm,
            slopeRightMm: item.slopeRightMm,
          };
          board.pieces.push(placedPiece);
          break;
        }
      }
      if (placedPiece) break;
    }

    if (!placedPiece) {
      const board = createBoard();
      tempBoards.push(board);
      const ori = orientations.find((o) => o.w <= boardLengthMm && o.h <= boardWidthMm) ?? orientations[0];
      board.shelves.push({ yMm: 0, heightMm: Math.min(boardWidthMm, ori.h), usedXMm: Math.min(boardLengthMm, ori.w) });
      placedPiece = {
        uid: item.uid,
        code: item.code,
        label: item.label,
        zone,
        materialId,
        thicknessMm,
        boardIndex: board.boardIndex,
        xMm: 0,
        yMm: 0,
        lengthMm: item.lengthMm,
        widthMm: item.widthMm,
        rotated: ori.rotated,
        grainLocked: grainLock,
        hasCollision: false,
        outOfBounds: ori.w > boardLengthMm || ori.h > boardWidthMm,
        bevelAngleDeg: item.bevelAngleDeg,
        cutShape: item.cutShape,
        slopeLeftMm: item.slopeLeftMm,
        slopeRightMm: item.slopeRightMm,
      };
      board.pieces.push(placedPiece);
    }

    autoPlaced.set(placedPiece.uid, placedPiece);
  }

  const boards: BoardLayout[] = tempBoards.map((tb) => {
    const boardArea = boardLengthMm * boardWidthMm;
    const used = tb.pieces.reduce((acc, p) => acc + p.lengthMm * p.widthMm, 0);
    const ratio = Math.min(1, used / boardArea);
    return {
      boardIndex: tb.boardIndex,
      zone,
      materialId,
      materialName: matName,
      boardLengthMm,
      boardWidthMm,
      thicknessMm,
      usedAreaRatio: Math.round(ratio * 100) / 100,
      wasteAreaRatio: Math.round((1 - ratio) * 100) / 100,
      pieces: tb.pieces,
    };
  });

  return { boards, autoPlaced };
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
  const mergeFrontIntoVisible =
    config.visibleMaterialId === config.frontMaterialId &&
    config.visibleThicknessMm === config.frontThicknessMm;

  const zoneBuckets: Record<'visible' | 'front' | 'hidden', ExpandablePiece[]> = {
    visible: [],
    front: [],
    hidden: [],
  };

  const uidCounter: Record<string, number> = {};
  for (const row of cutList) {
    const targetZone = mergeFrontIntoVisible && row.zone === 'front' ? 'visible' : row.zone;
    const locked = options.grainLockByZone[targetZone];
    for (let q = 0; q < row.qty; q++) {
      const nextNum = (uidCounter[row.code] ?? 0) + 1;
      uidCounter[row.code] = nextNum;
      const uid = `${row.code}#${nextNum}`;
      zoneBuckets[targetZone].push({
        uid,
        code: row.code,
        label: row.partName,
        zone: targetZone,
        materialId: row.materialId,
        thicknessMm: row.thicknessMm,
        lengthMm: row.lengthMm,
        widthMm: row.widthMm,
        grainLocked: locked,
        bevelAngleDeg: row.bevelAngleDeg,
        cutShape: row.cutShape,
        slopeLeftMm: row.slopeLeftMm,
        slopeRightMm: row.slopeRightMm,
      });
    }
  }

  // Chaque zone est débitée par matériau ET épaisseur : un fond HDF de 3 mm part sur un panneau
  // HDF, pas sur le contreplaqué de 15 mm de la structure.
  const boards: BoardLayout[] = [];
  for (const zone of ['visible', 'front', 'hidden'] as const) {
    const groups = new Map<string, ExpandablePiece[]>();
    for (const item of zoneBuckets[zone]) {
      const key = `${item.materialId}|${item.thicknessMm}`;
      const list = groups.get(key);
      if (list) list.push(item);
      else groups.set(key, [item]);
    }
    for (const items of groups.values()) {
      const { materialId, thicknessMm } = items[0];
      const offer = supplier.offers[materialId] ?? SUPPLIERS_CATALOG.leroy_merlin.offers[materialId];
      const grainLock = options.grainLockByZone[zone] && isMaterialGrained(materialId);
      const res = autoNestZone(
        zone,
        materialId,
        thicknessMm,
        items.map((it) => ({ ...it, grainLocked: it.grainLocked && grainLock })),
        offer.boardLengthMm,
        offer.boardWidthMm,
        config.sawKerfMm,
        grainLock,
        1 + boards.length,
      );
      boards.push(...res.boards);
    }
  }
  const boardByIndex = new Map<number, BoardLayout>(boards.map((b) => [b.boardIndex, b]));

  // Apply manual drag / move / rotate overrides while validating collisions and bounds
  const allPieces = boards.flatMap((b) => b.pieces);
  for (const piece of allPieces) {
    const ov = options.overrides[piece.uid];
    if (!ov) continue;
    const locked = options.grainLockByZone[piece.zone] && isMaterialGrained(piece.materialId);
    piece.rotated = locked ? false : ov.rotated;
    piece.xMm = Math.max(0, Math.round(ov.xMm));
    piece.yMm = Math.max(0, Math.round(ov.yMm));

    const targetBoard = boardByIndex.get(ov.boardIndex);
    if (
      targetBoard &&
      targetBoard.zone === piece.zone &&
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
  }

  return boards;
}

/**
 * Estimation du nombre de traits de scie d'un panneau débité en bandes (coupes guillotine) :
 * une refente par bande qui n'atteint pas le bord du panneau, une coupe de longueur par pièce qui
 * n'atteint pas le bout, plus une recoupe quand la pièce est moins large que sa bande.
 */
export function estimateBoardCuts(board: BoardLayout): number {
  const shelves = new Map<number, number>();
  for (const p of board.pieces) {
    const { hMm } = getPlacedDimensions(p);
    shelves.set(p.yMm, Math.max(shelves.get(p.yMm) ?? 0, hMm));
  }
  let cuts = 0;
  for (const [y, h] of shelves) {
    if (y + h < board.boardWidthMm - 1) cuts += 1;
  }
  for (const p of board.pieces) {
    const { wMm, hMm } = getPlacedDimensions(p);
    if (p.xMm + wMm < board.boardLengthMm - 1) cuts += 1;
    if (hMm < (shelves.get(p.yMm) ?? hMm) - 1) cuts += 1;
  }
  return cuts;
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
      `  <text x="0" y="-18" font-family="monospace" font-size="38" font-weight="bold" fill="#18181b">Panneau #${board.boardIndex} - ${board.materialName} (${board.boardLengthMm} x ${board.boardWidthMm} x ${board.thicknessMm} mm | Trait ${kerfMm} mm)</text>`,
    );
    elements.push(
      `  <rect x="0" y="0" width="${board.boardLengthMm}" height="${board.boardWidthMm}" fill="#faf8f3" stroke="#18181b" stroke-width="3" />`,
    );
    // Grain arrow indicator
    elements.push(
      `  <line x1="60" y1="${board.boardWidthMm - 30}" x2="360" y2="${board.boardWidthMm - 30}" stroke="#a16207" stroke-width="2" stroke-dasharray="12 6" />`,
    );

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
      `PANNEAU #${board.boardIndex} ${board.boardLengthMm}x${board.boardWidthMm}x${board.thicknessMm}mm`,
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
    out.push(`(=== PANNEAU #${board.boardIndex} : ${board.materialName} ${board.boardLengthMm}x${board.boardWidthMm}x${board.thicknessMm}mm | Trait ${kerfMm}mm ===)`);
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
