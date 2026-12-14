import { useState } from 'react';
import { ExternalLink, RefreshCw, Wrench } from 'lucide-react';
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
  liveStatus: 'live' | 'catalog';
  websiteUrl: string;
  totalProjectEur: number;
  totalWoodEur: number;
  cutServiceEur: number;
  hardwareEur: number;
  boardsCount: number;
  wastePercent: number;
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
  fetchedAtIso: string;
  probeNotes: string[];
  isRefreshing: boolean;
  onRefreshPrices: () => void;
  onSelectSupplier: (id: SupplierId) => void;
  onSelectHardwareSupplier: (id: HardwareSupplierId) => void;
  onChangeKerf: (kerfMm: number) => void;
  onOverridePrice: (zone: 'visible' | 'front' | 'hidden', pricePerBoardEur: number) => void;
}

export function SuppliersAndCuttingSection({
  config,
  cost,
  suppliers,
  hardwareSuppliers,
  comparisons,
  hardwareComparisons,
  fetchedAtIso,
  probeNotes,
  isRefreshing,
  onRefreshPrices,
  onSelectSupplier,
  onSelectHardwareSupplier,
  onChangeKerf,
  onOverridePrice,
}: SuppliersAndCuttingSectionProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | SupplierCategory>('all');

  const activeSupplier = suppliers[config.selectedSupplier] ?? suppliers.leroy_merlin;
  const visOffer = activeSupplier.offers[config.visibleMaterialId];
  const frontOffer = activeSupplier.offers[config.frontMaterialId];
  const hidOffer = activeSupplier.offers[config.hiddenMaterialId];

  const filteredComparisons =
    categoryFilter === 'all' ? comparisons : comparisons.filter((r) => r.category === categoryFilter);

  const formattedTime = (() => {
    try {
      return new Date(fetchedAtIso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '--:--';
    }
  })();

  const activeHwLabel =
    config.selectedHardwareSupplier === 'same_as_wood'
      ? `Même enseigne (${activeSupplier.name})`
      : (hardwareSuppliers[config.selectedHardwareSupplier]?.name ?? activeSupplier.name);

  return (
    <section
      id="tarifs-tiers"
      className="bg-white border border-zinc-200 rounded-2xl p-6 lg:p-8 space-y-6 print-break-inside-avoid"
    >
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-zinc-200 pb-5">
        <div>
          <div className="text-xs font-medium text-zinc-500">
            Comparateur France &amp; Europe · {comparisons.length} marchands bois + {hardwareComparisons.length} sources quincaillerie · Relevé {formattedTime}
          </div>
          <h2 className="text-xl lg:text-2xl font-bold text-zinc-900 mt-1">
            Tarifs marchands tiers, quincaillerie séparée &amp; débit
          </h2>
          <p className="text-sm text-zinc-600 mt-1">
            Comparez GSB, découpeurs en ligne FR/EU et négoces pro pour le bois, et achetez la quincaillerie séparément si souhaité.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 no-print">
          <label className="flex items-center gap-2 text-xs text-zinc-700 bg-zinc-50 border border-zinc-200 px-3 py-2 rounded-lg">
            <span>Trait de scie</span>
            <input
              type="number"
              min={0}
              max={6}
              step={1}
              value={config.sawKerfMm}
              aria-label="Trait de scie en millimètres"
              onChange={(e) => onChangeKerf(Math.max(0, Math.min(6, Number(e.target.value) || 0)))}
              className="w-12 px-1.5 py-0.5 text-xs font-mono font-semibold text-right bg-white border border-zinc-300 rounded"
            />
            <span className="font-mono text-zinc-500">mm</span>
          </label>

          <button
            type="button"
            onClick={onRefreshPrices}
            disabled={isRefreshing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{isRefreshing ? 'Interrogation en cours...' : 'Actualiser tarifs tiers'}</span>
          </button>
        </div>
      </div>

      {/* Category Filter for Wood Suppliers */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 bg-zinc-100 p-1 rounded-lg">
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
                categoryFilter === tab.id ? 'bg-zinc-900 text-white' : 'text-zinc-700 hover:text-zinc-950'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="text-xs text-zinc-500">
          Quincaillerie active : <strong className="text-zinc-900">{activeHwLabel}</strong>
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
                active ? 'border-zinc-900 bg-zinc-50' : 'border-zinc-200 bg-white hover:border-zinc-300'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-bold text-zinc-900">{row.supplierName}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600 border border-zinc-200">
                        {row.country}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">
                      {idx === 0 && categoryFilter === 'all' ? 'Meilleur total estimé · ' : ''}
                      {profile.tagline}
                    </div>
                  </div>
                  <a
                    href={row.websiteUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Ouvrir ${row.supplierName}`}
                    className="text-zinc-400 hover:text-zinc-800 p-1 shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>

                <div className="pt-1">
                  <div className="text-2xl font-bold font-mono tabular-nums text-zinc-950">
                    {row.totalProjectEur.toFixed(2)} €
                  </div>
                  <div className="text-[11px] text-zinc-500 font-mono tabular-nums mt-0.5">
                    Bois {row.totalWoodEur.toFixed(0)} € · Coupes {row.cutServiceEur.toFixed(1)} € · Quinc.{' '}
                    {row.hardwareEur.toFixed(0)} €
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200/80">
                <span className="text-[11px] font-mono text-zinc-600 tabular-nums">
                  {row.boardsCount} pan. · {row.wastePercent}% chute
                </span>
                <button
                  type="button"
                  onClick={() => onSelectSupplier(row.supplierId)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-800 hover:bg-zinc-200'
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
      <div className="border border-zinc-200 rounded-xl p-4 bg-zinc-50/60 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-zinc-700" />
            <div>
              <h3 className="text-sm font-bold text-zinc-900">
                Quincaillerie &amp; ferrures (commande groupée ou site spécialisé à part)
              </h3>
              <p className="text-[11px] text-zinc-500">
                Charnières Blum/Häfele, coulisses sortie totale, vérins, poignées, pieds et éclairage LED.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
          {hardwareComparisons.map((hw) => {
            const selected = config.selectedHardwareSupplier === hw.hardwareSupplierId;
            return (
              <div
                key={hw.hardwareSupplierId}
                className={`rounded-lg border p-3 flex flex-col justify-between gap-2.5 transition-colors ${
                  selected ? 'border-zinc-900 bg-white shadow-xs' : 'border-zinc-200 bg-white/70 hover:border-zinc-300'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-start justify-between gap-1">
                    <div className="text-xs font-bold text-zinc-900 leading-tight">{hw.name}</div>
                    {hw.websiteUrl && (
                      <a
                        href={hw.websiteUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Ouvrir ${hw.name}`}
                        className="text-zinc-400 hover:text-zinc-800 shrink-0"
                      >
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-500 line-clamp-2">{hw.subtitle}</div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-bold font-mono tabular-nums text-zinc-950">
                      {hw.hardwareEur.toFixed(2)} €
                    </span>
                    <span className="text-[10px] font-mono text-zinc-500">
                      +{hw.deliveryBaseEur.toFixed(0)}€ livr.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectHardwareSupplier(hw.hardwareSupplierId)}
                    className={`w-full py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                      selected ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-800 hover:bg-zinc-200'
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

      {/* Price Source Transparency & Manual Price Override */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 bg-zinc-50 border border-zinc-200 rounded-xl p-4">
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-800">Visible : {visOffer.productName}</span>
            <span className="text-[11px] text-zinc-500">
              {visOffer.sourceMode === 'live_fetch' ? 'Direct' : 'Catalogue'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-600 font-mono">
            <span>
              {visOffer.boardLengthMm}×{visOffer.boardWidthMm}×{visOffer.thicknessMm} mm
            </span>
            <label className="flex items-center gap-1">
              <input
                type="number"
                step="0.1"
                min={1}
                value={visOffer.pricePerBoardEur}
                aria-label="Prix planche visible en euros"
                onChange={(e) => onOverridePrice('visible', Number(e.target.value) || 0)}
                className="w-20 px-2 py-1 text-right bg-white border border-zinc-300 rounded font-semibold text-zinc-900"
              />
              <span>€/pl.</span>
            </label>
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-800">Façades : {frontOffer.productName}</span>
            <span className="text-[11px] text-zinc-500">
              {frontOffer.sourceMode === 'live_fetch' ? 'Direct' : 'Catalogue'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-600 font-mono">
            <span>
              {frontOffer.boardLengthMm}×{frontOffer.boardWidthMm}×{frontOffer.thicknessMm} mm
            </span>
            <label className="flex items-center gap-1">
              <input
                type="number"
                step="0.1"
                min={1}
                value={frontOffer.pricePerBoardEur}
                aria-label="Prix planche façades en euros"
                onChange={(e) => onOverridePrice('front', Number(e.target.value) || 0)}
                className="w-20 px-2 py-1 text-right bg-white border border-zinc-300 rounded font-semibold text-zinc-900"
              />
              <span>€/pl.</span>
            </label>
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-800">Caché : {hidOffer.productName}</span>
            <span className="text-[11px] text-zinc-500">
              {hidOffer.sourceMode === 'live_fetch' ? 'Direct' : 'Catalogue'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-600 font-mono">
            <span>
              {hidOffer.boardLengthMm}×{hidOffer.boardWidthMm}×{hidOffer.thicknessMm} mm
            </span>
            <label className="flex items-center gap-1">
              <input
                type="number"
                step="0.1"
                min={1}
                value={hidOffer.pricePerBoardEur}
                aria-label="Prix planche cachée en euros"
                onChange={(e) => onOverridePrice('hidden', Number(e.target.value) || 0)}
                className="w-20 px-2 py-1 text-right bg-white border border-zinc-300 rounded font-semibold text-zinc-900"
              />
              <span>€/pl.</span>
            </label>
          </div>
        </div>
      </div>

      {probeNotes.length > 0 && (
        <div className="text-[11px] text-zinc-500 flex flex-wrap gap-x-4 gap-y-1">
          <span>Sources :</span>
          {probeNotes.map((note, idx) => (
            <span key={idx}>{note}</span>
          ))}
        </div>
      )}

      {/* Detailed Cost Summary + 2D Board Packing Plan */}
      <div id="debit-planches" className="border-t border-zinc-200 pt-6 space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="border border-zinc-200 rounded-xl p-3">
            <div className="text-[11px] text-zinc-500">Panneaux bois</div>
            <div className="text-lg font-bold font-mono tabular-nums text-zinc-900 mt-0.5">
              {cost.totalWoodEur.toFixed(2)} €
            </div>
          </div>
          <div className="border border-zinc-200 rounded-xl p-3">
            <div className="text-[11px] text-zinc-500">Découpes ({cost.totalCuts})</div>
            <div className="text-lg font-bold font-mono tabular-nums text-zinc-900 mt-0.5">
              {cost.cutServiceEur.toFixed(2)} €
            </div>
          </div>
          <div className="border border-zinc-200 rounded-xl p-3">
            <div className="text-[11px] text-zinc-500">Placage chants</div>
            <div className="text-lg font-bold font-mono tabular-nums text-zinc-900 mt-0.5">
              {cost.edgeBandingEur.toFixed(2)} €
            </div>
          </div>
          <div className="border border-zinc-200 rounded-xl p-3">
            <div className="text-[11px] text-zinc-500">Quincaillerie &amp; LED</div>
            <div className="text-lg font-bold font-mono tabular-nums text-zinc-900 mt-0.5">
              {cost.hardwareEur.toFixed(2)} €
            </div>
          </div>
          <div className="border border-zinc-200 rounded-xl p-3">
            <div className="text-[11px] text-zinc-500">Poids / Chutes</div>
            <div className="text-lg font-bold font-mono tabular-nums text-zinc-900 mt-0.5">
              {cost.estimatedWeightKg} kg · {cost.wastePercent}%
            </div>
          </div>
          <div className="bg-zinc-900 text-white rounded-xl p-3">
            <div className="text-[11px] text-zinc-300">Total TTC estimé</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-0.5">
              {cost.totalProjectEur.toFixed(2)} €
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <div className="text-xs font-semibold text-zinc-800">
            Calepinage optimisé des panneaux ({cost.boardsCount} panneau{cost.boardsCount > 1 ? 'x' : ''})
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {cost.packedBoards.map((board) => {
              const pct = Math.round(board.usedAreaRatio * 100);
              return (
                <div key={board.boardIndex} className="border border-zinc-200 rounded-xl p-3.5 space-y-2.5 bg-zinc-50/50">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-zinc-900">
                      Panneau #{board.boardIndex} · {board.materialName} ({board.thicknessMm} mm)
                    </span>
                    <span className="font-mono text-zinc-600 tabular-nums">
                      {board.boardLengthMm}×{board.boardWidthMm} mm · {pct}% utile
                    </span>
                  </div>

                  {board.strips.map((strip) => (
                    <div key={strip.stripIndex} className="space-y-1">
                      <div className="w-full h-6 bg-zinc-200 rounded overflow-hidden flex border border-zinc-300">
                        {strip.items.map((item, iIdx) => {
                          const wPct = Math.max(4, (item.lengthMm / strip.capacityMm) * 100);
                          return (
                            <div
                              key={`${item.code}-${iIdx}`}
                              style={{ width: `${wPct}%` }}
                              title={`${item.code}: ${item.label} (${item.lengthMm}×${item.widthMm} mm)`}
                              className="h-full bg-amber-100 border-r border-zinc-400 flex items-center justify-center text-[10px] font-mono font-semibold text-zinc-900 px-1 truncate"
                            >
                              {item.code}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
