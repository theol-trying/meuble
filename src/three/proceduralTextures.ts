import * as THREE from 'three';
import { MATERIALS_CATALOG } from '../core/materials';
import type { FloorStyle, MaterialId } from '../core/types';

export interface ProceduralMaterialSet {
  material: THREE.MeshPhysicalMaterial;
  textures: THREE.Texture[];
}

function seededNoise(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

/** Smooth tileable 2D value noise on [0..1] */
function makeTileNoise(gridW: number, gridH: number, rand: () => number) {
  const grid = new Float32Array(gridW * gridH);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();

  const sample = (u: number, v: number): number => {
    const x = (((u % 1) + 1) % 1) * gridW;
    const y = (((v % 1) + 1) % 1) * gridH;
    const x0 = Math.floor(x) % gridW;
    const y0 = Math.floor(y) % gridH;
    const x1 = (x0 + 1) % gridW;
    const y1 = (y0 + 1) % gridH;
    const fx = x - Math.floor(x);
    const fy = y - Math.floor(y);
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const v00 = grid[y0 * gridW + x0];
    const v10 = grid[y0 * gridW + x1];
    const v01 = grid[y1 * gridW + x0];
    const v11 = grid[y1 * gridW + x1];
    const top = v00 + (v10 - v00) * sx;
    const bot = v01 + (v11 - v01) * sx;
    return top + (bot - top) * sy;
  };

  return (u: number, v: number): number =>
    sample(u, v) * 0.6 + sample(u * 2, v * 2) * 0.28 + sample(u * 4, v * 4) * 0.12;
}

function createMaterialTextures(
  spec: (typeof MATERIALS_CATALOG)[MaterialId],
  maxAnisotropy: number,
): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const rand = seededNoise(spec.id.split('').reduce((a, ch) => a + ch.charCodeAt(0) * 37, 13));
  // Anisotropic smooth noise stretched horizontally (low freq along U, higher along V)
  const macroFlow = makeTileNoise(6, 14, rand);
  const fiberNoise = makeTileNoise(12, 96, rand);
  const poreNoise = makeTileNoise(48, 128, rand);

  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const cData = cImg.data;
  const bData = bImg.data;
  const rData = rImg.data;

  const baseRgb = hexToRgb(spec.colorHex);

  if (spec.id === 'pin_brut' || spec.id === 'sapin_epicea') {
    const isPine = spec.id === 'pin_brut';
    const earlyRgb: [number, number, number] = isPine ? [232, 203, 158] : [242, 226, 196];
    const lateRgb: [number, number, number] = isPine ? [188, 134, 76] : [206, 171, 118];
    const knotCoreRgb: [number, number, number] = isPine ? [104, 62, 30] : [138, 96, 54];
    const knotHaloRgb: [number, number, number] = isPine ? [156, 104, 54] : [178, 136, 86];
    const knots = isPine
      ? [
          { u: 0.27, v: 0.34, rx: 0.032, ry: 0.015 },
          { u: 0.74, v: 0.71, rx: 0.024, ry: 0.012 },
        ]
      : [{ u: 0.38, v: 0.48, rx: 0.013, ry: 0.007 }];
    const staveCount = isPine ? 4 : 6;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const staveIdx = Math.floor(v * staveCount);
      const staveOffset = (staveIdx * 0.37) % 1;
      const staveTint = ((staveIdx % 3) - 1) * 3.5;
      const seamDist = Math.min((v * staveCount) % 1, 1 - ((v * staveCount) % 1));
      const isSeam = seamDist < 0.006;

      for (let x = 0; x < size; x++) {
        const u = x / size;
        const flow = macroFlow(u * 0.55 + staveOffset, v * 0.9 + staveOffset);
        const fibers = fiberNoise(u * 0.65, v * 1.4);

        // Smooth grain deflection around pine knots
        let vDeflect = 0;
        let knotBlend = 0;
        let knotRim = 0;
        for (const k of knots) {
          let du = u - k.u;
          if (du > 0.5) du -= 1;
          if (du < -0.5) du += 1;
          let dv = v - k.v;
          if (dv > 0.5) dv -= 1;
          if (dv < -0.5) dv += 1;
          const distSq = (du / k.rx) ** 2 + (dv / k.ry) ** 2;
          vDeflect += (dv * 0.28) / (0.24 + distSq);
          if (distSq < 1.0) {
            knotBlend = Math.max(knotBlend, Math.pow(1 - distSq, 1.5));
          } else if (distSq < 2.1) {
            knotRim = Math.max(knotRim, Math.pow(1 - (distSq - 1.0) / 1.1, 1.5));
          }
        }

        // Flowing cathedral growth rings along U
        const ringFreq = isPine ? 11 : 18;
        const cathedral = Math.sin((u + staveOffset) * Math.PI * 2) * (isPine ? 0.65 : 0.22);
        const phase = (v * ringFreq + cathedral + vDeflect + (flow - 0.5) * (isPine ? 1.1 : 0.55)) % 1;
        const posPhase = phase < 0 ? phase + 1 : phase;
        const lateBand = Math.pow(Math.sin(posPhase * Math.PI), isPine ? 3.8 : 4.6);

        let col = mixRgb(earlyRgb, lateRgb, lateBand * (isPine ? 0.78 : 0.62));
        col = [
          col[0] + (fibers - 0.5) * 9 + staveTint,
          col[1] + (fibers - 0.5) * 7 + staveTint,
          col[2] + (fibers - 0.5) * 5 + staveTint * 0.6,
        ];
        if (knotRim > 0) col = mixRgb(col, knotHaloRgb, knotRim * 0.55);
        if (knotBlend > 0) col = mixRgb(col, knotCoreRgb, knotBlend * 0.92);
        if (isSeam) col = mixRgb(col, lateRgb, 0.42);

        const idx = (y * size + x) * 4;
        cData[idx] = clampByte(col[0]);
        cData[idx + 1] = clampByte(col[1]);
        cData[idx + 2] = clampByte(col[2]);
        cData[idx + 3] = 255;

        const bumpVal = 128 - lateBand * 14 + (fibers - 0.5) * 12 - knotBlend * 28 - (isSeam ? 28 : 0);
        bData[idx] = bData[idx + 1] = bData[idx + 2] = clampByte(bumpVal);
        bData[idx + 3] = 255;

        const roughVal = spec.roughness * 255 - lateBand * 18 + (fibers - 0.5) * 14;
        rData[idx] = rData[idx + 1] = rData[idx + 2] = clampByte(roughVal);
        rData[idx + 3] = 255;
      }
    }
  } else if (spec.id === 'chene_massif' || spec.id === 'noyer_massif') {
    const isOak = spec.id === 'chene_massif';
    const staveCount = isOak ? 5 : 4;
    const heartLight: [number, number, number] = isOak ? [202, 162, 108] : [126, 86, 58];
    const heartDark: [number, number, number] = isOak ? [154, 114, 67] : [70, 44, 29];
    const poreRgb: [number, number, number] = isOak ? [98, 66, 36] : [36, 21, 13];
    const rayRgb: [number, number, number] = [223, 190, 141];

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const staveIdx = Math.floor(v * staveCount);
      const staveShift = (staveIdx * 0.43) % 1;
      const staveTone = ((staveIdx * 17) % 11) - 5;
      const seamDist = Math.min((v * staveCount) % 1, 1 - ((v * staveCount) % 1));
      const isSeam = seamDist < 0.0055;

      for (let x = 0; x < size; x++) {
        const u = x / size;
        const flow = macroFlow(u * 0.45 + staveShift, v * 0.85 + staveShift);
        const fibers = fiberNoise(u * 0.8, v * 1.6);
        const pores = poreNoise(u * 0.9, v * 1.3);

        const cathedral = Math.sin((u + staveShift) * Math.PI * 2) * (isOak ? 0.34 : 0.72);
        const ringPhase = (v * (isOak ? 15 : 10) + cathedral + (flow - 0.5) * (isOak ? 0.9 : 1.45)) % 1;
        const posRing = ringPhase < 0 ? ringPhase + 1 : ringPhase;
        const ringFactor = Math.pow(Math.sin(posRing * Math.PI), 2.4);

        let col = mixRgb(heartLight, heartDark, ringFactor * 0.7 + (flow - 0.5) * 0.25);
        col = [
          col[0] + staveTone + (fibers - 0.5) * 11,
          col[1] + staveTone * 0.8 + (fibers - 0.5) * 9,
          col[2] + staveTone * 0.5 + (fibers - 0.5) * 7,
        ];

        // Longitudinal open ring-porous vessel slits along grain U
        const isPore = isOak ? pores > 0.77 && ringFactor > 0.35 : pores > 0.83;
        if (isPore) {
          col = mixRgb(col, poreRgb, isOak ? 0.62 : 0.45);
        }

        // Oak medullary rays ("maillure")
        let rayGlow = 0;
        if (isOak) {
          const rayWave = macroFlow(u * 1.8 + 0.15, v * 0.55);
          if (rayWave > 0.75) {
            rayGlow = (rayWave - 0.75) * 2.2;
            col = mixRgb(col, rayRgb, Math.min(0.32, rayGlow));
          }
        }

        if (isSeam) {
          col = mixRgb(col, poreRgb, 0.38);
        }

        const idx = (y * size + x) * 4;
        cData[idx] = clampByte(col[0]);
        cData[idx + 1] = clampByte(col[1]);
        cData[idx + 2] = clampByte(col[2]);
        cData[idx + 3] = 255;

        const bumpVal = 132 - (isPore ? 44 : 0) - ringFactor * 10 + (fibers - 0.5) * 10 - (isSeam ? 32 : 0);
        bData[idx] = bData[idx + 1] = bData[idx + 2] = clampByte(bumpVal);
        bData[idx + 3] = 255;

        const roughVal = spec.roughness * 255 + (isPore ? 48 : 0) - rayGlow * 30 + (fibers - 0.5) * 12;
        rData[idx] = rData[idx + 1] = rData[idx + 2] = clampByte(roughVal);
        rData[idx + 3] = 255;
      }
    }
  } else if (spec.pattern === 'plywood') {
    const lightBirch: [number, number, number] = [238, 224, 196];
    const warmBirch: [number, number, number] = [219, 195, 158];
    const fleckRgb: [number, number, number] = [184, 152, 108];
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const flow = macroFlow(u * 0.6, v * 0.9);
        const fibers = fiberNoise(u * 0.8, v * 1.2);
        const wave = 0.5 + 0.5 * Math.sin(flow * Math.PI * 3.5 + v * 5);
        let col = mixRgb(lightBirch, warmBirch, wave * 0.48 + (fibers - 0.5) * 0.14);
        if (fibers > 0.84) {
          col = mixRgb(col, fleckRgb, 0.25);
        }
        const idx = (y * size + x) * 4;
        cData[idx] = clampByte(col[0]);
        cData[idx + 1] = clampByte(col[1]);
        cData[idx + 2] = clampByte(col[2]);
        cData[idx + 3] = 255;

        const b = 128 + (fibers - 0.5) * 10;
        bData[idx] = bData[idx + 1] = bData[idx + 2] = clampByte(b);
        bData[idx + 3] = 255;

        const r = spec.roughness * 255 + (fibers - 0.5) * 14;
        rData[idx] = rData[idx + 1] = rData[idx + 2] = clampByte(r);
        rData[idx + 3] = 255;
      }
    }
  } else if (spec.pattern === 'osb') {
    for (let i = 0; i < size * size * 4; i += 4) {
      cData[i] = baseRgb[0];
      cData[i + 1] = baseRgb[1];
      cData[i + 2] = baseRgb[2];
      cData[i + 3] = 255;
      bData[i] = bData[i + 1] = bData[i + 2] = 120;
      bData[i + 3] = 255;
      rData[i] = rData[i + 1] = rData[i + 2] = Math.round(spec.roughness * 255);
      rData[i + 3] = 255;
    }
    cCtx.putImageData(cImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);

    const chipColors = ['#DFC08B', '#C99E61', '#AE7F44', '#E6CC9B', '#926735'];
    for (let i = 0; i < 360; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const w = 22 + rand() * 44;
      const h = 8 + rand() * 16;
      const ang = (rand() - 0.5) * Math.PI;
      const col = chipColors[Math.floor(rand() * chipColors.length)];

      for (const ox of [-size, 0, size]) {
        for (const oy of [-size, 0, size]) {
          if (x + ox < -50 || x + ox > size + 50 || y + oy < -50 || y + oy > size + 50) continue;
          cCtx.save();
          cCtx.translate(x + ox, y + oy);
          cCtx.rotate(ang);
          cCtx.fillStyle = col;
          cCtx.globalAlpha = 0.82;
          cCtx.fillRect(-w / 2, -h / 2, w, h);
          cCtx.strokeStyle = '#6E4B23';
          cCtx.lineWidth = 0.8;
          cCtx.globalAlpha = 0.45;
          cCtx.strokeRect(-w / 2, -h / 2, w, h);
          cCtx.restore();

          bCtx.save();
          bCtx.translate(x + ox, y + oy);
          bCtx.rotate(ang);
          bCtx.fillStyle = i % 2 === 0 ? '#a8a8a8' : '#707070';
          bCtx.globalAlpha = 0.65;
          bCtx.fillRect(-w / 2, -h / 2, w, h);
          bCtx.restore();
        }
      }
    }
  } else {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const n = poreNoise(u * 0.4, v * 0.4);
        const delta = (n - 0.5) * 4;
        const idx = (y * size + x) * 4;
        cData[idx] = clampByte(baseRgb[0] + delta);
        cData[idx + 1] = clampByte(baseRgb[1] + delta);
        cData[idx + 2] = clampByte(baseRgb[2] + delta);
        cData[idx + 3] = 255;

        bData[idx] = bData[idx + 1] = bData[idx + 2] = clampByte(128 + delta * 2);
        bData[idx + 3] = 255;

        rData[idx] = rData[idx + 1] = rData[idx + 2] = clampByte(spec.roughness * 255 + (n - 0.5) * 12);
        rData[idx + 3] = 255;
      }
    }
  }

  if (spec.pattern !== 'osb') {
    cCtx.putImageData(cImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap };
}

export function buildFurnitureMaterial(
  materialId: MaterialId,
  maxAnisotropy: number,
  cache: Map<MaterialId, ProceduralMaterialSet>,
): THREE.MeshPhysicalMaterial {
  const existing = cache.get(materialId);
  if (existing) return existing.material;

  const spec = MATERIALS_CATALOG[materialId];
  const { map, bumpMap, roughnessMap } = createMaterialTextures(spec, maxAnisotropy);

  const material = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map,
    bumpMap,
    bumpScale: spec.pattern === 'osb' ? 0.0042 : spec.pattern === 'matte_solid' ? 0.0004 : 0.0022,
    roughnessMap,
    roughness: 1.0,
    metalness: spec.metalness,
    clearcoat: spec.clearcoat,
    clearcoatRoughness: spec.id === 'noyer_massif' ? 0.28 : 0.42,
    envMapIntensity: 0.65,
  });

  cache.set(materialId, { material, textures: [map, bumpMap, roughnessMap] });
  return material;
}

export function buildBirchPlyEdgeMaterial(maxAnisotropy: number): {
  material: THREE.MeshStandardMaterial;
  texture: THREE.CanvasTexture;
} {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const layers = 11;
  const layerH = size / layers;
  for (let i = 0; i < layers; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#ead7b7' : '#c69e6d';
    ctx.fillRect(0, i * layerH, size, layerH + 1);
    ctx.fillStyle = 'rgba(110, 74, 38, 0.28)';
    ctx.fillRect(0, i * layerH, size, 1.2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = maxAnisotropy;
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.62,
    metalness: 0.02,
  });
  return { material, texture };
}

export function createRoomFloorTexture(
  maxAnisotropy: number,
  style: FloorStyle | 'studio' | 'studio_dark' = 'studio',
): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  if (style === 'parquet_chene') {
    ctx.fillStyle = '#c8a679';
    ctx.fillRect(0, 0, size, size);
    const rows = 8;
    const rowH = size / rows;
    const tones = ['#caa87c', '#bf9b6d', '#d2b287', '#b69062'];
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      const offset = (r % 2) * (size / 2) + (r % 3) * 42;
      for (let c = -1; c <= 2; c++) {
        const x = c * (size / 2) + offset;
        ctx.fillStyle = tones[(r + c + 4) % tones.length];
        ctx.fillRect(x, y, size / 2 - 2, rowH - 2);
        // Subtle wood grain streaks
        ctx.fillStyle = 'rgba(120, 78, 38, 0.14)';
        for (let g = 0; g < 6; g++) {
          ctx.fillRect(x + 4, y + 6 + g * 9, size / 2 - 12, 1.4);
        }
      }
      ctx.fillStyle = 'rgba(82, 54, 28, 0.25)';
      ctx.fillRect(0, y + rowH - 2, size, 2);
    }
  } else if (style === 'beton_cire') {
    ctx.fillStyle = '#b9b6af';
    ctx.fillRect(0, 0, size, size);
    const rand = seededNoise(913);
    for (let i = 0; i < 900; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 8 + rand() * 34;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(65,62,56,0.045)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(92, 88, 82, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(0, 0, size, size);
  } else if (style === 'carrelage') {
    ctx.fillStyle = '#dedbd2';
    ctx.fillRect(0, 0, size, size);
    const step = 128;
    for (let y = 0; y < size; y += step) {
      for (let x = 0; x < size; x += step) {
        ctx.fillStyle = (x / step + y / step) % 2 === 0 ? '#e3e0d7' : '#d9d6cc';
        ctx.fillRect(x + 2, y + 2, step - 4, step - 4);
      }
    }
    ctx.strokeStyle = '#b4b0a5';
    ctx.lineWidth = 3;
    for (let i = 0; i <= size; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }
  } else if (style === 'studio_dark') {
    ctx.fillStyle = '#1b1d22';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#272a32';
    ctx.lineWidth = 1;
    const step = 128;
    for (let i = 0; i <= size; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = '#e0ddd4';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#d1cdc2';
    ctx.lineWidth = 1;
    const step = 128;
    for (let i = 0; i <= size; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(style === 'parquet_chene' ? 14 : 16, style === 'parquet_chene' ? 14 : 16);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createStudioFloorTexture(maxAnisotropy: number): THREE.CanvasTexture {
  return createRoomFloorTexture(maxAnisotropy, 'studio');
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(20, 18, 15, 0.42)');
  grad.addColorStop(0.55, 'rgba(20, 18, 15, 0.16)');
  grad.addColorStop(1, 'rgba(20, 18, 15, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

