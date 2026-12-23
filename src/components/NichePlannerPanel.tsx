import { useState } from 'react';
import { LayoutGrid } from 'lucide-react';
import { NICHE_LIMITS, NICHE_USAGES, planNicheLayout, type NicheInput, type NichePlan, type NicheUsage } from '../core/nicheLayout';
import type { FurnitureConfig } from '../core/types';

interface NichePlannerPanelProps {
  config: FurnitureConfig;
  onChangeConfig: (updater: (prev: FurnitureConfig) => FurnitureConfig) => void;
  onSelectModule: (id: string) => void;
}

const FIELDS: Array<{ key: 'widthMm' | 'heightMm' | 'depthMm'; label: string; min: number; max: number }> = [
  { key: 'widthMm', label: 'Largeur (mm)', min: NICHE_LIMITS.minWidthMm, max: NICHE_LIMITS.maxWidthMm },
  { key: 'heightMm', label: 'Hauteur (mm)', min: NICHE_LIMITS.minHeightMm, max: NICHE_LIMITS.maxHeightMm },
  { key: 'depthMm', label: 'Profondeur (mm)', min: NICHE_LIMITS.minDepthMm, max: NICHE_LIMITS.maxDepthMm },
];

/** « Remplir une niche » : cotes de la niche + usage → proposition de modules, appliquée de façon annulable. */
export function NichePlannerPanel({ config, onChangeConfig, onSelectModule }: NichePlannerPanelProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState<NicheInput>(() => ({
    widthMm: 2400,
    heightMm: 2500,
    depthMm: 400,
    usage: 'bibliotheque',
  }));
  const [plan, setPlan] = useState<NichePlan | null>(null);
  // Meuble obtenu : « Appliquer » se réactive dès qu'il est annulé ou modifié.
  const [appliedConfig, setAppliedConfig] = useState<FurnitureConfig | null>(null);
  const applied = appliedConfig !== null && config === appliedConfig;

  const update = (patch: Partial<NicheInput>) => {
    setInput((prev) => ({ ...prev, ...patch }));
    setPlan(null);
    setAppliedConfig(null);
  };

  const propose = () => {
    setPlan(planNicheLayout(input, config));
    setAppliedConfig(null);
  };

  const apply = () => {
    if (!plan) return;
    // Recalcul sur la configuration la plus récente (matériaux changés entre-temps), via l'historique.
    const next = planNicheLayout(input, config).config;
    onChangeConfig(() => next);
    onSelectModule(next.modules[0].id);
    setAppliedConfig(next);
  };

  const floorMods = plan ? plan.config.modules.filter((m) => m.level !== 'upper_wall') : [];
  const upperMods = plan ? plan.config.modules.filter((m) => m.level === 'upper_wall') : [];
  const total = plan ? plan.config.totalWidthMm : 1;

  return (
    <div className="border-t border-zinc-100 dark:border-zinc-800 pt-3 space-y-2.5" data-testid="niche-planner">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="inline-flex items-center gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200 cursor-pointer"
      >
        <LayoutGrid className="w-3.5 h-3.5" />
        <span>Remplir une niche (proposition automatique)</span>
      </button>

      {open && (
        <div className="space-y-2.5 pl-1">
          <div className="grid grid-cols-3 gap-2">
            {FIELDS.map((f) => (
              <div key={f.key}>
                <label htmlFor={`niche-${f.key}`} className="block text-[10px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                  {f.label}
                </label>
                <input
                  id={`niche-${f.key}`}
                  type="number"
                  min={f.min}
                  max={f.max}
                  step={1}
                  value={input[f.key]}
                  onChange={(e) => update({ [f.key]: Math.round(Number(e.target.value) || 0) })}
                  className="w-full px-2 py-1.5 text-xs font-mono font-semibold bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[140px]">
              <label htmlFor="niche-usage" className="block text-[10px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                Usage
              </label>
              <select
                id="niche-usage"
                value={input.usage}
                onChange={(e) => update({ usage: e.target.value as NicheUsage })}
                className="w-full px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
              >
                {NICHE_USAGES.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={propose}
              data-testid="btn-niche-propose"
              className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
            >
              Proposer
            </button>
            <button
              type="button"
              onClick={apply}
              disabled={!plan || applied}
              data-testid="btn-niche-apply"
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-amber-600 text-white hover:opacity-90 disabled:opacity-40 cursor-pointer"
            >
              Appliquer
            </button>
          </div>

          {plan && (
            <div className="rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/50 p-2.5 space-y-2 text-xs" aria-live="polite">
              <p className="text-zinc-800 dark:text-zinc-200">{plan.summary}</p>
              {[upperMods, floorMods].map((row, r) =>
                row.length > 0 ? (
                  <div key={r} className="flex h-5 gap-px" aria-hidden="true">
                    {row.map((m) => (
                      <div
                        key={m.id}
                        title={`${m.name} · ${m.widthMm} mm`}
                        style={{ width: `${(m.widthMm / total) * 100}%` }}
                        className={`rounded-sm text-[9px] font-mono leading-5 text-center truncate ${
                          m.exterior.frontType === 'niche'
                            ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200'
                            : 'bg-zinc-300 dark:bg-zinc-600 text-zinc-800 dark:text-zinc-100'
                        }`}
                      >
                        {m.widthMm}
                      </div>
                    ))}
                  </div>
                ) : null,
              )}
              {plan.notes.map((n, i) => (
                <p key={i} className="text-[11px] text-amber-800 dark:text-amber-300">
                  {n}
                </p>
              ))}
              {applied && (
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                  Composition appliquée : « Annuler » revient au meuble précédent.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
