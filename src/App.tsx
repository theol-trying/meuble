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
import { CutlistAndNoticeSection } from './components/CutlistAndNoticeSection';
import { DimensionsTab } from './components/DimensionsTab';
import { DrillingTemplatesSection } from './components/DrillingTemplatesSection';
import { InteractiveNestingBoard } from './components/InteractiveNestingBoard';
import { MaterialsStylesTab } from './components/MaterialsStylesTab';
import { OrderAssistantSection } from './components/OrderAssistantSection';
import { ProjectLibraryModal } from './components/ProjectLibraryModal';
import { RoomAndArBar } from './components/RoomAndArBar';
import {
  SuppliersAndCuttingSection,
  type HardwareComparisonRow,
  type SupplierComparisonRow,
} from './components/SuppliersAndCuttingSection';
import { VariantComparatorModal } from './components/VariantComparatorModal';
import {
  buildCutList,
  calculateProjectCost,
  computeDeliveryPassageCheck,
  computeStructuralChecks,
  createDefaultConfig,
  distributeTotalWidthMm,
  getEffectiveModuleDims,
  validateConstraints,
} from './core/engine';
import { HARDWARE_SUPPLIERS_CATALOG, SUPPLIERS_CATALOG } from './core/materials';
import { computeInteractiveNesting } from './core/nesting';
import { STARTER_PROJECT_PRESETS } from './core/presets';
import { createDefaultRoomContext, evaluateRoomCollisions } from './core/roomCollision';
import { buildCompleteProjectZip } from './core/zipExport';
import type {
  AtelierUserProfile,
  FurnitureConfig,
  HardwareSupplierId,
  HardwareSupplierProfile,
  LocalStoreProfile,
  ManualPieceOverride,
  ProjectCategory,
  RefreshQueueJob,
  RoomContextConfig,
  SavedProject,
  SharedProjectSnapshot,
  SupplierId,
  SupplierProfile,
} from './core/types';
import { triggerBlobDownload } from './three/exporters';
import type { SceneExportHandlers } from './three/FurnitureScene';

const FurnitureScene = lazy(() =>
  import('./three/FurnitureScene').then((m) => ({ default: m.FurnitureScene })),
);

const STORAGE_KEY = 'atelier_modul_3d_config_v1';
const PROFILES_KEY = 'atelier_modul_3d_profiles_v1';
const ACTIVE_PROFILE_KEY = 'atelier_modul_3d_active_profile_v1';
const PROJECTS_LOCAL_KEY = 'atelier_modul_3d_projects_v1';
const DARK_MODE_KEY = 'atelier_modul_3d_dark_v1';

type WorkspaceTab = 'studio' | 'suppliers' | 'nesting' | 'docs';

const DEFAULT_PROFILES: AtelierUserProfile[] = [
  {
    id: 'local-atelier',
    displayName: 'Atelier Perso',
    email: 'atelier@modul3d.local',
    roleLabel: 'Particulier',
  },
  {
    id: 'pro-menuiserie',
    displayName: 'Agence Menuiserie Pro',
    email: 'pro@modul3d.local',
    roleLabel: 'Pro / Artisan',
  },
];

function encodeBase64Utf8(json: string): string {
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Utf8(b64url: string): string {
  const pad = b64url.length % 4 === 0 ? '' : '='.repeat(4 - (b64url.length % 4));
  const b64 = (b64url + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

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

  // Undo / Redo stacks
  const [history, setHistory] = useState<{ past: FurnitureConfig[]; future: FurnitureConfig[] }>({
    past: [],
    future: [],
  });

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
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DARK_MODE_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem(DARK_MODE_KEY, darkMode ? '1' : '0');
    } catch {
      // ignore
    }
  }, [darkMode]);

  // Variant comparator modal
  const [comparatorOpen, setComparatorOpen] = useState<boolean>(false);

  // Storage mode from /api/health
  const [storageMode, setStorageMode] = useState<'postgres' | 'json'>('json');

  // Room interior & AR 1:1
  const [roomContext, setRoomContext] = useState<RoomContextConfig>(() => createDefaultRoomContext());
  const [arPanelOpen, setArPanelOpen] = useState<boolean>(false);
  const [usdzUrl, setUsdzUrl] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState<boolean>(false);
  const [arStatusMessage, setArStatusMessage] = useState<string | null>(null);
  const sceneExportHandlersRef = useRef<SceneExportHandlers | null>(null);
  const webXrSupported = typeof navigator !== 'undefined' && 'xr' in navigator;

  // Interactive nesting overrides & wood-grain lock
  const [grainLockByZone, setGrainLockByZone] = useState<Record<'visible' | 'front' | 'hidden', boolean>>({
    visible: true,
    front: true,
    hidden: false,
  });
  const [nestingOverrides, setNestingOverrides] = useState<Record<string, ManualPieceOverride>>({});

  // Suppliers & postal code local depot sync
  const [suppliers, setSuppliers] = useState<Record<SupplierId, SupplierProfile>>(() =>
    structuredClone(SUPPLIERS_CATALOG),
  );
  const [hardwareSuppliers, setHardwareSuppliers] = useState<
    Record<Exclude<HardwareSupplierId, 'same_as_wood'>, HardwareSupplierProfile>
  >(() => structuredClone(HARDWARE_SUPPLIERS_CATALOG));
  const [fetchedAtIso, setFetchedAtIso] = useState<string>(SUPPLIERS_CATALOG.leroy_merlin.lastUpdatedIso);
  const [probeNotes, setProbeNotes] = useState<string[]>([]);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const [postalCode, setPostalCode] = useState<string>('75013');
  const [cityLabel, setCityLabel] = useState<string>('Paris 13e (Ivry / Vitry)');
  const [localStores, setLocalStores] = useState<LocalStoreProfile[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string>('');
  const [queueJob, setQueueJob] = useState<RefreshQueueJob | null>(null);

  // Atelier profiles, project library & read-only share state
  const [profiles, setProfiles] = useState<AtelierUserProfile[]>(() => {
    try {
      const saved = localStorage.getItem(PROFILES_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as AtelierUserProfile[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return DEFAULT_PROFILES;
  });

  const [activeProfileId, setActiveProfileId] = useState<string>(() => {
    try {
      return localStorage.getItem(ACTIVE_PROFILE_KEY) || 'local-atelier';
    } catch {
      return 'local-atelier';
    }
  });

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? profiles[0],
    [profiles, activeProfileId],
  );

  const [savedProjects, setSavedProjects] = useState<SavedProject[]>(() => {
    try {
      const raw = localStorage.getItem(PROJECTS_LOCAL_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedProject[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return STARTER_PROJECT_PRESETS;
  });
  const [activeProjectId, setActiveProjectId] = useState<string | null>('preset-banc-tv');
  const [libraryOpen, setLibraryOpen] = useState<boolean>(false);
  const [sharedSnapshot, setSharedSnapshot] = useState<SharedProjectSnapshot | null>(null);

  const isReadOnlyShare = Boolean(sharedSnapshot);

  // Persist local config (only when not viewing a read-only external share)
  useEffect(() => {
    if (isReadOnlyShare) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // ignore
    }
  }, [config, isReadOnlyShare]);

  useEffect(() => {
    try {
      localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
      localStorage.setItem(ACTIVE_PROFILE_KEY, activeProfileId);
    } catch {
      // ignore
    }
  }, [profiles, activeProfileId]);

  useEffect(() => {
    try {
      localStorage.setItem(PROJECTS_LOCAL_KEY, JSON.stringify(savedProjects));
    } catch {
      // ignore
    }
  }, [savedProjects]);

  useEffect(() => {
    return () => {
      if (usdzUrl) URL.revokeObjectURL(usdzUrl);
    };
  }, [usdzUrl]);

  // Fetch /api/health & /api/profiles on mount
  useEffect(() => {
    const initMeta = async () => {
      try {
        const [healthRes, profRes] = await Promise.all([fetch('/api/health'), fetch('/api/profiles')]);
        if (healthRes.ok) {
          const h = (await healthRes.json()) as { storage?: 'postgres' | 'json' };
          if (h.storage === 'postgres' || h.storage === 'json') setStorageMode(h.storage);
        }
        if (profRes.ok) {
          const p = (await profRes.json()) as { profiles?: AtelierUserProfile[] };
          if (Array.isArray(p.profiles) && p.profiles.length > 0) {
            setProfiles(p.profiles);
          }
        }
      } catch {
        // offline fallback
      }
    };
    void initMeta();
  }, []);

  // Load shared link snapshot (?share= & ?d= fallback)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shareId = params.get('share');
    const encodedData = params.get('d');
    if (!shareId && !encodedData) return;

    const loadShare = async () => {
      if (shareId) {
        try {
          const res = await fetch(`/api/shares/${encodeURIComponent(shareId)}`);
          if (res.ok) {
            const payload = (await res.json()) as { snapshot?: SharedProjectSnapshot };
            if (payload.snapshot?.config) {
              setSharedSnapshot(payload.snapshot);
              setConfig(payload.snapshot.config);
              if (payload.snapshot.roomContext) setRoomContext(payload.snapshot.roomContext);
              setSelectedModuleId(payload.snapshot.config.modules[0]?.id ?? 'mod-1');
              return;
            }
          }
        } catch {
          // fallback to encodedData below
        }
      }
      if (encodedData) {
        try {
          const decoded = JSON.parse(decodeBase64Utf8(encodedData)) as {
            title?: string;
            authorName?: string;
            config?: FurnitureConfig;
            roomContext?: RoomContextConfig;
          };
          if (decoded.config && Array.isArray(decoded.config.modules)) {
            const snap: SharedProjectSnapshot = {
              shareId: shareId || 'local-link',
              title: decoded.title || decoded.config.projectName || 'Projet partagé',
              authorName: decoded.authorName || 'Atelier Modul’3D',
              createdAtIso: new Date().toISOString(),
              readOnly: true,
              config: decoded.config,
              roomContext: decoded.roomContext,
            };
            setSharedSnapshot(snap);
            setConfig(decoded.config);
            if (decoded.roomContext) setRoomContext(decoded.roomContext);
            setSelectedModuleId(decoded.config.modules[0]?.id ?? 'mod-1');
          }
        } catch {
          // ignore malformed share param
        }
      }
    };

    void loadShare();
  }, []);

  // Fetch local projects from server for active profile
  const fetchProjectsFromServer = useCallback(async (ownerId: string) => {
    try {
      const res = await fetch(`/api/projects?ownerId=${encodeURIComponent(ownerId)}`);
      if (res.ok) {
        const data = (await res.json()) as { projects?: SavedProject[] };
        if (Array.isArray(data.projects) && data.projects.length > 0) {
          setSavedProjects(data.projects);
        }
      }
    } catch {
      // keep local projects cache
    }
  }, []);

  useEffect(() => {
    void fetchProjectsFromServer(activeProfileId);
  }, [activeProfileId, fetchProjectsFromServer]);

  const postalCodeRef = useRef(postalCode);
  postalCodeRef.current = postalCode;

  // Fetch supplier prices + local store stocks by postalCode
  const fetchSupplierPrices = useCallback(async (refresh = false, cp?: string) => {
    const activeCp = (cp ?? postalCodeRef.current).replace(/\D/g, '').slice(0, 5) || '75013';
    setIsRefreshing(true);
    try {
      const res = await fetch(
        `/api/suppliers/prices?postalCode=${encodeURIComponent(activeCp)}${refresh ? '&refresh=1' : ''}`,
      );
      if (res.ok) {
        const data = (await res.json()) as {
          suppliers: Record<SupplierId, SupplierProfile>;
          hardwareSuppliers?: Record<Exclude<HardwareSupplierId, 'same_as_wood'>, HardwareSupplierProfile>;
          fetchedAtIso: string;
          probeNotes?: string[];
          stores?: {
            postalCode: string;
            cityLabel: string;
            stores: LocalStoreProfile[];
          };
        };
        if (data?.suppliers) {
          setSuppliers(data.suppliers);
          if (data.hardwareSuppliers) setHardwareSuppliers(data.hardwareSuppliers);
          setFetchedAtIso(data.fetchedAtIso);
          setProbeNotes(data.probeNotes ?? []);
          if (data.stores) {
            setCityLabel(data.stores.cityLabel);
            setLocalStores(data.stores.stores);
            setSelectedStoreId((prev) =>
              data.stores!.stores.some((s) => s.storeId === prev)
                ? prev
                : data.stores!.stores[0]?.storeId ?? '',
            );
          }
        }
      }
    } catch {
      // Keep catalog seamlessly if offline
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchSupplierPrices(false, '75013');
  }, [fetchSupplierPrices]);

  // Poll queue job progress when running
  useEffect(() => {
    if (!queueJob || queueJob.status === 'completed') return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/suppliers/queue-status/${encodeURIComponent(queueJob.jobId)}`);
        if (res.ok) {
          const updated = (await res.json()) as RefreshQueueJob;
          setQueueJob(updated);
          if (updated.status === 'completed') {
            window.clearInterval(timer);
            void fetchSupplierPrices(false, updated.postalCode);
          }
        }
      } catch {
        window.clearInterval(timer);
      }
    }, 350);
    return () => window.clearInterval(timer);
  }, [queueJob, fetchSupplierPrices]);

  // History-aware config updater
  const safeChangeConfig = useCallback(
    (updater: (prev: FurnitureConfig) => FurnitureConfig) => {
      if (isReadOnlyShare) return;
      setConfig((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        setHistory((h) => ({
          past: [...h.past.slice(-39), structuredClone(prev)],
          future: [],
        }));
        return next;
      });
    },
    [isReadOnlyShare],
  );

  const handleUndo = useCallback(() => {
    if (isReadOnlyShare) return;
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const previous = h.past[h.past.length - 1];
      const nextPast = h.past.slice(0, -1);
      setConfig((curr) => {
        setHistory((h2) => ({
          past: nextPast,
          future: [structuredClone(curr), ...h2.future.slice(0, 39)],
        }));
        return previous;
      });
      return { past: nextPast, future: h.future };
    });
  }, [isReadOnlyShare]);

  const handleRedo = useCallback(() => {
    if (isReadOnlyShare) return;
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      const nextFuture = h.future.slice(1);
      setConfig((curr) => {
        setHistory((h2) => ({
          past: [...h2.past.slice(-39), structuredClone(curr)],
          future: nextFuture,
        }));
        return next;
      });
      return { past: h.past, future: nextFuture };
    });
  }, [isReadOnlyShare]);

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

  const handleChangePostalCode = (nextCp: string) => {
    setPostalCode(nextCp);
    const digits = nextCp.replace(/\D/g, '');
    if (digits.length === 5) {
      void fetchSupplierPrices(false, digits);
    }
  };

  const handleSelectLocalStore = (store: LocalStoreProfile) => {
    setSelectedStoreId(store.storeId);
    safeChangeConfig((prev) => ({ ...prev, selectedSupplier: store.supplierId }));
  };

  const handleQueueRefresh = async () => {
    const cleanCp = postalCode.replace(/\D/g, '').slice(0, 5) || '75013';
    try {
      const res = await fetch('/api/suppliers/queue-refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postalCode: cleanCp, storeId: selectedStoreId }),
      });
      if (res.ok) {
        const job = (await res.json()) as RefreshQueueJob;
        setQueueJob(job);
      }
    } catch {
      void fetchSupplierPrices(true, cleanCp);
    }
  };

  const handleImportCsvFeed = async (supplierId: SupplierId, csvText: string) => {
    const cleanCp = postalCode.replace(/\D/g, '').slice(0, 5) || '75013';
    try {
      const res = await fetch('/api/suppliers/import-feed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ supplierId, csvText, postalCode: cleanCp }),
      });
      if (res.ok) {
        const payload = (await res.json()) as {
          updatedCount: number;
          data?: {
            suppliers: Record<SupplierId, SupplierProfile>;
            fetchedAtIso: string;
            probeNotes?: string[];
            stores?: { cityLabel: string; stores: LocalStoreProfile[] };
          };
        };
        if (payload.data?.suppliers) {
          setSuppliers(payload.data.suppliers);
          setFetchedAtIso(payload.data.fetchedAtIso);
          setProbeNotes(payload.data.probeNotes ?? []);
          if (payload.data.stores) {
            setCityLabel(payload.data.stores.cityLabel);
            setLocalStores(payload.data.stores.stores);
          }
        }
      }
    } catch {
      // ignore offline
    }
  };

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

  // Live CNC Nesting Layout -> Directly drives activeCost board counts (Price <-> CNC sync)
  const nestingBoards = useMemo(
    () =>
      computeInteractiveNesting(config, cutList, activeSupplier, {
        grainLockByZone,
        overrides: nestingOverrides,
      }),
    [config, cutList, activeSupplier, grainLockByZone, nestingOverrides],
  );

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
      });
      const c = calculateProjectCost(config, cutList, sup, activeHardwareOverride, supBoards);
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
  }, [suppliers, config, cutList, activeHardwareOverride, grainLockByZone, nestingOverrides]);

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

  // 3D AR & CAD exports
  const handleExportGlb = async () => {
    const handlers = sceneExportHandlersRef.current;
    if (!handlers) return;
    setExportBusy(true);
    setArStatusMessage(null);
    try {
      const blob = await handlers.exportGlb();
      const totalW = config.modules.reduce((acc, m) => acc + getEffectiveModuleDims(m, config).widthMm, 0);
      triggerBlobDownload(blob, `meuble-modul3d-${totalW}mm.glb`);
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
      const totalW = config.modules.reduce((acc, m) => acc + getEffectiveModuleDims(m, config).widthMm, 0);
      triggerBlobDownload(blob, `meuble-modul3d-${totalW}mm.usdz`);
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

  // Library actions
  const handleSaveProject = async (params: {
    id?: string;
    name: string;
    category: ProjectCategory;
    variantLabel: string;
    description: string;
    asNewVariant: boolean;
  }): Promise<SavedProject | null> => {
    const id =
      params.asNewVariant || !params.id || params.id.startsWith('preset-')
        ? `proj-${Date.now().toString(36)}`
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
      roomContext: structuredClone(roomContext),
    };

    if (!isReadOnlyShare) {
      setConfig(nextConfig);
    }
    setActiveProjectId(project.id);
    setSavedProjects((prev) => {
      const idx = prev.findIndex((p) => p.id === project.id);
      if (idx >= 0) {
        const clone = [...prev];
        clone[idx] = project;
        return clone;
      }
      return [project, ...prev];
    });

    try {
      await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project }),
      });
    } catch {
      // local state already saved
    }
    return project;
  };

  const handleLoadProject = (proj: SavedProject) => {
    setSharedSnapshot(null);
    if (window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    const cloned = structuredClone(proj.config);
    safeChangeConfig(() => cloned);
    setSelectedModuleId(cloned.modules[0]?.id ?? 'mod-1');
    setNestingOverrides({});
    if (proj.roomContext) {
      setRoomContext(structuredClone(proj.roomContext));
    }
    setActiveProjectId(proj.id);
  };

  const handleDeleteProject = async (id: string) => {
    setSavedProjects((prev) => prev.filter((p) => p.id !== id));
    if (activeProjectId === id) setActiveProjectId(null);
    try {
      await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      // ignore offline
    }
  };

  const handleCreateProfile = async (displayName: string, email: string) => {
    const id = `user-${Date.now().toString(36)}`;
    const nextProf: AtelierUserProfile = { id, displayName, email, roleLabel: 'Atelier' };
    setProfiles((prev) => [...prev, nextProf]);
    setActiveProfileId(id);
    try {
      await fetch('/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: nextProf }),
      });
    } catch {
      // keep local
    }
  };

  const handleCreateShareLink = async (): Promise<string> => {
    const compactPayload = encodeBase64Utf8(
      JSON.stringify({
        title: config.projectName,
        authorName: activeProfile.displayName,
        config,
        roomContext,
      }),
    );
    let shareId = `local-${Date.now().toString(36)}`;
    try {
      const res = await fetch('/api/shares', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: config.projectName,
          authorName: activeProfile.displayName,
          config,
          roomContext,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { snapshot?: SharedProjectSnapshot };
        if (data.snapshot?.shareId) shareId = data.snapshot.shareId;
      }
    } catch {
      // use local fallback token
    }
    return `${window.location.origin}${window.location.pathname}?share=${encodeURIComponent(shareId)}&d=${compactPayload}`;
  };

  const handleDuplicateSharedIntoAtelier = () => {
    if (!sharedSnapshot) return;
    const cloned = structuredClone(sharedSnapshot.config);
    cloned.projectName = `${cloned.projectName} (copie)`;
    setSharedSnapshot(null);
    setConfig(cloned);
    window.history.replaceState({}, '', window.location.pathname);
  };

  const totalActualW = config.modules.reduce((acc, m) => acc + getEffectiveModuleDims(m, config).widthMm, 0);

  const handleDownloadCompleteZip = useCallback(() => {
    const baseUrl = `${window.location.origin}${window.location.pathname}`;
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
    { id: 'suppliers', label: 'Tarifs & Stocks' },
    { id: 'nesting', label: 'Calepinage CNC' },
    { id: 'docs', label: 'Notice, Commande & Gabarits 1:1' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F5F1] dark:bg-[#0E1013] text-zinc-900 dark:text-zinc-100">
      {/* Clean Single-Row Editorial Top Bar */}
      <header className="bg-white/95 dark:bg-zinc-900/95 backdrop-blur border-b border-zinc-200 dark:border-zinc-800 sticky top-0 z-30 no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-6 min-w-0">
            <button
              type="button"
              onClick={() => setWorkspaceTab('studio')}
              className="text-base sm:text-lg font-bold tracking-tight text-zinc-950 dark:text-zinc-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Atelier Modul’3D
            </button>

            <nav className="hidden lg:flex items-center gap-1 bg-zinc-100 dark:bg-zinc-800 p-1 rounded-xl" aria-label="Espaces de travail">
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

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Undo / Redo */}
            <div className="hidden sm:flex items-center border border-zinc-200 dark:border-zinc-700 rounded-lg overflow-hidden bg-zinc-50 dark:bg-zinc-800">
              <button
                type="button"
                onClick={handleUndo}
                disabled={history.past.length === 0 || isReadOnlyShare}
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
                disabled={history.future.length === 0 || isReadOnlyShare}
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
              title="Comparateur côte à côte"
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors whitespace-nowrap cursor-pointer"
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
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-100 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors whitespace-nowrap cursor-pointer"
            >
              <User className="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-300 hidden sm:inline" />
              <FolderOpen className="w-3.5 h-3.5 sm:hidden" />
              <span className="hidden md:inline">{activeProfile.displayName}</span>
              <span className="px-1.5 py-0.5 text-[10px] font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded">
                {savedProjects.length}
              </span>
            </button>

            {/* Complete Production .ZIP Archive */}
            <button
              type="button"
              onClick={handleDownloadCompleteZip}
              data-testid="btn-export-zip"
              title="Exporter le dossier complet (Notice, Gabarits 1:1, CSV, DXF/SVG/NC, Étiquettes QR)"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100 bg-amber-100 dark:bg-amber-900/50 border border-amber-300 dark:border-amber-700 rounded-lg hover:bg-amber-200 dark:hover:bg-amber-800/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5 text-amber-800 dark:text-amber-300" />
              <span className="hidden sm:inline">.ZIP</span>
            </button>

            {/* Print */}
            <button
              type="button"
              onClick={() => {
                delete document.body.dataset.printMode;
                window.print();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-zinc-900 dark:bg-amber-600 rounded-lg hover:opacity-90 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">PDF</span>
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Primary Workspace Tabs */}
        <div className="lg:hidden border-t border-zinc-200 dark:border-zinc-800 px-3 py-2 flex items-center gap-1.5 overflow-x-auto">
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
            className={`${is3dFullscreen ? 'xl:col-span-12 min-h-[78vh]' : 'xl:col-span-7 min-h-[480px] xl:min-h-[680px]'} flex flex-col gap-4`}
          >
            <div className="flex-1 flex flex-col">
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
                  {totalActualW} × {config.defaultDepthMm} ×{' '}
                  {config.defaultHeightMm + (config.baseStyle === 'suspendu' ? 0 : config.baseHeightMm)} mm
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Estimation {activeSupplier.name}</div>
                <div className="text-sm font-bold font-mono tabular-nums text-zinc-950 dark:text-amber-400 mt-0.5" data-testid="live-total-price">
                  {activeCost.totalProjectEur.toFixed(2)} € TTC
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Débit CNC &amp; Chutes</div>
                <div className="text-sm font-bold font-mono tabular-nums text-zinc-950 dark:text-zinc-50 mt-0.5">
                  {activeCost.boardsCount} panneau{activeCost.boardsCount > 1 ? 'x' : ''} · {activeCost.wastePercent}%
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
                    setNestingOverrides({});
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
            postalCode={postalCode}
            cityLabel={cityLabel}
            localStores={localStores}
            selectedStoreId={selectedStoreId}
            queueJob={queueJob}
            onChangePostalCode={handleChangePostalCode}
            onSelectLocalStore={handleSelectLocalStore}
            onQueueRefresh={() => void handleQueueRefresh()}
            onImportCsvFeed={handleImportCsvFeed}
            onSelectSupplier={(id) => safeChangeConfig((prev) => ({ ...prev, selectedSupplier: id }))}
            onSelectHardwareSupplier={(id) =>
              safeChangeConfig((prev) => ({ ...prev, selectedHardwareSupplier: id }))
            }
            onChangeKerf={(kerfMm) => safeChangeConfig((prev) => ({ ...prev, sawKerfMm: kerfMm }))}
            onOverridePrice={handleOverridePrice}
            onOpenComparator={() => setComparatorOpen(true)}
            readOnly={isReadOnlyShare}
          />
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
            <InteractiveNestingBoard
              config={config}
              cutList={cutList}
              supplier={activeSupplier}
              boardsOverride={nestingBoards}
              deliveryReport={deliveryReport}
              grainLockByZone={grainLockByZone}
              onToggleGrainLock={(zone) =>
                setGrainLockByZone((prev) => ({ ...prev, [zone]: !prev[zone] }))
              }
              overrides={nestingOverrides}
              onChangeOverrides={setNestingOverrides}
              readOnly={isReadOnlyShare}
            />
          </div>
        </div>

        {/* TAB 4: Notice, Order Assistant, Consumables, QR Labels & 1:1 Drilling Templates */}
        <div className={workspaceTab === 'docs' ? 'block space-y-6' : 'hidden print:block space-y-6'}>
          <OrderAssistantSection
            config={config}
            cutList={cutList}
            cost={activeCost}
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
        </div>
      </main>

      <footer className="border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 py-5 px-4 sm:px-6 lg:px-8 text-xs text-zinc-500 dark:text-zinc-400 no-print">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>Atelier Modul’3D — Configurateur paramétrique sur mesure au millimètre près</span>
          <span>Prêt pour déploiement GitHub &amp; Render ({storageMode === 'postgres' ? 'Render Postgres' : 'Node.js + Express + Three.js'})</span>
        </div>
      </footer>

      <ProjectLibraryModal
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        profiles={profiles}
        activeProfile={activeProfile}
        onSwitchProfile={(id) => setActiveProfileId(id)}
        onCreateProfile={(displayName, email) => void handleCreateProfile(displayName, email)}
        projects={savedProjects}
        activeProjectId={activeProjectId}
        currentConfig={config}
        currentRoomContext={roomContext}
        isReadOnly={isReadOnlyShare}
        storageMode={storageMode}
        onLoadProject={handleLoadProject}
        onSaveProject={handleSaveProject}
        onDeleteProject={handleDeleteProject}
        onCreateShareLink={handleCreateShareLink}
      />

      <VariantComparatorModal
        open={comparatorOpen}
        onClose={() => setComparatorOpen(false)}
        configA={config}
        costA={activeCost}
        supplier={activeSupplier}
        hardwareTariff={activeHardwareOverride}
        onApplyVariantB={(next) => safeChangeConfig(() => next)}
        readOnly={isReadOnlyShare}
      />
    </div>
  );
}
