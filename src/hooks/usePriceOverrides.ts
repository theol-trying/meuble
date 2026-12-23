import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SUPPLIERS_CATALOG } from '../core/materials';
import {
  applyPriceOverrides,
  normalizePriceOverrides,
  parsePriceCsv,
  setPriceOverride,
  type PriceOverrides,
} from '../core/pricing';
import type { MaterialId, SupplierId } from '../core/types';
import { readJson, STORAGE_KEYS, writeJson } from '../lib/browserStorage';

const SUPPLIER_IDS = Object.keys(SUPPLIERS_CATALOG) as SupplierId[];

/**
 * Prix indicatifs du catalogue, éventuellement remplacés par les prix saisis ou importés par
 * l'utilisateur. Ces prix restent dans son navigateur : ils ne sont jamais envoyés au serveur.
 */
export function usePriceOverrides() {
  const [priceOverrides, setPriceOverrides] = useState<PriceOverrides>(() =>
    normalizePriceOverrides(readJson(STORAGE_KEYS.priceOverrides), SUPPLIER_IDS),
  );
  /** Prix reçus d'un autre onglet, qui les a déjà écrits. */
  const fromOtherTab = useRef<PriceOverrides | null>(null);
  useEffect(() => {
    if (priceOverrides === fromOtherTab.current) return;
    writeJson(STORAGE_KEYS.priceOverrides, priceOverrides);
  }, [priceOverrides]);

  // Prix modifiés ou importés dans un autre onglet : repris ici, sinon le prochain changement les effacerait.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEYS.priceOverrides) return;
      fromOtherTab.current = normalizePriceOverrides(readJson(STORAGE_KEYS.priceOverrides), SUPPLIER_IDS);
      setPriceOverrides(fromOtherTab.current);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const suppliers = useMemo(() => applyPriceOverrides(SUPPLIERS_CATALOG, priceOverrides), [priceOverrides]);

  const overridePrice = useCallback((supplierId: SupplierId, materialId: MaterialId, pricePerBoardEur: number | null) => {
    setPriceOverrides((prev) => setPriceOverride(prev, supplierId, materialId, pricePerBoardEur));
  }, []);

  const importPriceCsv = useCallback((supplierId: SupplierId, csvText: string) => {
    const { prices, errors } = parsePriceCsv(csvText);
    setPriceOverrides((prev) => {
      let next = prev;
      for (const [materialId, price] of Object.entries(prices)) {
        next = setPriceOverride(next, supplierId, materialId as MaterialId, price ?? null);
      }
      return next;
    });
    return { updated: Object.keys(prices).length, errors };
  }, []);

  const resetPrices = useCallback((supplierId: SupplierId) => {
    setPriceOverrides((prev) => {
      const next = { ...prev };
      delete next[supplierId];
      return next;
    });
  }, []);

  return { priceOverrides, suppliers, overridePrice, importPriceCsv, resetPrices };
}
