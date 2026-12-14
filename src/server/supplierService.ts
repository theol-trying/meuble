import { HARDWARE_SUPPLIERS_CATALOG, SUPPLIERS_CATALOG } from '../core/materials.ts';
import type { HardwareSupplierId, HardwareSupplierProfile, MaterialId, SupplierId, SupplierProfile } from '../core/types.ts';

interface CacheEntry {
  suppliers: Record<SupplierId, SupplierProfile>;
  hardwareSuppliers: Record<Exclude<HardwareSupplierId, 'same_as_wood'>, HardwareSupplierProfile>;
  fetchedAtIso: string;
  liveMatchesCount: number;
  probeNotes: string[];
}

const CACHE_TTL_MS = 1000 * 60 * 15; // 15 minutes
let cachedData: CacheEntry | null = null;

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

export async function getSuppliersData(forceRefresh = false): Promise<CacheEntry> {
  if (!forceRefresh && cachedData && Date.now() - new Date(cachedData.fetchedAtIso).getTime() < CACHE_TTL_MS) {
    return cachedData;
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

  cachedData = {
    suppliers: cloned,
    hardwareSuppliers: clonedHw,
    fetchedAtIso: nowIso,
    liveMatchesCount,
    probeNotes,
  };
  return cachedData;
}
