import { getEffectiveModuleDims, hingesPerDoor } from './engine.ts';
import type { FurnitureConfig } from './types.ts';
import { escapeHtml } from './escape.ts';
import { slidingTrackDepthMm } from './slidingDoors.ts';

/** Positions des charnières : à 100 mm des bords, les autres réparties régulièrement. */
function evenlySpacedHinges(doorHeightMm: number): number[] {
  const n = hingesPerDoor(doorHeightMm);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.round(100 + (i * (doorHeightMm - 200)) / (n - 1)));
  return out;
}

export interface DrillingHole {
  xMm: number;
  yMm: number;
  diameterMm: number;
  depthMm: number;
  label: string;
}

export interface ModuleDrillingPlan {
  moduleId: string;
  moduleName: string;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  /** System 32 shelf & slide grid holes on side cheek (origin: front-bottom corner of side panel) */
  system32Holes: DrillingHole[];
  /** Ø8x30 mm dowel holes along top/bottom edge joints */
  dowelHoles: DrillingHole[];
  /** Ø35 mm Euro hinge cups on door inner face (origin: hinge edge x=0, bottom y=0) */
  hingeCups: DrillingHole[];
  /** Matching 32 mm cruciform mounting plate holes on side cheek */
  hingePlateHoles: DrillingHole[];
}

export function computeModuleDrillingPlans(config: FurnitureConfig): ModuleDrillingPlan[] {
  const tVis = config.visibleThicknessMm;
  const tHid = config.hiddenThicknessMm;
  const tFront = config.frontThicknessMm;
  const gap = config.gapMm;

  return config.modules.map((mod) => {
    const dims = getEffectiveModuleDims(mod, config);
    const isSliding = mod.exterior.frontType === 'coulissantes';
    const carcassD =
      mod.exterior.frontType === 'coffre' || mod.exterior.frontType === 'niche' || isSliding
        ? dims.depthMm
        : Math.max(180, dims.depthMm - tFront - gap);

    const system32Holes: DrillingHole[] = [];
    // Coulissantes : la rangée avant des taquets recule derrière le double rail encastré.
    const frontRowX = 37 + (isSliding ? slidingTrackDepthMm(tFront) : 0);
    const rearRowX = Math.max(frontRowX + 96, carcassD - 37);
    const startY = tHid + 64;
    const maxY = dims.heightMm - tVis - 64;

    for (let y = startY; y <= maxY; y += 32) {
      system32Holes.push(
        { xMm: frontRowX, yMm: y, diameterMm: 5, depthMm: 12, label: `Sys32 Avant Y=${y}` },
        { xMm: rearRowX, yMm: y, diameterMm: 5, depthMm: 12, label: `Sys32 Arrière Y=${y}` },
      );
    }

    // Ø8x30 mm dowel centers along bottom & top cheek edges
    const dowelHoles: DrillingHole[] = [];
    const dowelPositionsX = [32, Math.round(carcassD / 2), Math.max(64, carcassD - 32)];
    for (const dx of dowelPositionsX) {
      dowelHoles.push(
        { xMm: dx, yMm: Math.round(tHid / 2), diameterMm: 8, depthMm: 15, label: `Tourillon bas X=${dx}` },
        { xMm: dx, yMm: dims.heightMm - Math.round(tVis / 2), diameterMm: 8, depthMm: 15, label: `Tourillon haut X=${dx}` },
      );
    }

    const hingeCups: DrillingHole[] = [];
    const hingePlateHoles: DrillingHole[] = [];
    const ft = mod.exterior.frontType;
    const hasEuroHinges =
      ft === 'porte_gauche' || ft === 'porte_droite' || ft === 'double_porte' || ft === 'abattant' || ft === 'coffre';

    if (hasEuroHinges) {
      const doorH = Math.max(120, dims.heightMm - 2 * gap);
      const yOffsets =
        ft === 'abattant' || ft === 'coffre'
          ? [100, Math.max(180, dims.widthMm - 100)]
          : evenlySpacedHinges(doorH);

      for (const hy of yOffsets) {
        // K = 5 mm margin + 17.5 mm radius = 22.5 mm from door edge
        hingeCups.push({
          xMm: 22.5,
          yMm: hy,
          diameterMm: 35,
          depthMm: 12.5,
          label: `Cuvette Ø35 (K=5) @ ${hy} mm`,
        });
        // Two screw holes at 9.5 mm inset & +/-24 mm
        hingeCups.push(
          { xMm: 22.5 + 9.5, yMm: hy - 24, diameterMm: 4, depthMm: 10, label: 'Vis boîtier -24' },
          { xMm: 22.5 + 9.5, yMm: hy + 24, diameterMm: 4, depthMm: 10, label: 'Vis boîtier +24' },
        );
        // Carcass mounting plate holes at 37 mm setback, +/-16 mm around hinge Y (32 mm pitch)
        hingePlateHoles.push(
          { xMm: 37, yMm: hy - 16, diameterMm: 5, depthMm: 12, label: `Embase 32mm @ ${hy - 16}` },
          { xMm: 37, yMm: hy + 16, diameterMm: 5, depthMm: 12, label: `Embase 32mm @ ${hy + 16}` },
        );
      }
    }

    return {
      moduleId: mod.id,
      moduleName: mod.name,
      widthMm: dims.widthMm,
      heightMm: dims.heightMm,
      depthMm: dims.depthMm,
      system32Holes,
      dowelHoles,
      hingeCups,
      hingePlateHoles,
    };
  });
}

export type DrillingTemplateKind = 'hinge_35' | 'system_32' | 'dowels_8';

/**
 * Generates a true 1:1 physical-scale A4 printable SVG (210mm x 297mm, 1 SVG unit = 1 mm)
 * with a 100 mm calibration rule and exact hole centers.
 */
export function generate1To1DrillingSvg(
  plan: ModuleDrillingPlan,
  kind: DrillingTemplateKind,
  thicknessMm: number,
): string {
  const items: string[] = [];

  // A4 frame 210 x 297 mm
  items.push(`<rect x="5" y="5" width="200" height="287" fill="#ffffff" stroke="#18181b" stroke-width="0.4" />`);
  items.push(
    `<text x="12" y="16" font-family="sans-serif" font-size="4.8" font-weight="bold" fill="#18181b">GABARIT PERCAGE 1:1 — ${escapeHtml(plan.moduleName.toUpperCase())}</text>`,
  );
  items.push(
    `<text x="12" y="22" font-family="monospace" font-size="3.2" fill="#52525b">Imprimer a ECHELLE 100% (Taille reelle / Sans ajustement) · Epaisseur ${thicknessMm} mm</text>`,
  );

  // 100 mm calibration bar (exact 100 SVG units = 100 mm)
  items.push(`<rect x="12" y="27" width="100" height="6" fill="none" stroke="#dc2626" stroke-width="0.45" />`);
  for (let t = 0; t <= 100; t += 10) {
    const h = t % 50 === 0 ? 6 : 3.5;
    items.push(`<line x1="${12 + t}" y1="27" x2="${12 + t}" y2="${27 + h}" stroke="#dc2626" stroke-width="0.35" />`);
  }
  items.push(
    `<text x="115" y="31.5" font-family="monospace" font-size="3" font-weight="bold" fill="#dc2626">REGLE TEST 100 mm EXACTS</text>`,
  );

  // Reference corner origin at (25, 55) in mm
  const ox = 25;
  const oy = 55;

  if (kind === 'hinge_35') {
    // 1:1 Door corner edge + Ø35 mm cup at x=22.5 mm from door edge, y=100 mm from door bottom/top
    items.push(
      `<text x="${ox}" y="${oy - 5}" font-family="sans-serif" font-size="4" font-weight="bold" fill="#18181b">CUVETTE CHARNIERE Ø35 mm (Entraxe K = 5 mm -> centre a 22,5 mm du chant)</text>`,
    );
    // Corner corner boundary (140 mm wide x 180 mm tall corner sample at 1:1)
    items.push(`<rect x="${ox}" y="${oy}" width="140" height="190" fill="#fafafa" stroke="#18181b" stroke-width="0.6" stroke-dasharray="3 2" />`);
    items.push(`<line x1="${ox}" y1="${oy}" x2="${ox}" y2="${oy + 190}" stroke="#18181b" stroke-width="0.9" />`);
    items.push(`<text x="${ox - 3}" y="${oy + 95}" transform="rotate(-90 ${ox - 3} ${oy + 95})" font-family="monospace" font-size="3" fill="#18181b">ALIGNER SUR CHANT PORTE (X = 0)</text>`);

    const cy = oy + 100;
    const cx = ox + 22.5;
    // Ø35 mm circle (r = 17.5 mm)
    items.push(`<circle cx="${cx}" cy="${cy}" r="17.5" fill="#fef3c7" fill-opacity="0.55" stroke="#18181b" stroke-width="0.5" />`);
    items.push(`<line x1="${cx - 21}" y1="${cy}" x2="${cx + 21}" y2="${cy}" stroke="#dc2626" stroke-width="0.3" />`);
    items.push(`<line x1="${cx}" y1="${cy - 21}" x2="${cx}" y2="${cy + 21}" stroke="#dc2626" stroke-width="0.3" />`);
    items.push(`<circle cx="${cx}" cy="${cy}" r="1.2" fill="#dc2626" />`);
    // Screw holes at x = ox + 32, y = cy ± 24
    items.push(`<circle cx="${cx + 9.5}" cy="${cy - 24}" r="2" fill="none" stroke="#18181b" stroke-width="0.45" />`);
    items.push(`<circle cx="${cx + 9.5}" cy="${cy + 24}" r="2" fill="none" stroke="#18181b" stroke-width="0.45" />`);
    items.push(`<text x="${cx + 24}" y="${cy - 23}" font-family="monospace" font-size="3" fill="#18181b">Vis Ø4 (-24 mm)</text>`);
    items.push(`<text x="${cx + 24}" y="${cy + 1}" font-family="monospace" font-size="3.2" font-weight="bold" fill="#18181b">Forstner Ø35 · prof. 12,5 mm (X=22,5 · Y=100)</text>`);
    items.push(`<text x="${cx + 24}" y="${cy + 25}" font-family="monospace" font-size="3" fill="#18181b">Vis Ø4 (+24 mm)</text>`);

    // Carcass mounting plate 37 mm template on the lower half
    const py = oy + 205;
    items.push(
      `<text x="${ox}" y="${py - 4}" font-family="sans-serif" font-size="3.6" font-weight="bold" fill="#18181b">EMBASE CRUCIFORME SUR JOUE (Recul 37 mm · entraxe 32 mm)</text>`,
    );
    items.push(`<circle cx="${ox + 37}" cy="${py + 12}" r="2.5" fill="#dbeafe" stroke="#1d4ed8" stroke-width="0.45" />`);
    items.push(`<circle cx="${ox + 37 + 32}" cy="${py + 12}" r="2.5" fill="#dbeafe" stroke="#1d4ed8" stroke-width="0.45" />`);
    items.push(`<line x1="${ox + 37}" y1="${py + 12}" x2="${ox + 37 + 32}" y2="${py + 12}" stroke="#1d4ed8" stroke-width="0.3" />`);
    items.push(`<text x="${ox + 76}" y="${py + 13}" font-family="monospace" font-size="3" fill="#1d4ed8">X1=37 mm · X2=69 mm (Ø5 mm)</text>`);
  } else if (kind === 'system_32') {
    items.push(
      `<text x="${ox}" y="${oy - 5}" font-family="sans-serif" font-size="4" font-weight="bold" fill="#18181b">GABARIT SYSTEME 32 mm (Recul 37 mm · Pas vertical 32 mm · Ø5 mm)</text>`,
    );
    // 1:1 cheek edge strip (120 mm x 224 mm)
    items.push(`<rect x="${ox}" y="${oy}" width="120" height="224" fill="#fafafa" stroke="#18181b" stroke-width="0.6" />`);
    items.push(`<line x1="${ox + 37}" y1="${oy}" x2="${ox + 37}" y2="${oy + 224}" stroke="#1d4ed8" stroke-width="0.3" stroke-dasharray="2 2" />`);
    for (let i = 0; i < 6; i++) {
      const hy = oy + 24 + i * 32;
      const hx = ox + 37;
      items.push(`<circle cx="${hx}" cy="${hy}" r="2.5" fill="#fef3c7" stroke="#18181b" stroke-width="0.45" />`);
      items.push(`<line x1="${hx - 5}" y1="${hy}" x2="${hx + 5}" y2="${hy}" stroke="#dc2626" stroke-width="0.25" />`);
      items.push(`<line x1="${hx}" y1="${hy - 5}" x2="${hx}" y2="${hy + 5}" stroke="#dc2626" stroke-width="0.25" />`);
      items.push(`<text x="${hx + 8}" y="${hy + 1}" font-family="monospace" font-size="3" fill="#18181b">Ø5 mm · P=${i * 32} mm (X=37 mm)</text>`);
    }
  } else {
    items.push(
      `<text x="${ox}" y="${oy - 5}" font-family="sans-serif" font-size="4" font-weight="bold" fill="#18181b">GABARIT TOURILLONS Ø8x30 mm (Axe = ${thicknessMm / 2} mm · Pas 32/96 mm)</text>`,
    );
    // 1:1 edge profile strip (160 mm wide x thicknessMm tall)
    const stripH = Math.max(12, thicknessMm);
    items.push(`<rect x="${ox}" y="${oy + 20}" width="160" height="${stripH}" fill="#fef3c7" fill-opacity="0.4" stroke="#18181b" stroke-width="0.6" />`);
    items.push(`<line x1="${ox}" y1="${oy + 20 + stripH / 2}" x2="${ox + 160}" y2="${oy + 20 + stripH / 2}" stroke="#dc2626" stroke-width="0.3" stroke-dasharray="2 1.5" />`);
    const xs = [32, 96, 128];
    for (const dx of xs) {
      const hx = ox + dx;
      const hy = oy + 20 + stripH / 2;
      items.push(`<circle cx="${hx}" cy="${hy}" r="4" fill="#ffffff" stroke="#18181b" stroke-width="0.5" />`);
      items.push(`<circle cx="${hx}" cy="${hy}" r="0.7" fill="#dc2626" />`);
      items.push(`<text x="${hx}" y="${oy + 14}" text-anchor="middle" font-family="monospace" font-size="3" fill="#18181b">${dx} mm</text>`);
    }
    items.push(
      `<text x="${ox}" y="${oy + 32 + stripH}" font-family="monospace" font-size="3" fill="#52525b">Foret bois Ø8 mm avec butee a 15 mm (chant) et 12 mm (face)</text>`,
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297">
${items.join('\n')}
</svg>`;
}

export interface DrillingBookletPage {
  pageNumber: number;
  title: string;
  subtitle: string;
  moduleId: string;
  spliceMark?: 'Repère A (Bas)' | 'Repère B (Haut)';
  svg: string;
}

/**
 * Generates a full multi-page A4 1:1 drilling booklet covering all modules
 * with A/B splice alignment marks for panels taller than one A4 sheet (> 297 mm).
 */
export function generateAllDrillingTemplatePages(config: FurnitureConfig): DrillingBookletPage[] {
  const plans = computeModuleDrillingPlans(config);
  const pages: DrillingBookletPage[] = [];
  let pageCounter = 1;

  for (const plan of plans) {
    const needsSplice = plan.heightMm > 297;

    // Page A: Lower / Base System 32 + Dowels + Optional Repère A
    pages.push({
      pageNumber: pageCounter++,
      title: `${plan.moduleName} — Joues Système 32 & Tourillons${needsSplice ? ' (Feuille 1/2)' : ''}`,
      subtitle: `${plan.widthMm} × ${plan.heightMm} × ${plan.depthMm} mm · Raccord A`,
      moduleId: plan.moduleId,
      spliceMark: needsSplice ? 'Repère A (Bas)' : undefined,
      svg: buildSpliceCheekPageSvg(plan, config.visibleThicknessMm, 'A', needsSplice),
    });

    // Page B: Upper splice sheet for tall modules (> 297 mm)
    if (needsSplice) {
      pages.push({
        pageNumber: pageCounter++,
        title: `${plan.moduleName} — Joues Partie Haute (Feuille 2/2)`,
        subtitle: `Aligner Repère B sur Repère A (+224 mm) · Hauteur totale ${plan.heightMm} mm`,
        moduleId: plan.moduleId,
        spliceMark: 'Repère B (Haut)',
        svg: buildSpliceCheekPageSvg(plan, config.visibleThicknessMm, 'B', true),
      });
    }

    // Hinge page when module has hinges
    if (plan.hingeCups.length > 0) {
      pages.push({
        pageNumber: pageCounter++,
        title: `${plan.moduleName} — Charnières Ø35 mm & Embase 32 mm`,
        subtitle: `${plan.hingeCups.length / 3} boîtier(s) · K=5 mm (centre à 22,5 mm du chant)`,
        moduleId: plan.moduleId,
        svg: generate1To1DrillingSvg(plan, 'hinge_35', config.frontThicknessMm),
      });
    }
  }

  return pages;
}

function buildSpliceCheekPageSvg(
  plan: ModuleDrillingPlan,
  thicknessMm: number,
  half: 'A' | 'B',
  needsSplice: boolean,
): string {
  const items: string[] = [];
  items.push(`<rect x="5" y="5" width="200" height="287" fill="#ffffff" stroke="#18181b" stroke-width="0.4" />`);
  items.push(
    `<text x="12" y="16" font-family="sans-serif" font-size="4.6" font-weight="bold" fill="#18181b">LIVRET 1:1 — ${escapeHtml(plan.moduleName.toUpperCase())} (${half === 'A' ? 'BAS / ORIGINE' : 'HAUT / RACCORD'})</text>`,
  );
  items.push(
    `<text x="12" y="22" font-family="monospace" font-size="3" fill="#52525b">Imprimer 100% Echelle Reelle · Module ${plan.widthMm}x${plan.heightMm}x${plan.depthMm} mm · Epaisseur ${thicknessMm} mm</text>`,
  );

  // 100 mm calibration rule
  items.push(`<rect x="12" y="26" width="100" height="5.5" fill="none" stroke="#dc2626" stroke-width="0.4" />`);
  for (let t = 0; t <= 100; t += 10) {
    items.push(`<line x1="${12 + t}" y1="26" x2="${12 + t}" y2="${26 + (t % 50 === 0 ? 5.5 : 3)}" stroke="#dc2626" stroke-width="0.3" />`);
  }
  items.push(`<text x="115" y="30" font-family="monospace" font-size="2.9" font-weight="bold" fill="#dc2626">TEST 100 mm</text>`);

  const ox = 25;
  const oy = 46;
  const stripH = 224;

  // 1:1 cheek panel sample
  items.push(`<rect x="${ox}" y="${oy}" width="150" height="${stripH}" fill="#fafafa" stroke="#18181b" stroke-width="0.6" />`);
  items.push(`<line x1="${ox + 37}" y1="${oy}" x2="${ox + 37}" y2="${oy + stripH}" stroke="#1d4ed8" stroke-width="0.3" stroke-dasharray="2 2" />`);

  // System 32 vertical holes
  const baseOffset = half === 'A' ? 0 : 224;
  for (let i = 0; i < 6; i++) {
    const hy = oy + 32 + i * 32;
    const hx = ox + 37;
    items.push(`<circle cx="${hx}" cy="${hy}" r="2.5" fill="#fef3c7" stroke="#18181b" stroke-width="0.45" />`);
    items.push(`<line x1="${hx - 4.5}" y1="${hy}" x2="${hx + 4.5}" y2="${hy}" stroke="#dc2626" stroke-width="0.25" />`);
    items.push(`<line x1="${hx}" y1="${hy - 4.5}" x2="${hx}" y2="${hy + 4.5}" stroke="#dc2626" stroke-width="0.25" />`);
    items.push(`<text x="${hx + 8}" y="${hy + 1}" font-family="monospace" font-size="2.9" fill="#18181b">Ø5 · Y=${baseOffset + 64 + i * 32} mm (X=37)</text>`);
  }

  // Dowel row (top origin on A, bottom end on B)
  const dowelY = half === 'A' ? oy + 13 : oy + stripH - 13;
  for (const dx of [32, 84, 128]) {
    items.push(`<circle cx="${ox + dx}" cy="${dowelY}" r="4" fill="#ffffff" stroke="#18181b" stroke-width="0.5" />`);
    items.push(`<circle cx="${ox + dx}" cy="${dowelY}" r="0.7" fill="#dc2626" />`);
  }
  items.push(
    `<text x="${ox + 4}" y="${half === 'A' ? dowelY - 6 : dowelY + 8}" font-family="monospace" font-size="2.8" fill="#18181b">Tourillons Ø8x30 mm (${half === 'A' ? 'Traverse basse' : 'Plateau haut'})</text>`,
  );

  // Splice alignment targets A/B along the shared seam (bottom of A <-> top of B)
  if (needsSplice) {
    const markY = half === 'A' ? oy + stripH : oy;
    const labelY = half === 'A' ? markY + 5.5 : markY - 3;
    const label = half === 'A' ? 'REPERE RACCORD A (COLLER ICI FEUILLE B)' : 'REPERE RACCORD B (SUPERPOSER SUR A)';
    items.push(`<line x1="${ox - 6}" y1="${markY}" x2="${ox + 156}" y2="${markY}" stroke="#059669" stroke-width="0.5" stroke-dasharray="3 1.5" />`);
    items.push(`<circle cx="${ox + 12}" cy="${markY}" r="3.2" fill="#ffffff" stroke="#059669" stroke-width="0.45" />`);
    items.push(`<circle cx="${ox + 140}" cy="${markY}" r="3.2" fill="#ffffff" stroke="#059669" stroke-width="0.45" />`);
    items.push(`<text x="${ox + 76}" y="${labelY}" text-anchor="middle" font-family="monospace" font-size="3" font-weight="bold" fill="#059669">${label}</text>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297">
${items.join('\n')}
</svg>`;
}
