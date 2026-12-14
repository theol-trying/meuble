import { Plus, Trash2 } from 'lucide-react';
import { clampMm, getEffectiveModuleDims } from '../core/engine';
import type {
  BackPanelType,
  BaseStyle,
  ConstraintViolation,
  EdgeBandingType,
  FurnitureConfig,
  ModuleConfig,
  StructuralCheck,
} from '../core/types';

interface DimensionsTabProps {
  config: FurnitureConfig;
  selectedModuleId: string;
  onSelectModule: (id: string) => void;
  onChangeConfig: (updater: (prev: FurnitureConfig) => FurnitureConfig) => void;
  onDistributeTotal: (targetTotalMm: number) => void;
  structuralChecks: StructuralCheck[];
  violations: ConstraintViolation[];
}

export function DimensionsTab({
  config,
  selectedModuleId,
  onSelectModule,
  onChangeConfig,
  onDistributeTotal,
  structuralChecks,
  violations,
}: DimensionsTabProps) {
  const selectedModule = config.modules.find((m) => m.id === selectedModuleId) ?? config.modules[0];
  const selectedDims = selectedModule ? getEffectiveModuleDims(selectedModule, config) : null;
  const selectedStruct = structuralChecks.find((c) => c.moduleId === selectedModule?.id);

  const updateModule = (modId: string, updater: (m: ModuleConfig) => ModuleConfig) => {
    onChangeConfig((prev) => ({
      ...prev,
      modules: prev.modules.map((m) => (m.id === modId ? updater(m) : m)),
    }));
  };

  const addModule = () => {
    if (config.modules.length >= 6) return;
    const newId = `mod-${Date.now().toString(36)}`;
    const newMod: ModuleConfig = {
      id: newId,
      name: `Module ${config.modules.length + 1}`,
      widthMm: 600,
      heightMm: config.defaultHeightMm,
      depthMm: config.defaultDepthMm,
      constraints: {
        minWidthMm: 350,
        maxWidthMm: 1400,
        minHeightMm: 300,
        maxHeightMm: 2200,
        minDepthMm: 250,
        maxDepthMm: 650,
        loadTargetKg: 80,
        cableAccess: false,
      },
      exterior: {
        frontType: 'porte_droite',
        doorStyle: 'lisse',
        handleStyle: 'push_open',
      },
      interior: {
        shelvesCount: 1,
        verticalDividers: 0,
        innerDrawerTray: false,
        ledStrip: false,
        softClose: true,
      },
    };
    onChangeConfig((prev) => ({
      ...prev,
      totalWidthMm: prev.totalWidthMm + 600,
      modules: [...prev.modules, newMod],
    }));
    onSelectModule(newId);
  };

  const removeModule = (modId: string) => {
    if (config.modules.length <= 1) return;
    onChangeConfig((prev) => {
      const remaining = prev.modules.filter((m) => m.id !== modId);
      const nextSum = remaining.reduce((acc, m) => acc + m.widthMm, 0);
      return {
        ...prev,
        totalWidthMm: nextSum,
        modules: remaining,
      };
    });
    if (selectedModuleId === modId) {
      const next = config.modules.find((m) => m.id !== modId);
      if (next) onSelectModule(next.id);
    }
  };

  return (
    <div className="space-y-6">
      {/* Global Millimeter Geometry */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-900">Enveloppe globale au millimètre</h3>
          <div className="flex items-center gap-1.5">
            {[2400, 2600, 2800, 3000].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onDistributeTotal(preset)}
                className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                  config.totalWidthMm === preset
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                }`}
              >
                {preset} mm
              </button>
            ))}
          </div>
        </div>

        <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="global-width-slider" className="text-xs font-medium text-zinc-700">
              Longueur totale cible (mm)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="global-width-input"
                type="number"
                min={600}
                max={4500}
                step={1}
                aria-label="Longueur totale en millimètres"
                value={config.totalWidthMm}
                onChange={(e) => onDistributeTotal(clampMm(Number(e.target.value), 600, 4500))}
                className="w-24 px-2.5 py-1.5 text-xs font-mono font-semibold text-right bg-white border border-zinc-300 rounded-lg"
              />
              <span className="text-xs font-mono text-zinc-500">mm</span>
            </div>
          </div>
          <input
            id="global-width-slider"
            type="range"
            min={600}
            max={4000}
            step={1}
            value={Math.min(4000, config.totalWidthMm)}
            aria-label="Curseur longueur totale en mm"
            onChange={(e) => onDistributeTotal(Number(e.target.value))}
            className="w-full studio-slider cursor-pointer"
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label htmlFor="global-height-mm" className="block text-[11px] font-medium text-zinc-600 mb-1">
              Hauteur caisson (mm)
            </label>
            <input
              id="global-height-mm"
              type="number"
              min={300}
              max={2400}
              step={1}
              value={config.defaultHeightMm}
              onChange={(e) => {
                const h = clampMm(Number(e.target.value), 300, 2400);
                onChangeConfig((prev) => ({
                  ...prev,
                  defaultHeightMm: h,
                  modules: prev.syncDimensions ? prev.modules.map((m) => ({ ...m, heightMm: h })) : prev.modules,
                }));
              }}
              className="w-full px-2.5 py-2 text-xs font-mono font-semibold bg-white border border-zinc-300 rounded-lg"
            />
          </div>

          <div>
            <label htmlFor="global-depth-mm" className="block text-[11px] font-medium text-zinc-600 mb-1">
              Profondeur (mm)
            </label>
            <input
              id="global-depth-mm"
              type="number"
              min={200}
              max={700}
              step={1}
              value={config.defaultDepthMm}
              onChange={(e) => {
                const d = clampMm(Number(e.target.value), 200, 700);
                onChangeConfig((prev) => ({
                  ...prev,
                  defaultDepthMm: d,
                  modules: prev.syncDimensions ? prev.modules.map((m) => ({ ...m, depthMm: d })) : prev.modules,
                }));
              }}
              className="w-full px-2.5 py-2 text-xs font-mono font-semibold bg-white border border-zinc-300 rounded-lg"
            />
          </div>

          <div>
            <label htmlFor="gap-mm-input" className="block text-[11px] font-medium text-zinc-600 mb-1">
              Jeu façades (mm)
            </label>
            <input
              id="gap-mm-input"
              type="number"
              min={1}
              max={6}
              step={1}
              value={config.gapMm}
              onChange={(e) =>
                onChangeConfig((prev) => ({ ...prev, gapMm: clampMm(Number(e.target.value), 1, 6) }))
              }
              className="w-full px-2.5 py-2 text-xs font-mono font-semibold bg-white border border-zinc-300 rounded-lg"
            />
          </div>

          <div className="flex items-end">
            <label className="flex items-center gap-2 w-full px-2.5 py-2 rounded-lg border border-zinc-200 bg-zinc-50 text-xs font-medium text-zinc-700 cursor-pointer">
              <input
                type="checkbox"
                checked={config.syncDimensions}
                onChange={(e) =>
                  onChangeConfig((prev) => ({ ...prev, syncDimensions: e.target.checked }))
                }
                className="rounded border-zinc-400"
              />
              <span className="truncate">Sync H &amp; P</span>
            </label>
          </div>
        </div>

        {/* Base, Back Panel & Edge Banding */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div>
            <label htmlFor="base-style-select" className="block text-[11px] font-medium text-zinc-600 mb-1">
              Piétement / Socle
            </label>
            <select
              id="base-style-select"
              value={config.baseStyle}
              onChange={(e) => {
                const style = e.target.value as BaseStyle;
                const defaultH =
                  style === 'patins' ? 4 : style === 'plinthe' ? 80 : style === 'suspendu' ? 220 : 150;
                onChangeConfig((prev) => ({ ...prev, baseStyle: style, baseHeightMm: defaultH }));
              }}
              className="w-full px-2.5 py-2 text-xs font-medium bg-white border border-zinc-300 rounded-lg"
            >
              <option value="patins">Patins feutre (4 mm)</option>
              <option value="plinthe">Plinthe retrait (80 mm)</option>
              <option value="pieds_bois">Pieds compas bois (150 mm)</option>
              <option value="pieds_epingle">Pieds épingle acier noir</option>
              <option value="suspendu">Fixation murale suspendue</option>
            </select>
          </div>

          <div>
            <label htmlFor="back-panel-select" className="block text-[11px] font-medium text-zinc-600 mb-1">
              Fond arrière
            </label>
            <select
              id="back-panel-select"
              value={config.backPanelType}
              onChange={(e) =>
                onChangeConfig((prev) => ({ ...prev, backPanelType: e.target.value as BackPanelType }))
              }
              className="w-full px-2.5 py-2 text-xs font-medium bg-white border border-zinc-300 rounded-lg"
            >
              <option value="hdf_3mm">HDF rainuré 3 mm</option>
              <option value="structural_15mm">Fond plein structurel</option>
              <option value="none">Sans fond arrière</option>
            </select>
          </div>

          <div>
            <label htmlFor="edge-banding-select" className="block text-[11px] font-medium text-zinc-600 mb-1">
              Chants / Arêtes
            </label>
            <select
              id="edge-banding-select"
              value={config.edgeBanding}
              onChange={(e) =>
                onChangeConfig((prev) => ({ ...prev, edgeBanding: e.target.value as EdgeBandingType }))
              }
              className="w-full px-2.5 py-2 text-xs font-medium bg-white border border-zinc-300 rounded-lg"
            >
              <option value="brut">Bois brut (poncé)</option>
              <option value="abs_match">Chant ABS 1 mm</option>
              <option value="placage_bois">Placage bois réel</option>
            </select>
          </div>
        </div>
      </div>

      {/* Module Selector Bar */}
      <div className="border-t border-zinc-200 pt-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-900">
            Compartiments ({config.modules.length}/6) · Réglages &amp; Contraintes
          </h3>
          <button
            type="button"
            onClick={addModule}
            disabled={config.modules.length >= 6}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Ajouter un module</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 p-1 bg-zinc-100 rounded-lg">
          {config.modules.map((mod, idx) => {
            const d = getEffectiveModuleDims(mod, config);
            const active = mod.id === selectedModule?.id;
            return (
              <button
                key={mod.id}
                type="button"
                onClick={() => onSelectModule(mod.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active ? 'bg-white text-zinc-950 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {idx + 1}. {mod.name} <span className="font-mono text-[11px] text-zinc-500">({d.widthMm})</span>
              </button>
            );
          })}
        </div>

        {selectedModule && selectedDims && (
          <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex-1">
                <label htmlFor="mod-name-input" className="block text-[11px] font-medium text-zinc-500 mb-1">
                  Nom du compartiment
                </label>
                <input
                  id="mod-name-input"
                  type="text"
                  value={selectedModule.name}
                  onChange={(e) =>
                    updateModule(selectedModule.id, (m) => ({ ...m, name: e.target.value }))
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-semibold bg-white border border-zinc-300 rounded-lg"
                />
              </div>
              {config.modules.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeModule(selectedModule.id)}
                  aria-label={`Supprimer ${selectedModule.name}`}
                  className="mt-5 inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Supprimer</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor="mod-width-mm" className="block text-[11px] font-medium text-zinc-600 mb-1">
                  Largeur (mm)
                </label>
                <input
                  id="mod-width-mm"
                  type="number"
                  min={250}
                  max={2000}
                  step={1}
                  value={selectedModule.widthMm}
                  onChange={(e) => {
                    const w = Math.max(250, Math.round(Number(e.target.value) || 400));
                    updateModule(selectedModule.id, (m) => ({ ...m, widthMm: w }));
                  }}
                  className="w-full px-2.5 py-2 text-xs font-mono font-semibold bg-white border border-zinc-300 rounded-lg"
                />
              </div>

              <div>
                <label htmlFor="mod-height-mm" className="block text-[11px] font-medium text-zinc-600 mb-1">
                  Hauteur (mm)
                </label>
                <input
                  id="mod-height-mm"
                  type="number"
                  min={250}
                  max={2400}
                  step={1}
                  disabled={config.syncDimensions}
                  value={selectedDims.heightMm}
                  onChange={(e) => {
                    const h = Math.max(250, Math.round(Number(e.target.value) || 600));
                    updateModule(selectedModule.id, (m) => ({ ...m, heightMm: h }));
                  }}
                  className="w-full px-2.5 py-2 text-xs font-mono font-semibold bg-white border border-zinc-300 rounded-lg disabled:bg-zinc-100 disabled:text-zinc-500"
                />
              </div>

              <div>
                <label htmlFor="mod-depth-mm" className="block text-[11px] font-medium text-zinc-600 mb-1">
                  Profondeur (mm)
                </label>
                <input
                  id="mod-depth-mm"
                  type="number"
                  min={200}
                  max={700}
                  step={1}
                  disabled={config.syncDimensions}
                  value={selectedDims.depthMm}
                  onChange={(e) => {
                    const d = Math.max(200, Math.round(Number(e.target.value) || 440));
                    updateModule(selectedModule.id, (m) => ({ ...m, depthMm: d }));
                  }}
                  className="w-full px-2.5 py-2 text-xs font-mono font-semibold bg-white border border-zinc-300 rounded-lg disabled:bg-zinc-100 disabled:text-zinc-500"
                />
              </div>
            </div>

            {/* Per-Module Constraints */}
            <div className="pt-2 border-t border-zinc-200 space-y-3">
              <div className="text-xs font-semibold text-zinc-800">
                Contraintes mécaniques &amp; limites du module
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label htmlFor="c-min-w" className="block text-[10px] text-zinc-500 mb-0.5">
                    Larg. min (mm)
                  </label>
                  <input
                    id="c-min-w"
                    type="number"
                    step={10}
                    value={selectedModule.constraints.minWidthMm}
                    onChange={(e) =>
                      updateModule(selectedModule.id, (m) => ({
                        ...m,
                        constraints: { ...m.constraints, minWidthMm: Number(e.target.value) || 300 },
                      }))
                    }
                    className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-zinc-300 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="c-max-w" className="block text-[10px] text-zinc-500 mb-0.5">
                    Larg. max (mm)
                  </label>
                  <input
                    id="c-max-w"
                    type="number"
                    step={10}
                    value={selectedModule.constraints.maxWidthMm}
                    onChange={(e) =>
                      updateModule(selectedModule.id, (m) => ({
                        ...m,
                        constraints: { ...m.constraints, maxWidthMm: Number(e.target.value) || 1800 },
                      }))
                    }
                    className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-zinc-300 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="c-max-d" className="block text-[10px] text-zinc-500 mb-0.5">
                    Prof. max (mm)
                  </label>
                  <input
                    id="c-max-d"
                    type="number"
                    step={5}
                    value={selectedModule.constraints.maxDepthMm}
                    onChange={(e) =>
                      updateModule(selectedModule.id, (m) => ({
                        ...m,
                        constraints: { ...m.constraints, maxDepthMm: Number(e.target.value) || 450 },
                      }))
                    }
                    className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-zinc-300 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="c-load-kg" className="block text-[10px] text-zinc-500 mb-0.5">
                    Charge cible
                  </label>
                  <select
                    id="c-load-kg"
                    value={selectedModule.constraints.loadTargetKg}
                    onChange={(e) =>
                      updateModule(selectedModule.id, (m) => ({
                        ...m,
                        constraints: {
                          ...m.constraints,
                          loadTargetKg: Number(e.target.value) as 30 | 80 | 150,
                        },
                      }))
                    }
                    className="w-full px-2 py-1.5 text-xs font-medium bg-white border border-zinc-300 rounded-md"
                  >
                    <option value={30}>30 kg (Déco)</option>
                    <option value={80}>80 kg (Assise)</option>
                    <option value={150}>150 kg (Lourd)</option>
                  </select>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedModule.constraints.cableAccess}
                  onChange={(e) =>
                    updateModule(selectedModule.id, (m) => ({
                      ...m,
                      constraints: { ...m.constraints, cableAccess: e.target.checked },
                    }))
                  }
                  className="rounded border-zinc-400"
                />
                <span>Prévoir passe-câble arrière Ø60 mm (Hi-Fi / TV / Bureau)</span>
              </label>
            </div>

            {selectedStruct && (
              <div
                className={`rounded-lg px-3 py-2 text-xs border ${
                  selectedStruct.status === 'ok'
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                    : selectedStruct.status === 'warning'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                <div className="font-semibold">
                  Calcul mécanique (portée {selectedStruct.spanMm} mm · {selectedStruct.loadKg} kg)
                </div>
                <div className="mt-0.5">{selectedStruct.message}</div>
              </div>
            )}
          </div>
        )}

        {violations.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-1 text-xs text-amber-900">
            <div className="font-semibold">Contrôles de cohérence :</div>
            {violations.map((v, i) => (
              <div key={i}>• {v.message}</div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
