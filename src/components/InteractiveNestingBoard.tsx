import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Keyboard,
  Lock,
  Move,
  RotateCcw,
  RotateCw,
  Truck,
  Unlock,
  Waves,
} from 'lucide-react';
import {
  computeInteractiveNesting,
  generateNestingDxf,
  generateNestingGcode,
  generateNestingSvg,
  getPlacedDimensions,
  isContinuousGrainCandidate,
  isMaterialGrained,
  nestingCollisionWarning,
  nestingDxfLayers,
  placedPieceOutline,
} from '../core/nesting';
import { resolveAssemblyMethod } from '../core/assembly';
import type {
  BoardLayout,
  CutPiece,
  DeliveryPassageReport,
  FurnitureConfig,
  ManualPieceOverride,
  PlacedCutPiece,
  SupplierProfile,
} from '../core/types';
import { triggerBlobDownload } from '../lib/browserStorage';
import type { OffcutStockController } from '../hooks/useOffcutStock';
import { OffcutStockPanel } from './OffcutStockPanel';

const ZONE_LABELS: Record<'visible' | 'front' | 'hidden', string> = {
  visible: 'Structure visible',
  front: 'Façades',
  hidden: 'Zones cachées',
};

/** Panneaux échangeables : même matériau et même épaisseur, quelle que soit la zone. */
const stockKeyOf = (b: { materialId: string; thicknessMm: number }) => `${b.materialId}|${b.thicknessMm}`;

interface InteractiveNestingBoardProps {
  config: FurnitureConfig;
  cutList: CutPiece[];
  supplier: SupplierProfile;
  boardsOverride?: BoardLayout[];
  deliveryReport?: DeliveryPassageReport;
  grainLockByZone: Record<'visible' | 'front' | 'hidden', boolean>;
  onToggleGrainLock: (zone: 'visible' | 'front' | 'hidden') => void;
  overrides: Record<string, ManualPieceOverride>;
  onChangeOverrides: (updater: (prev: Record<string, ManualPieceOverride>) => Record<string, ManualPieceOverride>) => void;
  /** Déplacements manuels mis de côté parce que le plan a changé depuis. */
  staleMoveCount?: number;
  readOnly?: boolean;
  /** Bascule l'option « veinage continu des façades » de la configuration. */
  onToggleContinuousGrain?: () => void;
  /** Stock de chutes de l'utilisateur (absent en lecture seule). */
  offcutStock?: OffcutStockController;
}

export function InteractiveNestingBoard({
  config,
  cutList,
  supplier,
  boardsOverride,
  deliveryReport,
  grainLockByZone,
  onToggleGrainLock,
  overrides,
  onChangeOverrides,
  staleMoveCount = 0,
  readOnly = false,
  onToggleContinuousGrain,
  offcutStock,
}: InteractiveNestingBoardProps) {
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  /** Pièce tenue par le pointeur : surlignée tout de suite, sélectionnée au relâchement (rien ne bouge sous le doigt). */
  const [draggedUid, setDraggedUid] = useState<string | null>(null);
  /** Bandeau « plan recalculé » gardé jusqu'au relâchement : s'il partait, les panneaux remonteraient sous le doigt. */
  const [dragStaleCount, setDragStaleCount] = useState(0);
  const [snapMm, setSnapMm] = useState<number>(5);
  const [hoverBoardIndex, setHoverBoardIndex] = useState<number | null>(null);

  const boards = useMemo(
    () =>
      boardsOverride ??
      computeInteractiveNesting(config, cutList, supplier, {
        grainLockByZone,
        overrides,
        keepEmptyBoards: true,
      }),
    [boardsOverride, config, cutList, supplier, grainLockByZone, overrides],
  );

  const dragRef = useRef<{
    uid: string;
    stockKey: string;
    boardIndex: number;
    boardLengthMm: number;
    boardWidthMm: number;
    pieceW: number;
    pieceH: number;
    grabOffsetXMm: number;
    grabOffsetYMm: number;
    rotated: boolean;
  } | null>(null);

  const snapRef = useRef(snapMm);
  snapRef.current = snapMm;
  const boardsRef = useRef(boards);
  boardsRef.current = boards;

  const allPieces = boards.flatMap((b) => b.pieces);
  const selectedPiece = allPieces.find((p) => p.uid === selectedUid) ?? null;
  const collisionCount = allPieces.filter((p) => p.hasCollision || p.outOfBounds).length;

  useEffect(() => {
    const handleWindowMove = (e: PointerEvent) => {
      const dr = dragRef.current;
      if (!dr || readOnly) return;

      const elements = document.elementsFromPoint(e.clientX, e.clientY);
      let targetSvg: SVGSVGElement | null = null;
      for (const el of elements) {
        if (el instanceof SVGSVGElement && el.dataset.boardStock === dr.stockKey) {
          targetSvg = el;
          break;
        }
      }

      if (!targetSvg) {
        targetSvg = document.querySelector<SVGSVGElement>(
          `svg[data-board-index="${dr.boardIndex}"]`,
        );
      }
      if (!targetSvg) return;

      const targetBoardIdx = Number(targetSvg.dataset.boardIndex || dr.boardIndex);
      const targetBoard =
        boardsRef.current.find((b) => b.boardIndex === targetBoardIdx) ??
        boardsRef.current.find((b) => b.boardIndex === dr.boardIndex);
      if (!targetBoard) return;

      setHoverBoardIndex(targetBoard.boardIndex !== dr.boardIndex ? targetBoard.boardIndex : null);

      const rect = targetSvg.getBoundingClientRect();
      const pointerXMm = ((e.clientX - rect.left) / Math.max(10, rect.width)) * targetBoard.boardLengthMm;
      const pointerYMm = ((e.clientY - rect.top) / Math.max(10, rect.height)) * targetBoard.boardWidthMm;

      const snap = Math.max(1, snapRef.current);
      const rawX = Math.round((pointerXMm - dr.grabOffsetXMm) / snap) * snap;
      const rawY = Math.round((pointerYMm - dr.grabOffsetYMm) / snap) * snap;

      const clampedX = Math.max(0, Math.min(Math.max(0, targetBoard.boardLengthMm - dr.pieceW), rawX));
      const clampedY = Math.max(0, Math.min(Math.max(0, targetBoard.boardWidthMm - dr.pieceH), rawY));

      onChangeOverrides((prev) => ({
        ...prev,
        [dr.uid]: {
          boardIndex: targetBoard.boardIndex,
          xMm: clampedX,
          yMm: clampedY,
          rotated: dr.rotated,
        },
      }));
    };

    const handleWindowUp = () => {
      if (dragRef.current) {
        setSelectedUid(dragRef.current.uid);
        dragRef.current = null;
        setDraggedUid(null);
        setHoverBoardIndex(null);
      }
    };

    window.addEventListener('pointermove', handleWindowMove);
    window.addEventListener('pointerup', handleWindowUp);
    window.addEventListener('pointercancel', handleWindowUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowMove);
      window.removeEventListener('pointerup', handleWindowUp);
      window.removeEventListener('pointercancel', handleWindowUp);
    };
  }, [onChangeOverrides, readOnly]);

  const handleExportSvg = () => {
    const svg = generateNestingSvg(usedBoards, config.sawKerfMm);
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    triggerBlobDownload(blob, `calepinage-cnc-${config.totalWidthMm}mm.svg`);
  };

  /** Un plan impossible à débiter ne part pas à la machine sans confirmation. */
  const confirmExport = () => collisionCount === 0 || window.confirm(nestingCollisionWarning(collisionCount));

  const handleExportDxf = () => {
    if (!confirmExport()) return;
    const dxf = generateNestingDxf(usedBoards, config);
    const blob = new Blob([dxf], { type: 'application/dxf;charset=utf-8' });
    triggerBlobDownload(blob, `calepinage-cnc-${config.totalWidthMm}mm.dxf`);
  };

  const handleExportGcode = () => {
    if (!confirmExport()) return;
    const nc = generateNestingGcode(usedBoards, config.sawKerfMm, config);
    const blob = new Blob([nc], { type: 'text/plain;charset=utf-8' });
    triggerBlobDownload(blob, `usinage-cnc-${config.totalWidthMm}mm.nc`);
  };

  const startDrag = (
    e: React.PointerEvent<SVGRectElement | SVGGElement>,
    piece: PlacedCutPiece,
    boardLengthMm: number,
    boardWidthMm: number,
  ) => {
    if (readOnly) {
      setSelectedUid(piece.uid);
      return;
    }
    const svg = e.currentTarget.ownerSVGElement;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const { wMm, hMm } = getPlacedDimensions(piece);
    const pointerXMm = ((e.clientX - rect.left) / Math.max(10, rect.width)) * boardLengthMm;
    const pointerYMm = ((e.clientY - rect.top) / Math.max(10, rect.height)) * boardWidthMm;

    setDragStaleCount(staleMoveCount);
    setDraggedUid(piece.uid);
    dragRef.current = {
      uid: piece.uid,
      stockKey: stockKeyOf(piece),
      boardIndex: piece.boardIndex,
      boardLengthMm,
      boardWidthMm,
      pieceW: wMm,
      pieceH: hMm,
      grabOffsetXMm: Math.max(0, Math.min(wMm, pointerXMm - piece.xMm)),
      grabOffsetYMm: Math.max(0, Math.min(hMm, pointerYMm - piece.yMm)),
      rotated: piece.rotated,
    };
  };

  const rotateSelected = () => {
    if (!selectedPiece || readOnly) return;
    if (selectedPiece.grainLocked) return;
    onChangeOverrides((prev) => ({
      ...prev,
      [selectedPiece.uid]: {
        boardIndex: selectedPiece.boardIndex,
        xMm: selectedPiece.xMm,
        yMm: selectedPiece.yMm,
        rotated: !selectedPiece.rotated,
      },
    }));
  };

  const updateSelectedCoord = (axis: 'xMm' | 'yMm', val: number) => {
    if (!selectedPiece || readOnly) return;
    onChangeOverrides((prev) => ({
      ...prev,
      [selectedPiece.uid]: {
        boardIndex: selectedPiece.boardIndex,
        xMm: axis === 'xMm' ? Math.max(0, Math.round(val)) : selectedPiece.xMm,
        yMm: axis === 'yMm' ? Math.max(0, Math.round(val)) : selectedPiece.yMm,
        rotated: selectedPiece.rotated,
      },
    }));
  };

  const moveSelectedBoard = (newBoardIndex: number) => {
    if (!selectedPiece || readOnly) return;
    onChangeOverrides((prev) => ({
      ...prev,
      [selectedPiece.uid]: {
        boardIndex: newBoardIndex,
        xMm: 0,
        yMm: 0,
        rotated: selectedPiece.rotated,
      },
    }));
  };

  const handleContainerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!selectedPiece || readOnly) return;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      rotateSelected();
      return;
    }
    if (e.key === 'Escape') {
      setSelectedUid(null);
      return;
    }

    const step = e.shiftKey ? 1 : snapMm;
    const board = boards.find((b) => b.boardIndex === selectedPiece.boardIndex);
    if (!board) return;
    const { wMm, hMm } = getPlacedDimensions(selectedPiece);

    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return;

    e.preventDefault();
    const nextX = Math.max(0, Math.min(Math.max(0, board.boardLengthMm - wMm), selectedPiece.xMm + dx));
    const nextY = Math.max(0, Math.min(Math.max(0, board.boardWidthMm - hMm), selectedPiece.yMm + dy));
    onChangeOverrides((prev) => ({
      ...prev,
      [selectedPiece.uid]: {
        boardIndex: selectedPiece.boardIndex,
        xMm: nextX,
        yMm: nextY,
        rotated: selectedPiece.rotated,
      },
    }));
  };

  const manualCount = Object.keys(overrides).length;
  const shownStaleCount = draggedUid ? dragStaleCount : staleMoveCount;
  const usedBoards = boards.filter((b) => b.pieces.length > 0);
  const purchasedCount = usedBoards.filter((b) => !b.fromStock).length;
  const stockCount = usedBoards.length - purchasedCount;
  const purchasedBoards = boards.filter((b) => !b.fromStock);
  const stockBoards = boards.filter((b) => b.fromStock);
  const continuousGrain = config.continuousGrainFronts === true;
  const frontGrained = isMaterialGrained(config.frontMaterialId);
  const cutToSize = supplier.pricingMode === 'cut_to_size';

  // Façades qui devraient se suivre : débitées d'un seul tenant (≋), séparées à la main, ou impossibles à grouper.
  const grain = { linked: 0, split: [] as string[], tooBig: [] as string[], sloped: [] as string[] };
  if (continuousGrain) {
    const rows = new Map<string, PlacedCutPiece[]>();
    for (const p of allPieces) {
      if (!isContinuousGrainCandidate(p)) continue;
      const row = rows.get(p.code);
      if (row) row.push(p);
      else rows.set(p.code, [p]);
    }
    for (const [code, row] of rows) {
      // Double porte sous un rampant : deux vantaux de formes différentes, jamais groupés.
      if (/-P2[GD]$/.test(code)) grain.sloped.push(code);
      if (row.length < 2) continue;
      if (row.some((p) => p.grainMatchGroup)) grain.linked += 1;
      else if (row.some((p) => overrides[p.uid])) grain.split.push(code);
      else grain.tooBig.push(code);
    }
  }

  const renderBoard = (board: BoardLayout) => {
    const pct = Math.round(board.usedAreaRatio * 100);
    const locked = board.pieces.length > 0 ? board.pieces.some((p) => p.grainLocked) : grainLockByZone[board.zone];
    const zonesLabel = (board.zones ?? [board.zone]).map((z) => ZONE_LABELS[z]).join(' + ');
    const offcuts = board.offcuts ?? [];
    const isDropHighlight = hoverBoardIndex === board.boardIndex;
    const isEmpty = board.pieces.length === 0;
    const boardHasError = board.pieces.some((p) => p.hasCollision || p.outOfBounds);
    const keptBySupplier = cutToSize && !board.fromStock;
    const noStraightCuts = board.guillotineFeasible === false && !boardHasError && !keptBySupplier;
    return (
      <div
        key={board.boardIndex}
        data-testid={`nesting-board-${board.boardIndex}`}
        className={`border rounded-xl p-3.5 space-y-2.5 transition-colors ${
          isDropHighlight
            ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/30'
            : board.fromStock
              ? 'border-emerald-300 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20'
              : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/50'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
            {board.fromStock ? 'Chute en stock' : 'Panneau'} #{board.boardIndex} · {board.materialName} ({board.thicknessMm} mm)
            <span className="ml-1.5 font-normal text-zinc-500 dark:text-zinc-400">{zonesLabel}</span>
          </span>
          <span className="font-mono text-zinc-600 dark:text-zinc-400 tabular-nums">
            {board.boardLengthMm}×{board.boardWidthMm} mm · {isEmpty ? 'vide, non compté' : `${pct}% utile`}
          </span>
        </div>

        <div className="w-full bg-white border border-zinc-300 dark:border-zinc-700 rounded-lg overflow-hidden shadow-2xs">
          <svg
            data-board-index={board.boardIndex}
            data-board-stock={stockKeyOf(board)}
            viewBox={`0 0 ${board.boardLengthMm} ${board.boardWidthMm}`}
            className="w-full h-auto block select-none touch-none"
          >
            <rect x={0} y={0} width={board.boardLengthMm} height={board.boardWidthMm} fill="#faf8f3" />
            {[0.2, 0.4, 0.6, 0.8].map((frac) => (
              <line
                key={frac}
                x1={0}
                y1={board.boardWidthMm * frac}
                x2={board.boardLengthMm}
                y2={board.boardWidthMm * frac}
                stroke={locked ? '#e7d7b8' : '#e4e4e7'}
                strokeWidth={3}
                strokeDasharray={locked ? '28 14' : '10 14'}
              />
            ))}

            {offcuts.map((o, k) => (
              <g key={`offcut-${k}`} pointerEvents="none">
                <rect
                  x={o.xMm}
                  y={o.yMm}
                  width={o.lengthMm}
                  height={o.widthMm}
                  fill="#ecfdf5"
                  stroke="#059669"
                  strokeWidth={2}
                  strokeDasharray="14 8"
                />
                {o.lengthMm > 300 && o.widthMm > 90 && (
                  <text
                    x={o.xMm + o.lengthMm / 2}
                    y={o.yMm + o.widthMm / 2}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontFamily="monospace"
                    fontSize={Math.max(20, Math.min(36, Math.min(o.lengthMm, o.widthMm) * 0.2))}
                    fill="#047857"
                  >
                    Chute {o.lengthMm}×{o.widthMm}
                  </text>
                )}
              </g>
            ))}

            {board.pieces.map((p) => {
              const { wMm, hMm } = getPlacedDimensions(p);
              const isSel = p.uid === (draggedUid ?? selectedUid);
              const outline = placedPieceOutline(p);
              const bad = p.hasCollision || p.outOfBounds;
              const fill = bad ? '#fecaca' : isSel ? '#fde68a' : '#fef3c7';
              const stroke = bad ? '#dc2626' : isSel ? '#18181b' : '#92400e';
              const fontSize = Math.max(22, Math.min(44, Math.min(wMm, hMm) * 0.22));

              return (
                <g
                  key={p.uid}
                  data-testid={`nesting-piece-${p.uid}`}
                  onPointerDown={(e) => startDrag(e, p, board.boardLengthMm, board.boardWidthMm)}
                  className={readOnly ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'}
                >
                  {outline ? (
                    <>
                      <rect
                        x={p.xMm}
                        y={p.yMm}
                        width={wMm}
                        height={hMm}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={1.5}
                        strokeDasharray="10 8"
                      />
                      <polygon
                        points={outline.map((pt) => `${pt.xMm},${pt.yMm}`).join(' ')}
                        fill={fill}
                        stroke={stroke}
                        strokeWidth={isSel ? 7 : 3}
                      />
                    </>
                  ) : (
                    <rect
                      x={p.xMm}
                      y={p.yMm}
                      width={wMm}
                      height={hMm}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={isSel ? 7 : 3}
                    />
                  )}
                  {wMm > 140 && hMm > 80 && (
                    <>
                      <text
                        x={p.xMm + wMm / 2}
                        y={p.yMm + hMm / 2 - fontSize * 0.25}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fontFamily="monospace"
                        fontWeight="bold"
                        fontSize={fontSize}
                        fill="#18181b"
                      >
                        {p.uid}
                        {p.rotated ? ' ↻' : ''}
                        {p.grainMatchGroup ? ' ≋' : ''}
                        {p.bevelAngleDeg ? ` · ${p.bevelAngleDeg}°` : ''}
                      </text>
                      <text
                        x={p.xMm + wMm / 2}
                        y={p.yMm + hMm / 2 + fontSize * 0.72}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fontFamily="monospace"
                        fontSize={fontSize * 0.72}
                        fill="#52525b"
                      >
                        {wMm}×{hMm}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
        {/* Toujours une ligne : les panneaux du dessous ne sautent pas pendant un glisser. */}
        <p
          className={`text-[11px] font-mono ${
            noStraightCuts ? 'text-amber-800 dark:text-amber-300' : 'text-emerald-800 dark:text-emerald-300'
          }`}
        >
          {isEmpty
            ? 'Panneau vidé : retiré du devis et des exports.'
            : noStraightCuts
              ? 'Coupe impossible à la scie à panneaux : CNC ou scie plongeante'
              : offcuts.length > 0
                ? `Chutes réutilisables : ${offcuts.map((o) => `${o.lengthMm}×${o.widthMm}`).join(' · ')}`
                : keptBySupplier
                  ? 'Découpe à la cote : les chutes restent chez le fournisseur'
                  : 'Aucune chute réutilisable'}
        </p>
      </div>
    );
  };

  return (
    <div
      id="debit-planches"
      tabIndex={0}
      onKeyDown={handleContainerKeyDown}
      className="border-t border-zinc-200 dark:border-zinc-800 pt-6 space-y-4 outline-none"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
            Calepinage interactif CNC &amp; Scie à format ({purchasedCount} panneau
            {purchasedCount > 1 ? 'x' : ''}
            {stockCount > 0 ? ` + ${stockCount} chute${stockCount > 1 ? 's' : ''} en stock` : ''})
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Coupes guillotine (scie à panneaux). Toutes les zones d’un même matériau et d’une même épaisseur partagent
            leurs panneaux : glissez les pièces sur un panneau ou vers un autre panneau du même matériau et de la même
            épaisseur. Le nombre de panneaux est synchronisé en direct avec le devis TTC.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <label className="flex items-center gap-1.5 text-xs text-zinc-700 dark:text-zinc-300 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 px-2.5 py-1.5 rounded-lg">
            <span>Aimant</span>
            <select
              value={snapMm}
              aria-label="Grille aimantée en mm"
              onChange={(e) => setSnapMm(Number(e.target.value))}
              className="bg-transparent font-mono font-semibold text-xs"
            >
              <option value={1}>1 mm</option>
              <option value={5}>5 mm</option>
              <option value={10}>10 mm</option>
            </select>
          </label>

          {!readOnly && (
            <button
              type="button"
              disabled={manualCount === 0}
              onClick={() => onChangeOverrides(() => ({}))}
              data-testid="btn-auto-nest"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-45 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Auto-imbriquer ({manualCount})</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportSvg}
            data-testid="btn-export-svg"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exporter .SVG</span>
          </button>

          <button
            type="button"
            onClick={handleExportDxf}
            data-testid="btn-export-dxf"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-amber-600 text-white hover:bg-zinc-800 dark:hover:bg-amber-500 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>.DXF (Calques CNC)</span>
          </button>

          <button
            type="button"
            onClick={handleExportGcode}
            data-testid="btn-export-gcode"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>.NC (G-Code 3 axes)</span>
          </button>
        </div>
      </div>

      {/* DXF Machining Layers Legend */}
      <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 bg-zinc-50/80 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-1.5">
        Calques DXF inclus :{' '}
        {nestingDxfLayers(resolveAssemblyMethod(config))
          .map((l) => (l.label ? `${l.name} (${l.label})` : l.name))
          .join(' · ')}
      </div>

      {/* Delivery & Access Passage Check */}
      {deliveryReport && (
        <div
          data-testid="delivery-passage-panel"
          className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-3.5 bg-zinc-50/70 dark:bg-zinc-900/60 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-bold text-zinc-900 dark:text-zinc-100">
              <Truck className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
              <span>Contrôle de passage livraison &amp; manutention</span>
            </div>
            <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
              Pièce max {deliveryReport.maxPieceLengthMm}×{deliveryReport.maxPieceWidthMm} mm · Caisson max{' '}
              {deliveryReport.maxModuleDimsMm.width}×{deliveryReport.maxModuleDimsMm.height}×
              {deliveryReport.maxModuleDimsMm.depth} mm
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {deliveryReport.checkpoints.map((cp) => (
              <div
                key={cp.id}
                className={`rounded-lg border px-3 py-2 text-xs space-y-1 ${
                  cp.status === 'ok'
                    ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-900 text-emerald-950 dark:text-emerald-200'
                    : cp.status === 'warning'
                      ? 'bg-amber-50 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900 text-amber-950 dark:text-amber-200'
                      : 'bg-red-50 dark:bg-red-950/25 border-red-200 dark:border-red-900 text-red-950 dark:text-red-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <span className="inline-flex items-center gap-1.5">
                    {cp.status === 'ok' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    {cp.label}
                  </span>
                  <span className="font-mono text-[10px] opacity-75">{cp.limitLabel}</span>
                </div>
                <p className="text-[11px] leading-snug opacity-90">{cp.message}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Grain Lock & Shortcuts Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 rounded-xl p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">Sens du fil (Grain Lock) :</span>
          {(
            [
              { zone: 'visible', label: 'Structure visible' },
              { zone: 'front', label: 'Façades' },
              { zone: 'hidden', label: 'Zones cachées' },
            ] as const
          ).map(({ zone, label }) => {
            const locked = grainLockByZone[zone];
            return (
              <button
                key={zone}
                type="button"
                disabled={readOnly}
                data-testid={`grain-lock-${zone}`}
                onClick={() => onToggleGrainLock(zone)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-60 ${
                  locked
                    ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                    : 'bg-white dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100'
                }`}
              >
                {locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                <span>
                  {label} : {locked ? 'Verrouillé' : 'Libre 90°'}
                </span>
              </button>
            );
          })}
          {onToggleContinuousGrain && (
            <button
              type="button"
              disabled={readOnly || !frontGrained}
              aria-pressed={continuousGrain}
              data-testid="toggle-continuous-grain"
              onClick={onToggleContinuousGrain}
              title={
                frontGrained
                  ? 'Façades d’un même module (tiroirs empilés, vantaux d’une double porte ou coulissants) débitées côte à côte, dans leur ordre, pour que le fil se suive'
                  : 'Matériau de façade sans veinage'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-60 ${
                continuousGrain && frontGrained
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                  : 'bg-white dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100'
              }`}
            >
              <Waves className="w-3 h-3" />
              <span>Veinage continu des façades : {continuousGrain && frontGrained ? 'Activé' : 'Désactivé'}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
          <Keyboard className="w-3.5 h-3.5 shrink-0" />
          <span>Flèches = {snapMm} mm · Maj+Flèches = 1 mm · R = pivoter 90°</span>
        </div>

        <div
          role="status"
          data-testid="nesting-collisions"
          className={`text-xs font-semibold border px-2.5 py-1 rounded-md ${
            collisionCount > 0
              ? 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900'
              : 'text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900'
          }`}
        >
          {collisionCount > 0
            ? `${collisionCount} pièce${collisionCount > 1 ? 's' : ''} en chevauchement ou hors panneau`
            : 'Aucun chevauchement'}
        </div>
      </div>

      {shownStaleCount > 0 && !readOnly && (
        <p
          role="status"
          data-testid="nesting-stale-moves"
          className="text-xs rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 px-3 py-2"
        >
          Plan recalculé, car le meuble, le fournisseur, le fil ou le stock a changé :{' '}
          {shownStaleCount > 1 ? `vos ${shownStaleCount} déplacements manuels sont mis` : 'votre déplacement manuel est mis'} de
          côté. Pour le{shownStaleCount > 1 ? 's' : ''} retrouver, revenez au réglage précédent avant de déplacer une autre pièce.
        </p>
      )}

      {/* Selected piece precision inspector : sa place est réservée, les panneaux ne descendent pas à la sélection. */}
      {!selectedPiece && (
        <div className="flex items-center gap-2 border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl px-3.5 py-2.5 min-h-[3.125rem] text-xs text-zinc-500 dark:text-zinc-400">
          <Move className="w-3.5 h-3.5 shrink-0" />
          {readOnly
            ? 'Cliquez sur une pièce pour voir ses cotes.'
            : 'Cliquez sur une pièce pour la régler au millimètre, ou glissez-la directement.'}
        </div>
      )}
      {selectedPiece && (
        <div
          data-testid="nesting-piece-inspector"
          className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-xl px-3.5 py-2.5 min-h-[3.125rem] text-xs"
        >
          <div className="flex items-center gap-2">
            <Move className="w-3.5 h-3.5 text-zinc-500" />
            <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">{selectedPiece.uid}</span>
            <span className="text-zinc-600 dark:text-zinc-400">{selectedPiece.label}</span>
            <span className="font-mono text-zinc-500 dark:text-zinc-400">
              ({selectedPiece.lengthMm} × {selectedPiece.widthMm} mm{selectedPiece.rotated ? ' · pivotée 90°' : ''})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1">
              <span className="text-zinc-500">X</span>
              <input
                type="number"
                disabled={readOnly}
                value={selectedPiece.xMm}
                onChange={(e) => updateSelectedCoord('xMm', Number(e.target.value))}
                className="w-16 px-1.5 py-1 text-right font-mono border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 rounded"
              />
            </label>
            <label className="flex items-center gap-1">
              <span className="text-zinc-500">Y</span>
              <input
                type="number"
                disabled={readOnly}
                value={selectedPiece.yMm}
                onChange={(e) => updateSelectedCoord('yMm', Number(e.target.value))}
                className="w-16 px-1.5 py-1 text-right font-mono border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 rounded"
              />
            </label>

            <button
              type="button"
              disabled={readOnly || selectedPiece.grainLocked}
              onClick={rotateSelected}
              data-testid="btn-rotate-piece"
              title={
                selectedPiece.grainLocked
                  ? 'Déverrouillez le Grain Lock de cette zone pour pivoter à 90°'
                  : 'Pivoter la pièce de 90° (touche R)'
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 disabled:opacity-45 cursor-pointer"
            >
              <RotateCw className="w-3 h-3" />
              <span>Pivoter 90° (R)</span>
            </button>

            {overrides[selectedPiece.uid] && !readOnly && (
              <button
                type="button"
                onClick={() =>
                  onChangeOverrides((prev) => {
                    const next = { ...prev };
                    delete next[selectedPiece.uid];
                    return next;
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Réinit.</span>
              </button>
            )}

            {boards.filter((b) => stockKeyOf(b) === stockKeyOf(selectedPiece)).length > 1 && (
              <select
                disabled={readOnly}
                value={selectedPiece.boardIndex}
                aria-label="Déplacer vers panneau"
                onChange={(e) => moveSelectedBoard(Number(e.target.value))}
                className="px-2 py-1 border border-zinc-300 dark:border-zinc-700 rounded bg-white dark:bg-zinc-800 font-mono text-xs"
              >
                {boards
                  .filter((b) => stockKeyOf(b) === stockKeyOf(selectedPiece))
                  .map((b) => (
                    <option key={b.boardIndex} value={b.boardIndex}>
                      {b.fromStock ? 'Chute en stock' : 'Panneau'} #{b.boardIndex}
                    </option>
                  ))}
              </select>
            )}
          </div>
        </div>
      )}

      {/* Interactive 2D Board Sheets */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {purchasedBoards.map(renderBoard)}
      </div>

      {stockBoards.length > 0 && (
        <div className="space-y-2" data-testid="nesting-stock-boards">
          <h4 className="text-xs font-bold text-emerald-900 dark:text-emerald-300">
            Chutes en stock utilisées (gratuites, hors devis)
          </h4>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">{stockBoards.map(renderBoard)}</div>
        </div>
      )}

      {grain.linked > 0 && (
        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
          {cutToSize
            ? '≋ : façades à débiter d’un seul tenant (veinage continu). À demander au fournisseur : une commande à la cote ne le garantit pas.'
            : '≋ : façades débitées d’un seul tenant (veinage continu), à couper dans l’ordre du plan.'}
        </p>
      )}
      {grain.tooBig.length > 0 && (
        <p className="text-[11px] text-amber-800 dark:text-amber-300" data-testid="continuous-grain-impossible">
          Veinage continu impossible pour {grain.tooBig.join(', ')} : le bloc dépasse le panneau de ce fournisseur
          (façades débitées séparément).
        </p>
      )}
      {grain.sloped.length > 0 && (
        <p className="text-[11px] text-amber-800 dark:text-amber-300">
          Veinage continu impossible pour {grain.sloped.join(', ')} : sous un rampant, les deux vantaux n’ont pas la même
          forme (débités séparément).
        </p>
      )}
      {grain.split.length > 0 && (
        <p className="text-[11px] text-amber-800 dark:text-amber-300">
          Veinage continu interrompu par vos déplacements : {grain.split.join(', ')}.
        </p>
      )}

      {offcutStock && !readOnly && <OffcutStockPanel controller={offcutStock} boards={usedBoards} cutToSize={cutToSize} />}
    </div>
  );
}
