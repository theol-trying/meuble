import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyProjectToStock,
  MAX_STOCK_ITEMS,
  MAX_STOCK_QTY,
  normalizeOffcutStock,
  projectPiecesFingerprint,
  type OffcutStockItem,
  type OffcutStockState,
} from '../core/offcuts';
import type { BoardLayout } from '../core/types';
import { randomHexId, readJson, STORAGE_KEYS, writeJson } from '../lib/browserStorage';

const NO_STOCK: OffcutStockItem[] = [];

type StockFields = Omit<OffcutStockItem, 'id'>;

function clampField(key: keyof StockFields, value: StockFields[keyof StockFields]): StockFields[keyof StockFields] {
  if (key === 'materialId') return value;
  const max = key === 'qty' ? MAX_STOCK_QTY : key === 'thicknessMm' ? 100 : 5000;
  const n = Number(value);
  return Math.min(max, Math.max(1, Math.round(Number.isFinite(n) ? n : 1)));
}

/**
 * Chutes en stock de l'utilisateur (matériau, épaisseur, longueur, largeur, quantité). Elles restent
 * dans son navigateur : elles ne sont jamais envoyées au serveur.
 */
export function useOffcutStock() {
  const [stock, setStock] = useState<OffcutStockState>(() =>
    normalizeOffcutStock(readJson(STORAGE_KEYS.offcutStock)),
  );
  /** Stock reçu d'un autre onglet, qui l'a déjà écrit. */
  const fromOtherTab = useRef<OffcutStockState | null>(null);
  useEffect(() => {
    if (stock === fromOtherTab.current) return;
    writeJson(STORAGE_KEYS.offcutStock, stock);
  }, [stock]);

  // Stock modifié dans un autre onglet : repris ici, sinon le prochain changement l'effacerait.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEYS.offcutStock) return;
      fromOtherTab.current = normalizeOffcutStock(readJson(STORAGE_KEYS.offcutStock));
      setStock(fromOtherTab.current);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  /** Chutes proposées au calepinage (aucune si l'utilisateur a désactivé leur emploi). */
  const activeItems = useMemo(() => (stock.useStock ? stock.items : NO_STOCK), [stock]);

  const setUseStock = useCallback((useStock: boolean) => {
    setStock((prev) => ({ ...prev, useStock }));
  }, []);

  const addItem = useCallback((item: StockFields) => {
    setStock((prev) => {
      if (prev.items.length >= MAX_STOCK_ITEMS) return prev;
      const clean = { ...item };
      for (const key of Object.keys(clean) as Array<keyof StockFields>) {
        (clean as Record<string, unknown>)[key] = clampField(key, clean[key]);
      }
      return { ...prev, items: [...prev.items, { ...clean, id: `chute-${randomHexId(6)}` }] };
    });
  }, []);

  const updateItem = useCallback(<K extends keyof StockFields>(id: string, key: K, value: StockFields[K]) => {
    setStock((prev) => ({
      ...prev,
      items: prev.items.map((it) => (it.id === id ? { ...it, [key]: clampField(key, value) } : it)),
    }));
  }, []);

  const removeItem = useCallback((id: string) => {
    setStock((prev) => ({ ...prev, items: prev.items.filter((it) => it.id !== id) }));
  }, []);

  /**
   * Projet débité : ses chutes entrent au stock, celles du stock qu'il a utilisées en sortent. L'emploi
   * du stock est alors suspendu, pour ne pas recalculer ce projet avec ses propres chutes.
   */
  const addProjectOffcuts = useCallback((boards: BoardLayout[]) => {
    setStock((prev) => ({
      useStock: false,
      items: applyProjectToStock(prev.items, boards, () => `chute-${randomHexId(6)}`),
      lastAdded: projectPiecesFingerprint(boards),
    }));
  }, []);

  return { stock, activeItems, setUseStock, addItem, updateItem, removeItem, addProjectOffcuts };
}

export type OffcutStockController = ReturnType<typeof useOffcutStock>;
