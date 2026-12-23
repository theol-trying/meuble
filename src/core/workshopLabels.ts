import { cheekSide, isMaterialGrained } from './nesting.ts';
import type { BoardLayout, CutPiece, FurnitureConfig } from './types.ts';
import { escapeHtml } from './escape.ts';

// --- Standard ISO-18004 QR Code Generator (Byte mode, ECC Level L, Versions 2 / 3 / 4) ---

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data: number[], eccCount: number): number[] {
  const gen = rsGeneratorPoly(eccCount);
  const res = new Array<number>(data.length + eccCount).fill(0);
  for (let i = 0; i < data.length; i++) res[i] = data[i];
  for (let i = 0; i < data.length; i++) {
    const factor = res[i];
    if (factor !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], factor);
      }
    }
  }
  return res.slice(data.length);
}

interface QrVersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  eccCodewords: number;
  alignCenter: number;
}

const QR_SPECS: QrVersionSpec[] = [
  { version: 2, size: 25, dataCodewords: 34, eccCodewords: 10, alignCenter: 18 },
  { version: 3, size: 29, dataCodewords: 55, eccCodewords: 15, alignCenter: 22 },
  { version: 4, size: 33, dataCodewords: 80, eccCodewords: 20, alignCenter: 26 },
];

export function encodeQrMatrix(payload: string): boolean[][] {
  const rawBytes = Array.from(new TextEncoder().encode(payload));
  const spec =
    QR_SPECS.find((s) => rawBytes.length + 2 <= s.dataCodewords) ?? QR_SPECS[QR_SPECS.length - 1];
  const bytes = rawBytes.slice(0, spec.dataCodewords - 2);

  // Build bit stream: Byte mode (0100) + length (8 bits) + data + terminator + padding
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let b = len - 1; b >= 0; b--) {
      bits.push((val >> b) & 1);
    }
  };

  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = spec.dataCodewords * 8;
  for (let t = 0; t < 4 && bits.length < maxBits; t++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | (bits[i + j] ?? 0);
    dataCw.push(byte);
  }
  let padToggle = 0;
  while (dataCw.length < spec.dataCodewords) {
    dataCw.push(padToggle % 2 === 0 ? 0xec : 0x11);
    padToggle++;
  }

  const eccCw = rsComputeEcc(dataCw, spec.eccCodewords);
  const allCodewords = [...dataCw, ...eccCw];

  const n = spec.size;
  const modules: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const reserved: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));

  const setModule = (r: number, c: number, dark: boolean, isFunc = true) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    modules[r][c] = dark;
    if (isFunc) reserved[r][c] = true;
  };

  const placeFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || c < 0 || r >= n || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onRing = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setModule(r, c, inOuter && (onRing || inCore), true);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Alignment pattern
  const ac = spec.alignCenter;
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
      setModule(ac + dr, ac + dc, dark, true);
    }
  }

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setModule(6, i, i % 2 === 0, true);
    setModule(i, 6, i % 2 === 0, true);
  }

  // Dark module
  setModule(n - 8, 8, true, true);

  // Reserve format info cells
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = n - 8; i < n; i++) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }

  // Zigzag placement
  let cwIdx = 0;
  let bitIdx = 7;
  let dirUp = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < n; step++) {
      const row = dirUp ? n - 1 - step : step;
      for (let dc = 0; dc <= 1; dc++) {
        const c = col - dc;
        if (reserved[row][c]) continue;
        const bit = cwIdx < allCodewords.length ? (allCodewords[cwIdx] >> bitIdx) & 1 : 0;
        // Apply Mask 0: (row + col) % 2 === 0
        const masked = ((row + c) % 2 === 0 ? 1 : 0) ^ bit;
        modules[row][c] = masked === 1;
        bitIdx--;
        if (bitIdx < 0) {
          bitIdx = 7;
          cwIdx++;
        }
      }
    }
    dirUp = !dirUp;
  }

  // Format bits for ECC Level L (01) + Mask 0 (000) -> BCH + XOR 0x5412 => 0x77C4 (MSB first)
  const formatBits = 0x77c4;
  for (let i = 0; i < 15; i++) {
    const bit = ((formatBits >> (14 - i)) & 1) === 1;
    // Top-left horizontal & vertical
    if (i < 6) modules[8][i] = bit;
    else if (i < 8) modules[8][i + 1] = bit;
    else modules[14 - i][8] = bit;

    // Top-right & bottom-left
    if (i < 8) modules[n - 1 - i][8] = bit;
    else modules[8][n - 15 + i] = bit;
  }

  return modules;
}

export function renderQrSvg(payload: string, sizePx = 76): string {
  const matrix = encodeQrMatrix(payload);
  const n = matrix.length;
  const quiet = 2;
  const total = n + quiet * 2;
  const rects: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        rects.push(`<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1" />`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><g fill="#18181b">${rects.join('')}</g></svg>`;
}

export interface WorkshopLabelItem {
  uid: string;
  code: string;
  moduleName: string;
  partName: string;
  dimsLabel: string;
  thicknessMm: number;
  materialName: string;
  boardNumber: number;
  /** La pièce se débite dans une chute en stock, pas dans un panneau acheté. */
  fromStock: boolean;
  edgeSides: { top: boolean; bottom: boolean; left: boolean; right: boolean };
  grainDirection: 'horizontal' | 'free';
  assemblyStep: number;
  assemblyStepTitle: string;
  bevelNote?: string;
  qrPayload: string;
  qrSvg: string;
}

function getStepForCode(code: string): { step: number; title: string } {
  const suffix = code.split('-')[1] ?? '';
  if (code.startsWith('BASE') || code.startsWith('ANGLE')) {
    return { step: 4, title: 'Socle & Liaison angle' };
  }
  if (/^S\d*$/.test(suffix) || suffix === 'E' || suffix.startsWith('TI')) {
    return { step: 3, title: 'Aménagements intérieurs' };
  }
  if (suffix === 'P' || suffix.startsWith('P2') || suffix === 'VC' || suffix === 'TF' || suffix.startsWith('TC') || suffix === 'C' || suffix === 'FA') {
    return { step: 5, title: 'Façades & Réglages' };
  }
  if (suffix === 'D' || suffix === 'T') {
    return { step: 2, title: 'Fond arrière & Équerrage' };
  }
  return { step: 1, title: 'Assemblage caisson' };
}

export function buildWorkshopLabels(
  _config: FurnitureConfig,
  cutList: CutPiece[],
  nestingBoards: BoardLayout[],
  baseUrl = 'https://meuble-3ii0.onrender.com',
): WorkshopLabelItem[] {
  const boardMap = new Map<string, BoardLayout>();
  for (const b of nestingBoards) {
    for (const p of b.pieces) {
      boardMap.set(p.uid, b);
    }
  }

  const labels: WorkshopLabelItem[] = [];
  const uidCounters: Record<string, number> = {};

  for (const row of cutList) {
    const grained = isMaterialGrained(row.materialId);
    const stepInfo = getStepForCode(row.code);
    const defaultEdges = row.edgeSides ?? {
      top: row.edgeBandingMeters > 0,
      bottom: false,
      left: false,
      right: false,
    };

    for (let q = 0; q < row.qty; q++) {
      const idx = (uidCounters[row.code] ?? 0) + 1;
      uidCounters[row.code] = idx;
      const uid = `${row.code}#${idx}`;
      const cleanBase = baseUrl.replace(/\/$/, '');
      const side = row.code.endsWith('-J') ? cheekSide({ code: row.code, uid }) : null;
      const qrPayload = `${cleanBase}/?step=${stepInfo.step}&piece=${encodeURIComponent(uid)}`;
      labels.push({
        uid,
        code: row.code,
        moduleName: row.moduleName,
        partName: side ? `Joue ${side}` : row.partName,
        dimsLabel: `${row.lengthMm} × ${row.widthMm} mm`,
        thicknessMm: row.thicknessMm,
        materialName: row.materialName,
        boardNumber: boardMap.get(uid)?.boardIndex ?? 1,
        fromStock: boardMap.get(uid)?.fromStock === true,
        edgeSides: defaultEdges,
        grainDirection: grained ? 'horizontal' : 'free',
        assemblyStep: stepInfo.step,
        assemblyStepTitle: stepInfo.title,
        bevelNote: row.bevelAngleDeg ? `Coupe biaise ${row.bevelAngleDeg}°` : undefined,
        qrPayload,
        qrSvg: renderQrSvg(qrPayload, 72),
      });
    }
  }

  return labels;
}

export function generateWorkshopLabelsHtml(config: FurnitureConfig, labels: WorkshopLabelItem[]): string {
  const cards = labels
    .map((lb) => {
      const topS = lb.edgeSides.top ? 'stroke:#d97706;stroke-width:3' : 'stroke:#cbd5e1;stroke-width:1';
      const botS = lb.edgeSides.bottom ? 'stroke:#d97706;stroke-width:3' : 'stroke:#cbd5e1;stroke-width:1';
      const leftS = lb.edgeSides.left ? 'stroke:#d97706;stroke-width:3' : 'stroke:#cbd5e1;stroke-width:1';
      const rightS = lb.edgeSides.right ? 'stroke:#d97706;stroke-width:3' : 'stroke:#cbd5e1;stroke-width:1';

      return `<div class="lbl">
        <div class="lbl-head">
          <div>
            <div class="code">${escapeHtml(lb.uid)} <span class="badge">${lb.fromStock ? 'Chute en stock' : 'Panneau'} #${lb.boardNumber}</span></div>
            <div class="mod">${escapeHtml(lb.moduleName)} — ${escapeHtml(lb.partName)}</div>
          </div>
          <div class="step">Étape ${lb.assemblyStep}</div>
        </div>
        <div class="lbl-body">
          <div class="meta">
            <div class="dims">${lb.dimsLabel} · Ep. ${lb.thicknessMm} mm</div>
            <div class="mat">${escapeHtml(lb.materialName)}</div>
            <div class="grain">${lb.grainDirection === 'horizontal' ? '→ Sens du fil imposé' : '↻ Orientation libre'}</div>
            ${lb.bevelNote ? `<div class="bevel">${lb.bevelNote}</div>` : ''}
            <div class="edge-box">
              <svg width="62" height="32" viewBox="0 0 62 32">
                <rect x="6" y="4" width="50" height="24" fill="#fafaf9" />
                <line x1="6" y1="4" x2="56" y2="4" style="${topS}" />
                <line x1="6" y1="28" x2="56" y2="28" style="${botS}" />
                <line x1="6" y1="4" x2="6" y2="28" style="${leftS}" />
                <line x1="56" y1="4" x2="56" y2="28" style="${rightS}" />
              </svg>
              <span>Chants à plaquer (orange)</span>
            </div>
          </div>
          <div class="qr">${lb.qrSvg}</div>
        </div>
      </div>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <title>Étiquettes Atelier QR — ${escapeHtml(config.projectName)}</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 16px; color: #18181b; }
    h1 { font-size: 16px; margin-bottom: 4px; }
    p.sub { font-size: 12px; color: #52525b; margin: 0 0 14px; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .lbl { border: 1px dashed #a1a1aa; border-radius: 6px; padding: 8px; break-inside: avoid; }
    .lbl-head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #e4e4e7; padding-bottom: 4px; margin-bottom: 6px; }
    .code { font-family: monospace; font-weight: 700; font-size: 13px; }
    .badge { font-size: 10px; background: #f4f4f5; padding: 1px 4px; border-radius: 3px; }
    .mod { font-size: 10px; color: #52525b; }
    .step { font-size: 10px; font-weight: 700; background: #fef3c7; color: #92400e; padding: 2px 5px; border-radius: 4px; }
    .lbl-body { display: flex; justify-content: space-between; gap: 6px; align-items: center; }
    .dims { font-family: monospace; font-weight: 700; font-size: 11px; }
    .mat, .grain { font-size: 10px; color: #3f3f46; }
    .bevel { font-size: 10px; font-weight: 700; color: #b45309; }
    .edge-box { display: flex; align-items: center; gap: 5px; margin-top: 4px; font-size: 9px; color: #52525b; }
    @media print { body { margin: 6mm; } }
  </style>
</head>
<body>
  <h1>Planche d'étiquettes d'atelier — ${escapeHtml(config.projectName)}</h1>
  <p class="sub">${labels.length} étiquettes à coller après découpe · QR code relié directement aux étapes de la notice.</p>
  <div class="grid">${cards}</div>
</body>
</html>`;
}
