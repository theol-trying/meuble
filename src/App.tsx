import { useCallback, useEffect, useMemo, useState } from 'react';
import { Printer, RotateCcw } from 'lucide-react';
import { CutlistAndNoticeSection } from './components/CutlistAndNoticeSection';
import { DimensionsTab } from './components/DimensionsTab';
import { MaterialsStylesTab } from './components/MaterialsStylesTab';
import {
  SuppliersAndCuttingSection,
  type HardwareComparisonRow,
  type SupplierComparisonRow,
} from './components/SuppliersAndCuttingSection';
import {
  buildCutList,
  calculateProjectCost,
  computeStructuralChecks,
  createDefaultConfig,
  distributeTotalWidthMm,
  getEffectiveModuleDims,
  validateConstraints,
} from './core/engine';
import { HARDWARE_SUPPLIERS_CATALOG, SUPPLIERS_CATALOG } from './core/materials';
import type {
  FurnitureConfig,
  HardwareSupplierId,
  HardwareSupplierProfile,
  SupplierId,
  SupplierProfile,
} from './core/types';
import { FurnitureScene } from './three/FurnitureScene';

const STORAGE_KEY = 'atelier_modul_3d_config_v1';

export default function App() {
  const [config, setConfig] = useState<FurnitureConfig>(() => {
    const fallback = createDefaultConfig();
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<FurnitureConfig>;
        if (parsed && Array.isArray(parsed.modules) && parsed.modules.length > 0) {
          return {
            ...fallback,
            ...parsed,
            selectedSupplier:
              parsed.selectedSupplier && parsed.selectedSupplier in SUPPLIERS_CATALOG
                ? parsed.selectedSupplier
                : fallback.selectedSupplier,
            selectedHardwareSupplier:
              parsed.selectedHardwareSupplier &&
              (parsed.selectedHardwareSupplier === 'same_as_wood' ||
                parsed.selectedHardwareSupplier in HARDWARE_SUPPLIERS_CATALOG)
                ? parsed.selectedHardwareSupplier
                : fallback.selectedHardwareSupplier,
          };
        }
      }
    } catch {
      // ignore storage errors
    }
    return fallback;
  });

  const [selectedModuleId, setSelectedModuleId] = useState<string>(() => config.modules[0]?.id ?? 'mod-1');
  const [activeTab, setActiveTab] = useState<'dimensions' | 'styles'>('dimensions');
  const [showDimensions, setShowDimensions] = useState<boolean>(true);

  const [suppliers, setSuppliers] = useState<Record<SupplierId, SupplierProfile>>(() =>
    structuredClone(SUPPLIERS_CATALOG),
  );
  const [hardwareSuppliers, setHardwareSuppliers] = useState<
    Record<Exclude<HardwareSupplierId, 'same_as_wood'>, HardwareSupplierProfile>
  >(() => structuredClone(HARDWARE_SUPPLIERS_CATALOG));
  const [fetchedAtIso, setFetchedAtIso] = useState<string>(SUPPLIERS_CATALOG.leroy_merlin.lastUpdatedIso);
  const [probeNotes, setProbeNotes] = useState<string[]>([]);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  // Persist locally
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // ignore
    }
  }, [config]);

  const fetchSupplierPrices = useCallback(async (refresh = false) => {
    setIsRefreshing(true);
    try {
      const res = await fetch(`/api/suppliers/prices${refresh ? '?refresh=1' : ''}`);
      if (res.ok) {
        const data = (await res.json()) as {
          suppliers: Record<SupplierId, SupplierProfile>;
          hardwareSuppliers?: Record<Exclude<HardwareSupplierId, 'same_as_wood'>, HardwareSupplierProfile>;
          fetchedAtIso: string;
          probeNotes?: string[];
        };
        if (data?.suppliers) {
          setSuppliers(data.suppliers);
          if (data.hardwareSuppliers) {
            setHardwareSuppliers(data.hardwareSuppliers);
          }
          setFetchedAtIso(data.fetchedAtIso);
          setProbeNotes(data.probeNotes ?? []);
        }
      }
    } catch {
      // Keep local verified catalog seamlessly if offline
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchSupplierPrices(false);
  }, [fetchSupplierPrices]);

  const cutList = useMemo(() => buildCutList(config), [config]);
  const structuralChecks = useMemo(() => computeStructuralChecks(config), [config]);
  const violations = useMemo(() => validateConstraints(config), [config]);

  const activeSupplier = suppliers[config.selectedSupplier] ?? suppliers.leroy_merlin;
  const activeHardwareOverride =
    config.selectedHardwareSupplier !== 'same_as_wood'
      ? hardwareSuppliers[config.selectedHardwareSupplier]?.tariff
      : undefined;

  const activeCost = useMemo(
    () => calculateProjectCost(config, cutList, activeSupplier, activeHardwareOverride),
    [config, cutList, activeSupplier, activeHardwareOverride],
  );

  const comparisons = useMemo<SupplierComparisonRow[]>(() => {
    const rows = (Object.keys(suppliers) as SupplierId[]).map((id) => {
      const sup = suppliers[id];
      const c = calculateProjectCost(config, cutList, sup, activeHardwareOverride);
      return {
        supplierId: id,
        supplierName: sup.name,
        category: sup.category,
        country: sup.country,
        liveStatus: sup.liveStatus,
        websiteUrl: sup.websiteUrl,
        totalProjectEur: c.totalProjectEur,
        totalWoodEur: c.totalWoodEur,
        cutServiceEur: c.cutServiceEur,
        hardwareEur: c.hardwareEur,
        boardsCount: c.boardsCount,
        wastePercent: c.wastePercent,
      };
    });
    return rows.sort((a, b) => a.totalProjectEur - b.totalProjectEur);
  }, [suppliers, config, cutList, activeHardwareOverride]);

  const hardwareComparisons = useMemo<HardwareComparisonRow[]>(() => {
    const sameCost = calculateProjectCost(config, cutList, activeSupplier, activeSupplier.hardware);
    const rows: HardwareComparisonRow[] = [
      {
        hardwareSupplierId: 'same_as_wood',
        name: `Même enseigne (${activeSupplier.name})`,
        subtitle: 'Commande groupée bois + quincaillerie',
        country: activeSupplier.country,
        websiteUrl: activeSupplier.websiteUrl,
        hardwareEur: sameCost.hardwareEur,
        finishEur: sameCost.finishEur,
        deliveryBaseEur: 0,
      },
    ];
    for (const hwId of Object.keys(hardwareSuppliers) as Array<Exclude<HardwareSupplierId, 'same_as_wood'>>) {
      const hw = hardwareSuppliers[hwId];
      const c = calculateProjectCost(config, cutList, activeSupplier, hw.tariff);
      rows.push({
        hardwareSupplierId: hwId,
        name: hw.name,
        subtitle: hw.tagline,
        country: hw.country,
        websiteUrl: hw.websiteUrl,
        hardwareEur: c.hardwareEur,
        finishEur: c.finishEur,
        deliveryBaseEur: hw.deliveryBaseEur,
      });
    }
    return rows;
  }, [config, cutList, activeSupplier, hardwareSuppliers]);

  const handleDistributeTotal = (targetTotalMm: number) => {
    setConfig((prev) => ({
      ...prev,
      totalWidthMm: targetTotalMm,
      modules: distributeTotalWidthMm(prev.modules, targetTotalMm),
    }));
  };

  const handleOverridePrice = (zone: 'visible' | 'front' | 'hidden', pricePerBoardEur: number) => {
    const matId =
      zone === 'visible'
        ? config.visibleMaterialId
        : zone === 'front'
          ? config.frontMaterialId
          : config.hiddenMaterialId;
    setSuppliers((prev) => {
      const sup = prev[config.selectedSupplier];
      const offer = sup.offers[matId];
      const areaM2 = (offer.boardLengthMm / 1000) * (offer.boardWidthMm / 1000);
      return {
        ...prev,
        [config.selectedSupplier]: {
          ...sup,
          offers: {
            ...sup.offers,
            [matId]: {
              ...offer,
              pricePerBoardEur: Math.max(0.5, pricePerBoardEur),
              pricePerM2Eur: Math.round((Math.max(0.5, pricePerBoardEur) / areaM2) * 100) / 100,
            },
          },
        },
      };
    });
  };

  const totalActualW = config.modules.reduce((acc, m) => acc + getEffectiveModuleDims(m, config).widthMm, 0);

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F5F1] text-zinc-900">
      {/* Clean 3-Zone Top Bar */}
      <header className="bg-white border-b border-zinc-200 no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#studio-3d"
            className="text-base sm:text-lg font-bold tracking-tight text-zinc-950 whitespace-nowrap shrink-0"
          >
            Atelier Modul’3D
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-600">
            <a href="#studio-3d" className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0">
              Studio 3D
            </a>
            <a href="#tarifs-tiers" className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0">
              Tarifs tiers
            </a>
            <a href="#debit-planches" className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0">
              Calepinage
            </a>
            <a href="#notice-montage" className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0">
              Notice &amp; Débit
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                delete document.body.dataset.printMode;
                window.print();
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-zinc-900 rounded-lg hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Exporter PDF</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-8 flex-1">
        {/* Hero / Workbench Split: Unobstructed Isometric 3D Stage + Precision Configurator */}
        <section id="studio-3d" className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
          {/* Left/Main 3D Stage (7 cols on xl) */}
          <div className="xl:col-span-7 flex flex-col gap-4 min-h-[480px] xl:min-h-[680px]">
            <div className="flex-1 flex flex-col">
              <FurnitureScene
                config={config}
                selectedModuleId={selectedModuleId}
                onSelectModule={setSelectedModuleId}
                showDimensions={showDimensions}
                onToggleDimensions={() => setShowDimensions((s) => !s)}
              />
            </div>

            {/* KPI Summary Strip directly beneath 3D Viewport */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white border border-zinc-200 rounded-2xl p-4">
              <div>
                <div className="text-[11px] text-zinc-500">Encombrement exact</div>
                <div className="text-sm font-bold font-mono tabular-nums text-zinc-950 mt-0.5">
                  {totalActualW} × {config.defaultDepthMm} × {config.defaultHeightMm + (config.baseStyle === 'suspendu' ? 0 : config.baseHeightMm)} mm
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">Estimation {activeSupplier.name}</div>
                <div className="text-sm font-bold font-mono tabular-nums text-zinc-950 mt-0.5" data-testid="live-total-price">
                  {activeCost.totalProjectEur.toFixed(2)} € TTC
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">Débit &amp; Chutes</div>
                <div className="text-sm font-bold font-mono tabular-nums text-zinc-950 mt-0.5">
                  {activeCost.boardsCount} panneau{activeCost.boardsCount > 1 ? 'x' : ''} · {activeCost.wastePercent}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">Masse estimée</div>
                <div className="text-sm font-bold font-mono tabular-nums text-zinc-950 mt-0.5">
                  {activeCost.estimatedWeightKg} kg
                </div>
              </div>
            </div>
          </div>

          {/* Right Configurator Workbench (5 cols on xl) */}
          <aside className="xl:col-span-5 bg-white border border-zinc-200 rounded-2xl p-3.5 sm:p-5 flex flex-col gap-5 no-print min-w-0">
            <div className="flex items-center justify-between gap-2 sm:gap-3">
              <div className="flex items-center gap-1 p-1 bg-zinc-100 rounded-lg flex-1 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('dimensions')}
                  className={`flex-1 min-w-0 px-2 sm:px-3 py-2 text-[11px] sm:text-xs font-semibold rounded-md transition-colors cursor-pointer truncate ${
                    activeTab === 'dimensions'
                      ? 'bg-white text-zinc-950 shadow-xs'
                      : 'text-zinc-600 hover:text-zinc-950'
                  }`}
                >
                  Dimensions &amp; Contraintes
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('styles')}
                  className={`flex-1 min-w-0 px-2 sm:px-3 py-2 text-[11px] sm:text-xs font-semibold rounded-md transition-colors cursor-pointer truncate ${
                    activeTab === 'styles'
                      ? 'bg-white text-zinc-950 shadow-xs'
                      : 'text-zinc-600 hover:text-zinc-950'
                  }`}
                >
                  Matériaux &amp; Styles
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  const fresh = createDefaultConfig();
                  setConfig(fresh);
                  setSelectedModuleId(fresh.modules[0].id);
                }}
                aria-label="Réinitialiser la configuration"
                title="Réinitialiser"
                className="p-2 rounded-lg border border-zinc-200 text-zinc-600 hover:text-zinc-950 hover:bg-zinc-50 transition-colors cursor-pointer shrink-0"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1">
              {activeTab === 'dimensions' ? (
                <DimensionsTab
                  config={config}
                  selectedModuleId={selectedModuleId}
                  onSelectModule={setSelectedModuleId}
                  onChangeConfig={setConfig}
                  onDistributeTotal={handleDistributeTotal}
                  structuralChecks={structuralChecks}
                  violations={violations}
                />
              ) : (
                <MaterialsStylesTab
                  config={config}
                  selectedModuleId={selectedModuleId}
                  onSelectModule={setSelectedModuleId}
                  onChangeConfig={setConfig}
                />
              )}
            </div>
          </aside>
        </section>

        {/* Third-Party Supplier Pricing & 2D Board Packing */}
        <SuppliersAndCuttingSection
          config={config}
          cost={activeCost}
          suppliers={suppliers}
          hardwareSuppliers={hardwareSuppliers}
          comparisons={comparisons}
          hardwareComparisons={hardwareComparisons}
          fetchedAtIso={fetchedAtIso}
          probeNotes={probeNotes}
          isRefreshing={isRefreshing}
          onRefreshPrices={() => void fetchSupplierPrices(true)}
          onSelectSupplier={(id) => setConfig((prev) => ({ ...prev, selectedSupplier: id }))}
          onSelectHardwareSupplier={(id) =>
            setConfig((prev) => ({ ...prev, selectedHardwareSupplier: id }))
          }
          onChangeKerf={(kerfMm) => setConfig((prev) => ({ ...prev, sawKerfMm: kerfMm }))}
          onOverridePrice={handleOverridePrice}
        />

        {/* Cutlist Table & IKEA-style Illustrated Notice */}
        <CutlistAndNoticeSection config={config} cutList={cutList} cost={activeCost} />
      </main>

      <footer className="border-t border-zinc-200 bg-white py-5 px-4 sm:px-6 lg:px-8 text-xs text-zinc-500 no-print">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>Atelier Modul’3D — Configurateur paramétrique sur mesure au millimètre près</span>
          <span>Prêt pour déploiement GitHub &amp; Render (Node.js + Express + Three.js)</span>
        </div>
      </footer>
    </div>
  );
}
