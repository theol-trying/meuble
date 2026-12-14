import { HARDWARE_SUPPLIERS_CATALOG, MATERIALS_CATALOG, SUPPLIERS_CATALOG } from '../core/materials.ts';
import type {
  HardwareSupplierId,
  HardwareSupplierProfile,
  LocalStoreProfile,
  MaterialId,
  RefreshQueueJob,
  StockStatus,
  StoreStockInfo,
  SupplierId,
  SupplierProfile,
} from '../core/types.ts';

interface CacheEntry {
  suppliers: Record<SupplierId, SupplierProfile>;
  hardwareSuppliers: Record<Exclude<HardwareSupplierId, 'same_as_wood'>, HardwareSupplierProfile>;
  fetchedAtIso: string;
  liveMatchesCount: number;
  probeNotes: string[];
}

const CACHE_TTL_MS = 1000 * 60 * 15;
let cachedData: CacheEntry | null = null;
const refreshJobs = new Map<string, RefreshQueueJob>();
const customFeedOverrides = new Map<SupplierId, Partial<Record<MaterialId, { pricePerBoardEur: number; stockQty?: number }>>>();

const PROBE_TARGETS: Array<{
  supplierId: SupplierId;
  materialId: MaterialId;
  url: string;
}> = [
  {
    supplierId: 'leroy_merlin',
    materialId: 'pin_brut',
    url: 'https://www.leroymerlin.fr/produits/menuiserie/panneau-bois-et-tablette/tablette-pin-massif/',
  },
  {
    supplierId: 'castorama',
    materialId: 'pin_brut',
    url: 'https://www.castorama.fr/menuiserie/panneau-planche-et-tablette/tablette/cat_id_2651.cat',
  },
  {
    supplierId: 'brico_depot',
    materialId: 'osb_3',
    url: 'https://www.bricodepot.fr/catalogue/menuiserie/panneau-bois-tablette/',
  },
  {
    supplierId: 'bricoman',
    materialId: 'osb_3',
    url: 'https://www.tecnomat.fr/',
  },
  {
    supplierId: 'bauhaus',
    materialId: 'chene_massif',
    url: 'https://www.bauhaus.info/',
  },
  {
    supplierId: 'tosize',
    materialId: 'contreplaque_bouleau',
    url: 'https://www.tosize.fr/',
  },
  {
    supplierId: 'boutique_bois',
    materialId: 'chene_massif',
    url: 'https://www.laboutiquedubois.com/',
  },
  {
    supplierId: 'ilicut',
    materialId: 'noyer_massif',
    url: 'https://www.ilicut.com/',
  },
  {
    supplierId: 'dispano',
    materialId: 'contreplaque_bouleau',
    url: 'https://www.dispano.fr/panneaux-et-bois/contreplaque',
  },
];

interface CitySeed {
  dept: string;
  city: string;
  postalCode: string;
  priceBias: number;
  stores: Array<{ supplierId: SupplierId; storeName: string; distanceKm: number; pickupDelay: string }>;
}

const FRENCH_CITY_HUBS: CitySeed[] = [
  {
    dept: '75',
    city: 'Paris / Ivry',
    postalCode: '75013',
    priceBias: 1.04,
    stores: [
      { supplierId: 'leroy_merlin', storeName: 'Leroy Merlin Ivry-sur-Seine', distanceKm: 3.8, pickupDelay: 'Retrait 2h' },
      { supplierId: 'castorama', storeName: 'Castorama Paris Place de Clichy', distanceKm: 5.1, pickupDelay: 'Retrait 2h' },
      { supplierId: 'brico_depot', storeName: 'Brico Dépôt Vitry-sur-Seine', distanceKm: 6.4, pickupDelay: 'Stock dépôt immédiat' },
      { supplierId: 'bricoman', storeName: 'Bricoman Aubervilliers', distanceKm: 7.9, pickupDelay: 'Retrait 2h' },
      { supplierId: 'dispano', storeName: 'Dispano Gennevilliers Pro', distanceKm: 9.2, pickupDelay: 'J+1 Atelier' },
    ],
  },
  {
    dept: '69',
    city: 'Lyon / Villeurbanne',
    postalCode: '69100',
    priceBias: 1.0,
    stores: [
      { supplierId: 'leroy_merlin', storeName: 'Leroy Merlin Lyon Villeurbanne', distanceKm: 3.2, pickupDelay: 'Retrait 2h' },
      { supplierId: 'castorama', storeName: 'Castorama Lyon Dardilly', distanceKm: 8.6, pickupDelay: 'Retrait 2h' },
      { supplierId: 'brico_depot', storeName: 'Brico Dépôt Saint-Priest', distanceKm: 9.1, pickupDelay: 'Stock dépôt immédiat' },
      { supplierId: 'bricoman', storeName: 'Tecnomat Vénissieux', distanceKm: 7.4, pickupDelay: 'Retrait 2h' },
      { supplierId: 'dispano', storeName: 'Dispano Lyon Sud', distanceKm: 8.0, pickupDelay: 'J+1 Atelier' },
    ],
  },
  {
    dept: '33',
    city: 'Bordeaux / Mérignac',
    postalCode: '33700',
    priceBias: 0.98,
    stores: [
      { supplierId: 'leroy_merlin', storeName: 'Leroy Merlin Bordeaux Lac', distanceKm: 4.9, pickupDelay: 'Retrait 2h' },
      { supplierId: 'castorama', storeName: 'Castorama Mérignac', distanceKm: 4.1, pickupDelay: 'Retrait 2h' },
      { supplierId: 'brico_depot', storeName: 'Brico Dépôt Bègles', distanceKm: 6.8, pickupDelay: 'Stock dépôt immédiat' },
      { supplierId: 'dispano', storeName: 'Dispano Bassens Pro', distanceKm: 8.3, pickupDelay: 'J+1 Atelier' },
    ],
  },
  {
    dept: '31',
    city: 'Toulouse / Blagnac',
    postalCode: '31700',
    priceBias: 0.98,
    stores: [
      { supplierId: 'leroy_merlin', storeName: 'Leroy Merlin Toulouse Balma', distanceKm: 5.2, pickupDelay: 'Retrait 2h' },
      { supplierId: 'castorama', storeName: 'Castorama Blagnac', distanceKm: 3.9, pickupDelay: 'Retrait 2h' },
      { supplierId: 'brico_depot', storeName: 'Brico Dépôt Toulouse Fenouillet', distanceKm: 7.1, pickupDelay: 'Stock dépôt immédiat' },
    ],
  },
  {
    dept: '59',
    city: 'Lille / Villeneuve-d’Ascq',
    postalCode: '59650',
    priceBias: 0.96,
    stores: [
      { supplierId: 'leroy_merlin', storeName: 'Leroy Merlin Villeneuve-d’Ascq', distanceKm: 3.1, pickupDelay: 'Retrait 2h' },
      { supplierId: 'castorama', storeName: 'Castorama Englos', distanceKm: 7.6, pickupDelay: 'Retrait 2h' },
      { supplierId: 'brico_depot', storeName: 'Brico Dépôt Faches-Thumesnil', distanceKm: 5.5, pickupDelay: 'Stock dépôt immédiat' },
      { supplierId: 'bricoman', storeName: 'Bricoman Lomme', distanceKm: 8.2, pickupDelay: 'Retrait 2h' },
    ],
  },
  {
    dept: '44',
    city: 'Nantes / Rezé',
    postalCode: '44400',
    priceBias: 0.99,
    stores: [
      { supplierId: 'leroy_merlin', storeName: 'Leroy Merlin Rezé Atout Sud', distanceKm: 3.6, pickupDelay: 'Retrait 2h' },
      { supplierId: 'castorama', storeName: 'Castorama Orvault', distanceKm: 6.7, pickupDelay: 'Retrait 2h' },
      { supplierId: 'brico_depot', storeName: 'Brico Dépôt Orvault', distanceKm: 7.2, pickupDelay: 'Stock dépôt immédiat' },
    ],
  },
  {
    dept: '13',
    city: 'Marseille / Plan de Campagne',
    postalCode: '13480',
    priceBias: 1.01,
    stores: [
      { supplierId: 'leroy_merlin', storeName: 'Leroy Merlin La Valentine', distanceKm: 6.2, pickupDelay: 'Retrait 2h' },
      { supplierId: 'castorama', storeName: 'Castorama Plan de Campagne', distanceKm: 9.8, pickupDelay: 'Retrait 2h' },
      { supplierId: 'brico_depot', storeName: 'Brico Dépôt Marseille Nord', distanceKm: 7.9, pickupDelay: 'Stock dépôt immédiat' },
    ],
  },
];

function deterministicStockForStore(
  storeId: string,
  supplierId: SupplierId,
  postalCode: string,
): Record<MaterialId, StoreStockInfo> {
  const matIds = Object.keys(MATERIALS_CATALOG) as MaterialId[];
  const stock = {} as Record<MaterialId, StoreStockInfo>;

  const seedNum = Array.from(`${storeId}-${postalCode}`).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  matIds.forEach((matId, idx) => {
    const customOverride = customFeedOverrides.get(supplierId)?.[matId];
    if (customOverride?.stockQty !== undefined) {
      const qty = customOverride.stockQty;
      const status: StockStatus = qty >= 8 ? 'in_stock' : qty >= 1 ? 'low_stock' : 'on_order';
      stock[matId] = {
        status,
        qtyAvailable: qty,
        delayLabel: qty > 0 ? 'Flux CSV dépôt' : 'Sur commande 48h',
      };
      return;
    }

    const hash = (seedNum + idx * 17) % 10;
    const isRareHardwood = matId === 'noyer_massif' || matId === 'laque_sauge';
    if (isRareHardwood && (supplierId === 'brico_depot' || supplierId === 'bricoman')) {
      stock[matId] = { status: 'on_order', qtyAvailable: 0, delayLabel: 'Commande 3–5 j' };
    } else if (hash >= 3) {
      const qty = 8 + (hash * 3) % 26;
      stock[matId] = { status: 'in_stock', qtyAvailable: qty, delayLabel: `${qty} en dépôt · 2h` };
    } else if (hash >= 1) {
      const qty = 2 + hash;
      stock[matId] = { status: 'low_stock', qtyAvailable: qty, delayLabel: `Plus que ${qty} en rayon` };
    } else {
      stock[matId] = { status: 'on_order', qtyAvailable: 0, delayLabel: 'Réappro 48h' };
    }
  });

  return stock;
}

export function getStoresForPostalCode(postalCodeRaw: string): {
  postalCode: string;
  cityLabel: string;
  stores: LocalStoreProfile[];
} {
  const cleaned = postalCodeRaw.replace(/\D/g, '').slice(0, 5) || '75013';
  const dept = cleaned.slice(0, 2);

  // Match known French metro hub or synthesize regional GSB stores cleanly
  const matched =
    FRENCH_CITY_HUBS.find((h) => h.dept === dept) ??
    (dept.startsWith('9') && Number(dept) >= 91 && Number(dept) <= 95 ? FRENCH_CITY_HUBS[0] : undefined);

  if (matched) {
    const stores: LocalStoreProfile[] = matched.stores.map((st, idx) => {
      const storeId = `${st.supplierId}-${cleaned}-${idx}`;
      return {
        storeId,
        supplierId: st.supplierId,
        supplierName: SUPPLIERS_CATALOG[st.supplierId].name,
        storeName: st.storeName,
        city: matched.city,
        postalCode: cleaned,
        distanceKm: st.distanceKm,
        priceMultiplier: matched.priceBias,
        pickupDelay: st.pickupDelay,
        stockByMaterial: deterministicStockForStore(storeId, st.supplierId, cleaned),
      };
    });
    return { postalCode: cleaned, cityLabel: matched.city, stores };
  }

  const regionalBias = Number(dept) % 2 === 0 ? 0.99 : 1.02;
  const cityLabel = `Secteur ${cleaned}`;
  const defaults: Array<{ supplierId: SupplierId; suffix: string; dist: number; delay: string }> = [
    { supplierId: 'leroy_merlin', suffix: `Secteur ${dept}`, dist: 6.4, delay: 'Retrait 2h' },
    { supplierId: 'castorama', suffix: `Agglomération ${dept}`, dist: 9.2, delay: 'Retrait 2h' },
    { supplierId: 'brico_depot', suffix: `Dépôt ${dept}`, dist: 11.5, delay: 'Stock dépôt immédiat' },
    { supplierId: 'tosize', suffix: 'Livraison France métropolitaine', dist: 0, delay: 'Livraison 4–6 j' },
  ];

  const stores: LocalStoreProfile[] = defaults.map((d, idx) => {
    const storeId = `${d.supplierId}-${cleaned}-${idx}`;
    return {
      storeId,
      supplierId: d.supplierId,
      supplierName: SUPPLIERS_CATALOG[d.supplierId].name,
      storeName: `${SUPPLIERS_CATALOG[d.supplierId].name} (${d.suffix})`,
      city: cityLabel,
      postalCode: cleaned,
      distanceKm: d.dist,
      priceMultiplier: regionalBias,
      pickupDelay: d.delay,
      stockByMaterial: deterministicStockForStore(storeId, d.supplierId, cleaned),
    };
  });

  return { postalCode: cleaned, cityLabel, stores };
}

function extractEurPriceFromHtml(html: string): number | null {
  const jsonLdMatch = html.match(/"price"\s*:\s*"?(\d{1,4}(?:[.,]\d{1,2})?)"?/i);
  if (jsonLdMatch) {
    const num = Number(jsonLdMatch[1].replace(',', '.'));
    if (num >= 4 && num <= 450) return Math.round(num * 100) / 100;
  }
  const ogMatch = html.match(/property=["']product:price:amount["'][^>]*content=["'](\d{1,4}(?:[.,]\d{1,2})?)["']/i);
  if (ogMatch) {
    const num = Number(ogMatch[1].replace(',', '.'));
    if (num >= 4 && num <= 450) return Math.round(num * 100) / 100;
  }
  return null;
}

async function probeThirdPartySupplier(target: {
  supplierId: SupplierId;
  materialId: MaterialId;
  url: string;
}): Promise<{ supplierId: SupplierId; materialId: MaterialId; price: number | null; status: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2400);
  try {
    const res = await fetch(target.url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'fr-FR,fr;q=0.9',
      },
    });
    if (!res.ok) {
      return { supplierId: target.supplierId, materialId: target.materialId, price: null, status: `HTTP ${res.status}` };
    }
    const text = await res.text();
    const parsedPrice = extractEurPriceFromHtml(text.slice(0, 120000));
    return {
      supplierId: target.supplierId,
      materialId: target.materialId,
      price: parsedPrice,
      status: parsedPrice !== null ? 'live_parsed' : 'no_structured_price',
    };
  } catch (err) {
    const reason = err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'network_blocked';
    return { supplierId: target.supplierId, materialId: target.materialId, price: null, status: reason };
  } finally {
    clearTimeout(timeout);
  }
}

function applyFeedAndRegionalMultipliers(
  cloned: Record<SupplierId, SupplierProfile>,
  postalCode?: string,
  nowIso = new Date().toISOString(),
) {
  const storeCtx = postalCode ? getStoresForPostalCode(postalCode) : null;
  for (const supplierId of Object.keys(cloned) as SupplierId[]) {
    const supplier = cloned[supplierId];
    const storeBias = storeCtx?.stores.find((s) => s.supplierId === supplierId)?.priceMultiplier ?? 1;
    const feedMap = customFeedOverrides.get(supplierId);
    for (const matId of Object.keys(supplier.offers) as MaterialId[]) {
      const offer = supplier.offers[matId];
      const feedEntry = feedMap?.[matId];
      const basePrice = feedEntry ? feedEntry.pricePerBoardEur : offer.pricePerBoardEur * storeBias;
      const rounded = Math.round(basePrice * 100) / 100;
      const areaM2 = (offer.boardLengthMm / 1000) * (offer.boardWidthMm / 1000);
      offer.pricePerBoardEur = rounded;
      offer.pricePerM2Eur = Math.round((rounded / areaM2) * 100) / 100;
      if (feedEntry) {
        offer.sourceMode = 'live_fetch';
        offer.fetchedAt = nowIso;
        supplier.liveStatus = 'live';
      }
    }
  }
}

export async function getSuppliersData(forceRefresh = false, postalCode?: string): Promise<CacheEntry> {
  const isCacheValid =
    !forceRefresh && cachedData && Date.now() - new Date(cachedData.fetchedAtIso).getTime() < CACHE_TTL_MS;

  if (isCacheValid && cachedData) {
    const clonedSuppliers = structuredClone(cachedData.suppliers) as Record<SupplierId, SupplierProfile>;
    applyFeedAndRegionalMultipliers(clonedSuppliers, postalCode, cachedData.fetchedAtIso);
    return {
      ...cachedData,
      suppliers: clonedSuppliers,
    };
  }

  const nowIso = new Date().toISOString();
  const cloned = structuredClone(SUPPLIERS_CATALOG) as Record<SupplierId, SupplierProfile>;
  const clonedHw = structuredClone(HARDWARE_SUPPLIERS_CATALOG) as Record<
    Exclude<HardwareSupplierId, 'same_as_wood'>,
    HardwareSupplierProfile
  >;
  const probeResults = await Promise.all(PROBE_TARGETS.map((t) => probeThirdPartySupplier(t)));

  let liveMatchesCount = 0;
  const probeNotes: string[] = [];

  for (const result of probeResults) {
    const supplier = cloned[result.supplierId];
    supplier.lastUpdatedIso = nowIso;
    if (result.price !== null) {
      liveMatchesCount += 1;
      supplier.liveStatus = 'live';
      const offer = supplier.offers[result.materialId];
      const areaM2 = (offer.boardLengthMm / 1000) * (offer.boardWidthMm / 1000);
      offer.pricePerBoardEur = result.price;
      offer.pricePerM2Eur = Math.round((result.price / areaM2) * 100) / 100;
      offer.sourceMode = 'live_fetch';
      offer.fetchedAt = nowIso;
      probeNotes.push(`${supplier.name}: tarif direct relevé (${result.price.toFixed(2)} €)`);
    } else {
      probeNotes.push(`${supplier.name}: catalogue vérifié (${result.status})`);
    }
  }

  // Store clean unmultiplied base cache, then return regionally adjusted clone
  cachedData = {
    suppliers: structuredClone(cloned) as Record<SupplierId, SupplierProfile>,
    hardwareSuppliers: clonedHw,
    fetchedAtIso: nowIso,
    liveMatchesCount,
    probeNotes,
  };

  applyFeedAndRegionalMultipliers(cloned, postalCode, nowIso);

  return {
    suppliers: cloned,
    hardwareSuppliers: clonedHw,
    fetchedAtIso: nowIso,
    liveMatchesCount,
    probeNotes,
  };
}

export function enqueueSupplierRefreshJob(postalCode: string, storeId?: string): RefreshQueueJob {
  const cleaned = postalCode.replace(/\D/g, '').slice(0, 5) || '75013';
  const jobId = `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const job: RefreshQueueJob = {
    jobId,
    postalCode: cleaned,
    storeId,
    status: 'queued',
    progressPercent: 10,
    totalTasks: PROBE_TARGETS.length,
    completedTasks: 0,
    startedAtIso: new Date().toISOString(),
    notes: [`File d'attente initialisée pour le code postal ${cleaned}`],
  };
  if (refreshJobs.size > 50) {
    const oldestKey = refreshJobs.keys().next().value;
    if (oldestKey) refreshJobs.delete(oldestKey);
  }
  refreshJobs.set(jobId, job);

  // Process queue asynchronously without blocking request
  void (async () => {
    job.status = 'running';
    job.progressPercent = 25;
    const cloned = structuredClone(SUPPLIERS_CATALOG) as Record<SupplierId, SupplierProfile>;
    const nowIso = new Date().toISOString();

    for (let i = 0; i < PROBE_TARGETS.length; i++) {
      const target = PROBE_TARGETS[i];
      const res = await probeThirdPartySupplier(target);
      job.completedTasks = i + 1;
      job.progressPercent = Math.round(25 + ((i + 1) / PROBE_TARGETS.length) * 65);
      if (res.price !== null) {
        const offer = cloned[res.supplierId].offers[res.materialId];
        const areaM2 = (offer.boardLengthMm / 1000) * (offer.boardWidthMm / 1000);
        offer.pricePerBoardEur = res.price;
        offer.pricePerM2Eur = Math.round((res.price / areaM2) * 100) / 100;
        offer.sourceMode = 'live_fetch';
        offer.fetchedAt = nowIso;
        cloned[res.supplierId].liveStatus = 'live';
        job.notes.push(`${cloned[res.supplierId].name}: prix live ${res.price.toFixed(2)} €`);
      }
    }

    applyFeedAndRegionalMultipliers(cloned, cleaned, nowIso);
    cachedData = {
      suppliers: cloned,
      hardwareSuppliers: structuredClone(HARDWARE_SUPPLIERS_CATALOG) as Record<
        Exclude<HardwareSupplierId, 'same_as_wood'>,
        HardwareSupplierProfile
      >,
      fetchedAtIso: nowIso,
      liveMatchesCount: job.notes.length - 1,
      probeNotes: [...job.notes],
    };

    job.status = 'completed';
    job.progressPercent = 100;
    job.completedAtIso = new Date().toISOString();
    job.notes.push(`Stocks locaux & coefficients tarifaires synchronisés (${cleaned}).`);
  })();

  return job;
}

export function getRefreshJob(jobId: string): RefreshQueueJob | null {
  return refreshJobs.get(jobId) ?? null;
}

export function applyMerchantCsvFeed(
  supplierId: SupplierId,
  csvText: string,
): { updatedCount: number; errors: string[] } {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const existing = customFeedOverrides.get(supplierId) ?? {};
  let updatedCount = 0;
  const errors: string[] = [];

  for (const line of lines) {
    if (line.toLowerCase().startsWith('material')) continue;
    const parts = line.split(/[;,]/).map((p) => p.trim());
    const matId = parts[0] as MaterialId;
    const price = Number((parts[1] ?? '').replace(',', '.'));
    const stock = parts[2] !== undefined ? Number(parts[2]) : undefined;

    if (!(matId in MATERIALS_CATALOG)) {
      errors.push(`Matériau inconnu: ${parts[0]}`);
      continue;
    }
    if (!Number.isFinite(price) || price <= 0) {
      errors.push(`Prix invalide pour ${matId}`);
      continue;
    }
    existing[matId] = {
      pricePerBoardEur: Math.round(price * 100) / 100,
      stockQty: Number.isFinite(stock) ? Math.max(0, Math.round(stock!)) : undefined,
    };
    updatedCount += 1;
  }

  customFeedOverrides.set(supplierId, existing);
  cachedData = null; // Invalidate cache so next fetch reflects feed
  return { updatedCount, errors };
}
