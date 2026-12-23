// Commande groupée : plusieurs meubles enregistrés commandés en une fois chez un même fournisseur,
// avec une seule liste de débit et un calepinage commun (les chutes d'un meuble servent à un autre).

import { formatForBoutiqueDuBois, formatForIlicut, formatForTosize } from './assistantExport.ts';
import { buildCutList, calculateProjectCost, computeHardwareBom, createDefaultConfig } from './engine.ts';
import { csvCell, escapeHtml } from './escape.ts';
import { computeInteractiveNesting, continuousGrainCodes, estimateBoardCuts } from './nesting.ts';
import { listPieceCodes } from './offcuts.ts';
import type {
  BoardLayout,
  CostBreakdown,
  CutPiece,
  EdgeBandingType,
  FurnitureConfig,
  MaterialId,
  SavedProject,
  SupplierId,
  SupplierProfile,
} from './types.ts';

type Zone = 'visible' | 'front' | 'hidden';
export type GrainLockByZone = Record<Zone, boolean>;

/** Réglage par défaut de l'onglet calepinage : faces et façades dans le fil, intérieur libre. */
export const DEFAULT_GRAIN_LOCK: GrainLockByZone = { visible: true, front: true, hidden: false };

export interface GroupedOrderOptions {
  /** Trait de scie commun à toute la commande (celui du projet actif). */
  kerfMm: number;
  /** Sens du fil par zone, comme dans l'onglet calepinage. */
  grainLockByZone?: GrainLockByZone;
}

/** Pièce de la liste de débit groupée : repère préfixé par la lettre du meuble (A-, B-…). */
export interface GroupedCutPiece extends CutPiece {
  projectId: string;
  projectPrefix: string;
  projectLabel: string;
  /** Repère dans le projet d'origine. */
  originalCode: string;
}

export interface GroupedOrderProject {
  id: string;
  /** Nom du projet suivi de sa variante. */
  label: string;
  prefix: string;
  /** Configuration du projet, au trait de scie commun. */
  config: FurnitureConfig;
  pieces: GroupedCutPiece[];
  piecesCount: number;
  /** Chiffrage si ce meuble était commandé seul (même fournisseur, même trait de scie). */
  cost: CostBreakdown;
}

export interface GroupedBoard extends BoardLayout {
  /** Lettres des meubles dont une pièce est posée sur ce panneau. */
  projectPrefixes: string[];
}

export interface GroupedMaterialSummary {
  materialId: MaterialId;
  materialName: string;
  thicknessMm: number;
  boardLengthMm: number;
  boardWidthMm: number;
  groupedBoards: number;
  separateBoards: number;
  /** false : le calepinage commun ne faisait pas mieux, les plans de chaque meuble sont gardés. */
  shared: boolean;
}

export interface GroupedHardwareRow {
  id: string;
  label: string;
  spec: string;
  unit: string;
  qty: number;
  projectPrefixes: string[];
}

export interface GroupedOrderTotals {
  woodEur: number;
  totalCuts: number;
  /** Coupes (panneaux entiers) ou façonnage (découpe à la cote). */
  cutServiceEur: number;
  edgeBandingEur: number;
  hardwareEur: number;
  finishEur: number;
  totalEur: number;
  boardsCount: number;
  wastePercent: number;
}

export interface GroupedOrder {
  supplierId: SupplierId;
  supplierName: string;
  cutToSize: boolean;
  kerfMm: number;
  projects: GroupedOrderProject[];
  pieces: GroupedCutPiece[];
  piecesCount: number;
  boards: GroupedBoard[];
  materials: GroupedMaterialSummary[];
  /** Panneaux qui portent des pièces de plusieurs meubles. */
  mixedBoardsCount: number;
  hardware: GroupedHardwareRow[];
  grouped: GroupedOrderTotals;
  separate: GroupedOrderTotals;
  boardsSaved: number;
  /** Total séparé moins total groupé (négatif si le regroupement coûte plus cher). */
  savingEur: number;
  /** Frais d'une livraison du fournisseur (hors totaux, comme dans le reste de l'application). */
  deliveryEur: number;
  /** Livraisons évitées si l'on se fait livrer : une au lieu d'une par meuble. */
  deliverySavedEur: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** A, B… Z, puis AA, AB… */
export function projectPrefix(index: number): string {
  let n = Math.max(0, Math.floor(index));
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/**
 * Seul point de contact avec le calepinage et le chiffrage du moteur : si leur algorithme change,
 * la commande groupée suit sans autre retouche. Avec `boards`, le calepinage fourni est chiffré tel quel.
 */
function nestAndPrice(
  config: FurnitureConfig,
  pieces: CutPiece[],
  supplier: SupplierProfile,
  grainLockByZone: GrainLockByZone,
  boards?: BoardLayout[],
): { boards: BoardLayout[]; cost: CostBreakdown } {
  const layout = boards ?? computeInteractiveNesting(config, pieces, supplier, { grainLockByZone, overrides: {} });
  return { boards: layout, cost: calculateProjectCost(config, pieces, supplier, undefined, layout) };
}

const boardKey = (b: { materialId: MaterialId; thicknessMm: number }) => `${b.materialId}|${b.thicknessMm}`;

function wastePercentOf(boards: BoardLayout[]): number {
  const used = boards.reduce((acc, b) => acc + b.pieces.reduce((s, p) => s + p.lengthMm * p.widthMm, 0), 0);
  const total = boards.reduce((acc, b) => acc + b.boardLengthMm * b.boardWidthMm, 0);
  return total > 0 ? Math.max(0, Math.round((1 - used / total) * 100)) : 0;
}

export function buildGroupedOrder(
  projects: SavedProject[],
  supplier: SupplierProfile,
  options: GroupedOrderOptions,
): GroupedOrder {
  const kerfMm = Number.isFinite(options.kerfMm) ? Math.min(10, Math.max(0, options.kerfMm)) : 3;
  const lock = options.grainLockByZone ?? DEFAULT_GRAIN_LOCK;

  // 1. Chaque meuble seul : repères préfixés, calepinage et chiffrage comme s'il était commandé à part.
  const usedCodes = new Set<string>();
  const entries = projects.map((project, index) => {
    const prefix = projectPrefix(index);
    const variant = project.variantLabel.trim();
    const label = variant ? `${project.name} · ${variant}` : project.name;
    const config: FurnitureConfig = { ...project.config, sawKerfMm: kerfMm };
    const pieces: GroupedCutPiece[] = buildCutList(config).map((piece) => {
      let code = `${prefix}-${piece.code}`;
      for (let n = 2; usedCodes.has(code); n++) code = `${prefix}-${piece.code}-${n}`;
      usedCodes.add(code);
      return { ...piece, code, originalCode: piece.code, projectId: project.id, projectPrefix: prefix, projectLabel: label };
    });
    return { id: project.id, prefix, label, config, pieces, alone: nestAndPrice(config, pieces, supplier, lock) };
  });
  const allPieces = entries.flatMap((e) => e.pieces);
  const prefixByCode = new Map(allPieces.map((p) => [p.code, p.projectPrefix]));

  // 2. Calepinage commun : les pièces d'un même matériau et d'une même épaisseur partagent les
  // panneaux, quel que soit leur meuble ou leur zone. Chaque pièce garde le fil de sa zone et le veinage
  // continu demandé par son propre projet.
  const synthetic: FurnitureConfig = { ...(entries[0]?.config ?? createDefaultConfig()), sawKerfMm: kerfMm };
  const nestingInput: CutPiece[] = entries.flatMap((e) =>
    e.pieces.map((p) => ({ ...p, continuousGrain: e.config.continuousGrainFronts === true })),
  );
  const merged = nestAndPrice(synthetic, nestingInput, supplier, lock);

  // 3. Par matériau, on garde le calepinage commun s'il prend moins de panneaux que les meubles commandés
  // séparément ou, à nombre égal, pas plus de coupes (garantit groupé ≤ séparé, quel que soit l'algorithme).
  const cutsOf = (list: BoardLayout[]) => list.reduce((acc, b) => acc + estimateBoardCuts(b, kerfMm), 0);
  const keys: string[] = [];
  for (const p of allPieces) {
    const key = boardKey(p);
    if (!keys.includes(key)) keys.push(key);
  }
  const chosen: BoardLayout[] = [];
  const materials: GroupedMaterialSummary[] = [];
  for (const key of keys) {
    const common = merged.boards.filter((b) => boardKey(b) === key);
    const apart = entries.flatMap((e) => e.alone.boards.filter((b) => boardKey(b) === key));
    const shared =
      common.length < apart.length || (common.length === apart.length && cutsOf(common) <= cutsOf(apart));
    const kept = shared ? common : apart;
    chosen.push(...kept);
    const ref = kept[0] ?? common[0] ?? apart[0];
    if (!ref) continue;
    materials.push({
      materialId: ref.materialId,
      materialName: ref.materialName,
      thicknessMm: ref.thicknessMm,
      boardLengthMm: ref.boardLengthMm,
      boardWidthMm: ref.boardWidthMm,
      groupedBoards: kept.length,
      separateBoards: apart.length,
      shared,
    });
  }
  const boards: GroupedBoard[] = chosen.map((b, i) => {
    const boardIndex = i + 1;
    const prefixes = new Set<string>();
    for (const p of b.pieces) {
      const prefix = prefixByCode.get(p.code);
      if (prefix) prefixes.add(prefix);
    }
    return {
      ...b,
      boardIndex,
      pieces: b.pieces.map((p) => ({ ...p, boardIndex })),
      projectPrefixes: [...prefixes].sort((a, z) => a.length - z.length || a.localeCompare(z)),
    };
  });
  const groupedCost = nestAndPrice(synthetic, nestingInput, supplier, lock, boards).cost;

  // 4. Chants, quincaillerie et finition restent propres à chaque meuble : on additionne.
  const sum = (pick: (c: CostBreakdown) => number) => round2(entries.reduce((acc, e) => acc + pick(e.alone.cost), 0));
  const edgeBandingEur = sum((c) => c.edgeBandingEur);
  const hardwareEur = sum((c) => c.hardwareEur);
  const finishEur = sum((c) => c.finishEur);
  const separateBoards = entries.flatMap((e) => e.alone.boards);
  const cutToSize = supplier.pricingMode === 'cut_to_size' && Boolean(supplier.cutToSize);

  const grouped: GroupedOrderTotals = {
    woodEur: groupedCost.totalWoodEur,
    totalCuts: groupedCost.totalCuts,
    cutServiceEur: groupedCost.cutServiceEur,
    edgeBandingEur,
    hardwareEur,
    finishEur,
    totalEur: round2(groupedCost.totalWoodEur + groupedCost.cutServiceEur + edgeBandingEur + hardwareEur + finishEur),
    boardsCount: boards.length,
    wastePercent: cutToSize ? groupedCost.wastePercent : wastePercentOf(boards),
  };
  const separate: GroupedOrderTotals = {
    woodEur: sum((c) => c.totalWoodEur),
    totalCuts: entries.reduce((acc, e) => acc + e.alone.cost.totalCuts, 0),
    cutServiceEur: sum((c) => c.cutServiceEur),
    edgeBandingEur,
    hardwareEur,
    finishEur,
    totalEur: sum((c) => c.totalProjectEur),
    boardsCount: separateBoards.length,
    wastePercent: cutToSize ? groupedCost.wastePercent : wastePercentOf(separateBoards),
  };

  const hardwareRows = new Map<string, GroupedHardwareRow>();
  for (const e of entries) {
    for (const item of computeHardwareBom(e.config, e.pieces, e.alone.cost).items) {
      const key = `${item.id}|${item.label}|${item.spec}|${item.unit}`;
      const row = hardwareRows.get(key);
      if (row) {
        row.qty += item.qty;
        if (!row.projectPrefixes.includes(e.prefix)) row.projectPrefixes.push(e.prefix);
      } else {
        hardwareRows.set(key, { id: item.id, label: item.label, spec: item.spec, unit: item.unit, qty: item.qty, projectPrefixes: [e.prefix] });
      }
    }
  }

  return {
    supplierId: supplier.id,
    supplierName: supplier.name,
    cutToSize,
    kerfMm,
    projects: entries.map((e) => ({
      id: e.id,
      label: e.label,
      prefix: e.prefix,
      config: e.config,
      pieces: e.pieces,
      piecesCount: e.pieces.reduce((acc, p) => acc + p.qty, 0),
      cost: e.alone.cost,
    })),
    pieces: allPieces,
    piecesCount: allPieces.reduce((acc, p) => acc + p.qty, 0),
    boards,
    materials,
    mixedBoardsCount: boards.filter((b) => b.projectPrefixes.length > 1).length,
    hardware: [...hardwareRows.values()],
    grouped,
    separate,
    boardsSaved: separate.boardsCount - grouped.boardsCount,
    savingEur: round2(separate.totalEur - grouped.totalEur),
    deliveryEur: entries.length > 0 ? supplier.deliveryBaseEur : 0,
    deliverySavedEur: round2(Math.max(0, entries.length - 1) * supplier.deliveryBaseEur),
  };
}

// --- Exports -------------------------------------------------------------------------------------

/** Liste de débit groupée : colonnes de 03-Liste-Decoupe.csv, plus la colonne Projet. */
export function buildGroupedCutlistCsv(order: GroupedOrder): string {
  const header =
    'Section;Repere;Compartiment;Designation;Materiau;Quantite;Longueur_mm;Largeur_mm;Epaisseur_mm;Chants_m;Remarque;Projet';
  const pieceRows = order.pieces.map((r) =>
    [
      'PANNEAU',
      csvCell(r.code),
      csvCell(r.moduleName),
      csvCell(r.partName),
      csvCell(r.materialName),
      r.qty,
      r.lengthMm,
      r.widthMm,
      r.thicknessMm,
      r.edgeBandingMeters.toFixed(2),
      csvCell(r.note),
      csvCell(`${r.projectPrefix} - ${r.projectLabel}`),
    ].join(';'),
  );
  const hwRows = order.hardware.map((item) =>
    [
      'QUINCAILLERIE',
      item.id.toUpperCase(),
      'ATELIER',
      csvCell(item.label),
      csvCell(item.spec),
      item.qty,
      '-',
      '-',
      '-',
      '-',
      csvCell(item.unit),
      csvCell(item.projectPrefixes.join(', ')),
    ].join(';'),
  );
  return '\uFEFF' + [header, ...pieceRows, ...hwRows].join('\n');
}

export type GroupedSupplierTarget = 'ilicut' | 'tosize' | 'boutique_bois';

const SUPPLIER_FORMATTERS: Record<GroupedSupplierTarget, (cutList: CutPiece[], config: FurnitureConfig) => string> = {
  ilicut: formatForIlicut,
  tosize: formatForTosize,
  boutique_bois: formatForBoutiqueDuBois,
};

/**
 * Fichier d'import fournisseur : chaque meuble passe par le formateur existant (ses chants lui sont
 * propres), puis les lignes sont mises bout à bout sous un seul en-tête.
 */
export function buildGroupedSupplierFile(order: GroupedOrder, target: GroupedSupplierTarget): string {
  const format = SUPPLIER_FORMATTERS[target];
  if (order.projects.length === 0) return format([], createDefaultConfig());
  const parts: string[] = [];
  order.projects.forEach((project, i) => {
    const text = format(project.pieces, project.config);
    const lineBreak = text.indexOf('\n');
    const header = lineBreak < 0 ? text : text.slice(0, lineBreak);
    const body = lineBreak < 0 ? '' : text.slice(lineBreak + 1);
    if (i === 0) parts.push(header);
    if (body) parts.push(body);
  });
  return parts.join('\n');
}

const EDGE_LABELS: Record<EdgeBandingType, string> = {
  brut: 'Brut',
  abs_match: 'ABS assorti',
  placage_bois: 'Placage bois',
};

const eur = (v: number) => `${v.toFixed(2)} €`;
const CELL = 'padding:6px 8px;border:1px solid #d4d4d8;';
const HEAD = 'padding:7px 8px;border:1px solid #d4d4d8;text-align:left;';

/** Bon de comptoir unique pour toute la commande (textes saisis échappés). */
export function buildGroupedCounterHtml(order: GroupedOrder): string {
  const supplierName = escapeHtml(order.supplierName.toUpperCase());
  const projectsHtml = order.projects
    .map(
      (p) => `
      <tr>
        <td style="${CELL}font-family:monospace;font-weight:bold;">${escapeHtml(p.prefix)}</td>
        <td style="${CELL}">${escapeHtml(p.label)}</td>
        <td style="${CELL}text-align:center;">${p.piecesCount}</td>
        <td style="${CELL}">${escapeHtml(EDGE_LABELS[p.config.edgeBanding] ?? p.config.edgeBanding)}</td>
      </tr>`,
    )
    .join('');
  const materialsHtml = order.materials
    .map(
      (m) => `
      <tr>
        <td style="${CELL}">${escapeHtml(m.materialName)}</td>
        <td style="${CELL}text-align:center;">${m.thicknessMm} mm</td>
        <td style="${CELL}font-family:monospace;">${m.boardLengthMm} × ${m.boardWidthMm} mm</td>
        <td style="${CELL}text-align:center;font-weight:bold;">${m.groupedBoards}</td>
        <td style="${CELL}text-align:center;color:#71717a;">${m.separateBoards}</td>
      </tr>`,
    )
    .join('');
  const grainCodes = continuousGrainCodes(order.boards);
  const grainRows = order.pieces.filter((p) => grainCodes.has(p.code));
  const grainHtml =
    grainRows.length > 0
      ? `
  <p style="margin-top:14px;font-size:12px;"><strong>≋ Veinage continu</strong> : façades à débiter d'un seul tenant, côte à côte et dans l'ordre — ${escapeHtml(listPieceCodes(grainRows))}.</p>`
      : '';
  const rowsHtml = order.pieces
    .map(
      (p) => `
      <tr>
        <td style="${CELL}font-family:monospace;font-weight:bold;">${escapeHtml(p.code)}${grainCodes.has(p.code) ? ' ≋' : ''}</td>
        <td style="${CELL}">${escapeHtml(p.partName)}<br/><small style="color:#71717a;">${escapeHtml(p.projectLabel)} · ${escapeHtml(p.moduleName)}</small></td>
        <td style="${CELL}">${escapeHtml(p.materialName)} (${p.thicknessMm} mm)</td>
        <td style="${CELL}font-family:monospace;">${p.lengthMm} × ${p.widthMm} mm</td>
        <td style="${CELL}text-align:center;font-weight:bold;">${p.qty}</td>
        <td style="${CELL}text-align:center;">[ &nbsp; ]</td>
      </tr>`,
    )
    .join('');
  const boardsHtml = order.boards
    .map((b) => {
      const counts = new Map<string, { label: string; dims: string; qty: number; oversized: boolean }>();
      for (const piece of b.pieces) {
        const entry = counts.get(piece.code);
        if (entry) {
          entry.qty += 1;
          entry.oversized ||= piece.outOfBounds;
        } else {
          const dims = `${piece.lengthMm} × ${piece.widthMm}`;
          counts.set(piece.code, { label: piece.label, dims, qty: 1, oversized: piece.outOfBounds });
        }
      }
      const items = [...counts.entries()]
        .map(
          ([code, c]) =>
            `<li><strong style="font-family:monospace;">${escapeHtml(code)}${grainCodes.has(code) ? ' ≋' : ''}</strong> ${escapeHtml(c.label)} — ${c.dims} mm${c.qty > 1 ? ` × ${c.qty}` : ''}${c.oversized ? ' <strong style="color:#b91c1c;">(dépasse du panneau)</strong>' : ''}</li>`,
        )
        .join('');
      const mixed = b.projectPrefixes.length > 1 ? ' · <strong>partagé</strong>' : '';
      return `
      <div style="border:1px solid #d4d4d8;border-radius:8px;padding:8px 12px;margin-bottom:8px;break-inside:avoid;">
        <div style="font-size:12px;"><strong>Panneau ${b.boardIndex}</strong> — ${escapeHtml(b.materialName)} ${b.thicknessMm} mm (${b.boardLengthMm} × ${b.boardWidthMm}) · chute ${Math.round(b.wasteAreaRatio * 100)} % · meubles ${escapeHtml(b.projectPrefixes.join(', '))}${mixed}</div>
        <ul style="margin:4px 0 0;padding-left:18px;font-size:11px;">${items}</ul>
      </div>`;
    })
    .join('');

  const boardsSection = order.cutToSize
    ? '<p style="font-size:12px;color:#52525b;">Découpe à la cote : le fournisseur facture les pièces, pas des panneaux entiers.</p>'
    : `
  <h2 style="font-size:15px;margin:20px 0 8px;">Panneaux à prévoir</h2>
  <table style="width:100%;border-collapse:collapse;font-size:12px;">
    <thead><tr style="background:#f4f4f5;"><th style="${HEAD}">Matériau</th><th style="${HEAD}text-align:center;">Épaisseur</th><th style="${HEAD}">Format</th><th style="${HEAD}text-align:center;">Panneaux</th><th style="${HEAD}text-align:center;">Si commandés séparément</th></tr></thead>
    <tbody>${materialsHtml}</tbody>
  </table>
  <h2 style="font-size:15px;margin:20px 0 8px;">Plan de débit par panneau</h2>
  ${boardsHtml}`;

  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<title>Bon de découpe groupé — ${order.projects.length} meubles</title>
</head>
<body style="font-family:sans-serif;color:#18181b;padding:24px;max-width:960px;margin:0 auto;">
  <div style="border-bottom:2px solid #18181b;padding-bottom:12px;margin-bottom:16px;">
    <h1 style="margin:0;font-size:20px;">BON DE DÉCOUPE GROUPÉ — COMPTOIR ${supplierName}</h1>
    <p style="margin:4px 0 0;color:#52525b;font-size:13px;">${order.projects.length} meubles · Trait de scie : ${order.kerfMm} mm · ${order.cutToSize ? 'Découpe à la cote' : `<strong>${order.grouped.boardsCount} panneaux</strong> (${order.separate.boardsCount} si commandés séparément)`} · <strong>${order.piecesCount} pièces</strong></p>
    <p style="margin:4px 0 0;font-size:13px;">Estimation matière + ${order.cutToSize ? 'façonnage' : 'coupe'} : <strong>${eur(order.grouped.woodEur + order.grouped.cutServiceEur)} TTC</strong></p>
  </div>
  <h2 style="font-size:15px;margin:0 0 8px;">Meubles de la commande</h2>
  <table style="width:100%;border-collapse:collapse;font-size:12px;">
    <thead><tr style="background:#f4f4f5;"><th style="${HEAD}">Repère</th><th style="${HEAD}">Meuble</th><th style="${HEAD}text-align:center;">Pièces</th><th style="${HEAD}">Chants</th></tr></thead>
    <tbody>${projectsHtml}</tbody>
  </table>
  ${boardsSection}
  <h2 style="font-size:15px;margin:20px 0 8px;">Liste de débit</h2>
  <table style="width:100%;border-collapse:collapse;font-size:12px;">
    <thead>
      <tr style="background:#f4f4f5;">
        <th style="${HEAD}">Repère</th>
        <th style="${HEAD}">Pièce / Meuble · Module</th>
        <th style="${HEAD}">Panneau &amp; ép.</th>
        <th style="${HEAD}">Cotes (L × l)</th>
        <th style="${HEAD}text-align:center;">Qté</th>
        <th style="${HEAD}text-align:center;">Vérif.</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>${grainHtml}
  <p style="margin-top:14px;font-size:11px;color:#52525b;">Note au scieur : la lettre en tête du repère indique le meuble (A-, B-…). Respecter le fil du bois sur la dimension « L » pour les joues et façades visibles.</p>
</body>
</html>`;
}
