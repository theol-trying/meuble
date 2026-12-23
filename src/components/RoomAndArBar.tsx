import { AlertTriangle, Camera, CheckCircle2, Download, Home, Plus, Smartphone, Trash2, X } from 'lucide-react';
import { clampMm } from '../core/engine';
import type { RoomCollisionWarning, RoomContextConfig } from '../core/types';

interface RoomAndArBarProps {
  roomContext: RoomContextConfig;
  onChangeRoomContext: (updater: (prev: RoomContextConfig) => RoomContextConfig) => void;
  collisions: RoomCollisionWarning[];
  arModalOpen: boolean;
  onCloseArModal: () => void;
  onExportGlb: () => Promise<void>;
  onExportUsdz: () => Promise<void>;
  onLaunchWebXr: () => Promise<void>;
  usdzUrl: string | null;
  exportBusy: boolean;
  arStatusMessage: string | null;
  webXrSupported: boolean;
  readOnly?: boolean;
}

export function RoomAndArBar({
  roomContext,
  onChangeRoomContext,
  collisions,
  arModalOpen,
  onCloseArModal,
  onExportGlb,
  onExportUsdz,
  onLaunchWebXr,
  usdzUrl,
  exportBusy,
  arStatusMessage,
  webXrSupported,
  readOnly = false,
}: RoomAndArBarProps) {
  if (!roomContext.enabled && !arModalOpen) return null;

  const addOutlet = () => {
    if (readOnly || roomContext.outlets.length >= 6) return;
    onChangeRoomContext((prev) => ({
      ...prev,
      outlets: [
        ...prev.outlets,
        {
          id: `outlet-${Date.now().toString(36)}`,
          label: `Prise ${prev.outlets.length + 1}`,
          xMm: 0,
          yMm: 320,
        },
      ],
    }));
  };

  return (
    <div className="space-y-3 no-print">
      {/* Room Interior Parametric Panel */}
      {roomContext.enabled && (
        <div
          data-testid="room-context-panel"
          className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-3 dark:bg-zinc-900 dark:border-zinc-700"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Home className="w-4 h-4 text-zinc-700 dark:text-zinc-200" />
              <h3 className="text-xs font-bold text-zinc-900 uppercase tracking-wide dark:text-zinc-200">
                Gabarit Intérieur de la Pièce (Mur, Plinthe, Fenêtre &amp; Prises)
              </h3>
            </div>
            <button
              type="button"
              disabled={readOnly}
              onClick={() => onChangeRoomContext((p) => ({ ...p, enabled: false }))}
              className="text-xs text-zinc-500 hover:text-zinc-900 cursor-pointer dark:text-zinc-400"
            >
              Masquer la pièce
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            <label className="block">
              <span className="block text-[10px] text-zinc-500 mb-0.5 dark:text-zinc-400">Largeur mur (mm)</span>
              <input
                type="number"
                disabled={readOnly}
                step={50}
                value={roomContext.wallWidthMm}
                onChange={(e) =>
                  onChangeRoomContext((p) => ({ ...p, wallWidthMm: clampMm(Number(e.target.value), 1600, 7000) }))
                }
                className="w-full px-2 py-1.5 font-mono bg-zinc-50 border border-zinc-300 rounded-md dark:bg-zinc-800 dark:border-zinc-700"
              />
            </label>
            <label className="block">
              <span className="block text-[10px] text-zinc-500 mb-0.5 dark:text-zinc-400">Hauteur plafond (mm)</span>
              <input
                type="number"
                disabled={readOnly}
                step={50}
                value={roomContext.wallHeightMm}
                onChange={(e) =>
                  onChangeRoomContext((p) => ({ ...p, wallHeightMm: clampMm(Number(e.target.value), 1800, 3800) }))
                }
                className="w-full px-2 py-1.5 font-mono bg-zinc-50 border border-zinc-300 rounded-md dark:bg-zinc-800 dark:border-zinc-700"
              />
            </label>
            <label className="block">
              <span className="block text-[10px] text-zinc-500 mb-0.5 dark:text-zinc-400">Décalage X meuble (mm)</span>
              <input
                type="number"
                disabled={readOnly}
                step={25}
                value={roomContext.furnitureOffsetXMm}
                onChange={(e) =>
                  onChangeRoomContext((p) => ({
                    ...p,
                    furnitureOffsetXMm: Math.max(-2000, Math.min(2000, Math.round(Number(e.target.value) || 0))),
                  }))
                }
                className="w-full px-2 py-1.5 font-mono bg-zinc-50 border border-zinc-300 rounded-md dark:bg-zinc-800 dark:border-zinc-700"
              />
            </label>
            <label className="block">
              <span className="block text-[10px] text-zinc-500 mb-0.5 dark:text-zinc-400">Plinthe H / P (mm)</span>
              <div className="flex gap-1">
                <input
                  type="number"
                  disabled={readOnly}
                  value={roomContext.baseboardHeightMm}
                  aria-label="Hauteur plinthe murale en mm"
                  onChange={(e) =>
                    onChangeRoomContext((p) => ({
                      ...p,
                      baseboardHeightMm: clampMm(Number(e.target.value), 0, 250),
                    }))
                  }
                  className="w-1/2 px-1.5 py-1.5 font-mono bg-zinc-50 border border-zinc-300 rounded-md dark:bg-zinc-800 dark:border-zinc-700"
                />
                <input
                  type="number"
                  disabled={readOnly}
                  value={roomContext.baseboardDepthMm}
                  aria-label="Épaisseur plinthe murale en mm"
                  onChange={(e) =>
                    onChangeRoomContext((p) => ({
                      ...p,
                      baseboardDepthMm: clampMm(Number(e.target.value), 0, 45),
                    }))
                  }
                  className="w-1/2 px-1.5 py-1.5 font-mono bg-zinc-50 border border-zinc-300 rounded-md dark:bg-zinc-800 dark:border-zinc-700"
                />
              </div>
            </label>
            <label className="block">
              <span className="block text-[10px] text-zinc-500 mb-0.5 dark:text-zinc-400">Allège fenêtre (mm)</span>
              <input
                type="number"
                disabled={readOnly || !roomContext.windowEnabled}
                step={20}
                value={roomContext.windowSillHeightMm}
                onChange={(e) =>
                  onChangeRoomContext((p) => ({
                    ...p,
                    windowSillHeightMm: clampMm(Number(e.target.value), 300, 2100),
                  }))
                }
                className="w-full px-2 py-1.5 font-mono bg-zinc-50 border border-zinc-300 rounded-md disabled:opacity-50 dark:bg-zinc-800 dark:border-zinc-700"
              />
            </label>
            <div className="flex items-end">
              <label className="flex items-center gap-2 w-full px-2.5 py-1.5 border border-zinc-200 dark:border-zinc-700 rounded-md bg-zinc-50 dark:bg-zinc-800 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={roomContext.windowEnabled}
                  onChange={(e) =>
                    onChangeRoomContext((p) => ({ ...p, windowEnabled: e.target.checked }))
                  }
                />
                <span>Fenêtre 3D</span>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs pt-1 border-t border-zinc-100 dark:border-zinc-800">
            <label className="block">
              <span className="block text-[10px] text-zinc-500 mb-0.5 dark:text-zinc-400">Sol de la pièce</span>
              <select
                disabled={readOnly}
                value={roomContext.floorStyle ?? 'parquet_chene'}
                onChange={(e) =>
                  onChangeRoomContext((p) => ({
                    ...p,
                    floorStyle: e.target.value as RoomContextConfig['floorStyle'],
                  }))
                }
                className="w-full px-2 py-1.5 bg-zinc-50 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 rounded-md"
              >
                <option value="parquet_chene">Parquet Chêne Naturel</option>
                <option value="beton_cire">Béton Ciré Atelier</option>
                <option value="carrelage">Carrelage Minéral 60×60</option>
              </select>
            </label>

            <div className="flex items-end">
              <label className="flex items-center gap-2 w-full px-2.5 py-1.5 border border-zinc-200 dark:border-zinc-700 rounded-md bg-zinc-50 dark:bg-zinc-800 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={roomContext.showSwingArcs ?? true}
                  onChange={(e) =>
                    onChangeRoomContext((p) => ({ ...p, showSwingArcs: e.target.checked }))
                  }
                />
                <span>Cônes d’ouverture au sol (arc portes / tiroirs)</span>
              </label>
            </div>

            <div className="flex items-end gap-1.5">
              {!readOnly && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeRoomContext((p) => ({
                        ...p,
                        radiators: [
                          ...(p.radiators ?? []),
                          {
                            id: `rad-${Date.now().toString(36)}`,
                            label: `Radiateur ${(p.radiators?.length ?? 0) + 1}`,
                            xMm: -1350,
                            widthMm: 600,
                            heightMm: 620,
                            depthMm: 110,
                          },
                        ],
                      }))
                    }
                    className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium border border-zinc-200 dark:border-zinc-700 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Radiateur</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeRoomContext((p) => ({
                        ...p,
                        switches: [
                          ...(p.switches ?? []),
                          {
                            id: `sw-${Date.now().toString(36)}`,
                            label: `Interrupteur ${(p.switches?.length ?? 0) + 1}`,
                            xMm: -1650,
                            yMm: 1120,
                          },
                        ],
                      }))
                    }
                    className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium border border-zinc-200 dark:border-zinc-700 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Interrupteur</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Radiators & Switches Compact Row */}
          {((roomContext.radiators?.length ?? 0) > 0 || (roomContext.switches?.length ?? 0) > 0) && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-zinc-100 dark:border-zinc-800">
              {(roomContext.radiators ?? []).map((rad) => (
                <div
                  key={rad.id}
                  className="flex items-center gap-1.5 text-[11px] bg-orange-50/70 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-900 rounded-lg px-2 py-1"
                >
                  <span className="font-medium text-orange-950 dark:text-orange-200">{rad.label}</span>
                  <span className="text-zinc-400">X</span>
                  <input
                    type="number"
                    disabled={readOnly}
                    step={50}
                    value={rad.xMm}
                    onChange={(e) =>
                      onChangeRoomContext((p) => ({
                        ...p,
                        radiators: (p.radiators ?? []).map((r) =>
                          r.id === rad.id ? { ...r, xMm: Number(e.target.value) || 0 } : r,
                        ),
                      }))
                    }
                    className="w-14 px-1 py-0.5 font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded text-right"
                  />
                  <span className="text-zinc-400">L</span>
                  <input
                    type="number"
                    disabled={readOnly}
                    step={50}
                    value={rad.widthMm}
                    onChange={(e) =>
                      onChangeRoomContext((p) => ({
                        ...p,
                        radiators: (p.radiators ?? []).map((r) =>
                          r.id === rad.id ? { ...r, widthMm: clampMm(Number(e.target.value), 300, 1600) } : r,
                        ),
                      }))
                    }
                    className="w-14 px-1 py-0.5 font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded text-right"
                  />
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() =>
                        onChangeRoomContext((p) => ({
                          ...p,
                          radiators: (p.radiators ?? []).filter((r) => r.id !== rad.id),
                        }))
                      }
                      className="text-zinc-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
              {(roomContext.switches ?? []).map((sw) => (
                <div
                  key={sw.id}
                  className="flex items-center gap-1.5 text-[11px] bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 rounded-lg px-2 py-1"
                >
                  <span className="font-medium text-sky-950 dark:text-sky-200">{sw.label}</span>
                  <span className="text-zinc-400">X</span>
                  <input
                    type="number"
                    disabled={readOnly}
                    step={50}
                    value={sw.xMm}
                    onChange={(e) =>
                      onChangeRoomContext((p) => ({
                        ...p,
                        switches: (p.switches ?? []).map((s) =>
                          s.id === sw.id ? { ...s, xMm: Number(e.target.value) || 0 } : s,
                        ),
                      }))
                    }
                    className="w-14 px-1 py-0.5 font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded text-right"
                  />
                  <span className="text-zinc-400">Y</span>
                  <input
                    type="number"
                    disabled={readOnly}
                    step={50}
                    value={sw.yMm}
                    onChange={(e) =>
                      onChangeRoomContext((p) => ({
                        ...p,
                        switches: (p.switches ?? []).map((s) =>
                          s.id === sw.id ? { ...s, yMm: clampMm(Number(e.target.value), 600, 1600) } : s,
                        ),
                      }))
                    }
                    className="w-14 px-1 py-0.5 font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded text-right"
                  />
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() =>
                        onChangeRoomContext((p) => ({
                          ...p,
                          switches: (p.switches ?? []).filter((s) => s.id !== sw.id),
                        }))
                      }
                      className="text-zinc-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Wall Outlets Editor */}
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-zinc-100 dark:border-zinc-800">
            <span className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-200">Prises murales :</span>
            {roomContext.outlets.map((outlet) => (
              <div
                key={outlet.id}
                className="flex items-center gap-1.5 text-[11px] bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1 dark:bg-zinc-800 dark:border-zinc-700"
              >
                <span className="font-medium text-zinc-800 dark:text-zinc-200">{outlet.label}</span>
                <span className="text-zinc-400">X</span>
                <input
                  type="number"
                  disabled={readOnly}
                  step={20}
                  value={outlet.xMm}
                  aria-label={`Position X ${outlet.label}`}
                  onChange={(e) =>
                    onChangeRoomContext((p) => ({
                      ...p,
                      outlets: p.outlets.map((o) =>
                        o.id === outlet.id ? { ...o, xMm: Number(e.target.value) || 0 } : o,
                      ),
                    }))
                  }
                  className="w-14 px-1 py-0.5 font-mono bg-white border border-zinc-300 rounded text-right dark:bg-zinc-900 dark:border-zinc-700"
                />
                <span className="text-zinc-400">Y</span>
                <input
                  type="number"
                  disabled={readOnly}
                  step={20}
                  value={outlet.yMm}
                  aria-label={`Hauteur Y ${outlet.label}`}
                  onChange={(e) =>
                    onChangeRoomContext((p) => ({
                      ...p,
                      outlets: p.outlets.map((o) =>
                        o.id === outlet.id ? { ...o, yMm: clampMm(Number(e.target.value), 100, 2200) } : o,
                      ),
                    }))
                  }
                  className="w-14 px-1 py-0.5 font-mono bg-white border border-zinc-300 rounded text-right dark:bg-zinc-900 dark:border-zinc-700"
                />
                {!readOnly && (
                  <button
                    type="button"
                    aria-label={`Supprimer ${outlet.label}`}
                    onClick={() =>
                      onChangeRoomContext((p) => ({
                        ...p,
                        outlets: p.outlets.filter((o) => o.id !== outlet.id),
                      }))
                    }
                    className="text-zinc-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
            {!readOnly && (
              <button
                type="button"
                onClick={addOutlet}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-zinc-200 rounded-lg hover:bg-zinc-100 cursor-pointer dark:border-zinc-700 dark:hover:bg-zinc-700"
              >
                <Plus className="w-3 h-3" />
                <span>Ajouter prise</span>
              </button>
            )}
          </div>

          {/* Room Photo Backdrop & Calibration */}
          <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-zinc-800 dark:text-zinc-200">
                <Camera className="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-400" />
                <span>Calage sur photo de la pièce du client</span>
              </div>
              <div className="flex items-center gap-2">
                {!readOnly && (
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-[11px] font-medium hover:bg-zinc-100 cursor-pointer dark:hover:bg-zinc-700">
                    <Camera className="w-3 h-3" />
                    <span>{roomContext.photoDataUrl ? 'Changer la photo' : 'Importer photo mur (.jpg/.png)'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      data-testid="input-room-photo"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => {
                          if (typeof reader.result === 'string') {
                            const dataUrl = reader.result;
                            onChangeRoomContext((p) => ({
                              ...p,
                              photoDataUrl: dataUrl,
                              photoWallWidthMm: p.photoWallWidthMm ?? p.wallWidthMm,
                              photoOffsetXMm: p.photoOffsetXMm ?? 0,
                              photoOffsetYMm: p.photoOffsetYMm ?? 0,
                              photoOpacity: p.photoOpacity ?? 0.94,
                            }));
                          }
                        };
                        reader.readAsDataURL(file);
                      }}
                    />
                  </label>
                )}
                {roomContext.photoDataUrl && !readOnly && (
                  <button
                    type="button"
                    onClick={() => onChangeRoomContext((p) => ({ ...p, photoDataUrl: undefined }))}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-red-700 border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    <span>Retirer</span>
                  </button>
                )}
              </div>
            </div>

            {roomContext.photoDataUrl && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200 dark:border-zinc-700 rounded-xl p-2.5">
                <label className="block">
                  <span className="block text-[10px] text-zinc-500 mb-0.5 dark:text-zinc-400">Échelle largeur photo (mm)</span>
                  <input
                    type="number"
                    disabled={readOnly}
                    min={1200}
                    max={7000}
                    step={50}
                    value={roomContext.photoWallWidthMm ?? roomContext.wallWidthMm}
                    onChange={(e) =>
                      onChangeRoomContext((p) => ({
                        ...p,
                        photoWallWidthMm: clampMm(Number(e.target.value), 1200, 7000),
                      }))
                    }
                    className="w-full px-2 py-1 font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-zinc-500 mb-0.5 dark:text-zinc-400">Décalage X photo (mm)</span>
                  <input
                    type="number"
                    disabled={readOnly}
                    step={25}
                    value={roomContext.photoOffsetXMm ?? 0}
                    onChange={(e) =>
                      onChangeRoomContext((p) => ({
                        ...p,
                        photoOffsetXMm: Number(e.target.value) || 0,
                      }))
                    }
                    className="w-full px-2 py-1 font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-zinc-500 mb-0.5 dark:text-zinc-400">Décalage Y photo (mm)</span>
                  <input
                    type="number"
                    disabled={readOnly}
                    step={25}
                    value={roomContext.photoOffsetYMm ?? 0}
                    onChange={(e) =>
                      onChangeRoomContext((p) => ({
                        ...p,
                        photoOffsetYMm: Number(e.target.value) || 0,
                      }))
                    }
                    className="w-full px-2 py-1 font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-zinc-500 mb-0.5 dark:text-zinc-400">
                    Opacité ({Math.round((roomContext.photoOpacity ?? 0.94) * 100)}%)
                  </span>
                  <input
                    type="range"
                    disabled={readOnly}
                    min={0.25}
                    max={1}
                    step={0.05}
                    value={roomContext.photoOpacity ?? 0.94}
                    onChange={(e) =>
                      onChangeRoomContext((p) => ({
                        ...p,
                        photoOpacity: Number(e.target.value),
                      }))
                    }
                    className="w-full studio-slider mt-1.5"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Collision Checks */}
          {collisions.length > 0 ? (
            <div
              data-testid="room-collision-warnings"
              className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 space-y-1 text-xs text-amber-950 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
                <span>Contrôle d’encombrement pièce ({collisions.length}) :</span>
              </div>
              {collisions.map((c) => (
                <div key={c.id} className={c.severity === 'error' ? 'text-red-800 dark:text-red-300 font-medium' : ''}>
                  • {c.message}
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs text-emerald-800 bg-emerald-50/70 border border-emerald-200 rounded-xl px-3 py-2 dark:bg-emerald-950/30 dark:border-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Aucun conflit détecté entre ouvrants, fenêtre, prises et plinthe murale.</span>
            </div>
          )}
        </div>
      )}

      {/* AR 1:1 & .GLB / .USDZ Export Drawer */}
      {arModalOpen && (
        <div
          data-testid="ar-export-panel"
          className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-3 dark:bg-zinc-900 dark:border-zinc-700"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-zinc-700 dark:text-zinc-200" />
              <h3 className="text-xs font-bold text-zinc-900 uppercase tracking-wide dark:text-zinc-200">
                Réalité Augmentée à l’échelle 1:1 (WebXR, Android .GLB &amp; iOS .USDZ)
              </h3>
            </div>
            <button
              type="button"
              onClick={onCloseArModal}
              className="text-xs text-zinc-500 hover:text-zinc-900 cursor-pointer dark:text-zinc-400"
            >
              Fermer
            </button>
          </div>

          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            Exportez le modèle 3D exact au millimètre (1 unité = 1 mètre) pour le poser à taille réelle dans votre salon via smartphone iPhone (AR Quick Look) ou Android (WebXR / Scene Viewer).
          </p>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={exportBusy}
              onClick={() => void onExportGlb()}
              data-testid="btn-export-glb"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-60 cursor-pointer dark:bg-amber-600"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Télécharger .GLB (Android / Web 3D)</span>
            </button>

            <button
              type="button"
              disabled={exportBusy}
              onClick={() => void onExportUsdz()}
              data-testid="btn-export-usdz"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-50 disabled:opacity-60 cursor-pointer dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Générer .USDZ (iPhone / iPad AR)</span>
            </button>

            {usdzUrl && (
              <a
                rel="ar"
                href={usdzUrl}
                download="meuble-atelier-1-1.usdz"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Ouvrir Apple AR Quick Look</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => void onLaunchWebXr()}
              data-testid="btn-launch-webxr"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-zinc-200 bg-zinc-50 text-zinc-800 hover:bg-zinc-100 cursor-pointer dark:bg-zinc-800 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>{webXrSupported ? 'Démarrer session WebXR 1:1' : 'Tester compatibilité WebXR'}</span>
            </button>
          </div>

          {arStatusMessage && (
            <div className="text-xs text-zinc-700 bg-zinc-50 border border-zinc-200 rounded-lg px-3 py-2 dark:bg-zinc-800 dark:border-zinc-700 dark:text-zinc-200">
              {arStatusMessage}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
