// État propre à l'onglet, gardé le temps d'un seul rechargement automatique (nouvelle version publiée pendant
// que la page était ouverte) : sans lui, la pièce, les déplacements du calepinage et le projet ouvert seraient perdus.

const KEY = 'atelier_modul_3d_tab_state';

/** Émis juste avant le rechargement automatique (voir main.tsx). */
export const BEFORE_AUTO_RELOAD = 'atelier:avant-rechargement';

/** Garde le premier état qui tient dans le stockage (le suivant est plus léger). */
export function saveTabState(...candidates: Array<Record<string, unknown>>): void {
  for (const state of candidates) {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(state));
      return;
    } catch {
      // trop volumineux : essai suivant
    }
  }
}

/** Lit puis efface aussitôt l'état gardé ; objet vide s'il n'y en a pas. */
export function takeTabState(): Record<string, unknown> {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw === null) return {};
    sessionStorage.removeItem(KEY);
    const state = JSON.parse(raw) as unknown;
    return typeof state === 'object' && state !== null && !Array.isArray(state) ? (state as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
