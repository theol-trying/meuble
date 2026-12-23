import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeftRight,
  Copy,
  FolderOpen,
  Lock,
  Moon,
  Printer,
  Redo2,
  RotateCcw,
  Sun,
  Undo2,
  User,
} from 'lucide-react';
import { DimensionsTab } from './components/DimensionsTab';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MaterialsStylesTab } from './components/MaterialsStylesTab';
import { RoomAndArBar } from './components/RoomAndArBar';
import type { HardwareComparisonRow, SupplierComparisonRow } from './components/SuppliersAndCuttingSection';
import {
  buildCutList,
  calculateProjectCost,
  computeDeliveryPassageCheck,
  computeStructuralChecks,
  createDefaultConfig,
  distributeTotalWidthMm,
  mountedDimensionsMm,
  validateConstraints,
} from './core/engine';
import { CATALOG_PRICE_BASIS_ISO, HARDWARE_SUPPLIERS_CATALOG } from './core/materials';
import { computeInteractiveNesting, nestingCollisionWarning, nestingInputSignature } from './core/nesting';
import { normalizeConfig, normalizeRoomContext, normalizeSavedProject, withoutRoomPhoto } from './core/sanitize';
import { createDefaultRoomContext, evaluateRoomCollisions } from './core/roomCollision';
import type {
  FurnitureConfig,
  HardwareSupplierId,
  ManualPieceOverride,
  ProjectCategory,
  RoomContextConfig,
  SavedProject,
  SharedProjectSnapshot,
  SupplierId,
} from './core/types';
import { useConfigHistory } from './hooks/useConfigHistory';
import { usePriceOverrides } from './hooks/usePriceOverrides';
import { useOffcutStock } from './hooks/useOffcutStock';
import { useProjectLibrary, useServerHealth } from './hooks/useProjectLibrary';
import { apiUrl, fetchWithWakeRetry, isWakingResponse, ServerUnreachableError } from './lib/apiBase';
import {
  randomHexId,
  readJson,
  readString,
  STORAGE_KEYS,
  triggerBlobDownload,
  writeJson,
  writeString,
} from './lib/browserStorage';
import {
  decodeLegacyPayload,
  decodeSharePayload,
  encodeSharePayload,
  readShareLocation,
} from './lib/share';
import { BEFORE_AUTO_RELOAD, reloadKeepingTab, saveTabState, takeTabState } from './lib/tabState';
import type { SceneExportHandlers } from './three/FurnitureScene';

const FurnitureScene = lazy(() =>
  import('./three/FurnitureScene').then((m) => ({ default: m.FurnitureScene })),
);
// Onglets et fenêtres chargés à part : le Studio 3D s'affiche sans attendre leur code.
const SuppliersAndCuttingSection = lazy(() =>
  import('./components/SuppliersAndCuttingSection').then((m) => ({ default: m.SuppliersAndCuttingSection })),
);
const InteractiveNestingBoard = lazy(() =>
  import('./components/InteractiveNestingBoard').then((m) => ({ default: m.InteractiveNestingBoard })),
);
const OrderAssistantSection = lazy(() =>
  import('./components/OrderAssistantSection').then((m) => ({ default: m.OrderAssistantSection })),
);
const CutlistAndNoticeSection = lazy(() =>
  import('./components/CutlistAndNoticeSection').then((m) => ({ default: m.CutlistAndNoticeSection })),
);
const DrillingTemplatesSection = lazy(() =>
  import('./components/DrillingTemplatesSection').then((m) => ({ default: m.DrillingTemplatesSection })),
);
const ProjectLibraryModal = lazy(() =>
  import('./components/ProjectLibraryModal').then((m) => ({ default: m.ProjectLibraryModal })),
);
const VariantComparatorModal = lazy(() =>
  import('./components/VariantComparatorModal').then((m) => ({ default: m.VariantComparatorModal })),
);

function TabFallback() {
  return (
    <div className="min-h-[200px] rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center justify-center text-xs text-zinc-500">
      Chargement…
    </div>
  );
}

type WorkspaceTab = 'studio' | 'suppliers' | 'nesting' | 'docs';

/** Projet auquel appartient le meuble affiché (null : jamais enregistré). */
interface EditingSession {
  projectId: string | null;
  /** Pièce (murs, prises, photo) au moment où l'on a quitté ce meuble : « Annuler » la rend avec lui. */
  roomContext?: RoomContextConfig;
}

/** Déplacements faits à la main sur le calepinage, valables pour les seules pièces d'alors. */
interface ManualNesting {
  signature: string | null;
  overrides: Record<string, ManualPieceOverride>;
}

const NO_OVERRIDES: Record<string, ManualPieceOverride> = {};
const NO_MANUAL_NESTING: ManualNesting = { signature: null, overrides: NO_OVERRIDES };

type GrainLocks = Record<'visible' | 'front' | 'hidden', boolean>;
const DEFAULT_GRAIN_LOCKS: GrainLocks = { visible: true, front: true, hidden: false };

/** Reprise après un rechargement automatique (hors du composant : lue une seule fois). */
const resumed = takeTabState();
const resumedProjectId = typeof resumed.projectId === 'string' ? resumed.projectId : null;
const resumedGrainLocks = { ...DEFAULT_GRAIN_LOCKS, ...(resumed.grainLockByZone as Partial<GrainLocks> | undefined) };
/** Écrit par la version précédente du site : repris seulement s'il a bien la forme attendue. */
function resumedManualNesting(): ManualNesting {
  const m = resumed.manualNesting as Partial<ManualNesting> | null | undefined;
  return m && typeof m.signature === 'string' && typeof m.overrides === 'object' && m.overrides !== null
    ? { signature: m.signature, overrides: m.overrides }
    : NO_MANUAL_NESTING;
}

export default function App() {
  // Lien partagé ouvert en lecture seule (le meuble de l'atelier local reste intact).
  const [sharedSnapshot, setSharedSnapshot] = useState<SharedProjectSnapshot | null>(null);
  const isReadOnlyShare = Boolean(sharedSnapshot);

  // Meuble en cours + annuler / rétablir
  const {
    config,
    canUndo,
    canRedo,
    change: safeChangeConfig,
    replace: replaceConfig,
    undo: handleUndo,
    redo: handleRedo,
  } = useConfigHistory(
    () => normalizeConfig(resumed.config) ?? normalizeConfig(readJson(STORAGE_KEYS.config)) ?? createDefaultConfig(),
    isReadOnlyShare,
  );

  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('step')) return 'docs';
    }
    return 'studio';
  });
  const [activeStepFilter] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('step');
    }
    return null;
  });
  const [selectedModuleId, setSelectedModuleId] = useState<string>(() => config.modules[0]?.id ?? 'mod-1');
  const [activeTab, setActiveTab] = useState<'dimensions' | 'styles'>('dimensions');
  const [showDimensions, setShowDimensions] = useState<boolean>(true);
  const [is3dFullscreen, setIs3dFullscreen] = useState<boolean>(false);

  // Dark / Atelier Theme
  const [darkMode, setDarkMode] = useState<boolean>(() => readString(STORAGE_KEYS.darkMode) === '1');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    writeString(STORAGE_KEYS.darkMode, darkMode ? '1' : '0');
  }, [darkMode]);

  // Variant comparator modal
  const [comparatorOpen, setComparatorOpen] = useState<boolean>(false);

  // Bibliothèque de projets (navigateur d'abord, serveur en sauvegarde si durable)
  const serverHealth = useServerHealth();
  const library = useProjectLibrary(serverHealth);
  const activeProfile = library.activeProfile;

  // Room interior & AR 1:1
  const [roomContext, setRoomContext] = useState<RoomContextConfig>(() => normalizeRoomContext(resumed.roomContext));
  const roomRef = useRef(roomContext);
  roomRef.current = roomContext;
  const [arPanelOpen, setArPanelOpen] = useState<boolean>(false);
  const [usdzUrl, setUsdzUrl] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState<boolean>(false);
  const [arStatusMessage, setArStatusMessage] = useState<string | null>(null);
  const sceneExportHandlersRef = useRef<SceneExportHandlers | null>(null);
  const webXrSupported = typeof navigator !== 'undefined' && 'xr' in navigator;

  // Interactive nesting overrides & wood-grain lock
  const [grainLockByZone, setGrainLockByZone] = useState<GrainLocks>(resumedGrainLocks);
  const [manualNesting, setManualNesting] = useState<ManualNesting>(resumedManualNesting);
  // Chutes en stock (navigateur uniquement), ignorées sur un partage en lecture seule
  const offcutStock = useOffcutStock();
  const nestingStock = isReadOnlyShare ? undefined : offcutStock.activeItems;

  // Prix du catalogue ou prix de l'utilisateur (gardés dans son navigateur uniquement)
  const {
    priceOverrides,
    suppliers,
    overridePrice,
    importPriceCsv: handleImportPriceCsv,
    resetPrices: handleResetPrices,
  } = usePriceOverrides();
  const hardwareSuppliers = HARDWARE_SUPPLIERS_CATALOG;

  const [activeProjectId, setActiveProjectId] = useState<string | null>(resumedProjectId);
  // Chaque version du meuble garde son projet : « Annuler » après avoir ouvert un projet revient aussi au
  // projet d'avant, avec sa pièce, et « Enregistrer » n'écrase pas le mauvais.
  const sessionRef = useRef<EditingSession>({ projectId: resumedProjectId });
  const sessionsRef = useRef(new WeakMap<FurnitureConfig, EditingSession>());
  useEffect(() => {
    const known = sessionsRef.current.get(config);
    if (!known) {
      sessionsRef.current.set(config, sessionRef.current);
    } else if (known !== sessionRef.current) {
      sessionRef.current.roomContext = roomRef.current;
      sessionRef.current = known;
      setActiveProjectId(known.projectId);
      if (known.roomContext) setRoomContext(known.roomContext);
    }
  }, [config]);
  const [libraryOpen, setLibraryOpen] = useState<boolean>(false);
  const [shareError, setShareError] = useState<{ message: string; canRetry: boolean } | null>(null);
  // Lien ?s= en cours d'ouverture ; 'waking' quand le serveur tarde (réveil sur l'offre gratuite de Render).
  const [shareLoading, setShareLoading] = useState<'loading' | 'waking' | null>(null);
  const shareLoadAbortRef = useRef<AbortController | null>(null);

  // Persist local config (only when not viewing a read-only external share)
  useEffect(() => {
    if (isReadOnlyShare) return;
    writeJson(STORAGE_KEYS.config, config);
  }, [config, isReadOnlyShare]);

  // Rechargement lancé par l'application : l'état de l'onglet est repris au démarrage suivant. Pendant un partage
  // en lecture seule, c'est celui du travail personnel mis de côté (son meuble est déjà dans le stockage).
  useEffect(() => {
    const keep = () => {
      const { projectId } = sessionRef.current;
      const room = isReadOnlyShare ? sessionRef.current.roomContext : roomContext;
      const state = { ...(isReadOnlyShare ? {} : { config }), projectId, manualNesting, grainLockByZone };
      saveTabState({ ...state, roomContext: room }, { ...state, roomContext: room && withoutRoomPhoto(room) });
    };
    window.addEventListener(BEFORE_AUTO_RELOAD, keep);
    return () => window.removeEventListener(BEFORE_AUTO_RELOAD, keep);
  }, [isReadOnlyShare, config, manualNesting, grainLockByZone, roomContext]);

  useEffect(() => {
    return () => {
      if (usdzUrl) URL.revokeObjectURL(usdzUrl);
    };
  }, [usdzUrl]);

  // Lien autonome (#p=…) collé dans l'onglet déjà ouvert : seul le hash change, la page ne se recharge pas d'elle-même.
  useEffect(() => {
    const onHashChange = () => {
      if (readShareLocation(window.location).hashPayload) reloadKeepingTab();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Ouverture d'un lien de partage : ?s=<id> (serveur), #p=<données> (autonome), ?share= / ?d= (anciens liens)
  useEffect(() => {
    const loc = readShareLocation(window.location);
    if (!loc.serverId && !loc.hashPayload && !loc.legacyPayload) return;
    let cancelled = false;
    const controller = new AbortController();
    shareLoadAbortRef.current = controller;

    // Serveur peut-être endormi : jusqu'à ~70 s de patience, la page reste utilisable pendant ce temps.
    const fetchServerShare = async (id: string): Promise<SharedProjectSnapshot | 'introuvable' | 'injoignable'> => {
      setShareLoading('loading');
      const wakeTimer = window.setTimeout(() => setShareLoading('waking'), 2500);
      try {
        const res = await fetchWithWakeRetry(apiUrl(`/api/shares/${encodeURIComponent(id)}`), {}, {
          budgetMs: 70_000,
          signal: controller.signal,
          onRetry: () => setShareLoading('waking'),
        });
        if (isWakingResponse(res) || res.status === 429) return 'injoignable';
        if (!res.ok) return 'introuvable';
        const payload = (await res.json()) as { snapshot?: unknown };
        const snap = payload.snapshot as Partial<SharedProjectSnapshot> | undefined;
        const project = normalizeSavedProject({
          id: 'shared',
          name: snap?.title,
          config: snap?.config,
          roomContext: snap?.roomContext,
        });
        if (!snap || !project) return 'introuvable';
        return {
          shareId: id,
          title: project.name,
          authorName: typeof snap.authorName === 'string' ? snap.authorName.slice(0, 60) : 'Atelier Modul’3D',
          createdAtIso: typeof snap.createdAtIso === 'string' ? snap.createdAtIso : new Date().toISOString(),
          readOnly: true,
          config: project.config,
          roomContext: project.roomContext,
        };
      } catch (err) {
        return err instanceof ServerUnreachableError ? 'injoignable' : 'introuvable';
      } finally {
        window.clearTimeout(wakeTimer);
        if (!cancelled) setShareLoading(null);
      }
    };

    const load = async () => {
      let snap: SharedProjectSnapshot | null = null;
      let serverFailure: 'introuvable' | 'injoignable' | null = null;
      if (loc.hashPayload) snap = await decodeSharePayload(loc.hashPayload);
      if (!snap && loc.serverId) {
        const result = await fetchServerShare(loc.serverId);
        if (typeof result === 'string') serverFailure = result;
        else snap = result;
      }
      if (!snap && loc.legacyPayload) snap = decodeLegacyPayload(loc.legacyPayload, loc.serverId ?? 'lien');
      if (cancelled || controller.signal.aborted) return;
      if (!snap) {
        setShareError(
          serverFailure === 'injoignable'
            ? {
                message:
                  'Le serveur ne répond pas encore (réveil plus long que prévu) : réessayez dans un instant. Votre propre projet est affiché en attendant.',
                canRetry: true,
              }
            : {
                message: 'Ce lien de partage est illisible ou a expiré : votre propre projet est affiché à la place.',
                canRetry: false,
              },
        );
        return;
      }
      setSharedSnapshot(snap);
      sessionRef.current.roomContext = roomRef.current; // la pièce personnelle, retrouvée en quittant le partage
      replaceConfig(snap.config);
      if (snap.roomContext) setRoomContext(snap.roomContext);
      setSelectedModuleId(snap.config.modules[0]?.id ?? 'mod-1');
      setActiveProjectId(null); // le projet personnel reste dans la session, et revient avec elle
    };

    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  /** Abandonne l'ouverture d'un lien ?s= encore en attente du serveur. */
  const cancelShareLoad = () => {
    shareLoadAbortRef.current?.abort();
    setShareLoading(null);
  };

  // Keyboard Undo / Redo (Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isReadOnlyShare) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const isMod = e.metaKey || e.ctrlKey;
      if (!isMod) return;

      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, isReadOnlyShare]);

  const safeChangeRoomContext = useCallback(
    (updater: (prev: RoomContextConfig) => RoomContextConfig) => {
      if (isReadOnlyShare) return;
      setRoomContext(updater);
    },
    [isReadOnlyShare],
  );

  const cutList = useMemo(() => buildCutList(config), [config]);
  const structuralChecks = useMemo(() => computeStructuralChecks(config), [config]);
  const violations = useMemo(() => validateConstraints(config), [config]);
  const roomCollisions = useMemo(
    () => evaluateRoomCollisions(config, roomContext),
    [config, roomContext],
  );

  const activeSupplier = suppliers[config.selectedSupplier] ?? suppliers.leroy_merlin;
  const activeHardwareOverride =
    config.selectedHardwareSupplier !== 'same_as_wood'
      ? hardwareSuppliers[config.selectedHardwareSupplier]?.tariff
      : undefined;

  // Déplacements manuels : appliqués seulement au plan sur lequel ils ont été faits. Si le meuble, le
  // fournisseur, le fil ou le stock change, ils sont mis de côté ; « Annuler » les retrouve.
  const nestingSignature = useMemo(
    () => nestingInputSignature(config, cutList, activeSupplier, grainLockByZone, nestingStock),
    [config, cutList, activeSupplier, grainLockByZone, nestingStock],
  );
  const nestingOverrides =
    !isReadOnlyShare && manualNesting.signature === nestingSignature ? manualNesting.overrides : NO_OVERRIDES;
  const staleMoveCount = manualNesting.signature === nestingSignature ? 0 : Object.keys(manualNesting.overrides).length;
  const changeNestingOverrides = useCallback(
    (updater: (prev: Record<string, ManualPieceOverride>) => Record<string, ManualPieceOverride>) =>
      setManualNesting((prev) => ({
        signature: nestingSignature,
        overrides: updater(prev.signature === nestingSignature ? prev.overrides : NO_OVERRIDES),
      })),
    [nestingSignature],
  );

  // Live CNC Nesting Layout -> Directly drives activeCost board counts (Price <-> CNC sync)
  // Le plan de travail garde les panneaux vidés à la main ; devis, exports et étiquettes les ignorent.
  const nestingLayout = useMemo(
    () =>
      computeInteractiveNesting(config, cutList, activeSupplier, {
        grainLockByZone,
        overrides: nestingOverrides,
        offcutStock: nestingStock,
        keepEmptyBoards: true,
      }),
    [config, cutList, activeSupplier, grainLockByZone, nestingOverrides, nestingStock],
  );
  const nestingBoards = useMemo(() => nestingLayout.filter((b) => b.pieces.length > 0), [nestingLayout]);

  const activeCost = useMemo(
    () => calculateProjectCost(config, cutList, activeSupplier, activeHardwareOverride, nestingBoards),
    [config, cutList, activeSupplier, activeHardwareOverride, nestingBoards],
  );
  const deliveryReport = useMemo(
    () => computeDeliveryPassageCheck(config, cutList, activeCost),
    [config, cutList, activeCost],
  );

  const comparisons = useMemo<SupplierComparisonRow[]>(() => {
    const rows = (Object.keys(suppliers) as SupplierId[]).map((id) => {
      const sup = suppliers[id];
      const supBoards = computeInteractiveNesting(config, cutList, sup, {
        grainLockByZone,
        overrides: id === config.selectedSupplier ? nestingOverrides : {},
        offcutStock: nestingStock,
      });
      const c = calculateProjectCost(config, cutList, sup, activeHardwareOverride, supBoards);
      return {
        supplierId: id,
        supplierName: sup.name,
        category: sup.category,
        country: sup.country,
        websiteUrl: sup.websiteUrl,
        hasUserPrices: Boolean(priceOverrides[id] && Object.keys(priceOverrides[id] ?? {}).length > 0),
        totalProjectEur: c.totalProjectEur,
        totalWoodEur: c.totalWoodEur,
        cutServiceEur: c.cutServiceEur,
        hardwareEur: c.hardwareEur,
        boardsCount: c.boardsCount,
        wastePercent: c.wastePercent,
        cutToSize: c.cutToSize,
        piecesCount: c.piecesCount,
        totalCuts: c.totalCuts,
      };
    });
    return rows.sort((a, b) => a.totalProjectEur - b.totalProjectEur);
  }, [suppliers, priceOverrides, config, cutList, activeHardwareOverride, grainLockByZone, nestingOverrides, nestingStock]);

  const hardwareComparisons = useMemo<HardwareComparisonRow[]>(() => {
    const sameCost = calculateProjectCost(config, cutList, activeSupplier, activeSupplier.hardware, nestingBoards);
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
      const c = calculateProjectCost(config, cutList, activeSupplier, hw.tariff, nestingBoards);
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
  }, [config, cutList, activeSupplier, hardwareSuppliers, nestingBoards]);

  const handleDistributeTotal = (targetTotalMm: number) => {
    safeChangeConfig((prev) => ({
      ...prev,
      totalWidthMm: targetTotalMm,
      modules: distributeTotalWidthMm(prev.modules, targetTotalMm),
    }));
  };

  const handleOverridePrice = (zone: 'visible' | 'front' | 'hidden', pricePerBoardEur: number | null) => {
    const matId =
      zone === 'visible'
        ? config.visibleMaterialId
        : zone === 'front'
          ? config.frontMaterialId
          : config.hiddenMaterialId;
    overridePrice(config.selectedSupplier, matId, pricePerBoardEur);
  };

  // 3D AR & CAD exports
  const handleExportGlb = async () => {
    const handlers = sceneExportHandlersRef.current;
    if (!handlers) return;
    setExportBusy(true);
    setArStatusMessage(null);
    try {
      const blob = await handlers.exportGlb();
      triggerBlobDownload(blob, `meuble-modul3d-${mountedDimensionsMm(config).widthMm}mm.glb`);
      setArStatusMessage(`Fichier .GLB généré (${Math.round(blob.size / 1024)} Ko) à l’échelle 1:1.`);
    } catch {
      setArStatusMessage('Erreur lors de la génération .GLB.');
    } finally {
      setExportBusy(false);
    }
  };

  const handleExportUsdz = async () => {
    const handlers = sceneExportHandlersRef.current;
    if (!handlers) return;
    setExportBusy(true);
    setArStatusMessage(null);
    try {
      const blob = await handlers.exportUsdz();
      const url = URL.createObjectURL(blob);
      setUsdzUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
      triggerBlobDownload(blob, `meuble-modul3d-${mountedDimensionsMm(config).widthMm}mm.usdz`);
      setArStatusMessage(`Fichier .USDZ prêt pour iPhone/iPad Quick Look (${Math.round(blob.size / 1024)} Ko).`);
    } catch {
      setArStatusMessage('Erreur lors de la génération .USDZ.');
    } finally {
      setExportBusy(false);
    }
  };

  const handleLaunchWebXr = async () => {
    const handlers = sceneExportHandlersRef.current;
    if (!handlers) return;
    setExportBusy(true);
    try {
      const msg = await handlers.launchWebXr();
      setArStatusMessage(msg);
    } finally {
      setExportBusy(false);
    }
  };

  /**
   * Ouvre un autre meuble (projet, copie d'un partage) sans perdre celui en cours : il reste dans l'historique,
   * avec son projet. Depuis un partage en lecture seule, c'est le meuble personnel mis de côté qui y revient.
   */
  const startSession = (next: FurnitureConfig, projectId: string | null) => {
    if (isReadOnlyShare) {
      const own = normalizeConfig(readJson(STORAGE_KEYS.config));
      if (own) {
        sessionsRef.current.set(own, sessionRef.current);
        replaceConfig(own);
      }
    } else {
      sessionRef.current.roomContext = roomContext;
      sessionsRef.current.set(config, sessionRef.current);
    }
    sessionRef.current = { projectId };
    sessionsRef.current.set(next, sessionRef.current);
    replaceConfig(next, true);
    setActiveProjectId(projectId);
  };

  // Bibliothèque de projets
  const handleSaveProject = (params: {
    id?: string;
    name: string;
    category: ProjectCategory;
    variantLabel: string;
    description: string;
    asNewVariant: boolean;
  }): SavedProject | null => {
    const id =
      params.asNewVariant || !params.id || params.id.startsWith('preset-') || isReadOnlyShare
        ? `proj-${randomHexId(8)}`
        : params.id;
    const nextConfig: FurnitureConfig = { ...structuredClone(config), projectName: params.name };
    const project: SavedProject = {
      id,
      ownerId: activeProfile.id,
      category: params.category,
      name: params.name,
      description: params.description,
      variantLabel: params.variantLabel,
      updatedAtIso: new Date().toISOString(),
      config: nextConfig,
      // La photo de la pièce reste dans la session : elle saturerait le stockage du navigateur.
      roomContext: withoutRoomPhoto(structuredClone(roomContext)),
    };
    if (isReadOnlyShare) {
      // Enregistrer une copie d'un lien partagé fait sortir du mode lecture seule.
      startSession(nextConfig, project.id);
      setSharedSnapshot(null);
      window.history.replaceState({}, '', window.location.pathname);
    } else {
      sessionRef.current.projectId = project.id;
      sessionsRef.current.set(nextConfig, sessionRef.current);
      replaceConfig(nextConfig);
      setActiveProjectId(project.id);
    }
    library.saveProject(project);
    return project;
  };

  const handleLoadProject = (proj: SavedProject) => {
    cancelShareLoad();
    setSharedSnapshot(null);
    setShareError(null);
    if (window.location.search || window.location.hash) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    const cloned = structuredClone(proj.config);
    startSession(cloned, proj.id.startsWith('preset-') ? null : proj.id);
    setSelectedModuleId(cloned.modules[0]?.id ?? 'mod-1');
    setRoomContext((prev) => ({
      ...(proj.roomContext ? structuredClone(proj.roomContext) : createDefaultRoomContext()),
      // La photo de la session est conservée si le projet n'en a pas.
      photoDataUrl: proj.roomContext?.photoDataUrl ?? prev.photoDataUrl,
    }));
  };

  const handleDeleteProject = (id: string) => {
    library.deleteProject(id);
    if (sessionRef.current.projectId === id) sessionRef.current.projectId = null;
    if (activeProjectId === id) setActiveProjectId(null);
  };

  const handleCreateShareLink = async (): Promise<string> => {
    const base = `${window.location.origin}${window.location.pathname}`;
    const payload = {
      title: config.projectName,
      authorName: activeProfile.displayName,
      config,
      roomContext: withoutRoomPhoto(roomContext),
    };
    if (serverHealth.durable) {
      try {
        // Attente courte : si le serveur s'est rendormi, le lien autonome est donné sans le faire patienter.
        const res = await fetchWithWakeRetry(
          apiUrl('/api/shares'),
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) },
          { budgetMs: 10_000 },
        );
        if (res.ok) {
          const data = (await res.json()) as { snapshot?: { shareId?: string } };
          if (data.snapshot?.shareId) return `${base}?s=${encodeURIComponent(data.snapshot.shareId)}`;
        }
      } catch {
        // repli : lien autonome
      }
    }
    return `${base}#p=${await encodeSharePayload(payload)}`;
  };

  const handleDuplicateSharedIntoAtelier = () => {
    if (!sharedSnapshot) return;
    const cloned = structuredClone(sharedSnapshot.config);
    cloned.projectName = `${cloned.projectName} (copie)`;
    startSession(cloned, null);
    setSharedSnapshot(null);
    window.history.replaceState({}, '', window.location.pathname);
  };

  const handleExportProjects = () => {
    const day = new Date().toISOString().slice(0, 10);
    triggerBlobDownload(
      new Blob([library.exportProjectsJson()], { type: 'application/json' }),
      `mes-projets-atelier-modul3d-${day}.json`,
    );
  };

  const mounted = mountedDimensionsMm(config);
  const totalActualW = mounted.widthMm;

  const handleDownloadCompleteZip = useCallback(async () => {
    const badPieces = nestingBoards.flatMap((b) => b.pieces).filter((p) => p.hasCollision || p.outOfBounds).length;
    if (badPieces > 0 && !window.confirm(nestingCollisionWarning(badPieces))) return;
    const baseUrl = `${window.location.origin}${window.location.pathname}`;
    const { buildCompleteProjectZip } = await import('./core/zipExport');
    const zipBytes = buildCompleteProjectZip({
      config,
      cutList,
      cost: activeCost,
      nestingBoards,
      supplierName: activeSupplier.name,
      shareBaseUrl: baseUrl,
    });
    const slug = (config.projectName || 'projet-meuble')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    triggerBlobDownload(
      new Blob([zipBytes.slice().buffer], { type: 'application/zip' }),
      `dossier-atelier-${slug || 'meuble'}-${totalActualW}mm.zip`,
    );
  }, [config, cutList, activeCost, nestingBoards, activeSupplier.name, totalActualW]);

  const WORKSPACE_TABS: Array<{ id: WorkspaceTab; label: string }> = [
    { id: 'studio', label: 'Studio 3D' },
    { id: 'suppliers', label: 'Tarifs & fournisseurs' },
    { id: 'nesting', label: 'Calepinage CNC' },
    { id: 'docs', label: 'Notice & gabarits 1:1' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F5F1] dark:bg-[#0E1013] text-zinc-900 dark:text-zinc-100">
      {/* Clean Single-Row Editorial Top Bar */}
      <header className="bg-white/95 dark:bg-zinc-900/95 backdrop-blur border-b border-zinc-200 dark:border-zinc-800 sticky top-0 z-30 no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-6 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setWorkspaceTab('studio')}
              className="text-sm sm:text-lg font-bold tracking-tight text-zinc-950 dark:text-zinc-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Atelier Modul’3D
            </button>

            <nav className="hidden xl:flex items-center gap-1 bg-zinc-100 dark:bg-zinc-800 p-1 rounded-xl min-w-0 overflow-x-auto" aria-label="Espaces de travail">
              {WORKSPACE_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`nav-tab-${t.id}`}
                  onClick={() => setWorkspaceTab(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    workspaceTab === t.id
                      ? 'bg-white dark:bg-zinc-900 text-zinc-950 dark:text-amber-400 shadow-2xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {/* Undo / Redo */}
            <div className="hidden sm:flex items-center border border-zinc-200 dark:border-zinc-700 rounded-lg overflow-hidden bg-zinc-50 dark:bg-zinc-800">
              <button
                type="button"
                onClick={handleUndo}
                disabled={!canUndo}
                data-testid="btn-undo"
                aria-label="Annuler (Ctrl+Z)"
                title="Annuler (Ctrl+Z)"
                className="p-2 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-700 disabled:opacity-35 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <div className="w-px h-4 bg-zinc-200 dark:bg-zinc-700" />
              <button
                type="button"
                onClick={handleRedo}
                disabled={!canRedo}
                data-testid="btn-redo"
                aria-label="Rétablir (Ctrl+Y)"
                title="Rétablir (Ctrl+Y)"
                className="p-2 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-700 disabled:opacity-35 cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Comparator */}
            <button
              type="button"
              onClick={() => setComparatorOpen(true)}
              data-testid="btn-open-comparator"
              aria-label="Comparateur côte à côte"
              title="Comparateur côte à côte"
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors whitespace-nowrap cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span className="hidden md:inline">Comparer</span>
            </button>

            {/* Dark / Atelier Mode Toggle */}
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              data-testid="btn-toggle-dark"
              aria-label={darkMode ? 'Passer au thème clair' : 'Passer au thème Atelier sombre'}
              title={darkMode ? 'Thème clair' : 'Thème Atelier sombre'}
              className="p-2 text-zinc-700 dark:text-amber-300 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* Library */}
            <button
              type="button"
              onClick={() => setLibraryOpen(true)}
              data-testid="btn-open-library"
              aria-label={`Mes projets & partage (${activeProfile.displayName})`}
              title="Mes projets & partage"
              className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-100 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors whitespace-nowrap cursor-pointer"
            >
              <User className="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-300 hidden sm:inline" />
              <FolderOpen className="w-3.5 h-3.5 sm:hidden" />
              <span className="hidden 2xl:inline">{activeProfile.displayName}</span>
              <span className="px-1.5 py-0.5 text-[10px] font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded">
                {library.projects.length}
              </span>
            </button>

            {/* Complete Production .ZIP Archive */}
            <button
              type="button"
              onClick={handleDownloadCompleteZip}
              data-testid="btn-export-zip"
              aria-label="Exporter le dossier complet en .ZIP"
              title="Exporter le dossier complet (Notice, Gabarits 1:1, CSV, DXF/SVG/NC, Étiquettes QR)"
              className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100 bg-amber-100 dark:bg-amber-900/50 border border-amber-300 dark:border-amber-700 rounded-lg hover:bg-amber-200 dark:hover:bg-amber-800/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5 text-amber-800 dark:text-amber-300" />
              <span className="hidden sm:inline">.ZIP</span>
            </button>

            {/* Print */}
            <button
              type="button"
              aria-label="Imprimer ou enregistrer le dossier en PDF"
              title="Imprimer ou enregistrer le dossier en PDF"
              onClick={() => {
                delete document.body.dataset.printMode;
                window.print();
              }}
              className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-2 text-xs font-semibold text-white bg-zinc-900 dark:bg-amber-600 rounded-lg hover:opacity-90 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">PDF</span>
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Primary Workspace Tabs */}
        <div className="xl:hidden border-t border-zinc-200 dark:border-zinc-800 px-3 py-2 flex items-center gap-1.5 overflow-x-auto">
          {WORKSPACE_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setWorkspaceTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                workspaceTab === t.id
                  ? 'bg-zinc-900 dark:bg-amber-600 text-white'
                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      {shareLoading && (
        <div role="status" className="bg-sky-50 dark:bg-sky-950/40 border-b border-sky-200 dark:border-sky-900 px-4 sm:px-6 lg:px-8 py-2.5 no-print">
          <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-3 text-xs text-sky-950 dark:text-sky-200">
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="w-3.5 h-3.5 shrink-0 rounded-full border-2 border-current border-t-transparent animate-spin" />
              {shareLoading === 'waking'
                ? 'Réveil du serveur… Le projet partagé s’ouvrira dès sa réponse (jusqu’à une minute) ; votre projet reste affiché en attendant.'
                : 'Ouverture du projet partagé…'}
            </span>
            <button
              type="button"
              onClick={() => {
                cancelShareLoad();
                window.history.replaceState({}, '', window.location.pathname);
              }}
              className="px-2.5 py-1 font-semibold rounded-md border border-sky-300 dark:border-sky-800 cursor-pointer"
            >
              Annuler
            </button>
          </div>
        </div>
      )}

      {shareError && (
        <div role="alert" className="bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900 px-4 sm:px-6 lg:px-8 py-2.5 no-print">
          <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-3 text-xs text-red-900 dark:text-red-200">
            <span className="flex-1">{shareError.message}</span>
            {shareError.canRetry && (
              <button
                type="button"
                onClick={reloadKeepingTab}
                className="px-2.5 py-1 font-semibold rounded-md bg-red-900 text-white dark:bg-red-700 cursor-pointer shrink-0"
              >
                Réessayer
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setShareError(null);
                window.history.replaceState({}, '', window.location.pathname);
              }}
              className="px-2.5 py-1 font-semibold rounded-md border border-red-300 dark:border-red-800 cursor-pointer"
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      {/* Read-Only Shared Project Banner */}
      {sharedSnapshot && (
        <div
          data-testid="readonly-share-banner"
          className="bg-amber-50 dark:bg-amber-950/50 border-b border-amber-300 dark:border-amber-800 px-4 sm:px-6 lg:px-8 py-2.5 no-print"
        >
          <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-amber-950 dark:text-amber-200">
              <Lock className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
              <span>
                <strong>Mode lecture seule</strong> — Projet partagé : « {sharedSnapshot.title} » par{' '}
                {sharedSnapshot.authorName}.
              </span>
            </div>
            <button
              type="button"
              onClick={handleDuplicateSharedIntoAtelier}
              data-testid="btn-clone-shared"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold bg-amber-900 text-white rounded-lg hover:bg-amber-950 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Dupliquer dans mon atelier</span>
            </button>
          </div>
        </div>
      )}

      <main className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-8 flex-1">
        {/* TAB 1: Studio 3D & Configurator */}
        <section
          id="studio-3d"
          className={workspaceTab === 'studio' ? 'grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch' : 'hidden print:block space-y-6'}
        >
          {/* Left/Main 3D Stage */}
          <div
            className={`${is3dFullscreen ? 'xl:col-span-12 min-h-[78vh]' : 'xl:col-span-7 min-h-[480px] xl:min-h-[max(640px,calc(100vh-7rem))] xl:sticky xl:top-[5.5rem] xl:self-start'} flex flex-col gap-4`}
          >
            <div className="flex-1 flex flex-col">
              <ErrorBoundary scope="scene">
              <Suspense
                fallback={
                  <div className="flex-1 min-h-[460px] rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center justify-center text-xs text-zinc-500">
                    Chargement du moteur 3D atelier…
                  </div>
                }
              >
                <FurnitureScene
                  config={config}
                  selectedModuleId={selectedModuleId}
                  onSelectModule={setSelectedModuleId}
                  showDimensions={showDimensions}
                  onToggleDimensions={() => setShowDimensions((s) => !s)}
                  roomContext={roomContext}
                  onToggleRoom={() => setRoomContext((p) => ({ ...p, enabled: !p.enabled }))}
                  arPanelOpen={arPanelOpen}
                  onToggleArPanel={() => setArPanelOpen((o) => !o)}
                  darkMode={darkMode}
                  isFullscreen={is3dFullscreen}
                  onToggleFullscreen={() => setIs3dFullscreen((f) => !f)}
                  onRegisterExportHandlers={(handlers) => {
                    sceneExportHandlersRef.current = handlers;
                  }}
                />
              </Suspense>
              </ErrorBoundary>
            </div>

            <RoomAndArBar
              roomContext={roomContext}
              onChangeRoomContext={safeChangeRoomContext}
              collisions={roomCollisions}
              arModalOpen={arPanelOpen}
              onCloseArModal={() => setArPanelOpen(false)}
              onExportGlb={handleExportGlb}
              onExportUsdz={handleExportUsdz}
              onLaunchWebXr={handleLaunchWebXr}
              usdzUrl={usdzUrl}
              exportBusy={exportBusy}
              arStatusMessage={arStatusMessage}
              webXrSupported={webXrSupported}
              readOnly={isReadOnlyShare}
            />

            {/* KPI Summary Strip directly beneath 3D Viewport */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-4">
              <div>
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Encombrement ({config.layoutShape === 'l_shape' ? 'En L' : config.layoutShape === 'u_shape' ? 'En U' : 'Linéaire'})
                </div>
                <div className="text-sm font-bold font-mono tabular-nums text-zinc-950 dark:text-zinc-50 mt-0.5">
                  {mounted.widthMm} × {mounted.depthMm} × {mounted.heightMm} mm
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Estimation {activeSupplier.name}</div>
                <div className="text-sm font-bold font-mono tabular-nums text-zinc-950 dark:text-amber-400 mt-0.5" data-testid="live-total-price">
                  {activeCost.totalProjectEur.toFixed(2)} € TTC
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {activeCost.cutToSize ? 'Découpe à la cote' : 'Débit CNC & Chutes'}
                </div>
                <div className="text-sm font-bold font-mono tabular-nums text-zinc-950 dark:text-zinc-50 mt-0.5">
                  {activeCost.cutToSize
                    ? `${activeCost.totalCuts} pièces · +${activeCost.wastePercent}%`
                    : `${activeCost.boardsCount} panneau${activeCost.boardsCount > 1 ? 'x' : ''} · ${activeCost.wastePercent}%`}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Masse estimée</div>
                <div className="text-sm font-bold font-mono tabular-nums text-zinc-950 dark:text-zinc-50 mt-0.5">
                  {activeCost.estimatedWeightKg} kg
                </div>
              </div>
            </div>
          </div>

          {/* Right Configurator Workbench (collapsed when 3D fullscreen is active) */}
          {!is3dFullscreen && (
            <aside className="xl:col-span-5 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-4 no-print min-w-0">
              <div className="flex items-center justify-between gap-2 sm:gap-3">
                <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg flex-1 min-w-0">
                  <button
                    type="button"
                    onClick={() => setActiveTab('dimensions')}
                    className={`flex-1 min-w-0 px-2 sm:px-3 py-2 text-[11px] sm:text-xs font-semibold rounded-md transition-colors cursor-pointer truncate ${
                      activeTab === 'dimensions'
                        ? 'bg-white dark:bg-zinc-900 text-zinc-950 dark:text-amber-400 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200'
                    }`}
                  >
                    Dimensions &amp; Forme
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('styles')}
                    className={`flex-1 min-w-0 px-2 sm:px-3 py-2 text-[11px] sm:text-xs font-semibold rounded-md transition-colors cursor-pointer truncate ${
                      activeTab === 'styles'
                        ? 'bg-white dark:bg-zinc-900 text-zinc-950 dark:text-amber-400 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200'
                    }`}
                  >
                    Matériaux &amp; Styles
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isReadOnlyShare}
                  onClick={() => {
                    const fresh = createDefaultConfig();
                    safeChangeConfig(() => fresh);
                    setSelectedModuleId(fresh.modules[0].id);
                  }}
                  aria-label="Réinitialiser la configuration"
                  title="Réinitialiser"
                  className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>

              <div className={`flex-1 ${isReadOnlyShare ? 'pointer-events-none opacity-75' : ''}`}>
                {activeTab === 'dimensions' ? (
                  <DimensionsTab
                    config={config}
                    selectedModuleId={selectedModuleId}
                    onSelectModule={setSelectedModuleId}
                    onChangeConfig={safeChangeConfig}
                    onDistributeTotal={handleDistributeTotal}
                    structuralChecks={structuralChecks}
                    violations={violations}
                  />
                ) : (
                  <MaterialsStylesTab
                    config={config}
                    selectedModuleId={selectedModuleId}
                    onSelectModule={setSelectedModuleId}
                    onChangeConfig={safeChangeConfig}
                  />
                )}
              </div>
            </aside>
          )}
        </section>

        {/* TAB 2: Suppliers & Local Stocks */}
        <div className={workspaceTab === 'suppliers' ? 'block' : 'hidden print:block'}>
          <Suspense fallback={<TabFallback />}>
          <SuppliersAndCuttingSection
            config={config}
            cost={activeCost}
            suppliers={suppliers}
            hardwareSuppliers={hardwareSuppliers}
            comparisons={comparisons}
            hardwareComparisons={hardwareComparisons}
            catalogPriceIso={CATALOG_PRICE_BASIS_ISO}
            priceOverrides={priceOverrides}
            onImportPriceCsv={handleImportPriceCsv}
            onResetPrices={handleResetPrices}
            onSelectSupplier={(id) => safeChangeConfig((prev) => ({ ...prev, selectedSupplier: id }))}
            onSelectHardwareSupplier={(id) =>
              safeChangeConfig((prev) => ({ ...prev, selectedHardwareSupplier: id }))
            }
            onChangeKerf={(kerfMm) => safeChangeConfig((prev) => ({ ...prev, sawKerfMm: kerfMm }))}
            onOverridePrice={handleOverridePrice}
            onOpenComparator={() => setComparatorOpen(true)}
            readOnly={isReadOnlyShare}
          />
          </Suspense>
        </div>

        {/* TAB 3: Interactive CNC Nesting (Price <-> CNC Synced) */}
        <div className={workspaceTab === 'nesting' ? 'block space-y-4' : 'hidden print:block space-y-4'}>
          <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 no-print">
            <div>
              <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                Synchronisation directe Calepinage ↔ Devis ({activeSupplier.name})
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-zinc-950 dark:text-zinc-50" data-testid="cnc-live-total-price">
                {activeCost.totalProjectEur.toFixed(2)} € TTC · {activeCost.boardsCount} panneau{activeCost.boardsCount > 1 ? 'x' : ''}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-zinc-600 dark:text-zinc-300 tabular-nums">
              <span>Bois : {activeCost.totalWoodEur.toFixed(2)} €</span>
              <span>Chutes : {activeCost.wastePercent} %</span>
              <span>Coupes : {activeCost.totalCuts}</span>
            </div>
          </div>

          <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-6">
            <Suspense fallback={<TabFallback />}>
            <InteractiveNestingBoard
              config={config}
              cutList={cutList}
              supplier={activeSupplier}
              boardsOverride={nestingLayout}
              deliveryReport={deliveryReport}
              grainLockByZone={grainLockByZone}
              onToggleGrainLock={(zone) =>
                setGrainLockByZone((prev) => ({ ...prev, [zone]: !prev[zone] }))
              }
              overrides={nestingOverrides}
              onChangeOverrides={changeNestingOverrides}
              staleMoveCount={staleMoveCount}
              readOnly={isReadOnlyShare}
              onToggleContinuousGrain={() =>
                safeChangeConfig((prev) => ({ ...prev, continuousGrainFronts: !prev.continuousGrainFronts }))
              }
              offcutStock={isReadOnlyShare ? undefined : offcutStock}
            />
            </Suspense>
          </div>
        </div>

        {/* TAB 4: Notice, Order Assistant, Consumables, QR Labels & 1:1 Drilling Templates */}
        <div className={workspaceTab === 'docs' ? 'block space-y-6' : 'hidden print:block space-y-6'}>
          <Suspense fallback={<TabFallback />}>
          <OrderAssistantSection
            config={config}
            cutList={cutList}
            cost={activeCost}
            nestingBoards={nestingBoards}
            supplierName={activeSupplier.name}
          />
          <CutlistAndNoticeSection
            config={config}
            cutList={cutList}
            cost={activeCost}
            nestingBoards={nestingBoards}
            onDownloadZip={handleDownloadCompleteZip}
            activeStepFilter={activeStepFilter}
          />
          <DrillingTemplatesSection config={config} />
          </Suspense>
        </div>
      </main>

      <footer className="border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 py-5 px-4 sm:px-6 lg:px-8 text-xs text-zinc-500 dark:text-zinc-400 no-print">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>Atelier Modul’3D — Configurateur paramétrique sur mesure au millimètre près</span>
          <span>
            {library.syncEnabled
              ? 'Projets sauvegardés dans ce navigateur et sur le serveur'
              : 'Projets enregistrés dans ce navigateur — pensez à les exporter'}
          </span>
        </div>
      </footer>

      {libraryOpen && (
      <Suspense fallback={null}>
      <ProjectLibraryModal
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        profiles={library.profiles}
        activeProfile={activeProfile}
        onSwitchProfile={library.switchProfile}
        onCreateProfile={library.createProfile}
        projects={library.projects}
        presets={library.presets}
        activeProjectId={activeProjectId}
        currentConfig={config}
        isReadOnly={isReadOnlyShare}
        syncEnabled={library.syncEnabled}
        syncState={library.syncState}
        storageFull={library.storageFull}
        workspaceCode={library.workspaceCode}
        onAdoptWorkspaceCode={library.adoptWorkspaceCode}
        onSyncNow={() => void library.syncNow()}
        onLoadProject={handleLoadProject}
        onSaveProject={handleSaveProject}
        onDeleteProject={handleDeleteProject}
        onCreateShareLink={handleCreateShareLink}
        onExportProjects={handleExportProjects}
        onImportProjects={library.importProjects}
        suppliers={suppliers}
        grainLockByZone={grainLockByZone}
        stockActive={offcutStock.activeItems.length > 0}
      />
      </Suspense>
      )}

      {comparatorOpen && (
      <Suspense fallback={null}>
      <VariantComparatorModal
        open={comparatorOpen}
        onClose={() => setComparatorOpen(false)}
        configA={config}
        costA={activeCost}
        supplier={activeSupplier}
        hardwareTariff={activeHardwareOverride}
        grainLockByZone={grainLockByZone}
        offcutStock={nestingStock}
        onApplyVariantB={(next) => {
          // Copie : un modèle est un objet partagé, il ne doit pas entrer tel quel dans l'historique.
          const copy = structuredClone(next);
          safeChangeConfig(() => copy);
        }}
        readOnly={isReadOnlyShare}
      />
      </Suspense>
      )}
    </div>
  );
}
