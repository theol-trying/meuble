import { getEffectiveModuleDims } from './engine.ts';
import type { FurnitureConfig, RoomCollisionWarning, RoomContextConfig } from './types.ts';

export function createDefaultRoomContext(): RoomContextConfig {
  return {
    enabled: false,
    wallWidthMm: 3800,
    wallHeightMm: 2500,
    wallColorHex: '#eae7df',
    floorStyle: 'parquet_chene',
    showSwingArcs: true,
    baseboardHeightMm: 95,
    baseboardDepthMm: 16,
    furnitureOffsetXMm: 0,
    windowEnabled: true,
    windowXMm: 780,
    windowSillHeightMm: 920,
    windowWidthMm: 1200,
    windowHeightMm: 1250,
    outlets: [
      { id: 'outlet-1', label: 'Prise TV / Murale G', xMm: -650, yMm: 340 },
      { id: 'outlet-2', label: 'Prise Réseau / Alim D', xMm: 860, yMm: 340 },
    ],
    radiators: [
      { id: 'rad-1', label: 'Radiateur Mur Gauche', xMm: -1580, widthMm: 520, heightMm: 620, depthMm: 110 },
    ],
    switches: [
      { id: 'sw-1', label: 'Interrupteur Entrée', xMm: -1780, yMm: 1120 },
    ],
  };
}

export function evaluateRoomCollisions(
  furniture: FurnitureConfig,
  room: RoomContextConfig,
): RoomCollisionWarning[] {
  if (!room.enabled) return [];

  const warnings: RoomCollisionWarning[] = [];
  const shape = furniture.layoutShape ?? 'linear';
  const mainModules =
    shape === 'linear'
      ? furniture.modules
      : furniture.modules.filter((m) => (m.wing ?? 'main') === 'main');
  const rightModules =
    shape === 'linear' ? [] : furniture.modules.filter((m) => m.wing === 'right');
  const leftModules =
    shape === 'u_shape' ? furniture.modules.filter((m) => m.wing === 'left') : [];

  const totalW = mainModules.reduce((acc, m) => acc + getEffectiveModuleDims(m, furniture).widthMm, 0);
  const baseH = furniture.baseStyle === 'suspendu' ? 220 : furniture.baseHeightMm;
  const furnLeft = room.furnitureOffsetXMm - totalW / 2;
  const furnRight = room.furnitureOffsetXMm + totalW / 2;
  const wallHalf = room.wallWidthMm / 2;

  if (furnLeft < -wallHalf || furnRight > wallHalf) {
    warnings.push({
      id: 'wall-overflow',
      severity: 'error',
      message: `Le linéaire principal dépasse la largeur du mur (${room.wallWidthMm} mm) avec le décalage actuel (${room.furnitureOffsetXMm} mm).`,
    });
  }

  let cursorX = furnLeft;
  for (const mod of mainModules) {
    const dims = getEffectiveModuleDims(mod, furniture);
    const modLeft = cursorX;
    const modRight = cursorX + dims.widthMm;
    const modTop = baseH + dims.heightMm;
    cursorX = modRight;

    // 1. Check wall outlet intersections
    for (const outlet of room.outlets) {
      const hitsX = outlet.xMm >= modLeft - 30 && outlet.xMm <= modRight + 30;
      const hitsY = outlet.yMm >= baseH && outlet.yMm <= modTop;
      if (hitsX && hitsY && !mod.constraints.cableAccess) {
        warnings.push({
          id: `outlet-${mod.id}-${outlet.id}`,
          severity: 'warning',
          moduleId: mod.id,
          message: `${mod.name} recouvre « ${outlet.label} » (${outlet.xMm} mm, H ${outlet.yMm} mm) sans passe-câble Ø60 mm activé.`,
        });
      }
    }

    // 2. Check wall switch intersections
    for (const sw of room.switches ?? []) {
      const hitsX = sw.xMm >= modLeft - 40 && sw.xMm <= modRight + 40;
      const hitsY = sw.yMm >= baseH - 20 && sw.yMm <= modTop + 40;
      if (hitsX && hitsY) {
        warnings.push({
          id: `switch-${mod.id}-${sw.id}`,
          severity: 'error',
          moduleId: mod.id,
          message: `${mod.name} bloque l’interrupteur « ${sw.label} » (${sw.xMm} mm, H ${sw.yMm} mm).`,
        });
      }
    }

    // 3. Check radiator overlaps (heat & clearance)
    for (const rad of room.radiators ?? []) {
      const radLeft = rad.xMm - rad.widthMm / 2;
      const radRight = rad.xMm + rad.widthMm / 2;
      const overlapsX = modRight > radLeft - 40 && modLeft < radRight + 40;
      const overlapsY = modTop > 80 && baseH < rad.heightMm + 120;
      if (overlapsX && overlapsY) {
        warnings.push({
          id: `rad-${mod.id}-${rad.id}`,
          severity: 'error',
          moduleId: mod.id,
          message: `${mod.name} empiète sur « ${rad.label} » (prévoir ≥ 50 mm de dégagement thermique).`,
        });
      }
    }

    // 4. Check window sill collision (static top OR upward lid swing)
    if (room.windowEnabled) {
      const winLeft = room.windowXMm - room.windowWidthMm / 2;
      const winRight = room.windowXMm + room.windowWidthMm / 2;
      const overlapsWindowX = modRight > winLeft && modLeft < winRight;
      if (overlapsWindowX) {
        const liftMargin = mod.exterior.frontType === 'coffre' ? Math.round(dims.depthMm * 0.72) : 0;
        if (modTop > room.windowSillHeightMm) {
          warnings.push({
            id: `win-static-${mod.id}`,
            severity: 'error',
            moduleId: mod.id,
            message: `${mod.name} (H ${modTop} mm) dépasse l'allège de fenêtre (${room.windowSillHeightMm} mm).`,
          });
        } else if (liftMargin > 0 && modTop + liftMargin > room.windowSillHeightMm) {
          warnings.push({
            id: `win-lid-${mod.id}`,
            severity: 'warning',
            moduleId: mod.id,
            message: `Le couvercle relevable de ${mod.name} monte jusqu'à ${modTop + liftMargin} mm et peut toucher la fenêtre (${room.windowSillHeightMm} mm).`,
          });
        }
      }
    }

    // 5. Check door leaf lateral clearance against wall borders
    if (mod.exterior.frontType === 'porte_gauche' && modLeft - dims.widthMm * 0.15 < -wallHalf) {
      warnings.push({
        id: `door-wall-left-${mod.id}`,
        severity: 'warning',
        moduleId: mod.id,
        message: `La porte gauche de ${mod.name} frôle l'angle gauche du mur à pleine ouverture.`,
      });
    }
    if (mod.exterior.frontType === 'porte_droite' && modRight + dims.widthMm * 0.15 > wallHalf) {
      warnings.push({
        id: `door-wall-right-${mod.id}`,
        severity: 'warning',
        moduleId: mod.id,
        message: `La porte droite de ${mod.name} frôle l'angle droit du mur à pleine ouverture.`,
      });
    }
  }

  // 6. Check L / U wing side-wall bounds & corner clearance
  const filler = furniture.cornerFillerMm ?? 50;
  const maxMainDepth = Math.max(300, ...mainModules.map((m) => getEffectiveModuleDims(m, furniture).depthMm));
  const rightLen = rightModules.reduce((acc, m) => acc + getEffectiveModuleDims(m, furniture).widthMm, 0);
  const leftLen = leftModules.reduce((acc, m) => acc + getEffectiveModuleDims(m, furniture).widthMm, 0);

  if (rightModules.length > 0 && furnRight + filler > wallHalf) {
    warnings.push({
      id: 'corner-right-overflow',
      severity: 'warning',
      message: `Le retour droit (${rightLen} mm + fileur ${filler} mm) dépasse le mur de fond (${room.wallWidthMm} mm).`,
    });
  }
  if (leftModules.length > 0 && furnLeft - filler < -wallHalf) {
    warnings.push({
      id: 'corner-left-overflow',
      severity: 'warning',
      message: `Le retour gauche (${leftLen} mm + fileur ${filler} mm) dépasse le mur de fond (${room.wallWidthMm} mm).`,
    });
  }
  if ((rightModules.length > 0 || leftModules.length > 0) && maxMainDepth > 680) {
    warnings.push({
      id: 'corner-depth-note',
      severity: 'warning',
      message: `Angle 90° profond (${maxMainDepth} mm) : vérifiez l’accès au caisson d’angle.`,
    });
  }

  // 7. Baseboard flush mounting notice
  if (room.baseboardHeightMm > 0 && room.baseboardDepthMm > 6 && furniture.baseStyle === 'patins') {
    warnings.push({
      id: 'baseboard-gap',
      severity: 'warning',
      message: `La plinthe murale (H ${room.baseboardHeightMm} × P ${room.baseboardDepthMm} mm) décale le meuble du mur : passez en « Plinthe en retrait » ou « Suspendu ».`,
    });
  }

  return warnings;
}
