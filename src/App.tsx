import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, FolderOpen, Lock, Printer, RotateCcw, User } from 'lucide-react';
import { CutlistAndNoticeSection } from './components/CutlistAndNoticeSection';
import { DimensionsTab } from './components/DimensionsTab';
import { DrillingTemplatesSection } from './components/DrillingTemplatesSection';
import { MaterialsStylesTab } from './components/MaterialsStylesTab';
import { ProjectLibraryModal } from './components/ProjectLibraryModal';
import { RoomAndArBar } from './components/RoomAndArBar';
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
import { STARTER_PROJECT_PRESETS } from './core/presets';
import { createDefaultRoomContext, evaluateRoomCollisions } from './core/roomCollision';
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
import { FurnitureScene, type SceneExportHandlers } from './three/FurnitureScene';

const STORAGE_KEY = 'atelier_modul_3d_config_v1';
const PROFILES_KEY = 'atelier_modul_3d_profiles_v1';
const ACTIVE_PROFILE_KEY = 'atelier_modul_3d_active_profile_v1';
const PROJECTS_LOCAL_KEY = 'atelier_modul_3d_projects_v1';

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

  const [selectedModuleId, setSelectedModuleId] = useState<string>(() => config.modules[0]?.id ?? 'mod-1');
  const [activeTab, setActiveTab] = useState<'dimensions' | 'styles'>('dimensions');
  const [showDimensions, setShowDimensions] = useState<boolean>(true);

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

  // Clean up object URL for USDZ quick-look link
  useEffect(() => {
    return () => {
      if (usdzUrl) URL.revokeObjectURL(usdzUrl);
    };
  }, [usdzUrl]);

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

  // Fetch supplier prices + local store stocks by postalCode
  const fetchSupplierPrices = useCallback(
    async (refresh = false, cp?: string) => {
      const activeCp = (cp ?? postalCode).replace(/\D/g, '').slice(0, 5) || '75013';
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
    },
    [postalCode],
  );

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
            void fetchSupplierPrices(true, updated.postalCode);
          }
        }
      } catch {
        window.clearInterval(timer);
      }
    }, 350);
    return () => window.clearInterval(timer);
  }, [queueJob, fetchSupplierPrices]);

  const handleChangePostalCode = (nextCp: string) => {
    setPostalCode(nextCp);
    const digits = nextCp.replace(/\D/g, '');
    if (digits.length === 5) {
      void fetchSupplierPrices(false, digits);
    }
  };

  const handleSelectLocalStore = (store: LocalStoreProfile) => {
    setSelectedStoreId(store.storeId);
    if (!isReadOnlyShare) {
      setConfig((prev) => ({ ...prev, selectedSupplier: store.supplierId }));
    }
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

  const safeChangeConfig = useCallback(
    (updater: (prev: FurnitureConfig) => FurnitureConfig) => {
      if (isReadOnlyShare) return;
      setConfig(updater);
    },
    [isReadOnlyShare],
  );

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
    setConfig(cloned);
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

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F5F1] text-zinc-900">
      {/* Clean 3-Zone Top Bar */}
      <header className="bg-white border-b border-zinc-200 no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <a
            href="#studio-3d"
            className="text-base sm:text-lg font-bold tracking-tight text-zinc-950 whitespace-nowrap shrink-0"
          >
            Atelier Modul’3D
          </a>

          <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-zinc-600">
            <a href="#studio-3d" className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0">
              Studio 3D
            </a>
            <a href="#tarifs-tiers" className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0">
              Tarifs &amp; Stocks
            </a>
            <a href="#debit-planches" className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0">
              Calepinage CNC
            </a>
            <a href="#notice-montage" className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0">
              Notice &amp; Débit
            </a>
            <a href="#section-gabarits-1-1" className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0">
              Gabarits 1:1
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLibraryOpen(true)}
              data-testid="btn-open-library"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-zinc-800 bg-zinc-100 border border-zinc-200 rounded-lg hover:bg-zinc-200 transition-colors whitespace-nowrap cursor-pointer"
            >
              <User className="w-3.5 h-3.5 text-zinc-600 hidden sm:inline" />
              <FolderOpen className="w-3.5 h-3.5 sm:hidden" />
              <span className="hidden sm:inline">{activeProfile.displayName}</span>
              <span className="px-1.5 py-0.5 text-[10px] font-mono bg-white border border-zinc-300 rounded">
                {savedProjects.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                delete document.body.dataset.printMode;
                window.print();
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-zinc-900 rounded-lg hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Exporter PDF</span>
            </button>
          </div>
        </div>
      </header>

      {/* Read-Only Shared Project Banner */}
      {sharedSnapshot && (
        <div
          data-testid="readonly-share-banner"
          className="bg-amber-50 border-b border-amber-300 px-4 sm:px-6 lg:px-8 py-2.5 no-print"
        >
          <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-amber-950">
              <Lock className="w-4 h-4 text-amber-700 shrink-0" />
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
                roomContext={roomContext}
                onToggleRoom={() => setRoomContext((p) => ({ ...p, enabled: !p.enabled }))}
                arPanelOpen={arPanelOpen}
                onToggleArPanel={() => setArPanelOpen((o) => !o)}
                onRegisterExportHandlers={(handlers) => {
                  sceneExportHandlersRef.current = handlers;
                }}
              />
            </div>

            {/* Room Interior & WebXR / GLB / USDZ Panel (cleanly beneath 3D canvas) */}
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
                disabled={isReadOnlyShare}
                onClick={() => {
                  const fresh = createDefaultConfig();
                  setConfig(fresh);
                  setSelectedModuleId(fresh.modules[0].id);
                  setNestingOverrides({});
                }}
                aria-label="Réinitialiser la configuration"
                title="Réinitialiser"
                className="p-2 rounded-lg border border-zinc-200 text-zinc-600 hover:text-zinc-950 hover:bg-zinc-50 transition-colors cursor-pointer shrink-0 disabled:opacity-40"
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
        </section>

        {/* Third-Party Supplier Pricing, Local Depot Stocks & Interactive CNC Nesting */}
        <SuppliersAndCuttingSection
          config={config}
          cutList={cutList}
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
          grainLockByZone={grainLockByZone}
          onToggleGrainLock={(zone) =>
            setGrainLockByZone((prev) => ({ ...prev, [zone]: !prev[zone] }))
          }
          nestingOverrides={nestingOverrides}
          onChangeNestingOverrides={setNestingOverrides}
          readOnly={isReadOnlyShare}
        />

        {/* Cutlist Table & IKEA-style Illustrated Notice */}
        <CutlistAndNoticeSection config={config} cutList={cutList} cost={activeCost} />

        {/* 1:1 Scale A4 Drilling Templates */}
        <DrillingTemplatesSection config={config} />
      </main>

      <footer className="border-t border-zinc-200 bg-white py-5 px-4 sm:px-6 lg:px-8 text-xs text-zinc-500 no-print">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>Atelier Modul’3D — Configurateur paramétrique sur mesure au millimètre près</span>
          <span>Prêt pour déploiement GitHub &amp; Render (Node.js + Express + Three.js)</span>
        </div>
      </footer>

      <ProjectLibraryModal
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        profiles={profiles}
        activeProfile={activeProfile}
        onSwitchProfile={(id) => setActiveProfileId(id)}
        onCreateProfile={(displayName, email) => {
          const id = `user-${Date.now().toString(36)}`;
          setProfiles((prev) => [
            ...prev,
            { id, displayName, email, roleLabel: 'Atelier' },
          ]);
          setActiveProfileId(id);
        }}
        projects={savedProjects}
        activeProjectId={activeProjectId}
        currentConfig={config}
        currentRoomContext={roomContext}
        isReadOnly={isReadOnlyShare}
        onLoadProject={handleLoadProject}
        onSaveProject={handleSaveProject}
        onDeleteProject={handleDeleteProject}
        onCreateShareLink={handleCreateShareLink}
      />
    </div>
  );
}
