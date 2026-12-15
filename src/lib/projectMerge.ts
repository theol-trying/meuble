// Fusion des projets du navigateur et du serveur : rien n'est jamais perdu.
// - un projet présent d'un seul côté est conservé ;
// - présent des deux côtés : la version la plus récente gagne ;
// - un projet supprimé localement (pierre tombale) n'est pas ressuscité par le serveur.
import type { SavedProject } from '../core/types.ts';

export interface MergeResult {
  merged: SavedProject[];
  /** Projets locaux absents du serveur ou plus récents : à envoyer. */
  toUpload: SavedProject[];
}

export function mergeProjects(
  local: readonly SavedProject[],
  server: readonly SavedProject[],
  deletedIds: ReadonlySet<string> = new Set(),
): MergeResult {
  const byId = new Map<string, SavedProject>();
  const serverById = new Map(server.map((p) => [p.id, p]));
  for (const p of server) {
    if (!deletedIds.has(p.id)) byId.set(p.id, p);
  }
  const toUpload: SavedProject[] = [];
  for (const p of local) {
    if (deletedIds.has(p.id)) continue;
    const remote = serverById.get(p.id);
    if (!remote || p.updatedAtIso > remote.updatedAtIso) {
      byId.set(p.id, p);
      toUpload.push(p);
    }
  }
  const merged = [...byId.values()].sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
  return { merged, toUpload };
}
