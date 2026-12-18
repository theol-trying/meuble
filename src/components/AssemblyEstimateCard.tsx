import { useMemo } from 'react';
import { Clock } from 'lucide-react';
import { ASSEMBLY_METHOD_INFO } from '../core/assembly';
import { estimateAssembly, formatMinutes } from '../core/assemblyEstimate';
import { computeConsumablesBom } from '../core/engine';
import type { CostBreakdown, CutPiece, FurnitureConfig } from '../core/types';

interface AssemblyEstimateCardProps {
  config: FurnitureConfig;
  cutList: CutPiece[];
  cost: CostBreakdown;
}

/** En-tête de la notice : temps de montage, séchage à part et difficulté, avec le détail par étape. */
export function AssemblyEstimateCard({ config, cutList, cost }: AssemblyEstimateCardProps) {
  const estimate = useMemo(() => {
    const consumables = computeConsumablesBom(config, cutList, cost);
    return estimateAssembly(config, cutList, {
      surfaceM2: consumables.finishSurfaceM2,
      coats: consumables.finishCoats,
    });
  }, [config, cutList, cost]);
  const longest = Math.max(1, ...estimate.stages.map((s) => s.minutes));

  return (
    <div
      data-testid="assembly-estimate"
      className="checklist-box border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 bg-zinc-50/70 dark:bg-zinc-800/40 space-y-3 print-break-inside-avoid"
    >
      <div className="flex items-center gap-2 text-sm font-bold text-zinc-900 dark:text-zinc-100">
        <Clock className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
        <span>Temps de montage estimé &amp; difficulté</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div>
          <div className="text-zinc-500 dark:text-zinc-400">Travail</div>
          <div className="text-lg font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-50">
            ≈ {formatMinutes(estimate.totalMinutes)}
          </div>
        </div>
        <div>
          <div className="text-zinc-500 dark:text-zinc-400">Séchage (à part)</div>
          <div className="text-lg font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-50">
            {estimate.waitingMinutes > 0 ? formatMinutes(estimate.waitingMinutes) : 'aucun'}
          </div>
          {estimate.waitingDetails.map((w) => (
            <div key={w.id} className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {w.label}
            </div>
          ))}
        </div>
        <div>
          <div className="text-zinc-500 dark:text-zinc-400">Difficulté</div>
          <div
            className="flex items-center gap-1 mt-1"
            role="img"
            aria-label={`Difficulté ${estimate.difficulty} sur 5 : ${estimate.difficultyLabel}`}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <span
                key={n}
                className={`inline-block w-3 h-3 rounded-sm ${
                  n <= estimate.difficulty ? 'bg-amber-600' : 'bg-zinc-200 dark:bg-zinc-700'
                }`}
              />
            ))}
            <span className="ml-1.5 font-semibold text-zinc-900 dark:text-zinc-100">
              {estimate.difficulty}/5 · {estimate.difficultyLabel}
            </span>
          </div>
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
            Assemblage : {ASSEMBLY_METHOD_INFO[estimate.method].label}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ul className="space-y-1 text-xs" aria-label="Durée par étape">
          {estimate.stages.map((s) => (
            <li key={s.id} className="flex items-center gap-2">
              <span className="w-1/2 truncate text-zinc-700 dark:text-zinc-300">{s.label}</span>
              <span className="flex-1 h-1.5 rounded bg-zinc-200 dark:bg-zinc-700 overflow-hidden" aria-hidden="true">
                <span className="block h-full bg-amber-600" style={{ width: `${(s.minutes / longest) * 100}%` }} />
              </span>
              <span className="w-14 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                {formatMinutes(s.minutes)}
              </span>
            </li>
          ))}
        </ul>
        <div className="text-xs space-y-1">
          <div className="font-semibold text-zinc-900 dark:text-zinc-100">Ce qui demande de l’attention</div>
          <ul className="list-disc pl-4 space-y-0.5 text-zinc-700 dark:text-zinc-300">
            {estimate.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 pt-1">
            Estimation pour un amateur soigneux équipé d’une visseuse, découpe des panneaux non comprise.
          </p>
        </div>
      </div>
    </div>
  );
}
