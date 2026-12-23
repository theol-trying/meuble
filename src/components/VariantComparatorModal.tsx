import { useMemo, useState } from 'react';
import { ArrowLeftRight, Check, X } from 'lucide-react';
import {
  buildCutList,
  calculateProjectCost,
  computeStructuralChecks,
} from '../core/engine';
import { MATERIALS_CATALOG } from '../core/materials';
import { computeInteractiveNesting, type NestingOptions } from '../core/nesting';
import type { OffcutStockItem } from '../core/offcuts';
import { STARTER_PROJECT_PRESETS } from '../core/presets';
import type {
  CostBreakdown,
  FurnitureConfig,
  MaterialId,
  SupplierHardwareTariff,
  SupplierProfile,
} from '../core/types';
import { useBackdropClose } from '../hooks/useBackdropClose';

interface VariantComparatorModalProps {
  open: boolean;
  onClose: () => void;
  configA: FurnitureConfig;
  costA: CostBreakdown;
  supplier: SupplierProfile;
  hardwareTariff?: SupplierHardwareTariff;
  /** Mêmes règles de calepinage que la variante A : fil et chutes en stock. */
  grainLockByZone: NestingOptions['grainLockByZone'];
  offcutStock?: OffcutStockItem[];
  onApplyVariantB: (nextConfig: FurnitureConfig) => void;
  readOnly?: boolean;
}

type VariantPresetKey =
  | 'mat_chene_20'
  | 'mat_bouleau_sauge'
  | 'mat_melamine_eco'
  | 'mat_noyer_20'
  | string;

export function VariantComparatorModal({
  open,
  onClose,
  configA,
  costA,
  supplier,
  hardwareTariff,
  grainLockByZone,
  offcutStock,
  onApplyVariantB,
  readOnly = false,
}: VariantComparatorModalProps) {
  const [selectedKey, setSelectedKey] = useState<VariantPresetKey>('mat_chene_20');

  const variantBConfig = useMemo<FurnitureConfig>(() => {
    if (selectedKey === 'mat_chene_20') {
      return {
        ...configA,
        projectName: `${configA.projectName} · Chêne 20 mm`,
        visibleMaterialId: 'chene_massif',
        frontMaterialId: 'chene_massif',
        visibleThicknessMm: 20,
        frontThicknessMm: 20,
      };
    }
    if (selectedKey === 'mat_bouleau_sauge') {
      return {
        ...configA,
        projectName: `${configA.projectName} · Bouleau & Sauge`,
        visibleMaterialId: 'contreplaque_bouleau',
        frontMaterialId: 'laque_sauge',
        hiddenMaterialId: 'contreplaque_bouleau',
        visibleThicknessMm: 18,
        frontThicknessMm: 18,
      };
    }
    if (selectedKey === 'mat_melamine_eco') {
      return {
        ...configA,
        projectName: `${configA.projectName} · Mélaminé Éco`,
        visibleMaterialId: 'melamine_blanc',
        frontMaterialId: 'melamine_blanc',
        hiddenMaterialId: 'melamine_blanc',
        visibleThicknessMm: 18,
        frontThicknessMm: 18,
        hiddenThicknessMm: 18,
      };
    }
    if (selectedKey === 'mat_noyer_20') {
      return {
        ...configA,
        projectName: `${configA.projectName} · Noyer Massif`,
        visibleMaterialId: 'noyer_massif',
        frontMaterialId: 'noyer_massif',
        visibleThicknessMm: 20,
        frontThicknessMm: 20,
      };
    }
    const preset = STARTER_PROJECT_PRESETS.find((p) => p.id === selectedKey);
    return preset ? preset.config : configA;
  }, [configA, selectedKey]);

  const metricsA = useMemo(() => {
    const checks = computeStructuralChecks(configA);
    const maxSag = Math.max(0, ...checks.map((c) => c.estimatedSagMm));
    return { maxSag };
  }, [configA]);

  const metricsB = useMemo(() => {
    const cuts = buildCutList(variantBConfig);
    const boards = computeInteractiveNesting(variantBConfig, cuts, supplier, { grainLockByZone, overrides: {}, offcutStock });
    const cost = calculateProjectCost(variantBConfig, cuts, supplier, hardwareTariff, boards);
    const checks = computeStructuralChecks(variantBConfig);
    const maxSag = Math.max(0, ...checks.map((c) => c.estimatedSagMm));
    return { cost, maxSag };
  }, [variantBConfig, supplier, hardwareTariff, grainLockByZone, offcutStock]);

  const backdrop = useBackdropClose(onClose);

  if (!open) return null;

  const formatDelta = (valA: number, valB: number, unit: string, lowerIsBetter = true) => {
    const diff = Math.round((valB - valA) * 10) / 10;
    if (Math.abs(diff) < 0.05) return <span className="text-zinc-400 font-mono">Identique</span>;
    const sign = diff > 0 ? '+' : '';
    const isGood = lowerIsBetter ? diff < 0 : diff > 0;
    return (
      <span className={`font-mono font-semibold ${isGood ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
        {sign}{diff.toFixed(unit === '€' ? 2 : 1)} {unit}
      </span>
    );
  };

  const rows: Array<{
    label: string;
    a: string;
    b: string;
    delta: React.ReactNode;
  }> = [
    {
      label: 'Total projet TTC',
      a: `${costA.totalProjectEur.toFixed(2)} €`,
      b: `${metricsB.cost.totalProjectEur.toFixed(2)} €`,
      delta: formatDelta(costA.totalProjectEur, metricsB.cost.totalProjectEur, '€'),
    },
    {
      label: 'Coût bois & panneaux',
      a: `${costA.totalWoodEur.toFixed(2)} €`,
      b: `${metricsB.cost.totalWoodEur.toFixed(2)} €`,
      delta: formatDelta(costA.totalWoodEur, metricsB.cost.totalWoodEur, '€'),
    },
    {
      label: 'Quincaillerie & finition',
      a: `${(costA.hardwareEur + costA.finishEur).toFixed(2)} €`,
      b: `${(metricsB.cost.hardwareEur + metricsB.cost.finishEur).toFixed(2)} €`,
      delta: formatDelta(costA.hardwareEur + costA.finishEur, metricsB.cost.hardwareEur + metricsB.cost.finishEur, '€'),
    },
    {
      label: 'Panneaux complets',
      a: `${costA.boardsCount} u`,
      b: `${metricsB.cost.boardsCount} u`,
      delta: formatDelta(costA.boardsCount, metricsB.cost.boardsCount, 'u'),
    },
    {
      label: 'Taux de chutes',
      a: `${costA.wastePercent} %`,
      b: `${metricsB.cost.wastePercent} %`,
      delta: formatDelta(costA.wastePercent, metricsB.cost.wastePercent, '%'),
    },
    {
      label: 'Poids total estimé',
      a: `${costA.estimatedWeightKg.toFixed(1)} kg`,
      b: `${metricsB.cost.estimatedWeightKg.toFixed(1)} kg`,
      delta: formatDelta(costA.estimatedWeightKg, metricsB.cost.estimatedWeightKg, 'kg'),
    },
    {
      label: 'Flèche max sous charge',
      a: `${metricsA.maxSag.toFixed(2)} mm`,
      b: `${metricsB.maxSag.toFixed(2)} mm`,
      delta: formatDelta(metricsA.maxSag, metricsB.maxSag, 'mm'),
    },
  ];

  const getMatSummary = (c: FurnitureConfig) =>
    `${MATERIALS_CATALOG[c.visibleMaterialId as MaterialId].name} (${c.visibleThicknessMm} mm) / ${MATERIALS_CATALOG[c.frontMaterialId as MaterialId].name}`;

  return (
    <div
      data-testid="variant-comparator-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="variant-comparator-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
      {...backdrop}
      className="fixed inset-0 z-50 bg-zinc-950/60 flex items-center justify-center p-4"
    >
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl max-w-3xl w-full p-5 sm:p-6 space-y-5 shadow-xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-100 dark:border-zinc-800 pb-3">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4 text-amber-700 dark:text-amber-400" />
            <h2 id="variant-comparator-title" className="text-base font-bold text-zinc-950 dark:text-zinc-50">
              Comparateur côte à côte (Variante A vs Variante B)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            autoFocus
            aria-label="Fermer comparateur"
            className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-700">
            <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Variante A (Actuelle)</div>
            <div className="font-semibold text-zinc-950 dark:text-zinc-100 mt-0.5">{configA.projectName}</div>
            <div className="text-zinc-500 dark:text-zinc-400 mt-0.5">{getMatSummary(configA)}</div>
          </div>

          <div className="p-3 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900">
            <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 mb-1">
              Variante B (Comparée)
            </div>
            <select
              value={selectedKey}
              aria-label="Choisir la variante B à comparer"
              onChange={(e) => setSelectedKey(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-800 text-xs font-semibold text-zinc-900 dark:text-zinc-100"
            >
              <option value="mat_chene_20">Même géométrie · Chêne Massif 20 mm</option>
              <option value="mat_bouleau_sauge">Même géométrie · Bouleau + Laque Sauge</option>
              <option value="mat_melamine_eco">Même géométrie · Mélaminé Blanc Éco 18 mm</option>
              <option value="mat_noyer_20">Même géométrie · Noyer Massif 20 mm</option>
              {STARTER_PROJECT_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  Modèle : {p.name}
                </option>
              ))}
            </select>
            <div className="text-zinc-600 dark:text-zinc-400 mt-1">{getMatSummary(variantBConfig)}</div>
          </div>
        </div>

        <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-xl">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-zinc-50 dark:bg-zinc-800 border-b border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300">
                <th className="py-2.5 px-3">Critère</th>
                <th className="py-2.5 px-3 text-right">Variante A</th>
                <th className="py-2.5 px-3 text-right">Variante B</th>
                <th className="py-2.5 px-3 text-right">Écart (B - A)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {rows.map((r) => (
                <tr key={r.label} className="text-zinc-800 dark:text-zinc-200">
                  <td className="py-2 px-3 font-medium">{r.label}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{r.a}</td>
                  <td className="py-2 px-3 text-right font-mono font-bold tabular-nums">{r.b}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{r.delta}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
          >
            Fermer
          </button>
          {!readOnly && (
            <button
              type="button"
              data-testid="btn-apply-variant-b"
              onClick={() => {
                onApplyVariantB(variantBConfig);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-amber-600 text-white hover:opacity-90 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Appliquer Variante B au studio</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
