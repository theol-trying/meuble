import {
  formatForBoutiqueDuBois,
  formatForGsbCounterHtml,
  formatForIlicut,
  formatForTosize,
} from './assistantExport.ts';
import { assemblyEstimateHtml, estimateAssembly } from './assemblyEstimate.ts';
import { generateAllDrillingTemplatePages } from './drilling.ts';
import { computeConsumablesBom, computeHardwareBom } from './engine.ts';
import { continuousGrainCodes, generateNestingDxf, generateNestingGcode, generateNestingSvg } from './nesting.ts';
import { listPieceCodes, splitCutListByStock } from './offcuts.ts';
import type { BoardLayout, CostBreakdown, CutPiece, FurnitureConfig } from './types.ts';
import { buildWorkshopLabels, generateWorkshopLabelsHtml } from './workshopLabels.ts';
import { csvCell, escapeHtml } from './escape.ts';

export interface ZipEntryInput {
  path: string;
  content: string | Uint8Array;
}

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Pure TypeScript PKZIP 2.0 archive builder (STORE method 0, UTF-8 filenames).
 * Works identically in browsers and Node.js without external dependencies.
 */
export function createZipArchive(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.path);
    const dataBytes = typeof entry.content === 'string' ? encoder.encode(entry.content) : entry.content;
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    localParts.push(lh, dataBytes);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    centralParts.push(ch);
    offset += lh.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const archive = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of localParts) {
    archive.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    archive.set(part, cursor);
    cursor += part.length;
  }
  archive.set(eocd, cursor);
  return archive;
}

export function buildCutlistCsv(
  cutList: CutPiece[],
  config: FurnitureConfig,
  cost: CostBreakdown,
  nestingBoards: BoardLayout[] = [],
  /** Colonne « Compartiment » de la quincaillerie : enseigne où l'acheter. */
  hardwareSource = 'ATELIER',
): string {
  const bom = computeHardwareBom(config, cutList, cost);
  // Liste d'atelier : toutes les pièces, celles à prendre dans les chutes en stock étant signalées.
  const onStockQty = new Map<CutPiece, number>();
  const { onStock } = splitCutListByStock(cutList, nestingBoards);
  for (const p of onStock) {
    const row = cutList.find((r) => r.code === p.code && !onStockQty.has(r));
    if (row) onStockQty.set(row, p.qty);
  }
  const noteOf = (r: CutPiece) => {
    const qty = onStockQty.get(r);
    return qty ? `${r.note} — ${qty === r.qty ? 'dans vos chutes en stock' : `dont ${qty} dans vos chutes en stock`}` : r.note;
  };
  const header = 'Section;Repere;Compartiment;Designation;Materiau;Quantite;Longueur_mm;Largeur_mm;Epaisseur_mm;Chants_m;Remarque';
  const pieceRows = cutList.map((r) =>
    [
      'PANNEAU',
      r.code,
      csvCell(r.moduleName),
      csvCell(r.partName),
      csvCell(r.materialName),
      r.qty,
      r.lengthMm,
      r.widthMm,
      r.thicknessMm,
      r.edgeBandingMeters.toFixed(2),
      csvCell(noteOf(r)),
    ].join(';'),
  );
  const hwRows = bom.items.map((item) =>
    [
      'QUINCAILLERIE',
      item.id.toUpperCase(),
      csvCell(hardwareSource),
      csvCell(item.label),
      csvCell(item.spec),
      item.qty,
      '-',
      '-',
      '-',
      '-',
      csvCell(item.unit),
    ].join(';'),
  );
  // Chutes réutilisables (≥ 250 × 80 mm) à garder après débit, panneau par panneau.
  const offcutRows = nestingBoards.flatMap((b) =>
    (b.offcuts ?? []).map((o, k) =>
      [
        'CHUTE',
        `P${b.boardIndex}-C${k + 1}`,
        csvCell(`Panneau #${b.boardIndex}${b.fromStock ? ' (chute en stock)' : ''}`),
        'Chute reutilisable',
        csvCell(b.materialName),
        1,
        o.lengthMm,
        o.widthMm,
        b.thicknessMm,
        '-',
        csvCell(`Position x ${o.xMm} / y ${o.yMm} mm`),
      ].join(';'),
    ),
  );
  return '\uFEFF' + [header, ...pieceRows, ...hwRows, ...offcutRows].join('\n');
}

function buildNoticeSummaryHtml(config: FurnitureConfig, cutList: CutPiece[], cost: CostBreakdown, onStock: CutPiece[]): string {
  const bom = computeHardwareBom(config, cutList, cost);
  const consumables = computeConsumablesBom(config, cutList, cost);
  const estimate = estimateAssembly(config, cutList, { surfaceM2: consumables.finishSurfaceM2, coats: consumables.finishCoats });
  const toolsHtml = bom.tools.map((t) => `<li>${escapeHtml(t)}</li>`).join('');
  const hwHtml = bom.items
    .map((i) => `<tr><td>${escapeHtml(i.label)}</td><td>${escapeHtml(i.spec)}</td><td style="text-align:right;font-family:monospace;"><strong>${i.qty} ${i.unit}</strong></td></tr>`)
    .join('');
  return `<!doctype html>
<html lang="fr">
<head><meta charset="utf-8" /><title>Notice Atelier — ${escapeHtml(config.projectName)}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:920px;margin:24px auto;padding:0 16px;color:#18181b;">
  <h1 style="margin:0 0 6px;">Notice &amp; Inventaire Atelier — ${escapeHtml(config.projectName)}</h1>
  <p style="color:#52525b;font-size:13px;">${cost.cutToSize ? `Découpe à la cote : ${cost.totalCuts} pièce${cost.totalCuts > 1 ? 's' : ''} à commander, aucun panneau à acheter` : `${bom.totalBoards} panneau${bom.totalBoards > 1 ? 'x' : ''} à acheter`} · ${bom.totalCutPieces} pièces au total · Masse estimée ${cost.estimatedWeightKg} kg · Total estimé ${cost.totalProjectEur.toFixed(2)} € TTC</p>
  ${onStock.length > 0 ? `<p style="font-size:13px;"><strong>À débiter dans vos chutes en stock :</strong> ${escapeHtml(listPieceCodes(onStock))}</p>` : ''}
  ${assemblyEstimateHtml(estimate)}
  <h2>Outillage requis</h2>
  <ul>${toolsHtml}</ul>
  <h2>Visserie &amp; Quincaillerie</h2>
  <table style="width:100%;border-collapse:collapse;font-size:12px;">
    <thead><tr style="background:#f4f4f5;"><th style="text-align:left;padding:6px;">Élément</th><th style="text-align:left;padding:6px;">Spécification</th><th style="text-align:right;padding:6px;">Qté</th></tr></thead>
    <tbody>${hwHtml}</tbody>
  </table>
  <h2>Consommables &amp; Finition (2 couches)</h2>
  <p style="font-size:12px;">Surface brute : ${consumables.finishSurfaceM2.toFixed(2)} m² · Pots huile/vernis : ${consumables.finishCansQty} · Colle D3 : ${consumables.glueBottles250mlQty > 0 ? `${consumables.glueBottles250mlQty} flacon(s)` : 'aucune (assemblage à sec)'} · Rouleaux chant 10 m : ${consumables.edgeRolls10mQty}</p>
</body>
</html>`;
}

export function buildCompleteProjectZip(params: {
  config: FurnitureConfig;
  cutList: CutPiece[];
  cost: CostBreakdown;
  nestingBoards: BoardLayout[];
  supplierName: string;
  shareBaseUrl?: string;
}): Uint8Array {
  const { config, cutList, cost, nestingBoards, supplierName, shareBaseUrl } = params;
  const labels = buildWorkshopLabels(config, cutList, nestingBoards, shareBaseUrl);
  // Bons fournisseur : seulement ce qui s'achète, pas les pièces prises sur les chutes en stock.
  const { toOrder, onStock } = splitCutListByStock(cutList, nestingBoards);
  const bookletPages = generateAllDrillingTemplatePages(config);

  const entries: ZipEntryInput[] = [
    { path: '01-Notice-Montage-Quincaillerie.html', content: buildNoticeSummaryHtml(config, cutList, cost, onStock) },
    { path: '02-Bon-Comptoir-GSB.html', content: formatForGsbCounterHtml(config, toOrder, cost, supplierName, onStock, continuousGrainCodes(nestingBoards)) },
    { path: '03-Liste-Decoupe.csv', content: buildCutlistCsv(cutList, config, cost, nestingBoards) },
    { path: '04-Calepinage-CNC-Calques.dxf', content: generateNestingDxf(nestingBoards, config) },
    { path: '05-Usinage-CNC-3Axes.nc', content: generateNestingGcode(nestingBoards, config.sawKerfMm, config) },
    { path: '06-Etiquettes-Atelier-QR.html', content: generateWorkshopLabelsHtml(config, labels) },
    { path: '07-Calepinage-CNC.svg', content: generateNestingSvg(nestingBoards, config.sawKerfMm) },
    { path: '08-commande-gsb/ilicut-import.csv', content: formatForIlicut(toOrder, config) },
    { path: '08-commande-gsb/tosize-liste.txt', content: formatForTosize(toOrder, config) },
    { path: '08-commande-gsb/la-boutique-du-bois.txt', content: formatForBoutiqueDuBois(toOrder, config) },
    { path: '10-configuration-projet.json', content: JSON.stringify(config, null, 2) },
  ];

  for (const page of bookletPages) {
    const slug = String(page.pageNumber).padStart(2, '0');
    entries.push({
      path: `09-livret-percage-1-1/page-${slug}-${page.moduleId}.svg`,
      content: page.svg,
    });
  }

  return createZipArchive(entries);
}
