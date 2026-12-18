import { ASSEMBLY_METHODS, ASSEMBLY_METHOD_INFO, assemblyWarnings, resolveAssemblyMethod } from '../core/assembly';
import type { AssemblyMethod, FurnitureConfig } from '../core/types';

interface AssemblyMethodSectionProps {
  config: FurnitureConfig;
  onChangeConfig: (updater: (prev: FurnitureConfig) => FurnitureConfig) => void;
}

/** Choix du mode d'assemblage des caissons : gabarits, liste d'achats, devis et notice en dépendent. */
export function AssemblyMethodSection({ config, onChangeConfig }: AssemblyMethodSectionProps) {
  const method = resolveAssemblyMethod(config);
  const info = ASSEMBLY_METHOD_INFO[method];
  const warnings = assemblyWarnings(method, {
    visibleMm: config.visibleThicknessMm,
    hiddenMm: config.hiddenThicknessMm,
  });

  return (
    <div data-testid="assembly-method-section" className="border-t border-zinc-100 dark:border-zinc-800 pt-3 space-y-2">
      <label
        htmlFor="assembly-method-select"
        className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
      >
        Assemblage des caissons (tout le meuble)
      </label>
      <select
        id="assembly-method-select"
        data-testid="assembly-method-select"
        value={method}
        onChange={(e) => onChangeConfig((prev) => ({ ...prev, assemblyMethod: e.target.value as AssemblyMethod }))}
        className="w-full px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
      >
        {ASSEMBLY_METHODS.map((m) => (
          <option key={m} value={m}>
            {ASSEMBLY_METHOD_INFO[m].label}
          </option>
        ))}
      </select>
      <div className="text-[11px] leading-snug space-y-0.5">
        <p className="text-zinc-700 dark:text-zinc-300">{info.summary}</p>
        <p className="text-emerald-800 dark:text-emerald-300">+ {info.pros}</p>
        <p className="text-amber-800 dark:text-amber-300">− {info.cons}</p>
      </div>
      {warnings.length > 0 && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/25 px-2.5 py-1.5 space-y-0.5 text-[11px] text-amber-900 dark:text-amber-200">
          {warnings.map((w) => (
            <div key={w}>• {w}</div>
          ))}
        </div>
      )}
    </div>
  );
}
