// Charnières invisibles Ø35 : nombre et hauteurs, partagés par la quincaillerie, les gabarits 1:1
// et les usinages CNC du calepinage. Module pur, sans import (pas de cycle avec le moteur).

/** Axe de la cuvette Ø35 depuis le chant : K = 5 mm + 17,5 mm de rayon. */
export const HINGE_CUP_AXIS_MM = 22.5;

export function hingesPerDoor(doorHeightMm: number): number {
  if (doorHeightMm <= 1000) return 2;
  if (doorHeightMm <= 1600) return 3;
  if (doorHeightMm <= 2200) return 4;
  return 5;
}

/** Positions le long du chant ferré : à 100 mm des bouts (au quart sur une petite pièce), les autres réparties. */
export function hingeOffsetsMm(edgeLengthMm: number, count = hingesPerDoor(edgeLengthMm)): number[] {
  const margin = Math.min(100, edgeLengthMm * 0.25);
  const n = Math.max(2, count);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.round(margin + (i * (edgeLengthMm - 2 * margin)) / (n - 1)));
  return out;
}
