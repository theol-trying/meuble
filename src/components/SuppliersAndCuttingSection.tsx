import { useState } from 'react';
import { ArrowLeftRight, ExternalLink, FileSpreadsheet, RotateCcw, Wrench } from 'lucide-react';
import { MATERIALS_CATALOG } from '../core/materials';
import type { PriceOverrides } from '../core/pricing';
import type {
  CostBreakdown,
  FurnitureConfig,
  HardwareSupplierId,
  HardwareSupplierProfile,
  SupplierCategory,
  SupplierId,
  SupplierProfile,
} from '../core/types';

export interface SupplierComparisonRow {
  supplierId: SupplierId;
  supplierName: string;
  category: SupplierCategory;
  country: 'FR' | 'EU';
  websiteUrl: string;
  /** L'utilisateur a saisi ses propres prix pour cette enseigne. */
  hasUserPrices: boolean;
  totalProjectEur: number;
  totalWoodEur: number;
  cutServiceEur: number;
  hardwareEur: number;
  boardsCount: number;
  wastePercent: number;
  /** Découpe à la cote en ligne (facturée au m²) plutôt qu'achat de panneaux entiers. */
  cutToSize: boolean;
  piecesCount: number;
  /** Découpe à la cote : pièces facturées (hors pièces prises sur les chutes en stock). */
  totalCuts: number;
}

export interface HardwareComparisonRow {
  hardwareSupplierId: HardwareSupplierId;
  name: string;
  subtitle: string;
  country: 'FR' | 'EU';
  websiteUrl: string;
  hardwareEur: number;
  finishEur: number;
  deliveryBaseEur: number;
}

interface SuppliersAndCuttingSectionProps {
  config: FurnitureConfig;
  cost: CostBreakdown;
  suppliers: Record<SupplierId, SupplierProfile>;
  hardwareSuppliers: Record<Exclude<HardwareSupplierId, 'same_as_wood'>, HardwareSupplierProfile>;
  comparisons: SupplierComparisonRow[];
  hardwareComparisons: HardwareComparisonRow[];
  /** Date de référence des prix indicatifs du catalogue. */
  catalogPriceIso: string;
  priceOverrides: PriceOverrides;
  onImportPriceCsv: (supplierId: SupplierId, csvText: string) => { updated: number; errors: string[] };
  onResetPrices: (supplierId: SupplierId) => void;
  onSelectSupplier: (id: SupplierId) => void;
  onSelectHardwareSupplier: (id: HardwareSupplierId) => void;
  onChangeKerf: (kerfMm: number) => void;
  onOverridePrice: (zone: 'visible' | 'front' | 'hidden', pricePerBoardEur: number | null) => void;
  onOpenComparator?: () => void;
  readOnly?: boolean;
}

export function SuppliersAndCuttingSection({
  config,
  cost,
  suppliers,
  hardwareSuppliers,
  comparisons,
  hardwareComparisons,
  catalogPriceIso,
  priceOverrides,
  onImportPriceCsv,
  onResetPrices,
  onSelectSupplier,
  onSelectHardwareSupplier,
  onChangeKerf,
  onOverridePrice,
  onOpenComparator,
  readOnly = false,
}: SuppliersAndCuttingSectionProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | SupplierCategory>('all');
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [csvDraft, setCsvDraft] = useState('pin_brut;16,90\nchene_massif;74,50\ncontreplaque_bouleau;64,00');
  const [csvResult, setCsvResult] = useState<{ updated: number; errors: string[] } | null>(null);

  const activeSupplier = suppliers[config.selectedSupplier] ?? suppliers.leroy_merlin;
  const activeHasUserPrices = Object.keys(priceOverrides[activeSupplier.id] ?? {}).length > 0;

  const filteredComparisons =
    categoryFilter === 'all' ? comparisons : comparisons.filter((r) => r.category === categoryFilter);

  const catalogDate = (() => {
    const d = new Date(catalogPriceIso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  })();

  const activeHwLabel =
    config.selectedHardwareSupplier === 'same_as_wood'
      ? `Même enseigne (${activeSupplier.name})`
      : (hardwareSuppliers[config.selectedHardwareSupplier]?.name ?? activeSupplier.name);

  return (
    <section
      id="tarifs-tiers"
      className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 lg:p-8 space-y-6 print-break-inside-avoid"
    >
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-5">
        <div>
          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Comparateur France &amp; Europe · {comparisons.length} marchands bois + {hardwareComparisons.length} sources quincaillerie
          </div>
          <h2 className="text-xl lg:text-2xl font-bold text-zinc-900 dark:text-zinc-50 mt-1">
            Tarifs fournisseurs &amp; coût du projet
          </h2>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1 max-w-2xl">
            Prix catalogue <strong>indicatifs</strong>{catalogDate ? ` (base du ${catalogDate})` : ''}, à vérifier chez le
            marchand avant de commander : ils ne sont pas relevés en direct et la disponibilité n’est pas connue. Saisissez vos
            propres prix pour un devis exact ; ils restent dans votre navigateur.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          {onOpenComparator && (
            <button
              type="button"
              onClick={onOpenComparator}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-700 cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>Comparer variantes</span>
            </button>
          )}
          <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 px-3 py-2 rounded-lg">
            <span>Trait de scie</span>
            <input
              type="number"
              min={0}
              max={6}
              step={1}
              disabled={readOnly}
              value={config.sawKerfMm}
              aria-label="Trait de scie en millimètres"
              onChange={(e) => onChangeKerf(Math.max(0, Math.min(6, Number(e.target.value) || 0)))}
              className="w-12 px-1.5 py-0.5 text-xs font-mono font-semibold text-right bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded"
            />
            <span className="font-mono text-zinc-500">mm</span>
          </label>

          <button
            type="button"
            onClick={() => {
              setShowCsvModal((s) => !s);
              setCsvResult(null);
            }}
            aria-expanded={showCsvModal}
            disabled={readOnly}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-amber-600 text-white hover:opacity-90 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Importer mes prix</span>
          </button>
        </div>
      </div>

      {showCsvModal && !readOnly && (
        <div className="bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 space-y-2.5 no-print">
          <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            Mes prix chez {activeSupplier.name} — une ligne par matériau : <code className="font-mono">matériau;prix par panneau</code>
          </div>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Collez un tableau depuis un tableur (séparateur point-virgule, tabulation ou virgule ; « 12,50 » accepté). Le matériau
            peut être son identifiant ou son nom. Ces prix ne s’appliquent qu’à vos estimations, dans ce navigateur.
          </p>
          <textarea
            rows={4}
            value={csvDraft}
            aria-label="Tableau de prix à importer"
            onChange={(e) => setCsvDraft(e.target.value)}
            className="w-full font-mono text-xs p-2 bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-md text-zinc-900 dark:text-zinc-100"
          />
          <details className="text-[11px] text-zinc-500 dark:text-zinc-400">
            <summary className="cursor-pointer">Identifiants des matériaux</summary>
            <div className="mt-1 grid grid-cols-1 sm:grid-cols-2 gap-x-4 font-mono">
              {Object.values(MATERIALS_CATALOG).map((m) => (
                <span key={m.id}>
                  {m.id} <span className="font-sans">— {m.name}</span>
                </span>
              ))}
            </div>
          </details>
          {csvResult && (
            <div className={`text-[11px] ${csvResult.errors.length ? 'text-amber-800 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400'}`}>
              {csvResult.updated} prix appliqué{csvResult.updated > 1 ? 's' : ''}.
              {csvResult.errors.length > 0 && (
                <ul className="list-disc pl-4 mt-1">
                  {csvResult.errors.slice(0, 8).map((err) => (
                    <li key={err}>{err}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {activeHasUserPrices && (
              <button
                type="button"
                onClick={() => {
                  onResetPrices(activeSupplier.id);
                  setCsvResult(null);
                }}
                className="inline-flex items-center gap-1 px-3 py-1 text-xs rounded border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Revenir aux prix catalogue</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowCsvModal(false)}
              className="px-3 py-1 text-xs rounded border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 cursor-pointer"
            >
              Fermer
            </button>
            <button
              type="button"
              onClick={() => setCsvResult(onImportPriceCsv(activeSupplier.id, csvDraft))}
              className="px-3 py-1 text-xs font-semibold rounded bg-zinc-900 dark:bg-amber-600 text-white cursor-pointer"
            >
              Appliquer
            </button>
          </div>
        </div>
      )}

      {/* Category Filter for Wood Suppliers */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 bg-zinc-100 dark:bg-zinc-800 p-1 rounded-lg">
          {(
            [
              { id: 'all', label: `Toutes enseignes (${comparisons.length})` },
              { id: 'gsb', label: `GSB (${comparisons.filter((c) => c.category === 'gsb').length})` },
              {
                id: 'online_custom',
                label: `Sur-mesure en ligne (${comparisons.filter((c) => c.category === 'online_custom').length})`,
              },
              {
                id: 'pro_network',
                label: `Négoce Pro (${comparisons.filter((c) => c.category === 'pro_network').length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryFilter(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                categoryFilter === tab.id
                  ? 'bg-zinc-900 dark:bg-amber-600 text-white'
                  : 'text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="text-xs text-zinc-500 dark:text-zinc-400">
          Quincaillerie active : <strong className="text-zinc-900 dark:text-zinc-100">{activeHwLabel}</strong>
        </div>
      </div>

      {/* Wood & Panel Supplier Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredComparisons.map((row, idx) => {
          const active = row.supplierId === config.selectedSupplier;
          const profile = suppliers[row.supplierId];
          return (
            <div
              key={row.supplierId}
              className={`rounded-xl border p-4 flex flex-col justify-between gap-4 transition-colors ${
                active
                  ? 'border-zinc-900 dark:border-amber-500 bg-zinc-50 dark:bg-zinc-800/70'
                  : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-zinc-300 dark:hover:border-zinc-700'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-bold text-zinc-900 dark:text-zinc-100">{row.supplierName}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700">
                        {row.country}
                      </span>
                      {row.hasUserPrices && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900">
                          Mes prix
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                      {idx === 0 && categoryFilter === 'all' ? 'Meilleur total estimé · ' : ''}
                      {profile.tagline}
                    </div>
                  </div>
                  <a
                    href={row.websiteUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Ouvrir ${row.supplierName}`}
                    className="text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 p-1 shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>

                <div className="pt-1">
                  <div className="text-2xl font-bold font-mono tabular-nums text-zinc-950 dark:text-zinc-50">
                    {row.totalProjectEur.toFixed(2)} €
                  </div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums mt-0.5">
                    Bois {row.totalWoodEur.toFixed(0)} € · {row.cutToSize ? 'Façonnage' : 'Coupes'} {row.cutServiceEur.toFixed(1)} € · Quinc.{' '}
                    {row.hardwareEur.toFixed(0)} €
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200/80 dark:border-zinc-800">
                <span className="text-[11px] font-mono text-zinc-600 dark:text-zinc-400 tabular-nums">
                  {row.cutToSize
                    ? `${row.totalCuts} pièces à la cote${row.piecesCount > row.totalCuts ? ` + ${row.piecesCount - row.totalCuts} sur vos chutes` : ''} · +${row.wastePercent} % chute`
                    : `${row.boardsCount} pan. · ${row.wastePercent}% chute`}
                </span>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => onSelectSupplier(row.supplierId)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                    active
                      ? 'bg-zinc-900 dark:bg-amber-600 text-white'
                      : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                  }`}
                >
                  {active ? 'Sélectionné' : 'Choisir'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Dedicated Hardware Retailer Comparison Strip */}
      <div className="border-t border-zinc-200 dark:border-zinc-800 pt-5 space-y-3">
        <div className="flex items-center gap-2">
          <Wrench className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
          <div>
            <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
              Quincaillerie &amp; ferrures (commande groupée ou site spécialisé à part)
            </h3>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Charnières Blum/Häfele, coulisses sortie totale, vérins, poignées, pieds et éclairage LED.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
          {hardwareComparisons.map((hw) => {
            const selected = config.selectedHardwareSupplier === hw.hardwareSupplierId;
            return (
              <div
                key={hw.hardwareSupplierId}
                className={`rounded-lg border p-3 flex flex-col justify-between gap-2.5 transition-colors ${
                  selected
                    ? 'border-zinc-900 dark:border-amber-500 bg-zinc-50 dark:bg-zinc-800/70 shadow-xs'
                    : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-zinc-300 dark:hover:border-zinc-700'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-start justify-between gap-1">
                    <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100 leading-tight">{hw.name}</div>
                    {hw.websiteUrl && (
                      <a
                        href={hw.websiteUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Ouvrir ${hw.name}`}
                        className="text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 shrink-0"
                      >
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400 line-clamp-2">{hw.subtitle}</div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-bold font-mono tabular-nums text-zinc-950 dark:text-zinc-50">
                      {hw.hardwareEur.toFixed(2)} €
                    </span>
                    <span className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
                      +{hw.deliveryBaseEur.toFixed(0)}€ livr.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={() => onSelectHardwareSupplier(hw.hardwareSupplierId)}
                    className={`w-full py-1 rounded text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-60 ${
                      selected
                        ? 'bg-zinc-900 dark:bg-amber-600 text-white'
                        : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                    }`}
                  >
                    {selected ? 'Source active' : 'Utiliser'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Prix des panneaux utilisés : indicatif catalogue ou prix saisi par l'utilisateur */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4">
        {(
          [
            { zone: 'visible', label: 'Visible', materialId: config.visibleMaterialId },
            { zone: 'front', label: 'Façades', materialId: config.frontMaterialId },
            { zone: 'hidden', label: 'Caché', materialId: config.hiddenMaterialId },
          ] as const
        ).map(({ zone, label, materialId }) => {
          const offer = activeSupplier.offers[materialId];
          const isUser = offer.sourceMode === 'user';
          return (
            <div key={zone} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 truncate">
                  {label} : {offer.productName}
                </span>
                {isUser ? (
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={() => onOverridePrice(zone, null)}
                    title="Revenir au prix indicatif du catalogue"
                    className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded border text-emerald-800 bg-emerald-50 border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/40 dark:border-emerald-900 cursor-pointer disabled:cursor-default"
                  >
                    Mon prix <RotateCcw className="w-2.5 h-2.5" />
                  </button>
                ) : (
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded border text-zinc-600 bg-zinc-100 border-zinc-200 dark:text-zinc-300 dark:bg-zinc-800 dark:border-zinc-700">
                    Indicatif
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-zinc-600 dark:text-zinc-400 font-mono">
                <span>
                  {offer.boardLengthMm}×{offer.boardWidthMm}×{offer.thicknessMm} mm
                </span>
                <label className="flex items-center gap-1">
                  <input
                    type="number"
                    step="0.1"
                    min={0.5}
                    disabled={readOnly}
                    value={offer.pricePerBoardEur}
                    aria-label={`Prix du panneau ${label.toLowerCase()} en euros`}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (e.target.value !== '' && Number.isFinite(v)) onOverridePrice(zone, v);
                    }}
                    className="w-20 px-2 py-1 text-right bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded font-semibold text-zinc-900 dark:text-zinc-100"
                  />
                  <span>€/pl.</span>
                </label>
              </div>
              <div className="text-[10px] text-zinc-500 dark:text-zinc-400 font-mono text-right">
                {activeSupplier.pricingMode === 'cut_to_size'
                  ? `Découpe à la cote : ${offer.pricePerM2Eur.toFixed(2)} €/m² + ${activeSupplier.cutToSize?.perPieceEur.toFixed(2)} €/pièce`
                  : `soit ${offer.pricePerM2Eur.toFixed(2)} €/m²`}
              </div>
            </div>
          );
        })}
      </div>

      {/* Detailed Cost Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-2 border-t border-zinc-100 dark:border-zinc-800">
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-3">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Panneaux bois</div>
          <div className="text-lg font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
            {cost.totalWoodEur.toFixed(2)} €
          </div>
        </div>
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-3">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {cost.cutToSize ? `Façonnage (${cost.totalCuts} pièces)` : `Découpes (${cost.totalCuts})`}
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
            {cost.cutServiceEur.toFixed(2)} €
          </div>
        </div>
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-3">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Placage chants</div>
          <div className="text-lg font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
            {cost.edgeBandingEur.toFixed(2)} €
          </div>
        </div>
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-3">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Quincaillerie &amp; LED</div>
          <div className="text-lg font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
            {cost.hardwareEur.toFixed(2)} €
          </div>
        </div>
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-3">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Poids / Chutes</div>
          <div className="text-lg font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
            {cost.estimatedWeightKg} kg · {cost.wastePercent}%
          </div>
        </div>
        <div className="bg-zinc-900 dark:bg-amber-600 text-white rounded-xl p-3">
          <div className="text-[11px] text-zinc-300 dark:text-white">Total TTC estimé</div>
          <div className="text-lg font-bold font-mono tabular-nums mt-0.5">
            {cost.totalProjectEur.toFixed(2)} €
          </div>
        </div>
      </div>
    </section>
  );
}
