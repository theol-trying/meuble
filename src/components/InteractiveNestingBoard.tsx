import { useMemo, useRef, useState } from 'react';
import { Download, Lock, Move, RotateCw, RotateCcw, Unlock } from 'lucide-react';
import {
  computeInteractiveNesting,
  generateNestingDxf,
  generateNestingSvg,
  getPlacedDimensions,
} from '../core/nesting';
import type {
  CutPiece,
  FurnitureConfig,
  ManualPieceOverride,
  PlacedCutPiece,
  SupplierProfile,
} from '../core/types';

interface InteractiveNestingBoardProps {
  config: FurnitureConfig;
  cutList: CutPiece[];
  supplier: SupplierProfile;
  grainLockByZone: Record<'visible' | 'front' | 'hidden', boolean>;
  onToggleGrainLock: (zone: 'visible' | 'front' | 'hidden') => void;
  overrides: Record<string, ManualPieceOverride>;
  onChangeOverrides: (updater: (prev: Record<string, ManualPieceOverride>) => Record<string, ManualPieceOverride>) => void;
  readOnly?: boolean;
}

export function InteractiveNestingBoard({
  config,
  cutList,
  supplier,
  grainLockByZone,
  onToggleGrainLock,
  overrides,
  onChangeOverrides,
  readOnly = false,
}: InteractiveNestingBoardProps) {
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [snapMm, setSnapMm] = useState<number>(5);

  const boards = useMemo(
    () =>
      computeInteractiveNesting(config, cutList, supplier, {
        grainLockByZone,
        overrides,
      }),
    [config, cutList, supplier, grainLockByZone, overrides],
  );

  const dragRef = useRef<{
    uid: string;
    boardIndex: number;
    boardLengthMm: number;
    boardWidthMm: number;
    pieceW: number;
    pieceH: number;
    startClientX: number;
    startClientY: number;
    origXMm: number;
    origYMm: number;
    rotated: boolean;
    pxToMmX: number;
    pxToMmY: number;
  } | null>(null);

  const allPieces = boards.flatMap((b) => b.pieces);
  const selectedPiece = allPieces.find((p) => p.uid === selectedUid) ?? null;
  const collisionCount = allPieces.filter((p) => p.hasCollision || p.outOfBounds).length;

  const handleExportSvg = () => {
    const svg = generateNestingSvg(boards, config.sawKerfMm);
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `calepinage-cnc-${config.totalWidthMm}mm.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportDxf = () => {
    const dxf = generateNestingDxf(boards);
    const blob = new Blob([dxf], { type: 'application/dxf;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `calepinage-cnc-${config.totalWidthMm}mm.dxf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const startDrag = (
    e: React.PointerEvent<SVGRectElement | SVGGElement>,
    piece: PlacedCutPiece,
    boardLengthMm: number,
    boardWidthMm: number,
  ) => {
    setSelectedUid(piece.uid);
    if (readOnly) return;
    const svg = e.currentTarget.ownerSVGElement;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const { wMm, hMm } = getPlacedDimensions(piece);
    dragRef.current = {
      uid: piece.uid,
      boardIndex: piece.boardIndex,
      boardLengthMm,
      boardWidthMm,
      pieceW: wMm,
      pieceH: hMm,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origXMm: piece.xMm,
      origYMm: piece.yMm,
      rotated: piece.rotated,
      pxToMmX: boardLengthMm / Math.max(10, rect.width),
      pxToMmY: boardWidthMm / Math.max(10, rect.height),
    };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };

  const moveDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    const dr = dragRef.current;
    if (!dr || readOnly) return;
    const dxMm = (e.clientX - dr.startClientX) * dr.pxToMmX;
    const dyMm = (e.clientY - dr.startClientY) * dr.pxToMmY;
    const snap = Math.max(1, snapMm);
    const rawX = Math.round((dr.origXMm + dxMm) / snap) * snap;
    const rawY = Math.round((dr.origYMm + dyMm) / snap) * snap;
    const clampedX = Math.max(0, Math.min(Math.max(0, dr.boardLengthMm - dr.pieceW), rawX));
    const clampedY = Math.max(0, Math.min(Math.max(0, dr.boardWidthMm - dr.pieceH), rawY));

    onChangeOverrides((prev) => ({
      ...prev,
      [dr.uid]: {
        boardIndex: dr.boardIndex,
        xMm: clampedX,
        yMm: clampedY,
        rotated: dr.rotated,
      },
    }));
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const rotateSelected = () => {
    if (!selectedPiece || readOnly) return;
    if (grainLockByZone[selectedPiece.zone]) return;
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

  const manualCount = Object.keys(overrides).length;

  return (
    <div id="debit-planches" className="border-t border-zinc-200 pt-6 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-zinc-900">
            Calepinage interactif CNC &amp; Scie à format ({boards.length} panneau{boards.length > 1 ? 'x' : ''})
          </h3>
          <p className="text-xs text-zinc-500 mt-0.5">
            Glissez les pièces sur chaque panneau, verrouillez le sens du fil du bois (Grain Lock) et exportez au format vectoriel CNC.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <label className="flex items-center gap-1.5 text-xs text-zinc-700 bg-zinc-50 border border-zinc-200 px-2.5 py-1.5 rounded-lg">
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

          {manualCount > 0 && !readOnly && (
            <button
              type="button"
              onClick={() => onChangeOverrides(() => ({}))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Auto-imbriquer ({manualCount})</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportSvg}
            data-testid="btn-export-svg"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exporter .SVG</span>
          </button>

          <button
            type="button"
            onClick={handleExportDxf}
            data-testid="btn-export-dxf"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-900 text-white hover:bg-zinc-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exporter .DXF (CNC)</span>
          </button>
        </div>
      </div>

      {/* Grain Lock & Selected Piece Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-zinc-50 border border-zinc-200 rounded-xl p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold text-zinc-600">Sens du fil (Grain Lock) :</span>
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
                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                    : 'bg-white border-zinc-300 text-zinc-700 hover:bg-zinc-100'
                }`}
              >
                {locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                <span>
                  {label} : {locked ? 'Verrouillé' : 'Libre 90°'}
                </span>
              </button>
            );
          })}
        </div>

        {collisionCount > 0 && (
          <div className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 px-2.5 py-1 rounded-md">
            {collisionCount} chevauchement / dépassement détecté
          </div>
        )}
      </div>

      {/* Selected piece precision inspector */}
      {selectedPiece && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-zinc-300 rounded-xl px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <Move className="w-3.5 h-3.5 text-zinc-500" />
            <span className="font-mono font-bold text-zinc-900">{selectedPiece.uid}</span>
            <span className="text-zinc-600">{selectedPiece.label}</span>
            <span className="font-mono text-zinc-500">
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
                className="w-16 px-1.5 py-1 text-right font-mono border border-zinc-300 rounded"
              />
            </label>
            <label className="flex items-center gap-1">
              <span className="text-zinc-500">Y</span>
              <input
                type="number"
                disabled={readOnly}
                value={selectedPiece.yMm}
                onChange={(e) => updateSelectedCoord('yMm', Number(e.target.value))}
                className="w-16 px-1.5 py-1 text-right font-mono border border-zinc-300 rounded"
              />
            </label>

            <button
              type="button"
              disabled={readOnly || grainLockByZone[selectedPiece.zone]}
              onClick={rotateSelected}
              title={
                grainLockByZone[selectedPiece.zone]
                  ? 'Déverrouillez le Grain Lock de cette zone pour pivoter à 90°'
                  : 'Pivoter la pièce de 90° (R)'
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-zinc-300 bg-zinc-50 hover:bg-zinc-100 disabled:opacity-45 cursor-pointer"
            >
              <RotateCw className="w-3 h-3" />
              <span>Pivoter 90°</span>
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
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Réinit.</span>
              </button>
            )}

            {boards.filter((b) => b.zone === selectedPiece.zone).length > 1 && (
              <select
                disabled={readOnly}
                value={selectedPiece.boardIndex}
                aria-label="Déplacer vers panneau"
                onChange={(e) => moveSelectedBoard(Number(e.target.value))}
                className="px-2 py-1 border border-zinc-300 rounded bg-white font-mono text-xs"
              >
                {boards
                  .filter((b) => b.zone === selectedPiece.zone)
                  .map((b) => (
                    <option key={b.boardIndex} value={b.boardIndex}>
                      Panneau #{b.boardIndex}
                    </option>
                  ))}
              </select>
            )}
          </div>
        </div>
      )}

      {/* Interactive 2D Board Sheets */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {boards.map((board) => {
          const pct = Math.round(board.usedAreaRatio * 100);
          const locked = grainLockByZone[board.zone];
          return (
            <div
              key={board.boardIndex}
              data-testid={`nesting-board-${board.boardIndex}`}
              className="border border-zinc-200 rounded-xl p-3.5 space-y-2.5 bg-zinc-50/60"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-zinc-900">
                  Panneau #{board.boardIndex} · {board.materialName} ({board.thicknessMm} mm)
                </span>
                <span className="font-mono text-zinc-600 tabular-nums">
                  {board.boardLengthMm}×{board.boardWidthMm} mm · {pct}% utile
                </span>
              </div>

              <div className="w-full bg-white border border-zinc-300 rounded-lg overflow-hidden shadow-2xs">
                <svg
                  viewBox={`0 0 ${board.boardLengthMm} ${board.boardWidthMm}`}
                  className="w-full h-auto block select-none touch-none"
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                >
                  {/* Board surface */}
                  <rect x={0} y={0} width={board.boardLengthMm} height={board.boardWidthMm} fill="#faf8f3" />
                  {/* Subtle wood grain lines along length */}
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

                  {board.pieces.map((p) => {
                    const { wMm, hMm } = getPlacedDimensions(p);
                    const isSel = p.uid === selectedUid;
                    const bad = p.hasCollision || p.outOfBounds;
                    const fill = bad ? '#fecaca' : isSel ? '#fde68a' : '#fef3c7';
                    const stroke = bad ? '#dc2626' : isSel ? '#18181b' : '#92400e';
                    const fontSize = Math.max(22, Math.min(44, Math.min(wMm, hMm) * 0.22));

                    return (
                      <g
                        key={p.uid}
                        onPointerDown={(e) => startDrag(e, p, board.boardLengthMm, board.boardWidthMm)}
                        className={readOnly ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'}
                      >
                        <rect
                          x={p.xMm}
                          y={p.yMm}
                          width={wMm}
                          height={hMm}
                          fill={fill}
                          stroke={stroke}
                          strokeWidth={isSel ? 7 : 3}
                        />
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
            </div>
          );
        })}
      </div>
    </div>
  );
}
