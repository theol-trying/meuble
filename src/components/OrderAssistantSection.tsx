import { useMemo, useState } from 'react';
import { Check, ClipboardCopy, Download, Droplets, Printer, ShoppingBag } from 'lucide-react';
import {
  formatForBoutiqueDuBois,
  formatForGsbCounterHtml,
  formatForIlicut,
  formatForTosize,
  type OrderAssistantTarget,
} from '../core/assistantExport';
import { computeConsumablesBom } from '../core/engine';
import { continuousGrainCodes } from '../core/nesting';
import { listPieceCodes, splitCutListByStock } from '../core/offcuts';
import type { BoardLayout, CostBreakdown, CutPiece, FurnitureConfig } from '../core/types';
import { triggerBlobDownload } from '../lib/browserStorage';

interface OrderAssistantSectionProps {
  config: FurnitureConfig;
  cutList: CutPiece[];
  cost: CostBreakdown;
  /** Calepinage retenu : les pièces posées sur une chute en stock ne se commandent pas. */
  nestingBoards: BoardLayout[];
  supplierName: string;
}

const TARGETS: Array<{ id: OrderAssistantTarget; label: string; hint: string }> = [
  { id: 'ilicut', label: 'Ilicut (CSV ;)', hint: 'Coller dans l’import multi-panneaux Ilicut.com' },
  { id: 'tosize', label: 'Tosize.fr (Tabulé)', hint: 'Format tabulé prêt pour devis en ligne Tosize' },
  { id: 'boutique_bois', label: 'La Boutique du Bois', hint: 'Récapitulatif essences massives & chants' },
  { id: 'gsb_counter', label: 'Comptoir Leroy Merlin / Casto', hint: 'Bon d’atelier imprimable pour le scieur magasin' },
];

export function OrderAssistantSection({
  config,
  cutList,
  cost,
  nestingBoards,
  supplierName,
}: OrderAssistantSectionProps) {
  const [target, setTarget] = useState<OrderAssistantTarget>('ilicut');
  const [copied, setCopied] = useState(false);

  const consumables = useMemo(
    () => computeConsumablesBom(config, cutList, cost),
    [config, cutList, cost],
  );

  const { toOrder, onStock } = useMemo(() => splitCutListByStock(cutList, nestingBoards), [cutList, nestingBoards]);
  const onStockQty = onStock.reduce((acc, p) => acc + p.qty, 0);
  const grainCodes = useMemo(() => continuousGrainCodes(nestingBoards), [nestingBoards]);

  const formattedText = useMemo(() => {
    if (target === 'tosize') return formatForTosize(toOrder, config);
    if (target === 'boutique_bois') return formatForBoutiqueDuBois(toOrder, config);
    return formatForIlicut(toOrder, config);
  }, [target, toOrder, config]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formattedText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored in restricted clipboard contexts
    }
  };

  const grainRows = toOrder.filter((p) => grainCodes.has(p.code));

  const handleDownloadCounterHtml = () => {
    const html = formatForGsbCounterHtml(config, toOrder, cost, supplierName, onStock, grainCodes);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    triggerBlobDownload(blob, `bon-decoupe-${config.selectedSupplier}-${config.totalWidthMm}mm.html`);
  };

  const handlePrintCounter = () => {
    document.body.dataset.printMode = 'counter';
    const reset = () => {
      delete document.body.dataset.printMode;
      window.removeEventListener('afterprint', reset);
    };
    window.addEventListener('afterprint', reset);
    window.print();
    window.setTimeout(reset, 1500);
  };

  return (
    <section
      id="section-assistant-commande"
      data-testid="order-assistant-section"
      className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-6 space-y-6"
    >
      {/* 1. Consumables Calculator */}
      <div className="space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Droplets className="w-4 h-4 text-amber-700 dark:text-amber-400" />
            <h2 className="text-base font-bold text-zinc-950 dark:text-zinc-50">
              Calculateur de finition &amp; consommables exacts
            </h2>
          </div>
          <span className="font-mono text-xs font-semibold text-zinc-700 dark:text-zinc-300 tabular-nums">
            Total consommables estimé : {consumables.estimatedConsumablesEur.toFixed(2)} €
          </span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs border-y border-zinc-100 dark:border-zinc-800 py-3">
          <div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Finition ({consumables.finishCoats} couches)</div>
            <div className="font-mono font-bold text-sm text-zinc-950 dark:text-zinc-50 mt-0.5 tabular-nums">
              {consumables.finishCansQty > 0
                ? `${consumables.finishCansQty} × ${consumables.finishCanSizeLabel}`
                : 'Aucune (mélaminé)'}
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
              {consumables.finishSurfaceM2} m² · {consumables.finishLitersNeeded.toFixed(2)} L · {consumables.finishLabel}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Bandes de chant 10 m</div>
            <div className="font-mono font-bold text-sm text-zinc-950 dark:text-zinc-50 mt-0.5 tabular-nums">
              {consumables.edgeRolls10mQty > 0 ? `${consumables.edgeRolls10mQty} rouleau(x)` : '0 (arêtes brutes)'}
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 tabular-nums">
              {consumables.edgeBandingMeters.toFixed(1)} ml nécessaires ({config.edgeBanding})
            </div>
          </div>

          <div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Colle à bois vinylique D3</div>
            <div className="font-mono font-bold text-sm text-zinc-950 dark:text-zinc-50 mt-0.5 tabular-nums">
              {consumables.glueBottles250mlQty > 0 ? `${consumables.glueBottles250mlQty} × flacon 250 ml` : 'Aucune'}
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 tabular-nums">
              {consumables.glueBottles250mlQty > 0
                ? `~${consumables.glueMlNeeded} ml pour tourillons & assemblages`
                : 'Caissons montés à sec (ferrures démontables)'}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Abrasifs égrenage</div>
            <div className="font-mono font-bold text-sm text-zinc-950 dark:text-zinc-50 mt-0.5 tabular-nums">
              {consumables.sandpaperSheetsQty} feuilles (G120/180)
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
              Préparation chants et entre-couches
            </div>
          </div>
        </div>
      </div>

      {/* 2. Order Assistant GSB / CNC */}
      <div className="space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print">
          <div>
            <div className="flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-zinc-800 dark:text-zinc-200" />
              <h3 className="text-base font-bold text-zinc-950 dark:text-zinc-50">
                Assistant de commande GSB / CNC prêt à copier-coller
              </h3>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              {TARGETS.find((t) => t.id === target)?.hint}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {TARGETS.map((t) => (
              <button
                key={t.id}
                type="button"
                data-testid={`assistant-tab-${t.id}`}
                onClick={() => setTarget(t.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  target === t.id
                    ? 'bg-zinc-900 dark:bg-amber-600 text-white border-zinc-900 dark:border-amber-600'
                    : 'bg-zinc-50 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {onStockQty > 0 && (
          <p
            data-testid="order-stock-note"
            className="text-xs rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 px-3 py-2"
          >
            <strong>
              {onStockQty} pièce{onStockQty > 1 ? 's' : ''} à débiter dans vos chutes en stock
            </strong>
            , absente{onStockQty > 1 ? 's' : ''} de la commande : {listPieceCodes(onStock)}.
          </p>
        )}

        {target !== 'gsb_counter' && grainRows.length > 0 && (
          <p
            data-testid="order-grain-note"
            className="no-print text-xs rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 px-3 py-2"
          >
            <strong>Veinage continu : ce format ne le transmet pas.</strong> Demandez au fournisseur de débiter d’un seul
            tenant, dans l’ordre : {listPieceCodes(grainRows)}.
          </p>
        )}

        {target !== 'gsb_counter' ? (
          <div className="space-y-2 no-print">
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => void handleCopy()}
                data-testid="btn-copy-assistant"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copié dans le presse-papiers' : 'Copier le tableau'}</span>
              </button>
            </div>
            <pre
              data-testid="assistant-preview-text"
              className="p-3.5 rounded-xl bg-zinc-950 text-zinc-100 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-56"
            >
              {formattedText}
            </pre>
          </div>
        ) : (
          <div id="bon-comptoir-gsb" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 no-print">
              <span className="text-xs text-zinc-600 dark:text-zinc-400">
                Fiche format comptoir découpe bois avec cases à cocher pour le magasin {supplierName}.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadCounterHtml}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Télécharger bon HTML</span>
                </button>
                <button
                  type="button"
                  onClick={handlePrintCounter}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-amber-600 text-white hover:opacity-90 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Imprimer bon comptoir</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-zinc-50 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border-b border-zinc-200 dark:border-zinc-700">
                    <th className="py-2 px-3">Repère</th>
                    <th className="py-2 px-3">Pièce</th>
                    <th className="py-2 px-3">Panneau</th>
                    <th className="py-2 px-3">Côtes (mm)</th>
                    <th className="py-2 px-3 text-center">Qté</th>
                    <th className="py-2 px-3 text-center">Fait</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {toOrder.map((p) => (
                    <tr key={`${p.code}-${p.moduleId}`} className="text-zinc-800 dark:text-zinc-200">
                      <td className="py-1.5 px-3 font-mono font-bold">
                        {p.code}
                        {grainCodes.has(p.code) ? ' ≋' : ''}
                      </td>
                      <td className="py-1.5 px-3">{p.partName}</td>
                      <td className="py-1.5 px-3">{p.materialName} ({p.thicknessMm} mm)</td>
                      <td className="py-1.5 px-3 font-mono tabular-nums">{p.lengthMm} × {p.widthMm}</td>
                      <td className="py-1.5 px-3 text-center font-mono font-bold">{p.qty}</td>
                      <td className="py-1.5 px-3 text-center font-mono">[ ]</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
