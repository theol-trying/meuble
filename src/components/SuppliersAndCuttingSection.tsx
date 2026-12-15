import { useState } from 'react';
import { ArrowLeftRight, ExternalLink, FileSpreadsheet, MapPin, RefreshCw, Wrench } from 'lucide-react';
import type {
  CostBreakdown,
  FurnitureConfig,
  HardwareSupplierId,
  HardwareSupplierProfile,
  LocalStoreProfile,
  RefreshQueueJob,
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
  postalCode: string;
  cityLabel: string;
  localStores: LocalStoreProfile[];
  selectedStoreId: string;
  queueJob: RefreshQueueJob | null;
  onChangePostalCode: (postalCode: string) => void;
  onSelectLocalStore: (store: LocalStoreProfile) => void;
  onQueueRefresh: () => void;
  onImportCsvFeed: (supplierId: SupplierId, csvText: string) => Promise<void>;
  onSelectSupplier: (id: SupplierId) => void;
  onSelectHardwareSupplier: (id: HardwareSupplierId) => void;
  onChangeKerf: (kerfMm: number) => void;
  onOverridePrice: (zone: 'visible' | 'front' | 'hidden', pricePerBoardEur: number) => void;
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
  fetchedAtIso,
  probeNotes,
  isRefreshing,
  postalCode,
  cityLabel,
  localStores,
  selectedStoreId,
  queueJob,
  onChangePostalCode,
  onSelectLocalStore,
  onQueueRefresh,
  onImportCsvFeed,
  onSelectSupplier,
  onSelectHardwareSupplier,
  onChangeKerf,
  onOverridePrice,
  onOpenComparator,
  readOnly = false,
}: SuppliersAndCuttingSectionProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | SupplierCategory>('all');
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [csvDraft, setCsvDraft] = useState(
    'pin_brut;16.90;24\nchene_massif;74.50;12\ncontreplaque_bouleau;64.00;18',
  );

  const activeSupplier = suppliers[config.selectedSupplier] ?? suppliers.leroy_merlin;
  const visOffer = activeSupplier.offers[config.visibleMaterialId];
  const frontOffer = activeSupplier.offers[config.frontMaterialId];
  const hidOffer = activeSupplier.offers[config.hiddenMaterialId];

  const activeStore =
    localStores.find((s) => s.storeId === selectedStoreId) ??
    localStores.find((s) => s.supplierId === config.selectedSupplier) ??
    localStores[0];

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

  const renderStockPill = (matId: FurnitureConfig['visibleMaterialId']) => {
    const info = activeStore?.stockByMaterial[matId];
    if (!info) return null;
    const tone =
      info.status === 'in_stock'
        ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
        : info.status === 'low_stock'
          ? 'text-amber-800 bg-amber-50 border-amber-200'
          : 'text-zinc-600 bg-zinc-100 border-zinc-200';
    return (
      <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${tone}`}>
        {info.delayLabel}
      </span>
    );
  };

  return (
    <section
      id="tarifs-tiers"
      className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 lg:p-8 space-y-6 print-break-inside-avoid"
    >
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-5">
        <div>
          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Comparateur France &amp; Europe · {comparisons.length} marchands bois + {hardwareComparisons.length} sources quincaillerie · Relevé {formattedTime}
          </div>
          <h2 className="text-xl lg:text-2xl font-bold text-zinc-900 dark:text-zinc-50 mt-1">
            Tarifs locaux par code postal &amp; stocks dépôt
          </h2>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
            Synchronisez les tarifs et stocks d’un magasin proche ou importez un flux CSV marchand.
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
            onClick={() => setShowCsvModal((s) => !s)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-50 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Flux CSV</span>
          </button>

          <button
            type="button"
            onClick={onQueueRefresh}
            disabled={isRefreshing || (queueJob !== null && queueJob.status !== 'completed')}
            data-testid="btn-sync-queue"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-zinc-900 dark:bg-amber-600 text-white hover:opacity-90 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>
              {queueJob && queueJob.status !== 'completed'
                ? `File serveur (${queueJob.progressPercent}%)...`
                : 'Synchroniser tarifs & stocks'}
            </span>
          </button>
        </div>
      </div>

      {/* Postal Code + Local Store Selector Bar */}
      <div className="bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 space-y-3 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              <MapPin className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
              <span>Code postal / Dépôt local :</span>
            </div>
            <input
              type="text"
              maxLength={5}
              value={postalCode}
              aria-label="Code postal du magasin local"
              onChange={(e) => onChangePostalCode(e.target.value)}
              placeholder="75013"
              data-testid="input-postal-code"
              className="w-24 px-2.5 py-1.5 text-xs font-mono font-bold bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100"
            />
            <span className="text-xs text-zinc-600 dark:text-zinc-400 font-medium">{cityLabel}</span>
            <div className="flex items-center gap-1">
              {['75013', '69100', '33700', '59650'].map((cp) => (
                <button
                  key={cp}
                  type="button"
                  onClick={() => onChangePostalCode(cp)}
                  className={`px-2 py-1 text-[11px] font-mono rounded border cursor-pointer ${
                    postalCode === cp
                      ? 'bg-zinc-900 dark:bg-amber-600 text-white border-zinc-900 dark:border-amber-600'
                      : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  {cp}
                </button>
              ))}
            </div>
          </div>

          {queueJob && (
            <div className="text-xs text-zinc-700 dark:text-zinc-300 font-mono" data-testid="queue-job-status">
              File {queueJob.status === 'completed' ? 'terminée' : 'active'} : {queueJob.completedTasks}/{queueJob.totalTasks} enseignes ({queueJob.progressPercent}%)
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {localStores.map((st) => {
            const isSel = st.storeId === activeStore?.storeId;
            const visStock = st.stockByMaterial[config.visibleMaterialId];
            return (
              <button
                key={st.storeId}
                type="button"
                onClick={() => onSelectLocalStore(st)}
                className={`text-left rounded-lg border p-2.5 transition-colors cursor-pointer ${
                  isSel
                    ? 'border-zinc-900 dark:border-amber-500 bg-white dark:bg-zinc-900 shadow-2xs'
                    : 'border-zinc-200 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/50 hover:border-zinc-300 dark:hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">{st.storeName}</span>
                  <span className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 shrink-0">
                    {st.distanceKm > 0 ? `${st.distanceKm} km` : 'Livraison'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1 mt-1.5 text-[11px]">
                  <span className="text-zinc-600 dark:text-zinc-400">{st.pickupDelay}</span>
                  {visStock && (
                    <span
                      className={`font-medium px-1.5 py-0.5 rounded text-[10px] ${
                        visStock.status === 'in_stock'
                          ? 'bg-emerald-50 text-emerald-800'
                          : visStock.status === 'low_stock'
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-zinc-100 text-zinc-600'
                      }`}
                    >
                      {visStock.status === 'in_stock'
                        ? `${visStock.qtyAvailable} disp.`
                        : visStock.status === 'low_stock'
                          ? `${visStock.qtyAvailable} rest.`
                          : 'Commande'}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {showCsvModal && (
          <div className="bg-white border border-zinc-300 rounded-lg p-3 space-y-2">
            <div className="text-xs font-semibold text-zinc-900">
              Importer un flux CSV marchand ({activeSupplier.name}) — format : <code className="font-mono">materialId;prixPlancheEur;stockQté</code>
            </div>
            <textarea
              rows={3}
              value={csvDraft}
              onChange={(e) => setCsvDraft(e.target.value)}
              className="w-full font-mono text-xs p-2 border border-zinc-300 rounded-md"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCsvModal(false)}
                className="px-3 py-1 text-xs rounded border border-zinc-200 text-zinc-700 cursor-pointer"
              >
                Fermer
              </button>
              <button
                type="button"
                onClick={() => {
                  void onImportCsvFeed(activeSupplier.id, csvDraft);
                  setShowCsvModal(false);
                }}
                className="px-3 py-1 text-xs font-semibold rounded bg-zinc-900 text-white cursor-pointer"
              >
                Appliquer flux au magasin
              </button>
            </div>
          </div>
        )}
      </div>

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
                    Bois {row.totalWoodEur.toFixed(0)} € · Coupes {row.cutServiceEur.toFixed(1)} € · Quinc.{' '}
                    {row.hardwareEur.toFixed(0)} €
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200/80 dark:border-zinc-800">
                <span className="text-[11px] font-mono text-zinc-600 dark:text-zinc-400 tabular-nums">
                  {row.boardsCount} pan. · {row.wastePercent}% chute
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

      {/* Price Source Transparency, Store Stock & Manual Price Override */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 truncate">Visible : {visOffer.productName}</span>
            {renderStockPill(config.visibleMaterialId)}
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-600 dark:text-zinc-400 font-mono">
            <span>
              {visOffer.boardLengthMm}×{visOffer.boardWidthMm}×{visOffer.thicknessMm} mm
            </span>
            <label className="flex items-center gap-1">
              <input
                type="number"
                step="0.1"
                min={1}
                disabled={readOnly}
                value={visOffer.pricePerBoardEur}
                aria-label="Prix planche visible en euros"
                onChange={(e) => onOverridePrice('visible', Number(e.target.value) || 0)}
                className="w-20 px-2 py-1 text-right bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded font-semibold text-zinc-900 dark:text-zinc-100"
              />
              <span>€/pl.</span>
            </label>
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 truncate">Façades : {frontOffer.productName}</span>
            {renderStockPill(config.frontMaterialId)}
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-600 dark:text-zinc-400 font-mono">
            <span>
              {frontOffer.boardLengthMm}×{frontOffer.boardWidthMm}×{frontOffer.thicknessMm} mm
            </span>
            <label className="flex items-center gap-1">
              <input
                type="number"
                step="0.1"
                min={1}
                disabled={readOnly}
                value={frontOffer.pricePerBoardEur}
                aria-label="Prix planche façades en euros"
                onChange={(e) => onOverridePrice('front', Number(e.target.value) || 0)}
                className="w-20 px-2 py-1 text-right bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded font-semibold text-zinc-900 dark:text-zinc-100"
              />
              <span>€/pl.</span>
            </label>
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 truncate">Caché : {hidOffer.productName}</span>
            {renderStockPill(config.hiddenMaterialId)}
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-600 dark:text-zinc-400 font-mono">
            <span>
              {hidOffer.boardLengthMm}×{hidOffer.boardWidthMm}×{hidOffer.thicknessMm} mm
            </span>
            <label className="flex items-center gap-1">
              <input
                type="number"
                step="0.1"
                min={1}
                disabled={readOnly}
                value={hidOffer.pricePerBoardEur}
                aria-label="Prix planche cachée en euros"
                onChange={(e) => onOverridePrice('hidden', Number(e.target.value) || 0)}
                className="w-20 px-2 py-1 text-right bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded font-semibold text-zinc-900 dark:text-zinc-100"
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

      {/* Detailed Cost Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-2 border-t border-zinc-100 dark:border-zinc-800">
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-3">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Panneaux bois</div>
          <div className="text-lg font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
            {cost.totalWoodEur.toFixed(2)} €
          </div>
        </div>
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-3">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Découpes ({cost.totalCuts})</div>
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
          <div className="text-[11px] text-zinc-300 dark:text-amber-100">Total TTC estimé</div>
          <div className="text-lg font-bold font-mono tabular-nums mt-0.5">
            {cost.totalProjectEur.toFixed(2)} €
          </div>
        </div>
      </div>
    </section>
  );
}
