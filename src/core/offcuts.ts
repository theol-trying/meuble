// Chutes réutilisables : celles d'un projet (après calepinage) et le stock de l'utilisateur, gardé
// dans son navigateur. Le calepinage pose d'abord les pièces sur ce stock (bois déjà payé).
import { isUsableOffcut } from './guillotine.ts';
import { MATERIALS_CATALOG } from './materials.ts';
import type { BoardLayout, MaterialId } from './types.ts';

export interface OffcutStockItem {
  id: string;
  materialId: MaterialId;
  thicknessMm: number;
  /** Longueur dans le sens du fil. */
  lengthMm: number;
  widthMm: number;
  qty: number;
}

export interface OffcutStockState {
  /** Placer d'abord les pièces sur les chutes en stock. */
  useStock: boolean;
  items: OffcutStockItem[];
}

export const MAX_STOCK_ITEMS = 200;
export const MAX_STOCK_QTY = 99;
/** Au-delà, une chute en stock ne sert plus au calepinage (temps de calcul borné). */
export const MAX_STOCK_PIECES_PER_MATERIAL = 60;

const MATERIAL_IDS = Object.keys(MATERIALS_CATALOG) as MaterialId[];

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function intIn(v: unknown, min: number, max: number): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function emptyOffcutStock(): OffcutStockState {
  return { useStock: true, items: [] };
}

/** Stock lu du navigateur : toute ligne illisible est ignorée, jamais d'exception. */
export function normalizeOffcutStock(raw: unknown): OffcutStockState {
  const rawItems = Array.isArray(raw) ? raw : isRec(raw) && Array.isArray(raw.items) ? raw.items : [];
  const useStock = isRec(raw) && typeof raw.useStock === 'boolean' ? raw.useStock : true;
  const items: OffcutStockItem[] = [];
  const ids = new Set<string>();
  for (const [i, entry] of rawItems.slice(0, MAX_STOCK_ITEMS).entries()) {
    if (!isRec(entry)) continue;
    const materialId = entry.materialId;
    if (typeof materialId !== 'string' || !(MATERIAL_IDS as string[]).includes(materialId)) continue;
    const thicknessMm = intIn(entry.thicknessMm, 1, 100);
    const lengthMm = intIn(entry.lengthMm, 1, 5000);
    const widthMm = intIn(entry.widthMm, 1, 5000);
    const qty = intIn(entry.qty ?? 1, 1, MAX_STOCK_QTY);
    if (thicknessMm === null || lengthMm === null || widthMm === null || qty === null) continue;
    let id = typeof entry.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(entry.id) ? entry.id : `chute-${i + 1}`;
    while (ids.has(id)) id = `${id}-${i + 1}`;
    ids.add(id);
    items.push({ id, materialId: materialId as MaterialId, thicknessMm, lengthMm, widthMm, qty });
  }
  return { useStock, items };
}

export interface ProjectOffcut {
  materialId: MaterialId;
  materialName: string;
  thicknessMm: number;
  lengthMm: number;
  widthMm: number;
  qty: number;
}

/** Chutes réutilisables du projet, regroupées par matériau, épaisseur et dimensions (mm entiers, arrondis vers le bas). */
export function collectProjectOffcuts(boards: BoardLayout[]): ProjectOffcut[] {
  const map = new Map<string, ProjectOffcut>();
  for (const b of boards) {
    for (const o of b.offcuts ?? []) {
      const lengthMm = Math.floor(o.lengthMm);
      const widthMm = Math.floor(o.widthMm);
      if (!isUsableOffcut(lengthMm, widthMm)) continue;
      const key = `${b.materialId}|${b.thicknessMm}|${lengthMm}|${widthMm}`;
      const existing = map.get(key);
      if (existing) existing.qty += 1;
      else map.set(key, { materialId: b.materialId, materialName: b.materialName, thicknessMm: b.thicknessMm, lengthMm, widthMm, qty: 1 });
    }
  }
  return [...map.values()].sort(
    (a, b) => a.materialName.localeCompare(b.materialName) || b.lengthMm * b.widthMm - a.lengthMm * a.widthMm,
  );
}

/** Ajoute des chutes au stock (cumule les quantités des chutes identiques). */
export function addOffcutsToStock(
  items: OffcutStockItem[],
  offcuts: ProjectOffcut[],
  makeId: (index: number) => string,
): OffcutStockItem[] {
  const next = items.map((it) => ({ ...it }));
  let created = 0;
  for (const o of offcuts) {
    const same = next.find(
      (it) =>
        it.materialId === o.materialId &&
        it.thicknessMm === o.thicknessMm &&
        it.lengthMm === o.lengthMm &&
        it.widthMm === o.widthMm,
    );
    if (same) {
      same.qty = Math.min(MAX_STOCK_QTY, same.qty + o.qty);
    } else if (next.length < MAX_STOCK_ITEMS) {
      next.push({
        id: makeId(created++),
        materialId: o.materialId,
        thicknessMm: o.thicknessMm,
        lengthMm: o.lengthMm,
        widthMm: o.widthMm,
        qty: Math.min(MAX_STOCK_QTY, o.qty),
      });
    }
  }
  return next;
}

/** Une entrée par chute physique, pour un matériau et une épaisseur, les plus grandes d'abord. */
export function expandStockForMaterial(
  items: OffcutStockItem[],
  materialId: MaterialId,
  thicknessMm: number,
): Array<{ item: OffcutStockItem; unit: number }> {
  const out: Array<{ item: OffcutStockItem; unit: number }> = [];
  const sorted = items
    .filter((it) => it.materialId === materialId && it.thicknessMm === thicknessMm)
    .sort((a, b) => b.lengthMm * b.widthMm - a.lengthMm * a.widthMm || a.id.localeCompare(b.id));
  for (const item of sorted) {
    for (let u = 0; u < item.qty && out.length < MAX_STOCK_PIECES_PER_MATERIAL; u++) out.push({ item, unit: u + 1 });
  }
  return out;
}

/**
 * Projet débité : les chutes en stock qu'il a utilisées sortent du stock (même matériau, épaisseur
 * et dimensions), ses chutes réutilisables y entrent.
 */
export function applyProjectToStock(
  items: OffcutStockItem[],
  boards: BoardLayout[],
  makeId: (index: number) => string,
): OffcutStockItem[] {
  const next = items.map((it) => ({ ...it }));
  for (const b of boards) {
    if (!b.fromStock || b.pieces.length === 0) continue;
    const used = next.find(
      (it) =>
        it.qty > 0 &&
        it.materialId === b.materialId &&
        it.thicknessMm === b.thicknessMm &&
        it.lengthMm === b.boardLengthMm &&
        it.widthMm === b.boardWidthMm,
    );
    if (used) used.qty -= 1;
  }
  return addOffcutsToStock(
    next.filter((it) => it.qty > 0),
    collectProjectOffcuts(boards),
    makeId,
  );
}
