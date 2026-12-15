// Prix personnels : l'utilisateur remplace les prix indicatifs du catalogue par ses propres prix
// (saisie directe ou collage d'un tableau CSV). Ces prix restent dans SON navigateur et ne
// modifient jamais les estimations des autres visiteurs.
import { MATERIALS_CATALOG } from './materials.ts';
import type { MaterialId, SupplierId, SupplierProfile } from './types.ts';

/** Prix par panneau (€) saisis par l'utilisateur, par enseigne puis par matériau. */
export type PriceOverrides = Partial<Record<SupplierId, Partial<Record<MaterialId, number>>>>;

export const MIN_BOARD_PRICE_EUR = 0.5;
export const MAX_BOARD_PRICE_EUR = 5000;

export function applyPriceOverrides(
  catalog: Record<SupplierId, SupplierProfile>,
  overrides: PriceOverrides,
): Record<SupplierId, SupplierProfile> {
  const out = { ...catalog };
  for (const supplierId of Object.keys(overrides) as SupplierId[]) {
    const supplier = catalog[supplierId];
    const prices = overrides[supplierId];
    if (!supplier || !prices) continue;
    const offers = { ...supplier.offers };
    for (const materialId of Object.keys(prices) as MaterialId[]) {
      const offer = offers[materialId];
      const price = prices[materialId];
      if (!offer || typeof price !== 'number' || !Number.isFinite(price)) continue;
      const areaM2 = (offer.boardLengthMm / 1000) * (offer.boardWidthMm / 1000);
      offers[materialId] = {
        ...offer,
        pricePerBoardEur: price,
        pricePerM2Eur: Math.round((price / areaM2) * 100) / 100,
        sourceMode: 'user',
      };
    }
    out[supplierId] = { ...supplier, offers };
  }
  return out;
}

export function setPriceOverride(
  overrides: PriceOverrides,
  supplierId: SupplierId,
  materialId: MaterialId,
  price: number | null,
): PriceOverrides {
  const forSupplier = { ...(overrides[supplierId] ?? {}) };
  if (price === null || !Number.isFinite(price)) {
    delete forSupplier[materialId];
  } else {
    forSupplier[materialId] = Math.round(Math.min(MAX_BOARD_PRICE_EUR, Math.max(MIN_BOARD_PRICE_EUR, price)) * 100) / 100;
  }
  const next = { ...overrides, [supplierId]: forSupplier };
  if (Object.keys(forSupplier).length === 0) delete next[supplierId];
  return next;
}

/** Garde uniquement des entrées valides (lecture du localStorage). */
export function normalizePriceOverrides(raw: unknown, supplierIds: readonly SupplierId[]): PriceOverrides {
  const out: PriceOverrides = {};
  if (typeof raw !== 'object' || raw === null) return out;
  for (const supplierId of supplierIds) {
    const prices = (raw as Record<string, unknown>)[supplierId];
    if (typeof prices !== 'object' || prices === null) continue;
    for (const [materialId, value] of Object.entries(prices)) {
      if (!(materialId in MATERIALS_CATALOG) || typeof value !== 'number') continue;
      const next = setPriceOverride(out, supplierId, materialId as MaterialId, value);
      Object.assign(out, next);
    }
  }
  return out;
}

function parsePrice(raw: string): number {
  // « 1 234,50 € », « 12.5 », « 12,50 »
  const cleaned = raw.replace(/[€\s ]/g, '').replace(',', '.');
  return /^\d+(\.\d+)?$/.test(cleaned) ? Number(cleaned) : NaN;
}

function findMaterial(token: string): MaterialId | null {
  const t = token.trim().toLowerCase();
  if (!t) return null;
  if (t in MATERIALS_CATALOG) return t as MaterialId;
  const byName = Object.values(MATERIALS_CATALOG).find((m) => m.name.toLowerCase() === t);
  return byName ? byName.id : null;
}

/**
 * Lit un tableau collé depuis un tableur ou un fichier CSV : une ligne par matériau,
 * « identifiant ou nom du matériau » puis « prix par panneau ». Séparateurs acceptés :
 * point-virgule, tabulation ou virgule ; la virgule décimale (12,50) est comprise.
 */
export function parsePriceCsv(text: string): { prices: Partial<Record<MaterialId, number>>; errors: string[] } {
  const prices: Partial<Record<MaterialId, number>> = {};
  const errors: string[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  lines.forEach((line, idx) => {
    const delimiter = line.includes(';') ? ';' : line.includes('\t') ? '\t' : ',';
    let cells = line.split(delimiter).map((c) => c.trim());
    // Avec la virgule comme séparateur, « pin_brut,12,50 » = prix 12,50 : on recolle la décimale.
    if (delimiter === ',' && cells.length === 3 && /^\d{1,2}$/.test(cells[2])) {
      cells = [cells[0], `${cells[1]},${cells[2]}`];
    }
    const materialId = findMaterial(cells[0] ?? '');
    if (!materialId) {
      // Ligne d'en-tête (« matériau;prix ») ignorée sans erreur.
      if (idx === 0 && !/\d/.test(line)) return;
      errors.push(`Ligne ${idx + 1} : matériau inconnu « ${(cells[0] ?? '').slice(0, 40)} »`);
      return;
    }
    const price = parsePrice(cells[1] ?? '');
    if (!Number.isFinite(price) || price < MIN_BOARD_PRICE_EUR || price > MAX_BOARD_PRICE_EUR) {
      errors.push(`Ligne ${idx + 1} : prix invalide pour ${materialId}`);
      return;
    }
    prices[materialId] = Math.round(price * 100) / 100;
  });
  return { prices, errors };
}
