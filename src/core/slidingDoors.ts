// Portes coulissantes : deux vantaux sur un double rail encastré entre les joues (rail haut vissé sous
// le plateau, rail bas sur le fond). Règles pures, sans import du moteur (pas de dépendance circulaire).
import type { CutPiece, FurnitureConfig, HardwareBom } from './types.ts';

/** Recouvrement des deux vantaux au centre (30 à 40 mm selon les fabricants). */
export const SLIDING_OVERLAP_MM = 35;
/** Hauteur prise par les rails haut et bas : vantail = hauteur intérieure moins ce jeu. */
export const SLIDING_RAIL_CLEARANCE_MM = 40;
/** Vantail le plus large accepté par les kits courants. */
export const SLIDING_MAX_LEAF_WIDTH_MM = 1200;
/** En dessous, deux vantaux de moins de 300 mm : peu pratique. */
export const SLIDING_MIN_MODULE_WIDTH_MM = 600;
/** Profondeur utile minimale derrière les rails. */
export const SLIDING_MIN_INTERIOR_DEPTH_MM = 150;
/** Profondeur utile conseillée pour une penderie (cintres de face). */
export const SLIDING_WARDROBE_DEPTH_MM = 500;
/** Prix indicatif d'un kit (rails haut et bas, quatre roulettes, guides) quand le tarif n'en donne pas. */
export const DEFAULT_SLIDING_DOOR_KIT_EUR = 39;
/** Code de débit des vantaux coulissants (suffixe après le repère du module, ex. M2-VC). */
export const SLIDING_LEAF_CODE = 'VC';

/** Profondeur occupée par le double rail : deux voies de l'épaisseur d'un vantail, plus les jeux. */
export function slidingTrackDepthMm(frontThicknessMm: number): number {
  return 2 * frontThicknessMm + 20;
}

/** Dimensions d'un vantail : (largeur intérieure + recouvrement) / 2, hauteur intérieure moins les rails. */
export function slidingLeafSizeMm(innerWidthMm: number, innerHeightMm: number): { widthMm: number; heightMm: number } {
  return {
    widthMm: Math.max(120, Math.round((innerWidthMm + SLIDING_OVERLAP_MM) / 2)),
    heightMm: Math.max(120, Math.round(innerHeightMm - SLIDING_RAIL_CLEARANCE_MM)),
  };
}

export interface SlidingDoorCheckInput {
  moduleName: string;
  moduleWidthMm: number;
  innerWidthMm: number;
  /** Profondeur des joues (pleine profondeur : les rails sont encastrés). */
  carcassDepthMm: number;
  backPanelMm: number;
  frontThicknessMm: number;
  wardrobeRod: boolean;
  sloped: boolean;
}

/** Contrôles propres aux portes coulissantes (profondeur des rails, largeur des vantaux). */
export function slidingDoorChecks(input: SlidingDoorCheckInput): Array<{ severity: 'warning' | 'error'; message: string }> {
  const out: Array<{ severity: 'warning' | 'error'; message: string }> = [];
  const track = slidingTrackDepthMm(input.frontThicknessMm);
  const interior = input.carcassDepthMm - track - input.backPanelMm;
  const leaf = slidingLeafSizeMm(input.innerWidthMm, 1000).widthMm;
  if (interior < SLIDING_MIN_INTERIOR_DEPTH_MM) {
    out.push({
      severity: 'error',
      message: `${input.moduleName} : profondeur insuffisante pour le double rail (${track} mm de rails, ${interior} mm utiles derrière ; ${SLIDING_MIN_INTERIOR_DEPTH_MM} mm minimum).`,
    });
  } else if (input.wardrobeRod && interior < SLIDING_WARDROBE_DEPTH_MM) {
    out.push({
      severity: 'warning',
      message: `${input.moduleName} : ${interior} mm utiles derrière les rails, une penderie en demande ${SLIDING_WARDROBE_DEPTH_MM}.`,
    });
  }
  if (leaf > SLIDING_MAX_LEAF_WIDTH_MM) {
    out.push({
      severity: 'error',
      message: `${input.moduleName} : vantaux coulissants de ${leaf} mm, ${SLIDING_MAX_LEAF_WIDTH_MM} mm au maximum : partagez le module en deux.`,
    });
  }
  if (input.moduleWidthMm < SLIDING_MIN_MODULE_WIDTH_MM) {
    out.push({
      severity: 'warning',
      message: `${input.moduleName} : portes coulissantes déconseillées sous ${SLIDING_MIN_MODULE_WIDTH_MM} mm de large (vantaux de ${leaf} mm, passage étroit).`,
    });
  }
  if (input.sloped) {
    out.push({
      severity: 'warning',
      message: `${input.moduleName} : sous rampant, les vantaux coulissants sont droits et calés sur la hauteur la plus basse.`,
    });
  }
  return out;
}

export interface SlidingNoticeStep {
  title: string;
  piecesUsed: string;
  hardwareUsed: string;
  body: string;
  tip: string;
}

/** Étape de notice dédiée aux portes coulissantes, ou null si le meuble n'en a pas. */
export function slidingDoorNoticeStep(
  config: FurnitureConfig,
  cutList: CutPiece[],
  bom: Pick<HardwareBom, 'slidingDoorKitsCount' | 'flushPullsCount'>,
): SlidingNoticeStep | null {
  const leaves = cutList.filter((p) => p.code.endsWith(`-${SLIDING_LEAF_CODE}`));
  const kits = bom.slidingDoorKitsCount ?? 0;
  if (leaves.length === 0 || kits === 0) return null;
  const track = slidingTrackDepthMm(config.frontThicknessMm);
  const sizes = [...new Set(leaves.map((p) => `${p.lengthMm} × ${p.widthMm} mm`))].join(', ');
  return {
    title: 'Rails & vantaux coulissants',
    piecesUsed: `Vantaux ${leaves.map((p) => p.code).join(', ')} (${sizes})`,
    hardwareUsed: `${kits} kit${kits > 1 ? 's' : ''} double rail · ${bom.flushPullsCount ?? 0} poignées cuvettes`,
    body: `Recoupez les rails alu à la largeur intérieure de chaque caisson. Vissez le rail haut sous le plateau et le rail bas sur le fond, au ras de l'avant (${track} mm de profondeur pour les deux voies) : les tablettes s'arrêtent derrière. Creusez les cuvettes encastrées près du chant extérieur de chaque vantail, montez les roulettes, engagez chaque vantail en haut puis posez-le dans le rail bas : vantail arrière à gauche, vantail avant à droite, ${SLIDING_OVERLAP_MM} mm de recouvrement au centre.`,
    tip: 'Réglez la hauteur des roulettes pour que les vantaux restent parallèles aux joues, sans jour en position fermée.',
  };
}
