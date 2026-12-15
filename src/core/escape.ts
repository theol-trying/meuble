// Échappement des textes saisis par l'utilisateur (nom du projet, des modules…) dans les fichiers
// exportés : un nom comme « <img onerror=…> » ou « =HYPERLINK(…) » ne doit jamais s'exécuter à
// l'ouverture du fichier HTML ou du tableur.

const HTML_ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => HTML_ENTITIES[c] ?? c);
}

/**
 * Cellule CSV sûre : neutralise les formules (=, +, -, @ en tête) et met entre guillemets, en les
 * doublant, toute valeur contenant le séparateur, un guillemet ou un retour à la ligne.
 */
export function csvCell(value: unknown, delimiter = ';'): string {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (s.includes(delimiter) || /["\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Champ sur une seule ligne (fichiers tabulés ou à séparateur « | ») : séparateur et retours retirés. */
export function plainField(value: unknown, separator = '\t'): string {
  return String(value ?? '')
    .replace(/[\t\r\n]+/g, ' ')
    .split(separator)
    .join(' ')
    .replace(/^[=+\-@]/, "'$&")
    .trim();
}
