import { useMemo, useState } from 'react';
import { PackagePlus, Plus, Scissors, Trash2 } from 'lucide-react';
import { MATERIALS_CATALOG } from '../core/materials';
import { collectProjectOffcuts, projectPiecesFingerprint } from '../core/offcuts';
import type { BoardLayout, MaterialId } from '../core/types';
import type { OffcutStockController } from '../hooks/useOffcutStock';

interface OffcutStockPanelProps {
  controller: OffcutStockController;
  boards: BoardLayout[];
  /** Fournisseur à la cote : les chutes de ses panneaux ne reviennent pas à l'atelier. */
  cutToSize?: boolean;
}

const MATERIAL_OPTIONS = Object.values(MATERIALS_CATALOG);

const inputClass =
  'px-1.5 py-1 text-right font-mono border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 rounded text-xs';

/**
 * Champ de cote : le texte saisi reste tel quel pendant la frappe (effacer puis retaper ne fait pas « 1 »),
 * la valeur n'est enregistrée que si elle est valide ; à la sortie, la valeur enregistrée est réaffichée.
 */
function DimensionField({
  value,
  label,
  className,
  onCommit,
}: {
  value: number;
  label?: string;
  className: string;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      min={1}
      aria-label={label}
      value={draft ?? value}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= 1) onCommit(n);
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') setDraft(null);
      }}
      className={className}
    />
  );
}

/** « Mes chutes en stock » : liste modifiable, gardée dans le navigateur, et chutes du projet à y verser. */
export function OffcutStockPanel({ controller, boards, cutToSize = false }: OffcutStockPanelProps) {
  const { stock, setUseStock, addItem, updateItem, removeItem, addProjectOffcuts } = controller;
  const projectOffcuts = useMemo(() => collectProjectOffcuts(boards), [boards]);
  // Même projet tant que ses pièces ne changent pas (activer ou non le stock ne compte pas).
  const projectSignature = useMemo(() => projectPiecesFingerprint(boards), [boards]);
  const usesStock = boards.some((b) => b.fromStock);
  const [draft, setDraft] = useState<{ materialId: MaterialId; thicknessMm: number; lengthMm: number; widthMm: number; qty: number }>(
    () => {
      const materialId = boards[0]?.materialId ?? 'contreplaque_bouleau';
      return { materialId, thicknessMm: boards[0]?.thicknessMm ?? 18, lengthMm: 600, widthMm: 300, qty: 1 };
    },
  );
  const offcutCount = projectOffcuts.reduce((a, o) => a + o.qty, 0);
  const justAdded = stock.lastAdded === projectSignature;

  return (
    <div
      data-testid="offcut-stock-panel"
      className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-3.5 bg-zinc-50/70 dark:bg-zinc-900/60 space-y-3 no-print"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">
          <Scissors className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          <span>Mes chutes en stock ({stock.items.reduce((a, it) => a + it.qty, 0)})</span>
        </div>
        <label className="flex items-center gap-1.5 text-xs text-zinc-700 dark:text-zinc-300">
          <input
            type="checkbox"
            checked={stock.useStock}
            onChange={(e) => setUseStock(e.target.checked)}
            data-testid="offcut-stock-toggle"
          />
          <span>Placer d’abord les pièces sur mes chutes</span>
        </label>
      </div>
      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
        Gardées dans ce navigateur uniquement. Une chute utilisée par le calepinage est gratuite et apparaît à part
        (« Chutes en stock utilisées »). Longueur = sens du fil.
      </p>

      {stock.items.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] text-zinc-500 dark:text-zinc-400">
                <th className="py-1 pr-2 font-medium">Matériau</th>
                <th className="py-1 pr-2 font-medium">Épaisseur (mm)</th>
                <th className="py-1 pr-2 font-medium">Longueur (mm)</th>
                <th className="py-1 pr-2 font-medium">Largeur (mm)</th>
                <th className="py-1 pr-2 font-medium">Quantité</th>
                <th className="py-1" />
              </tr>
            </thead>
            <tbody>
              {stock.items.map((it) => (
                <tr key={it.id} data-testid={`offcut-stock-row-${it.id}`}>
                  <td className="py-1 pr-2">
                    <select
                      value={it.materialId}
                      aria-label="Matériau de la chute"
                      onChange={(e) => updateItem(it.id, 'materialId', e.target.value as MaterialId)}
                      className="px-1.5 py-1 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 rounded text-xs"
                    >
                      {MATERIAL_OPTIONS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-1 pr-2">
                    <DimensionField
                      label="Épaisseur de la chute en mm"
                      value={it.thicknessMm}
                      onCommit={(v) => updateItem(it.id, 'thicknessMm', v)}
                      className={`w-16 ${inputClass}`}
                    />
                  </td>
                  <td className="py-1 pr-2">
                    <DimensionField
                      label="Longueur de la chute en mm"
                      value={it.lengthMm}
                      onCommit={(v) => updateItem(it.id, 'lengthMm', v)}
                      className={`w-20 ${inputClass}`}
                    />
                  </td>
                  <td className="py-1 pr-2">
                    <DimensionField
                      label="Largeur de la chute en mm"
                      value={it.widthMm}
                      onCommit={(v) => updateItem(it.id, 'widthMm', v)}
                      className={`w-20 ${inputClass}`}
                    />
                  </td>
                  <td className="py-1 pr-2">
                    <DimensionField
                      label="Quantité de chutes"
                      value={it.qty}
                      onCommit={(v) => updateItem(it.id, 'qty', v)}
                      className={`w-14 ${inputClass}`}
                    />
                  </td>
                  <td className="py-1 text-right">
                    <button
                      type="button"
                      onClick={() => removeItem(it.id)}
                      aria-label="Retirer cette chute du stock"
                      className="p-1 rounded text-zinc-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2 text-xs">
        <label className="flex flex-col gap-0.5">
          <span className="text-[11px] text-zinc-500">Matériau</span>
          <select
            value={draft.materialId}
            onChange={(e) => {
              const materialId = e.target.value as MaterialId;
              setDraft((d) => ({ ...d, materialId, thicknessMm: MATERIALS_CATALOG[materialId].defaultThicknessMm }));
            }}
            className="px-1.5 py-1 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 rounded text-xs"
          >
            {MATERIAL_OPTIONS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        {(
          [
            ['thicknessMm', 'Épaisseur (mm)', 'w-16'],
            ['lengthMm', 'Longueur (mm)', 'w-20'],
            ['widthMm', 'Largeur (mm)', 'w-20'],
            ['qty', 'Quantité', 'w-14'],
          ] as const
        ).map(([key, label, width]) => (
          <label key={key} className="flex flex-col gap-0.5">
            <span className="text-[11px] text-zinc-500">{label}</span>
            <DimensionField
              value={draft[key]}
              onCommit={(v) => setDraft((d) => ({ ...d, [key]: v }))}
              className={`${width} ${inputClass}`}
            />
          </label>
        ))}
        <button
          type="button"
          onClick={() => addItem(draft)}
          data-testid="btn-add-offcut-stock"
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 font-medium cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Ajouter au stock</span>
        </button>
      </div>

      <div className="border-t border-zinc-200 dark:border-zinc-800 pt-3 space-y-2">
        <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
          Chutes réutilisables de ce projet ({offcutCount}) — au moins 250 × 80 mm, trait de scie déduit
        </div>
        {projectOffcuts.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5 text-[11px] font-mono">
            {projectOffcuts.map((o) => (
              <li
                key={`${o.materialId}-${o.thicknessMm}-${o.lengthMm}-${o.widthMm}`}
                className="px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200"
              >
                {o.materialName} {o.thicknessMm} mm · {o.lengthMm}×{o.widthMm}
                {o.qty > 1 ? ` ×${o.qty}` : ''}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[11px] text-zinc-500">
            {cutToSize
              ? 'Découpe à la cote : les chutes des panneaux restent chez le fournisseur.'
              : 'Aucune chute réutilisable sur ce calepinage.'}
          </p>
        )}
        <button
          type="button"
          disabled={(projectOffcuts.length === 0 && !usesStock) || justAdded}
          onClick={() => addProjectOffcuts(boards)}
          data-testid="btn-add-project-offcuts"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-600 disabled:opacity-50 cursor-pointer disabled:cursor-default"
        >
          <PackagePlus className="w-3.5 h-3.5" />
          <span>
            {justAdded
              ? 'Stock mis à jour'
              : projectOffcuts.length > 0
                ? 'Ajouter les chutes de ce projet à mon stock'
                : 'Retirer du stock les chutes utilisées'}
          </span>
        </button>
        {justAdded ? (
          <p className="text-[11px] text-emerald-800 dark:text-emerald-300" role="status">
            Fait : les chutes de ce projet sont dans votre stock et celles qu’il a utilisées en sont sorties. « Placer
            d’abord les pièces sur mes chutes » a été désactivé pour ne pas recalculer ce projet avec ses propres chutes :
            réactivez-le pour le prochain.{' '}
            <button
              type="button"
              onClick={() => addProjectOffcuts(boards)}
              className="underline font-semibold cursor-pointer"
            >
              Meuble débité une seconde fois : ajouter encore
            </button>
          </p>
        ) : (
          <p className="text-[11px] text-zinc-500">
            À faire une fois le projet débité : les chutes du stock qu’il utilise en sont retirées.
          </p>
        )}
      </div>
    </div>
  );
}
