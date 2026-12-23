import type { CostBreakdown, CutPiece, FurnitureConfig } from './types.ts';
import { csvCell, escapeHtml, plainField } from './escape.ts';
import { listPieceCodes } from './offcuts.ts';

export type OrderAssistantTarget = 'ilicut' | 'tosize' | 'boutique_bois' | 'gsb_counter';

export function formatForIlicut(cutList: CutPiece[], config: FurnitureConfig): string {
  const header = 'Nom;Longueur (mm);Largeur (mm);Epaisseur (mm);Quantite;Materiau;Chants';
  const edgeLabel =
    config.edgeBanding === 'brut'
      ? 'Aucun'
      : config.edgeBanding === 'placage_bois'
        ? 'Placage bois 1mm'
        : 'ABS assorti';
  const rows = cutList.map(
    (p) =>
      `${csvCell(`${p.code} ${p.partName}`)};${p.lengthMm};${p.widthMm};${p.thicknessMm};${p.qty};${p.materialName};${p.edgeBandingMeters > 0 ? edgeLabel : 'Aucun'}`,
  );
  return [header, ...rows].join('\n');
}

export function formatForTosize(cutList: CutPiece[], config: FurnitureConfig): string {
  const header = 'Désignation\tLongueur (mm)\tLargeur (mm)\tÉpaisseur (mm)\tQuantité\tMatériau\tFinition chants';
  const rows = cutList.map((p) => {
    const edge =
      p.edgeBandingMeters > 0
        ? config.edgeBanding === 'brut'
          ? 'Brut (chanfrein léger)'
          : 'Chant avant plaqué'
        : 'Brut';
    return `${plainField(`${p.code} - ${p.partName}`)}\t${p.lengthMm}\t${p.widthMm}\t${p.thicknessMm}\t${p.qty}\t${plainField(p.materialName)}\t${edge}`;
  });
  return [header, ...rows].join('\n');
}

export function formatForBoutiqueDuBois(cutList: CutPiece[], config: FurnitureConfig): string {
  const header = 'Code | Panneau | Essence / Support | Dimensions L × l × ép (mm) | Qté | Chants';
  const rows = cutList.map(
    (p) =>
      `${plainField(p.code, '|')} | ${plainField(p.partName, '|')} | ${plainField(p.materialName, '|')} | ${p.lengthMm} × ${p.widthMm} × ${p.thicknessMm} | ${p.qty} | ${
        p.edgeBandingMeters > 0 ? `${p.edgeBandingMeters.toFixed(1)} ml (${config.edgeBanding})` : 'Brut'
      }`,
  );
  return [header, ...rows].join('\n');
}

/**
 * Bon de comptoir. `cutList` : pièces à commander seulement ; `onStock` : pièces que l'utilisateur débite
 * lui-même dans ses chutes, rappelées pour mémoire. `continuousGrainCodes` : façades à garder d'un seul tenant.
 */
export function formatForGsbCounterHtml(
  config: FurnitureConfig,
  cutList: CutPiece[],
  cost: CostBreakdown,
  supplierName: string,
  onStock: CutPiece[] = [],
  continuousGrainCodes: ReadonlySet<string> = new Set(),
): string {
  const totalPieces = cutList.reduce((acc, p) => acc + p.qty, 0);
  const onStockQty = onStock.reduce((acc, p) => acc + p.qty, 0);
  const onStockHtml =
    onStockQty > 0
      ? `
  <p style="margin-top:14px;padding:8px 12px;border:1px solid #a7f3d0;background:#ecfdf5;border-radius:8px;font-size:12px;"><strong>À ne pas couper</strong> : ${onStockQty} pièce${onStockQty > 1 ? 's' : ''} déjà prévue${onStockQty > 1 ? 's' : ''} dans les chutes du client — ${escapeHtml(listPieceCodes(onStock))}.</p>`
      : '';
  const grainRows = cutList.filter((p) => continuousGrainCodes.has(p.code));
  const grainHtml =
    grainRows.length > 0
      ? `
  <p style="margin-top:14px;font-size:12px;"><strong>≋ Veinage continu</strong> : débiter d'un seul tenant, côte à côte et dans l'ordre — ${escapeHtml(listPieceCodes(grainRows))}.</p>`
      : '';
  const rowsHtml = cutList
    .map(
      (p) => `
      <tr>
        <td style="padding:6px 8px;border:1px solid #d4d4d8;font-family:monospace;font-weight:bold;">${escapeHtml(p.code)}${continuousGrainCodes.has(p.code) ? ' ≋' : ''}</td>
        <td style="padding:6px 8px;border:1px solid #d4d4d8;">${escapeHtml(p.partName)}<br/><small style="color:#71717a;">${escapeHtml(p.moduleName)}</small></td>
        <td style="padding:6px 8px;border:1px solid #d4d4d8;">${escapeHtml(p.materialName)} (${p.thicknessMm} mm)</td>
        <td style="padding:6px 8px;border:1px solid #d4d4d8;font-family:monospace;">${p.lengthMm} × ${p.widthMm} mm</td>
        <td style="padding:6px 8px;border:1px solid #d4d4d8;text-align:center;font-weight:bold;">${p.qty}</td>
        <td style="padding:6px 8px;border:1px solid #d4d4d8;text-align:center;">[ &nbsp; ]</td>
      </tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<title>Bon de découpe — ${escapeHtml(config.projectName)}</title>
</head>
<body style="font-family:sans-serif;color:#18181b;padding:24px;max-width:920px;margin:0 auto;">
  <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #18181b;padding-bottom:12px;margin-bottom:16px;">
    <div>
      <h1 style="margin:0;font-size:20px;">BON DE DÉCOUPE ATELIER — COMPTOIR ${escapeHtml(supplierName.toUpperCase())}</h1>
      <p style="margin:4px 0 0;color:#52525b;font-size:13px;">Projet : <strong>${escapeHtml(config.projectName)}</strong> · Trait de scie : ${config.sawKerfMm} mm · Chants : ${config.edgeBanding}</p>
    </div>
    <div style="text-align:right;font-size:12px;">
      <div>${cost.cutToSize ? 'Découpe à la cote' : `<strong>${cost.boardsCount} panneau${cost.boardsCount > 1 ? 'x' : ''}</strong> estimé${cost.boardsCount > 1 ? 's' : ''}`} · <strong>${totalPieces} pièces</strong></div>
      <div>Estimation matière + coupe : <strong>${(cost.totalWoodEur + cost.cutServiceEur).toFixed(2)} € TTC</strong></div>
    </div>
  </div>
  <table style="width:100%;border-collapse:collapse;font-size:12px;">
    <thead>
      <tr style="background:#f4f4f5;">
        <th style="padding:7px 8px;border:1px solid #d4d4d8;text-align:left;">Repère</th>
        <th style="padding:7px 8px;border:1px solid #d4d4d8;text-align:left;">Pièce / Module</th>
        <th style="padding:7px 8px;border:1px solid #d4d4d8;text-align:left;">Panneau & Ép.</th>
        <th style="padding:7px 8px;border:1px solid #d4d4d8;text-align:left;">Côtes (L × l)</th>
        <th style="padding:7px 8px;border:1px solid #d4d4d8;text-align:center;">Qté</th>
        <th style="padding:7px 8px;border:1px solid #d4d4d8;text-align:center;">Vérif.</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>${onStockHtml}${grainHtml}
  <p style="margin-top:14px;font-size:11px;color:#52525b;">Note au scieur : respecter le fil du bois sur la dimension « L » pour les joues et façades visibles. Vérifier le sens de placage des chants.</p>
</body>
</html>`;
}
