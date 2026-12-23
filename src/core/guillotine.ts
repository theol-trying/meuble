// Calepinage guillotine : chaque coupe traverse de bord à bord le rectangle en cours, comme à la
// scie à panneaux. Deux outils purs :
// - packGuillotine : rangement des pièces (plusieurs stratégies, on garde la meilleure) ;
// - analyzeGuillotine : lecture d'un plan quelconque (faisabilité, nombre de coupes, chutes).

const EPS = 1e-6;

/** Chute réutilisable : au moins 250 mm de long et 80 mm de large. */
export const MIN_OFFCUT_LONG_MM = 250;
export const MIN_OFFCUT_SHORT_MM = 80;

export function isUsableOffcut(wMm: number, hMm: number): boolean {
  return Math.max(wMm, hMm) >= MIN_OFFCUT_LONG_MM && Math.min(wMm, hMm) >= MIN_OFFCUT_SHORT_MM;
}

export interface GRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PackItem {
  id: number;
  /** Dimension le long du panneau (sens du fil). */
  w: number;
  /** Dimension en travers du panneau. */
  h: number;
  canRotate: boolean;
}

export interface PackBinSpec {
  lengthMm: number;
  widthMm: number;
  /** Chute en stock : gratuite et remplie en priorité. */
  stock: boolean;
  /** Repère libre de l'appelant. */
  ref: number;
}

export interface PackPlacement {
  id: number;
  x: number;
  y: number;
  rotated: boolean;
}

export interface PackedBin {
  spec: PackBinSpec;
  placements: PackPlacement[];
  /** Rectangles restés libres (trait de scie déduit). */
  free: GRect[];
  cuts: number;
}

export interface PackResult {
  /** Chutes en stock utilisées puis panneaux achetés, dans l'ordre d'ouverture. */
  bins: PackedBin[];
  /** Pièces qui ne tiennent pas dans le panneau, même pivotées quand le fil le permet. */
  oversize: number[];
  /** Nombre de stratégies essayées. */
  strategiesTried: number;
}

interface Orientation {
  w: number;
  h: number;
  rotated: boolean;
}

interface WorkBin {
  spec: PackBinSpec;
  free: GRect[];
  /** Rectangles libres trop petits pour les pièces restantes (gardés pour le bilan des chutes). */
  closed: GRect[];
  placements: PackPlacement[];
  cuts: number;
  pieceArea: number;
}

// Choix du rectangle libre
const FIT_AREA = 0;
const FIT_SHORT_SIDE = 1;
const FIT_LONG_SIDE = 2;
const FIT_BOTTOM_LEFT = 3;

// Choix de la coupe qui partage le reste du rectangle
const SPLIT_SHORTER_LEFTOVER = 0;
const SPLIT_LONGER_LEFTOVER = 1;
const SPLIT_MAX_AREA = 2;
const SPLIT_MIN_AREA = 3;
const SPLIT_RIP = 4; // coupe en long d'abord (bandes)
const SPLIT_CROSS = 5; // coupe en travers d'abord

interface Strategy {
  order: number;
  fit: number;
  split: number;
  /** true : meilleur emplacement parmi tous les panneaux ouverts ; false : premier panneau qui convient. */
  globalBins: boolean;
}

function sideDims(it: PackItem): { along: number; across: number } {
  return it.canRotate
    ? { along: Math.max(it.w, it.h), across: Math.min(it.w, it.h) }
    : { along: it.w, across: it.h };
}

// Ordres de tri (décroissants) : surface, plus grand côté, largeur en travers, longueur, périmètre,
// plus petit côté.
const ORDER_KEYS: Array<(it: PackItem) => [number, number]> = [
  (it) => [it.w * it.h, Math.max(it.w, it.h)],
  (it) => [Math.max(it.w, it.h), Math.min(it.w, it.h)],
  (it) => {
    const d = sideDims(it);
    return [d.across, d.along];
  },
  (it) => {
    const d = sideDims(it);
    return [d.along, d.across];
  },
  (it) => [it.w + it.h, it.w * it.h],
  (it) => [Math.min(it.w, it.h), Math.max(it.w, it.h)],
];

const FIT_MODES: Array<{ fit: number; globalBins: boolean }> = [
  { fit: FIT_AREA, globalBins: true },
  { fit: FIT_SHORT_SIDE, globalBins: true },
  { fit: FIT_BOTTOM_LEFT, globalBins: false },
  { fit: FIT_LONG_SIDE, globalBins: true },
  { fit: FIT_AREA, globalBins: false },
  { fit: FIT_SHORT_SIDE, globalBins: false },
  { fit: FIT_LONG_SIDE, globalBins: false },
];

const SPLITS = [
  SPLIT_SHORTER_LEFTOVER,
  SPLIT_RIP,
  SPLIT_MAX_AREA,
  SPLIT_CROSS,
  SPLIT_LONGER_LEFTOVER,
  SPLIT_MIN_AREA,
];

/**
 * Stratégies essayées, les plus utiles d'abord : les douze premières suffisaient à trouver la
 * meilleure solution sur un jeu d'essai (préréglages × enseignes × 1, 2 et 4 fois les modules).
 */
const STRATEGIES: Strategy[] = (() => {
  const all: Strategy[] = [];
  for (const split of SPLITS) {
    for (const mode of FIT_MODES) {
      for (let order = 0; order < ORDER_KEYS.length; order++) {
        all.push({ order, fit: mode.fit, split, globalBins: mode.globalBins });
      }
    }
  }
  const priority = [42, 6, 175, 13, 54, 49, 100, 152, 218, 223, 14, 217];
  return [...priority.map((i) => all[i]), ...all.filter((_, i) => !priority.includes(i))];
})();

/** Plafond de stratégies, réduit sur les gros projets (pièces × stratégies bornées). */
const MAX_STRATEGIES = 64;
const MIN_STRATEGIES = 16;
const WORK_BUDGET = 12_000;

function sortItems(items: PackItem[], order: number): PackItem[] {
  const key = ORDER_KEYS[order];
  const keyed = items.map((it) => ({ it, k: key(it) }));
  keyed.sort((a, b) => b.k[0] - a.k[0] || b.k[1] - a.k[1] || a.it.id - b.it.id);
  return keyed.map((e) => e.it);
}

function newBin(spec: PackBinSpec): WorkBin {
  return {
    spec,
    free: [{ x: 0, y: 0, w: spec.lengthMm, h: spec.widthMm }],
    closed: [],
    placements: [],
    cuts: 0,
    pieceArea: 0,
  };
}

function orientations(it: PackItem): Orientation[] {
  const list: Orientation[] = [{ w: it.w, h: it.h, rotated: false }];
  if (it.canRotate && it.w !== it.h) list.push({ w: it.h, h: it.w, rotated: true });
  return list;
}

interface Candidate {
  bin: WorkBin | null;
  rectIndex: number;
  ori: Orientation | null;
  s1: number;
  s2: number;
}

/** Cherche le meilleur rectangle libre ; `c` est réutilisé (pas d'allocation dans la boucle chaude). */
function findBest(
  c: Candidate,
  bins: WorkBin[],
  oris: Orientation[],
  minW: number,
  minH: number,
  fit: number,
  globalBins: boolean,
): boolean {
  c.bin = null;
  c.ori = null;
  c.s1 = Infinity;
  c.s2 = Infinity;
  for (const bin of bins) {
    const free = bin.free;
    for (let i = 0; i < free.length; i++) {
      const f = free[i];
      if (f.w + EPS < minW || f.h + EPS < minH) {
        // Plus aucune pièce restante n'y tient : rectangle clos.
        bin.closed.push(f);
        free[i] = free[free.length - 1];
        free.pop();
        i--;
        continue;
      }
      for (const o of oris) {
        if (o.w > f.w + EPS || o.h > f.h + EPS) continue;
        const dw = f.w - o.w;
        const dh = f.h - o.h;
        let s1: number;
        let s2: number;
        if (fit === FIT_SHORT_SIDE) {
          s1 = Math.min(dw, dh);
          s2 = Math.max(dw, dh);
        } else if (fit === FIT_LONG_SIDE) {
          s1 = Math.max(dw, dh);
          s2 = Math.min(dw, dh);
        } else if (fit === FIT_BOTTOM_LEFT) {
          s1 = f.y;
          s2 = f.x;
        } else {
          s1 = f.w * f.h - o.w * o.h;
          s2 = Math.min(dw, dh);
        }
        if (s1 < c.s1 - EPS || (s1 <= c.s1 + EPS && s2 < c.s2 - EPS)) {
          c.bin = bin;
          c.rectIndex = i;
          c.ori = o;
          c.s1 = s1;
          c.s2 = s2;
        }
      }
    }
    if (c.bin && !globalBins) return true;
  }
  return c.bin !== null;
}

function splitHorizontally(split: number, f: GRect, o: Orientation, kerf: number): boolean {
  const dw = f.w - o.w;
  const dh = f.h - o.h;
  switch (split) {
    case SPLIT_LONGER_LEFTOVER:
      return dw > dh;
    case SPLIT_MAX_AREA:
    case SPLIT_MIN_AREA: {
      const rw = Math.max(0, dw - kerf);
      const bh = Math.max(0, dh - kerf);
      const horiz = Math.max(f.w * bh, rw * o.h);
      const vert = Math.max(rw * f.h, o.w * bh);
      return split === SPLIT_MAX_AREA ? horiz >= vert : horiz < vert;
    }
    case SPLIT_RIP:
      return true;
    case SPLIT_CROSS:
      return false;
    default:
      return dw <= dh;
  }
}

function place(bin: WorkBin, rectIndex: number, ori: Orientation, it: PackItem, kerf: number, split: number): void {
  const f = bin.free[rectIndex];
  bin.free[rectIndex] = bin.free[bin.free.length - 1];
  bin.free.pop();
  bin.placements.push({ id: it.id, x: f.x, y: f.y, rotated: ori.rotated });
  bin.pieceArea += it.w * it.h;

  const dw = f.w - ori.w;
  const dh = f.h - ori.h;
  if (dw > EPS) bin.cuts += 1;
  if (dh > EPS) bin.cuts += 1;
  const rw = dw - kerf;
  const bh = dh - kerf;
  const horizontal = splitHorizontally(split, f, ori, kerf);
  if (horizontal) {
    if (bh > EPS) bin.free.push({ x: f.x, y: f.y + ori.h + kerf, w: f.w, h: bh });
    if (rw > EPS) bin.free.push({ x: f.x + ori.w + kerf, y: f.y, w: rw, h: ori.h });
  } else {
    if (rw > EPS) bin.free.push({ x: f.x + ori.w + kerf, y: f.y, w: rw, h: f.h });
    if (bh > EPS) bin.free.push({ x: f.x, y: f.y + ori.h + kerf, w: ori.w, h: bh });
  }
}

interface RunOutcome {
  stockBins: WorkBin[];
  boards: WorkBin[];
  purchased: number;
  /** Pièces sans place : trop grandes pour un panneau neuf, et plus de chute assez grande. */
  unplaced: number[];
  stockPieceArea: number;
  usableOffcutArea: number;
  cuts: number;
}

/** Pièces dans un ordre de tri, avec leurs orientations et les plus petites dimensions restantes. */
interface PreparedOrder {
  sorted: PackItem[];
  oris: Orientation[][];
  minW: number[];
  minH: number[];
}

function prepareOrder(items: PackItem[], order: number): PreparedOrder {
  const sorted = sortItems(items, order);
  const n = sorted.length;
  // Plus petites dimensions des pièces restant à poser (pour clore les rectangles inutiles).
  const minW = new Array<number>(n + 1).fill(Infinity);
  const minH = new Array<number>(n + 1).fill(Infinity);
  for (let i = n - 1; i >= 0; i--) {
    const it = sorted[i];
    const short = Math.min(it.w, it.h);
    minW[i] = Math.min(minW[i + 1], it.canRotate ? short : it.w);
    minH[i] = Math.min(minH[i + 1], it.canRotate ? short : it.h);
  }
  return { sorted, oris: sorted.map(orientations), minW, minH };
}

/** Un rangement complet ; abandonné (null) dès qu'il ouvre plus de panneaux que `maxBoards`. */
function runStrategy(
  prep: PreparedOrder,
  board: PackBinSpec,
  kerf: number,
  stockSpecs: PackBinSpec[],
  s: Strategy,
  maxBoards: number,
): RunOutcome | null {
  const { sorted, oris, minW, minH } = prep;
  const n = sorted.length;
  const stockBins = stockSpecs.map(newBin);
  const boards: WorkBin[] = [];
  const unplaced: number[] = [];
  const c: Candidate = { bin: null, rectIndex: 0, ori: null, s1: Infinity, s2: Infinity };
  for (let i = 0; i < n; i++) {
    const it = sorted[i];
    // Les chutes en stock d'abord, puis les panneaux déjà ouverts, puis un panneau neuf.
    let found = stockBins.length > 0 && findBest(c, stockBins, oris[i], minW[i], minH[i], s.fit, true);
    if (!found) found = findBest(c, boards, oris[i], minW[i], minH[i], s.fit, s.globalBins);
    if (!found) {
      if (!fitsSpec(it, board)) {
        unplaced.push(it.id);
        continue;
      }
      if (boards.length >= maxBoards) return null;
      const fresh = newBin(board);
      boards.push(fresh);
      found = findBest(c, [fresh], oris[i], 0, 0, s.fit, true);
    }
    if (found && c.bin && c.ori) place(c.bin, c.rectIndex, c.ori, it, kerf, s.split);
  }

  const usedStock = stockBins.filter((b) => b.placements.length > 0);
  let usable = 0;
  let cuts = 0;
  let stockPieceArea = 0;
  for (const b of [...usedStock, ...boards]) {
    cuts += b.cuts;
    for (const r of b.free) if (isUsableOffcut(r.w, r.h)) usable += r.w * r.h;
    for (const r of b.closed) if (isUsableOffcut(r.w, r.h)) usable += r.w * r.h;
    if (b.spec.stock) stockPieceArea += b.pieceArea;
  }
  return {
    stockBins: usedStock,
    boards,
    purchased: boards.length,
    unplaced,
    stockPieceArea,
    usableOffcutArea: usable,
    cuts,
  };
}

/**
 * Meilleur : moins de panneaux achetés (à nombre égal, la chute totale est la même), plus de chutes en
 * stock employées, moins de coupes, puis plus de surface en chutes réutilisables.
 */
function isBetter(a: RunOutcome, b: RunOutcome): boolean {
  if (a.unplaced.length !== b.unplaced.length) return a.unplaced.length < b.unplaced.length;
  if (a.purchased !== b.purchased) return a.purchased < b.purchased;
  if (Math.abs(a.stockPieceArea - b.stockPieceArea) > EPS) return a.stockPieceArea > b.stockPieceArea;
  if (a.cuts !== b.cuts) return a.cuts < b.cuts;
  return a.usableOffcutArea > b.usableOffcutArea + EPS;
}

function fitsSpec(it: PackItem, spec: PackBinSpec): boolean {
  return orientations(it).some((o) => o.w <= spec.lengthMm + EPS && o.h <= spec.widthMm + EPS);
}

/**
 * Range les pièces sur des panneaux identiques (et d'abord sur les chutes en stock) en coupes
 * guillotine : chaque pièce est posée dans le coin d'un rectangle libre, le reste est partagé par
 * une coupe traversante, trait de scie déduit. Plusieurs ordres de tri, règles de choix et règles de
 * découpe sont essayés ; la meilleure solution est gardée. Résultat déterministe.
 */
export function packGuillotine(
  items: PackItem[],
  board: { lengthMm: number; widthMm: number },
  kerfMm: number,
  stock: PackBinSpec[] = [],
): PackResult {
  const kerf = Math.max(0, kerfMm);
  const boardSpec: PackBinSpec = { lengthMm: board.lengthMm, widthMm: board.widthMm, stock: false, ref: -1 };
  const oversize: number[] = [];
  const fitting: PackItem[] = [];
  for (const it of items) {
    if (fitsSpec(it, boardSpec) || stock.some((spec) => fitsSpec(it, spec))) fitting.push(it);
    else oversize.push(it.id);
  }
  if (fitting.length === 0) return { bins: [], oversize, strategiesTried: 0 };

  // Ordres de tri calculés une fois ; deux ordres qui donnent la même suite ne sont essayés qu'une fois.
  const prepared: PreparedOrder[] = [];
  const canonical: number[] = [];
  const seen = new Map<string, number>();
  for (let order = 0; order < ORDER_KEYS.length; order++) {
    const prep = prepareOrder(fitting, order);
    const sig = prep.sorted.map((it) => it.id).join(',');
    const first = seen.get(sig);
    if (first === undefined) seen.set(sig, order);
    canonical.push(first ?? order);
    prepared.push(prep);
  }

  const budget = Math.floor(WORK_BUDGET / Math.max(1, fitting.length + stock.length));
  const runs = Math.min(STRATEGIES.length, MAX_STRATEGIES, Math.max(MIN_STRATEGIES, budget));
  const done = new Set<string>();
  let best: RunOutcome | null = null;
  let tried = 0;
  for (let i = 0; i < runs; i++) {
    const st = STRATEGIES[i];
    const sig = `${canonical[st.order]}|${st.fit}|${st.split}|${st.globalBins}`;
    if (done.has(sig)) continue;
    done.add(sig);
    tried += 1;
    // Abandon anticipé seulement si le meilleur plan pose déjà toutes les pièces.
    const cap = best && best.unplaced.length === 0 ? best.purchased : Infinity;
    const outcome = runStrategy(prepared[st.order], boardSpec, kerf, stock, st, cap);
    if (outcome && (!best || isBetter(outcome, best))) best = outcome;
  }
  const chosen = best as RunOutcome;
  const toPacked = (b: WorkBin): PackedBin => ({
    spec: b.spec,
    placements: b.placements,
    free: [...b.free, ...b.closed],
    cuts: b.cuts,
  });
  return {
    bins: [...chosen.stockBins.map(toPacked), ...chosen.boards.map(toPacked)],
    oversize: [...oversize, ...chosen.unplaced],
    strategiesTried: tried,
  };
}

export interface GuillotineAnalysis {
  /** Toutes les pièces se séparent par des coupes traversantes. */
  feasible: boolean;
  /** Nombre de traits de scie du plan (coupes de séparation et de mise à dimension). */
  cuts: number;
  /** Zones restées vides après les coupes (trait de scie déduit). */
  freeRects: GRect[];
}

interface Span {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Lit un plan de débit quelconque (calepinage automatique ou pièces déplacées à la main) : cherche
 * récursivement une coupe qui traverse le rectangle en cours sans toucher de pièce (trait de scie
 * compris). On retire d'abord les bandes vides autour des pièces (une coupe sert alors à plusieurs
 * pièces), puis on sépare les pièces. Une zone sans coupe possible rend le plan non guillotine ; ses
 * coupes sont alors estimées pièce par pièce.
 */
export function analyzeGuillotine(
  widthMm: number,
  heightMm: number,
  rects: GRect[],
  kerfMm: number,
  toleranceMm = 0.5,
): GuillotineAnalysis {
  const kerf = Math.max(0, kerfMm);
  const tol = Math.max(0, toleranceMm);
  const items: Span[] = [];
  for (const r of rects) {
    const x0 = Math.max(0, r.x);
    const y0 = Math.max(0, r.y);
    const x1 = Math.min(widthMm, r.x + r.w);
    const y1 = Math.min(heightMm, r.y + r.h);
    if (x1 - x0 > EPS && y1 - y0 > EPS) items.push({ x0, y0, x1, y1 });
  }
  const result: GuillotineAnalysis = { feasible: true, cuts: 0, freeRects: [] };
  const pushFree = (x0: number, y0: number, x1: number, y1: number) => {
    if (x1 - x0 > EPS && y1 - y0 > EPS) result.freeRects.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  };

  const visit = (area: Span, list: Span[]): void => {
    if (list.length === 0) {
      pushFree(area.x0, area.y0, area.x1, area.y1);
      return;
    }
    const r = { ...area };
    // 1. Bandes vides autour des pièces : la plus grande d'abord (elle donne la plus belle chute).
    let bx0 = Infinity;
    let by0 = Infinity;
    let bx1 = -Infinity;
    let by1 = -Infinity;
    for (const it of list) {
      bx0 = Math.min(bx0, it.x0);
      by0 = Math.min(by0, it.y0);
      bx1 = Math.max(bx1, it.x1);
      by1 = Math.max(by1, it.y1);
    }
    for (;;) {
      const sides = [
        { side: 0, gap: r.x1 - bx1, area: (r.x1 - bx1 - kerf) * (r.y1 - r.y0) },
        { side: 1, gap: r.y1 - by1, area: (r.y1 - by1 - kerf) * (r.x1 - r.x0) },
        { side: 2, gap: bx0 - r.x0, area: (bx0 - r.x0 - kerf) * (r.y1 - r.y0) },
        { side: 3, gap: by0 - r.y0, area: (by0 - r.y0 - kerf) * (r.x1 - r.x0) },
      ].filter((s) => s.gap > tol);
      if (sides.length === 0) break;
      sides.sort((a, b) => b.area - a.area);
      const s = sides[0];
      result.cuts += 1;
      if (s.side === 0) {
        pushFree(bx1 + kerf, r.y0, r.x1, r.y1);
        r.x1 = bx1;
      } else if (s.side === 1) {
        pushFree(r.x0, by1 + kerf, r.x1, r.y1);
        r.y1 = by1;
      } else if (s.side === 2) {
        pushFree(r.x0, r.y0, bx0 - kerf, r.y1);
        r.x0 = bx0;
      } else {
        pushFree(r.x0, r.y0, r.x1, by0 - kerf);
        r.y0 = by0;
      }
    }
    if (list.length === 1) return;

    // 2. Coupes de séparation : un écart d'au moins un trait de scie entre deux groupes de pièces.
    const findCuts = (axis: 'x' | 'y'): number[] => {
      const lo = axis === 'x' ? 'x0' : 'y0';
      const hi = axis === 'x' ? 'x1' : 'y1';
      const sorted = [...list].sort((a, b) => a[lo] - b[lo]);
      const cuts: number[] = [];
      let maxHi = -Infinity;
      for (let i = 0; i < sorted.length - 1; i++) {
        maxHi = Math.max(maxHi, sorted[i][hi]);
        if (maxHi + kerf - tol <= sorted[i + 1][lo] + EPS) cuts.push(maxHi);
      }
      return cuts;
    };
    const ripCuts = findCuts('y');
    const crossCuts = findCuts('x');
    if (ripCuts.length === 0 && crossCuts.length === 0) {
      // Plan non guillotine à cet endroit : chaque côté de pièce qui ne touche pas le bord compte.
      result.feasible = false;
      for (const it of list) {
        if (it.x0 - r.x0 > tol) result.cuts += 1;
        if (it.y0 - r.y0 > tol) result.cuts += 1;
        if (r.x1 - it.x1 > tol) result.cuts += 1;
        if (r.y1 - it.y1 > tol) result.cuts += 1;
      }
      return;
    }
    // Coupes en long (bandes) en priorité, sauf si le plan est organisé en colonnes.
    const useRip = ripCuts.length >= crossCuts.length;
    const c = useRip ? ripCuts[0] : crossCuts[0];
    result.cuts += 1;
    if (useRip) {
      const top = list.filter((it) => it.y1 <= c + EPS);
      const bottom = list.filter((it) => it.y1 > c + EPS);
      visit({ x0: r.x0, y0: r.y0, x1: r.x1, y1: c }, top);
      visit({ x0: r.x0, y0: Math.min(r.y1, c + kerf), x1: r.x1, y1: r.y1 }, bottom);
    } else {
      const left = list.filter((it) => it.x1 <= c + EPS);
      const right = list.filter((it) => it.x1 > c + EPS);
      visit({ x0: r.x0, y0: r.y0, x1: c, y1: r.y1 }, left);
      visit({ x0: Math.min(r.x1, c + kerf), y0: r.y0, x1: r.x1, y1: r.y1 }, right);
    }
  };

  visit({ x0: 0, y0: 0, x1: widthMm, y1: heightMm }, items);
  return result;
}
