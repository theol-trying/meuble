// Accès sûr au localStorage : jamais d'exception (navigation privée, quota plein, données abîmées).

export const STORAGE_KEYS = {
  config: 'atelier_modul_3d_config_v1',
  profiles: 'atelier_modul_3d_profiles_v1',
  activeProfile: 'atelier_modul_3d_active_profile_v1',
  projects: 'atelier_modul_3d_projects_v1',
  deletedProjects: 'atelier_modul_3d_deleted_projects_v1',
  workspace: 'atelier_modul_3d_workspace_v1',
  priceOverrides: 'atelier_modul_3d_price_overrides_v1',
  offcutStock: 'atelier_modul_3d_offcut_stock_v1',
  darkMode: 'atelier_modul_3d_dark_v1',
} as const;

export function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

/** Renvoie false si l'écriture a échoué (quota dépassé, stockage bloqué). */
export function writeJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function readString(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeString(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // stockage indisponible : la valeur reste en mémoire pour la session
  }
}

export function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

/** Jeton aléatoire en base64url (sans dépendre de crypto.randomUUID, absent d'anciens Safari). */
export function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let bin = '';
  for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Identifiant hexadécimal aléatoire de `bytes` octets. */
export function randomHexId(bytes = 16): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Déclenche le téléchargement d'un fichier généré dans le navigateur. */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
