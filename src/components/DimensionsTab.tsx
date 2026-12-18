import { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import {
  applyMansardToConfig,
  clampMm,
  getEffectiveModuleDims,
  getModuleSlopeHeights,
} from '../core/engine';
import type {
  BackPanelType,
  BaseStyle,
  ConstraintViolation,
  EdgeBandingType,
  FurnitureConfig,
  LayoutShape,
  ModuleConfig,
  ModuleLevel,
  ModuleWing,
  StructuralCheck,
} from '../core/types';
import { AssemblyMethodSection } from './AssemblyMethodSection';
import { NichePlannerPanel } from './NichePlannerPanel';

interface DimensionsTabProps {
  config: FurnitureConfig;
  selectedModuleId: string;
  onSelectModule: (id: string) => void;
  onChangeConfig: (updater: (prev: FurnitureConfig) => FurnitureConfig) => void;
  onDistributeTotal: (targetTotalMm: number) => void;
  structuralChecks: StructuralCheck[];
  violations: ConstraintViolation[];
}

const SHAPE_OPTIONS: Array<{ id: LayoutShape; label: string }> = [
  { id: 'linear', label: 'Linéaire' },
  { id: 'l_shape', label: 'En L (90° D)' },
  { id: 'u_shape', label: 'En U (2 retours)' },
];

export function DimensionsTab({
  config,
  selectedModuleId,
  onSelectModule,
  onChangeConfig,
  onDistributeTotal,
  structuralChecks,
  violations,
}: DimensionsTabProps) {
  const [openEnvelope, setOpenEnvelope] = useState(true);
  const [openModule, setOpenModule] = useState(true);
  const [openConstraints, setOpenConstraints] = useState(true);

  const selectedModule = config.modules.find((m) => m.id === selectedModuleId) ?? config.modules[0];
  const selectedDims = selectedModule ? getEffectiveModuleDims(selectedModule, config) : null;
  const selectedStruct = structuralChecks.find((c) => c.moduleId === selectedModule?.id);
  const shape = config.layoutShape ?? 'linear';

  const updateModule = (modId: string, updater: (m: ModuleConfig) => ModuleConfig) => {
    onChangeConfig((prev) => ({
      ...prev,
      modules: prev.modules.map((m) => (m.id === modId ? updater(m) : m)),
    }));
  };

  const handleChangeShape = (nextShape: LayoutShape) => {
    onChangeConfig((prev) => {
      const nextModules = prev.modules.map((m, idx) => {
        if (nextShape === 'linear') {
          return { ...m, wing: 'main' as ModuleWing };
        }
        if (nextShape === 'l_shape') {
          if (idx === prev.modules.length - 1 && prev.modules.length >= 2 && (!m.wing || m.wing === 'main')) {
            return { ...m, wing: 'right' as ModuleWing };
          }
          if (m.wing === 'left') return { ...m, wing: 'main' as ModuleWing };
          return { ...m, wing: m.wing ?? 'main' };
        }
        // u_shape
        if (prev.modules.length >= 3) {
          if (idx === 0 && (!m.wing || m.wing === 'main')) return { ...m, wing: 'left' as ModuleWing };
          if (idx === prev.modules.length - 1 && (!m.wing || m.wing === 'main')) return { ...m, wing: 'right' as ModuleWing };
        } else if (prev.modules.length === 2 && idx === 1) {
          return { ...m, wing: 'right' as ModuleWing };
        }
        return { ...m, wing: m.wing ?? 'main' };
      });
      return {
        ...prev,
        layoutShape: nextShape,
        cornerFillerMm: prev.cornerFillerMm ?? 50,
        modules: nextModules,
      };
    });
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
      wing: 'main',
      level: 'base',
      elevationMm: 1450,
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
    <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
      {/* Accordion 1: Enveloppe & Forme L/U */}
      <div className="pb-4 space-y-3">
        <button
          type="button"
          onClick={() => setOpenEnvelope((o) => !o)}
          className="w-full flex items-center justify-between text-left py-1 cursor-pointer"
        >
          <span className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100">
            Enveloppe &amp; Forme L / U
          </span>
          {openEnvelope ? (
            <ChevronDown className="w-4 h-4 text-zinc-500" />
          ) : (
            <ChevronRight className="w-4 h-4 text-zinc-500" />
          )}
        </button>

        {openEnvelope && (
          <div className="space-y-4">
            {/* Shape Selector (Linear / L / U) */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Implantation</span>
              <div className="inline-flex items-center gap-1 p-0.5 bg-zinc-100 dark:bg-zinc-800 rounded-lg">
                {SHAPE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`shape-btn-${opt.id}`}
                    onClick={() => handleChangeShape(opt.id)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                      shape === opt.id
                        ? 'bg-white dark:bg-zinc-900 text-zinc-950 dark:text-amber-400 shadow-2xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {shape !== 'linear' && (
              <div className="flex items-center justify-between gap-3 py-2 border-y border-zinc-100 dark:border-zinc-800 text-xs">
                <label htmlFor="corner-filler-input" className="text-zinc-600 dark:text-zinc-400">
                  Fileur d’angle 90° (jeu poignées)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="corner-filler-input"
                    type="number"
                    min={20}
                    max={150}
                    step={5}
                    value={config.cornerFillerMm ?? 50}
                    onChange={(e) =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        cornerFillerMm: clampMm(Number(e.target.value), 20, 150),
                      }))
                    }
                    className="w-16 px-2 py-1 font-mono font-semibold text-right bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-md text-zinc-900 dark:text-zinc-100"
                  />
                  <span className="font-mono text-zinc-500">mm</span>
                </div>
              </div>
            )}

            {/* Length Presets & Slider */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="global-width-slider" className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Longueur cumulée (mm)
                </label>
                <div className="flex items-center gap-1.5">
                  {[2400, 2600, 2800, 3000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => onDistributeTotal(preset)}
                      className={`px-2 py-0.5 text-[11px] font-mono rounded border transition-colors cursor-pointer ${
                        config.totalWidthMm === preset
                          ? 'bg-zinc-900 dark:bg-amber-600 text-white border-zinc-900 dark:border-amber-600'
                          : 'bg-transparent text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700 hover:border-zinc-400'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                  <input
                    id="global-width-input"
                    type="number"
                    min={600}
                    max={4500}
                    step={1}
                    aria-label="Longueur totale en millimètres"
                    value={config.totalWidthMm}
                    onChange={(e) => onDistributeTotal(clampMm(Number(e.target.value), 600, 4500))}
                    className="w-20 px-2 py-1 text-xs font-mono font-semibold text-right bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-md text-zinc-900 dark:text-zinc-100"
                  />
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

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label htmlFor="global-height-mm" className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                  Hauteur (mm)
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
                  className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div>
                <label htmlFor="global-depth-mm" className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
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
                  className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div>
                <label htmlFor="gap-mm-input" className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                  Jeu façades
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
                  className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div className="flex items-end">
                <label className="flex items-center gap-2 w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-300 cursor-pointer">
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
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="base-style-select" className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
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
                  className="w-full px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                >
                  <option value="patins">Patins feutre (4 mm)</option>
                  <option value="plinthe">Plinthe retrait (80 mm)</option>
                  <option value="pieds_bois">Pieds compas bois (150 mm)</option>
                  <option value="pieds_epingle">Pieds épingle acier noir</option>
                  <option value="suspendu">Fixation murale suspendue</option>
                </select>
              </div>

              <div>
                <label htmlFor="back-panel-select" className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                  Fond arrière
                </label>
                <select
                  id="back-panel-select"
                  value={config.backPanelType}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({ ...prev, backPanelType: e.target.value as BackPanelType }))
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                >
                  <option value="hdf_3mm">HDF rainuré 3 mm</option>
                  <option value="structural_15mm">Fond plein structurel</option>
                  <option value="none">Sans fond arrière</option>
                </select>
              </div>

              <div>
                <label htmlFor="edge-banding-select" className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                  Chants / Arêtes
                </label>
                <select
                  id="edge-banding-select"
                  value={config.edgeBanding}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({ ...prev, edgeBanding: e.target.value as EdgeBandingType }))
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                >
                  <option value="brut">Bois brut (poncé)</option>
                  <option value="abs_match">Chant ABS 1 mm</option>
                  <option value="placage_bois">Placage bois réel</option>
                </select>
              </div>
            </div>

            {/* Mansard / Under-Stairs Slope Envelope */}
            <div className="border-t border-zinc-100 dark:border-zinc-800 pt-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="toggle-mansard"
                    checked={Boolean(config.mansardEnabled)}
                    onChange={(e) => {
                      const on = e.target.checked;
                      const leftH = config.mansardLeftHeightMm ?? config.defaultHeightMm;
                      const rightH = config.mansardRightHeightMm ?? Math.max(450, Math.round(config.defaultHeightMm * 0.65));
                      onChangeConfig((prev) => applyMansardToConfig(prev, on, leftH, rightH));
                    }}
                    className="rounded border-zinc-400"
                  />
                  <span>Sous-pente / Sous-escalier (coupe biaise auto)</span>
                </label>
              </div>

              {config.mansardEnabled && (
                <div className="grid grid-cols-2 gap-2.5 pl-1">
                  <div>
                    <label htmlFor="mansard-left-mm" className="block text-[10px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Hauteur gauche (mm)
                    </label>
                    <input
                      id="mansard-left-mm"
                      data-testid="input-mansard-left"
                      type="number"
                      min={300}
                      max={2400}
                      step={10}
                      value={config.mansardLeftHeightMm ?? config.defaultHeightMm}
                      onChange={(e) => {
                        const lh = clampMm(Number(e.target.value), 300, 2400);
                        const rh = config.mansardRightHeightMm ?? config.defaultHeightMm;
                        onChangeConfig((prev) => applyMansardToConfig(prev, true, lh, rh));
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="mansard-right-mm" className="block text-[10px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Hauteur droite (mm)
                    </label>
                    <input
                      id="mansard-right-mm"
                      data-testid="input-mansard-right"
                      type="number"
                      min={300}
                      max={2400}
                      step={10}
                      value={config.mansardRightHeightMm ?? Math.max(450, Math.round(config.defaultHeightMm * 0.65))}
                      onChange={(e) => {
                        const rh = clampMm(Number(e.target.value), 300, 2400);
                        const lh = config.mansardLeftHeightMm ?? config.defaultHeightMm;
                        onChangeConfig((prev) => applyMansardToConfig(prev, true, lh, rh));
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                </div>
              )}
            </div>

            <NichePlannerPanel config={config} onChangeConfig={onChangeConfig} onSelectModule={onSelectModule} />
          </div>
        )}
      </div>

      {/* Accordion 2: Active Compartment */}
      <div className="py-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setOpenModule((o) => !o)}
            className="flex items-center gap-1.5 text-left py-1 cursor-pointer"
          >
            {openModule ? (
              <ChevronDown className="w-4 h-4 text-zinc-500" />
            ) : (
              <ChevronRight className="w-4 h-4 text-zinc-500" />
            )}
            <span className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100">
              Compartiment actif ({config.modules.length}/6)
            </span>
          </button>
          <button
            type="button"
            onClick={addModule}
            disabled={config.modules.length >= 6}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-zinc-900 dark:bg-amber-600 text-white hover:opacity-90 disabled:opacity-40 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Ajouter</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1 p-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg">
          {config.modules.map((mod, idx) => {
            const d = getEffectiveModuleDims(mod, config);
            const active = mod.id === selectedModule?.id;
            const wingBadge =
              shape !== 'linear' && mod.wing && mod.wing !== 'main'
                ? mod.wing === 'right'
                  ? ' 90°D'
                  : ' 90°G'
                : '';
            const levelBadge =
              mod.level === 'upper_wall' ? ' · Haut' : mod.level === 'column' ? ' · Col.' : '';
            return (
              <button
                key={mod.id}
                type="button"
                onClick={() => onSelectModule(mod.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-zinc-900 text-zinc-950 dark:text-amber-400 shadow-2xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                {idx + 1}. {mod.name}{' '}
                <span className="font-mono text-[10px] opacity-70">
                  ({d.widthMm}{wingBadge}{levelBadge})
                </span>
              </button>
            );
          })}
        </div>

        {openModule && selectedModule && selectedDims && (
          <div className="space-y-3 pt-1">
            <div className="flex items-end justify-between gap-2">
              <div className="flex-1">
                <label htmlFor="mod-name-input" className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                  Nom du compartiment
                </label>
                <input
                  id="mod-name-input"
                  type="text"
                  value={selectedModule.name}
                  onChange={(e) =>
                    updateModule(selectedModule.id, (m) => ({ ...m, name: e.target.value }))
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-semibold bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                />
              </div>

              {shape !== 'linear' && (
                <div>
                  <label htmlFor="mod-wing-select" className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                    Aile / Angle
                  </label>
                  <select
                    id="mod-wing-select"
                    value={selectedModule.wing ?? 'main'}
                    onChange={(e) =>
                      updateModule(selectedModule.id, (m) => ({ ...m, wing: e.target.value as ModuleWing }))
                    }
                    className="px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                  >
                    <option value="main">Linéaire principal</option>
                    <option value="right">Retour Droit 90°</option>
                    {shape === 'u_shape' && <option value="left">Retour Gauche 90°</option>}
                  </select>
                </div>
              )}

              {config.modules.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeModule(selectedModule.id)}
                  aria-label={`Supprimer ${selectedModule.name}`}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900/60 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="mod-width-mm" className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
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
                  className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div>
                <label htmlFor="mod-height-mm" className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                  Hauteur (mm)
                </label>
                <input
                  id="mod-height-mm"
                  type="number"
                  min={250}
                  max={2400}
                  step={1}
                  disabled={config.syncDimensions && selectedModule.level !== 'column' && selectedModule.level !== 'upper_wall'}
                  value={selectedDims.heightMm}
                  onChange={(e) => {
                    const h = Math.max(250, Math.round(Number(e.target.value) || 600));
                    updateModule(selectedModule.id, (m) => ({ ...m, heightMm: h }));
                  }}
                  className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-lg disabled:opacity-50 text-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div>
                <label htmlFor="mod-depth-mm" className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                  Profondeur (mm)
                </label>
                <input
                  id="mod-depth-mm"
                  type="number"
                  min={200}
                  max={700}
                  step={1}
                  disabled={config.syncDimensions && selectedModule.level !== 'column' && selectedModule.level !== 'upper_wall'}
                  value={selectedDims.depthMm}
                  onChange={(e) => {
                    const d = Math.max(200, Math.round(Number(e.target.value) || 440));
                    updateModule(selectedModule.id, (m) => ({ ...m, depthMm: d }));
                  }}
                  className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-lg disabled:opacity-50 text-zinc-900 dark:text-zinc-100"
                />
              </div>
            </div>

            {/* Multi-level Composition & Per-module Mansard */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <div>
                <label htmlFor="mod-level-select" className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                  Implantation verticale (multi-niveaux)
                </label>
                <select
                  id="mod-level-select"
                  data-testid="select-module-level"
                  value={selectedModule.level ?? 'base'}
                  onChange={(e) => {
                    const lvl = e.target.value as ModuleLevel;
                    updateModule(selectedModule.id, (m) => ({
                      ...m,
                      level: lvl,
                      heightMm:
                        lvl === 'column'
                          ? Math.max(m.heightMm, 2000)
                          : lvl === 'upper_wall'
                            ? Math.min(m.heightMm, 450)
                            : m.heightMm,
                      depthMm: lvl === 'upper_wall' ? Math.min(m.depthMm, 340) : m.depthMm,
                      elevationMm: lvl === 'upper_wall' ? m.elevationMm ?? 1450 : m.elevationMm,
                    }));
                  }}
                  className="w-full px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                >
                  <option value="base">Caisson bas (au sol)</option>
                  <option value="column">Colonne toute hauteur</option>
                  <option value="upper_wall">Meuble haut / Pont TV suspendu</option>
                </select>
              </div>

              {selectedModule.level === 'upper_wall' ? (
                <div>
                  <label htmlFor="mod-elevation-mm" className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                    Hauteur de pose sous caisson (mm)
                  </label>
                  <input
                    id="mod-elevation-mm"
                    data-testid="input-module-elevation"
                    type="number"
                    min={800}
                    max={2200}
                    step={20}
                    value={selectedModule.elevationMm ?? 1450}
                    onChange={(e) =>
                      updateModule(selectedModule.id, (m) => ({
                        ...m,
                        elevationMm: clampMm(Number(e.target.value), 800, 2200),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                  />
                </div>
              ) : (
                <div className="flex items-end">
                  <label className="flex items-center gap-2 w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedModule.slopeEnabled)}
                      onChange={(e) =>
                        updateModule(selectedModule.id, (m) => ({
                          ...m,
                          slopeEnabled: e.target.checked,
                          slopeLeftHeightMm: m.slopeLeftHeightMm ?? selectedDims.heightMm,
                          slopeRightHeightMm:
                            m.slopeRightHeightMm ?? Math.max(350, Math.round(selectedDims.heightMm * 0.7)),
                        }))
                      }
                      className="rounded border-zinc-400"
                    />
                    <span className="truncate">Pente sur ce module</span>
                  </label>
                </div>
              )}
            </div>

            {selectedModule.slopeEnabled && selectedModule.level !== 'upper_wall' && (() => {
              const sl = getModuleSlopeHeights(selectedModule, config, selectedDims.heightMm);
              return (
                <div className="grid grid-cols-2 gap-2.5 bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-700 rounded-lg p-2.5 text-xs">
                  <div>
                    <label className="block text-[10px] text-zinc-500 mb-0.5">Côté gauche (mm)</label>
                    <input
                      type="number"
                      min={250}
                      max={2400}
                      step={5}
                      value={sl.leftHeightMm}
                      onChange={(e) =>
                        updateModule(selectedModule.id, (m) => ({
                          ...m,
                          slopeLeftHeightMm: clampMm(Number(e.target.value), 250, 2400),
                        }))
                      }
                      className="w-full px-2 py-1 font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-zinc-500 mb-0.5">
                      Côté droit (mm){sl.isSloped ? ` · Biais ${sl.bevelAngleDeg}°` : ''}
                    </label>
                    <input
                      type="number"
                      min={250}
                      max={2400}
                      step={5}
                      value={sl.rightHeightMm}
                      onChange={(e) =>
                        updateModule(selectedModule.id, (m) => ({
                          ...m,
                          slopeRightHeightMm: clampMm(Number(e.target.value), 250, 2400),
                        }))
                      }
                      className="w-full px-2 py-1 font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded"
                    />
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </div>

      {/* Accordion 3: Constraints & Mechanical Checks */}
      {selectedModule && (
        <div className="pt-4 space-y-3">
          <button
            type="button"
            onClick={() => setOpenConstraints((o) => !o)}
            className="w-full flex items-center justify-between text-left py-1 cursor-pointer"
          >
            <span className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100">
              Contraintes &amp; Calcul mécanique
            </span>
            {openConstraints ? (
              <ChevronDown className="w-4 h-4 text-zinc-500" />
            ) : (
              <ChevronRight className="w-4 h-4 text-zinc-500" />
            )}
          </button>

          {openConstraints && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <label htmlFor="c-min-w" className="block text-[10px] text-zinc-500 dark:text-zinc-400 mb-0.5">
                    Larg. min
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
                    className="w-full px-2 py-1 text-xs font-mono bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-md text-zinc-900 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label htmlFor="c-max-w" className="block text-[10px] text-zinc-500 dark:text-zinc-400 mb-0.5">
                    Larg. max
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
                    className="w-full px-2 py-1 text-xs font-mono bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-md text-zinc-900 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label htmlFor="c-max-d" className="block text-[10px] text-zinc-500 dark:text-zinc-400 mb-0.5">
                    Prof. max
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
                    className="w-full px-2 py-1 text-xs font-mono bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-md text-zinc-900 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label htmlFor="c-load-kg" className="block text-[10px] text-zinc-500 dark:text-zinc-400 mb-0.5">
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
                    className="w-full px-2 py-1 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-md text-zinc-900 dark:text-zinc-100"
                  >
                    <option value={30}>30 kg (Déco)</option>
                    <option value={80}>80 kg (Assise)</option>
                    <option value={150}>150 kg (Lourd)</option>
                  </select>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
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
                <span>Passe-câble arrière Ø60 mm (Hi-Fi / TV / Bureau)</span>
              </label>

              <AssemblyMethodSection config={config} onChangeConfig={onChangeConfig} />

              {selectedStruct && (
                <div
                  className={`rounded-lg px-3 py-2 text-xs border ${
                    selectedStruct.status === 'ok'
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200'
                      : selectedStruct.status === 'warning'
                        ? 'bg-amber-50 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
                        : 'bg-red-50 dark:bg-red-950/25 border-red-200 dark:border-red-900 text-red-900 dark:text-red-200'
                  }`}
                >
                  <div className="font-semibold">
                    Portée {selectedStruct.spanMm} mm · {selectedStruct.loadKg} kg
                  </div>
                  <div className="mt-0.5">{selectedStruct.message}</div>
                </div>
              )}

              {violations.length > 0 && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/25 p-2.5 space-y-1 text-xs text-amber-900 dark:text-amber-200">
                  <div className="font-semibold">Contrôles de cohérence :</div>
                  {violations.map((v, i) => (
                    <div key={i}>• {v.message}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
