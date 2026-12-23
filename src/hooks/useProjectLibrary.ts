// Bibliothèque de projets : le navigateur est la source de vérité (localStorage), le serveur n'est
// qu'une copie de sauvegarde synchronisée, utilisée seulement s'il annonce un stockage durable.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { STARTER_PROJECT_PRESETS } from '../core/presets';
import { normalizeProfile, normalizeSavedProject } from '../core/sanitize';
import type { AtelierUserProfile, SavedProject } from '../core/types';
import { apiUrl, fetchWithWakeRetry, isWakingResponse, ServerUnreachableError } from '../lib/apiBase';
import { randomHexId, randomToken, readJson, readString, STORAGE_KEYS, writeJson, writeString } from '../lib/browserStorage';
import { mergeProjects } from '../lib/projectMerge';

export const DEFAULT_PROFILES: AtelierUserProfile[] = [
  { id: 'local-atelier', displayName: 'Atelier Perso', roleLabel: 'Particulier' },
  { id: 'pro-menuiserie', displayName: 'Agence Menuiserie Pro', roleLabel: 'Pro / Artisan' },
];

export interface ServerHealth {
  /** checking : premier contact en cours (le serveur peut être en train de se réveiller). */
  status: 'checking' | 'online' | 'offline';
  reachable: boolean;
  storage: string | null;
  durable: boolean;
}

export type SyncState =
  | { kind: 'local' }
  | { kind: 'connecting' }
  | { kind: 'syncing' }
  | { kind: 'synced'; atIso: string }
  | { kind: 'error'; message: string };

interface WorkspaceCredentials {
  id: string;
  key: string;
}

/** Suite donnée à un code recopié d'un autre appareil. */
export type AdoptCodeResult = 'ok' | 'invalid' | 'refused' | 'empty' | 'unreachable';

/** Refus explicite du serveur (code HTTP connu), à distinguer d'un serveur injoignable. */
class ApiStatusError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Temps laissé au serveur endormi pour se réveiller avant d'annoncer un échec. */
const WAKE_BUDGET_MS = 90_000;
const UNREACHABLE_MESSAGE = 'serveur injoignable pour le moment, réessayez dans un instant';

const WORKSPACE_CODE_RE = /^([A-Za-z0-9-]{16,64})\.([A-Za-z0-9_-]{32,128})$/;

function loadProjects(): SavedProject[] {
  const raw = readJson(STORAGE_KEYS.projects);
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SavedProject[] = [];
  for (const item of raw) {
    const p = normalizeSavedProject(item);
    // Les modèles de départ vivent dans le code : les anciennes copies locales sont ignorées.
    if (!p || p.id.startsWith('preset-') || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
}

function loadProfiles(): AtelierUserProfile[] {
  const raw = readJson(STORAGE_KEYS.profiles);
  const list = Array.isArray(raw) ? raw.map(normalizeProfile).filter((p): p is AtelierUserProfile => p !== null) : [];
  return list.length > 0 ? list : DEFAULT_PROFILES;
}

function loadDeletedIds(): Set<string> {
  const raw = readJson(STORAGE_KEYS.deletedProjects);
  return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(0, 500) : []);
}

function loadWorkspace(): WorkspaceCredentials | null {
  const raw = readJson(STORAGE_KEYS.workspace);
  if (typeof raw === 'object' && raw !== null) {
    const { id, key } = raw as Record<string, unknown>;
    if (typeof id === 'string' && typeof key === 'string' && WORKSPACE_CODE_RE.test(`${id}.${key}`)) return { id, key };
  }
  return null;
}

/** Appel de l'API d'un espace ; patiente pendant le réveil du serveur (`onWaking` prévenu). */
async function api<T>(path: string, creds: WorkspaceCredentials, init: RequestInit = {}, onWaking?: () => void): Promise<T> {
  let res: Response;
  try {
    res = await fetchWithWakeRetry(
      apiUrl(path),
      { ...init, headers: { 'Content-Type': 'application/json', 'X-Workspace-Key': creds.key, ...(init.headers ?? {}) } },
      { budgetMs: WAKE_BUDGET_MS, onRetry: onWaking },
    );
  } catch (err) {
    throw err instanceof ServerUnreachableError ? new Error(UNREACHABLE_MESSAGE) : err;
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  // Réponse non JSON (page d'attente de l'hébergeur) : jamais prise pour un succès.
  if (!res.ok || body === null) {
    throw new ApiStatusError(
      res.status,
      body?.error || (isWakingResponse(res) ? UNREACHABLE_MESSAGE : `Erreur serveur (${res.status})`),
    );
  }
  return body;
}

const OFFLINE: ServerHealth = { status: 'offline', reachable: false, storage: null, durable: false };

/** État du serveur, vérifié en arrière-plan : n'empêche jamais l'application de s'afficher. */
export function useServerHealth(): ServerHealth {
  const [health, setHealth] = useState<ServerHealth>({ ...OFFLINE, status: 'checking' });
  const [round, setRound] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchWithWakeRetry(apiUrl('/api/health'), {}, { budgetMs: WAKE_BUDGET_MS, signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((h: { storage?: string; durable?: boolean } | null) => {
        if (controller.signal.aborted) return;
        setHealth(h ? { status: 'online', reachable: true, storage: h.storage ?? null, durable: h.durable === true } : OFFLINE);
      })
      .catch(() => {
        if (!controller.signal.aborted) setHealth(OFFLINE);
      });
    return () => controller.abort();
  }, [round]);

  // Serveur resté injoignable : nouvelle tentative au retour du réseau ou quand l'onglet redevient visible.
  useEffect(() => {
    if (health.status !== 'offline') return;
    const retry = () => {
      if (document.visibilityState !== 'visible') return;
      setHealth((h) => ({ ...h, status: 'checking' }));
      setRound((n) => n + 1);
    };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, [health.status]);

  return health;
}

export function useProjectLibrary(health: ServerHealth) {
  const [projects, setProjects] = useState<SavedProject[]>(loadProjects);
  const [profiles, setProfiles] = useState<AtelierUserProfile[]>(loadProfiles);
  const [activeProfileId, setActiveProfileId] = useState<string>(
    () => readString(STORAGE_KEYS.activeProfile) || 'local-atelier',
  );
  const [syncState, setSyncState] = useState<SyncState>({ kind: 'local' });
  const [storageFull, setStorageFull] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceCredentials | null>(loadWorkspace);
  // Toujours l'espace courant, même entre deux rendus : un seul espace est créé, quoi qu'il arrive.
  const workspaceRef = useRef(workspace);
  /** Suppressions de la session : une synchronisation déjà en cours ne doit pas les faire revenir. */
  const removedIds = useRef<Set<string>>(new Set());
  /** Liste reçue d'un autre onglet, qui l'a déjà écrite. */
  const fromOtherTab = useRef<SavedProject[] | null>(null);
  const syncEnabled = health.reachable && health.durable;

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? DEFAULT_PROFILES[0],
    [profiles, activeProfileId],
  );

  useEffect(() => {
    if (projects === fromOtherTab.current) return;
    setStorageFull(!writeJson(STORAGE_KEYS.projects, projects));
  }, [projects]);

  // Deux onglets ouverts : sans cette relecture, le dernier qui enregistre effacerait les projets de l'autre.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEYS.workspace) {
        // Code d'un autre appareil adopté dans l'autre onglet : même espace ici.
        const creds = loadWorkspace();
        if (creds) {
          workspaceRef.current = creds;
          setWorkspace(creds);
        }
        return;
      }
      if (e.key !== STORAGE_KEYS.projects) return;
      fromOtherTab.current = loadProjects();
      // Supprimé ici puis réenregistré dans l'autre onglet : il compte de nouveau.
      for (const p of fromOtherTab.current) removedIds.current.delete(p.id);
      setProjects(fromOtherTab.current);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    writeJson(STORAGE_KEYS.profiles, profiles);
    writeString(STORAGE_KEYS.activeProfile, activeProfileId);
  }, [profiles, activeProfileId]);

  /** Suppressions en attente du serveur : relues à chaque fois, les onglets partagent la même liste. */
  const editDeleted = (edit: (ids: Set<string>) => void) => {
    const ids = loadDeletedIds();
    edit(ids);
    writeJson(STORAGE_KEYS.deletedProjects, [...ids]);
  };

  const ensureWorkspace = useCallback((): WorkspaceCredentials => {
    if (workspaceRef.current) return workspaceRef.current;
    // Un autre onglet a pu créer l'espace entre-temps.
    const creds = loadWorkspace() ?? { id: randomHexId(16), key: randomToken(32) };
    writeJson(STORAGE_KEYS.workspace, creds);
    workspaceRef.current = creds;
    setWorkspace(creds);
    return creds;
  }, []);

  const showWaking = useCallback(() => setSyncState({ kind: 'connecting' }), []);

  const pushProject = useCallback(
    async (project: SavedProject) => {
      const creds = ensureWorkspace();
      await api(
        `/api/workspaces/${creds.id}/projects/${encodeURIComponent(project.id)}`,
        creds,
        { method: 'PUT', body: JSON.stringify({ project }) },
        showWaking,
      );
    },
    [ensureWorkspace, showWaking],
  );

  const projectsRef = useRef(projects);
  projectsRef.current = projects;

  const syncNow = useCallback(async () => {
    if (!syncEnabled) {
      setSyncState({ kind: 'local' });
      return;
    }
    const creds = ensureWorkspace();
    setSyncState({ kind: 'syncing' });
    try {
      for (const id of loadDeletedIds()) {
        await api(`/api/workspaces/${creds.id}/projects/${encodeURIComponent(id)}`, creds, { method: 'DELETE' }, showWaking);
        editDeleted((ids) => ids.delete(id));
      }
      const { projects: remoteRaw } = await api<{ projects: unknown[] }>(
        `/api/workspaces/${creds.id}/projects`,
        creds,
        {},
        showWaking,
      );
      const remote = (Array.isArray(remoteRaw) ? remoteRaw : [])
        .map(normalizeSavedProject)
        .filter((p): p is SavedProject => p !== null);
      // La fusion s'affiche avant les envois et part de la liste du moment : ce qui est enregistré ou
      // supprimé pendant la synchronisation n'est jamais écrasé par une copie périmée.
      const hidden = new Set([...loadDeletedIds(), ...removedIds.current]);
      const { toUpload } = mergeProjects(projectsRef.current, remote, hidden);
      setProjects((prev) => mergeProjects(prev, remote, hidden).merged);
      for (const { id } of toUpload) {
        const current = projectsRef.current.find((p) => p.id === id);
        if (current && !removedIds.current.has(id)) await pushProject(current);
      }
      setSyncState({ kind: 'synced', atIso: new Date().toISOString() });
    } catch (err) {
      setSyncState({ kind: 'error', message: err instanceof Error ? err.message : 'Synchronisation impossible' });
    }
  }, [syncEnabled, ensureWorkspace, pushProject, showWaking]);

  // Synchronisation au chargement (et quand le serveur se révèle durable), puis à chaque changement d'espace.
  useEffect(() => {
    if (!syncEnabled) return;
    if (!workspace) {
      ensureWorkspace(); // le nouvel espace relance cet effet : une seule synchronisation
      return;
    }
    void syncNow();
  }, [syncEnabled, workspace?.id, workspace?.key]);

  const saveProject = useCallback(
    (project: SavedProject) => {
      editDeleted((ids) => ids.delete(project.id));
      removedIds.current.delete(project.id);
      setProjects((prev) => [project, ...prev.filter((p) => p.id !== project.id)]);
      if (!syncEnabled) return;
      setSyncState({ kind: 'syncing' });
      pushProject(project)
        .then(() => setSyncState({ kind: 'synced', atIso: new Date().toISOString() }))
        .catch((err: unknown) =>
          setSyncState({ kind: 'error', message: err instanceof Error ? err.message : 'Envoi impossible' }),
        );
    },
    [syncEnabled, pushProject],
  );

  const deleteProject = useCallback(
    (id: string) => {
      removedIds.current.add(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
      // Espace déjà synchronisé mais serveur pas encore joint (réveil) : suppression rejouée à la synchronisation.
      if (!syncEnabled && !workspace) return;
      editDeleted((ids) => ids.add(id));
      if (!syncEnabled) return;
      const creds = ensureWorkspace();
      api(`/api/workspaces/${creds.id}/projects/${encodeURIComponent(id)}`, creds, { method: 'DELETE' }, showWaking)
        .then(() => {
          editDeleted((ids) => ids.delete(id));
          setSyncState({ kind: 'synced', atIso: new Date().toISOString() });
        })
        .catch(() => setSyncState({ kind: 'error', message: 'Suppression en attente (serveur injoignable)' }));
    },
    [syncEnabled, workspace, ensureWorkspace, showWaking],
  );

  /** Ajoute les projets d'un fichier exporté ; renvoie le nombre de projets importés. */
  const importProjects = useCallback(
    (fileText: string): { imported: number; rejected: number } => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(fileText);
      } catch {
        return { imported: 0, rejected: 1 };
      }
      const list = Array.isArray(parsed)
        ? parsed
        : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { projects?: unknown }).projects)
          ? (parsed as { projects: unknown[] }).projects
          : [parsed];
      const valid = list.map(normalizeSavedProject).filter((p): p is SavedProject => p !== null && !p.id.startsWith('preset-'));
      for (const p of valid) removedIds.current.delete(p.id);
      editDeleted((ids) => valid.forEach((p) => ids.delete(p.id)));
      setProjects((prev) => mergeProjects(valid, prev, new Set()).merged);
      if (syncEnabled && valid.length > 0) {
        setSyncState({ kind: 'syncing' });
        // Un envoi à la fois : le serveur limite le nombre d'écritures par minute.
        const pushAll = async () => {
          for (const p of valid) await pushProject(p);
        };
        pushAll()
          .then(() => setSyncState({ kind: 'synced', atIso: new Date().toISOString() }))
          .catch((err: unknown) =>
            setSyncState({ kind: 'error', message: err instanceof Error ? err.message : 'Envoi impossible' }),
          );
      }
      return { imported: valid.length, rejected: list.length - valid.length };
    },
    [syncEnabled, pushProject],
  );

  const exportProjectsJson = useCallback(
    () =>
      JSON.stringify(
        { format: 'atelier-modul3d-projets', version: 1, exportedAtIso: new Date().toISOString(), projects: projectsRef.current },
        null,
        2,
      ),
    [],
  );

  const createProfile = useCallback((displayName: string) => {
    const profile: AtelierUserProfile = {
      id: `user-${randomHexId(6)}`,
      displayName: displayName.trim().slice(0, 60) || 'Atelier',
      roleLabel: 'Atelier',
    };
    setProfiles((prev) => [...prev, profile]);
    setActiveProfileId(profile.id);
  }, []);

  /** Code à recopier sur un autre appareil pour y retrouver les mêmes projets. */
  const workspaceCode = syncEnabled && workspace ? `${workspace.id}.${workspace.key}` : null;

  /** Remplace l'espace par celui d'un autre appareil, une fois le code vérifié par le serveur. */
  const adoptWorkspaceCode = useCallback(async (code: string): Promise<AdoptCodeResult> => {
    const m = WORKSPACE_CODE_RE.exec(code.trim());
    if (!m) return 'invalid';
    const creds = { id: m[1], key: m[2] };
    try {
      const { projects: remote } = await api<{ projects: unknown[] }>(`/api/workspaces/${creds.id}/projects`, creds);
      // Le serveur répond une liste vide pour un identifiant inconnu : code mal recopié ou espace vide.
      if (!Array.isArray(remote) || remote.length === 0) return 'empty';
    } catch (err) {
      return err instanceof ApiStatusError && [400, 401, 403, 404].includes(err.status) ? 'refused' : 'unreachable';
    }
    writeJson(STORAGE_KEYS.workspace, creds);
    workspaceRef.current = creds;
    setWorkspace(creds); // l'effet de synchronisation fusionne alors les deux bibliothèques
    return 'ok';
  }, []);

  // Premier contact avec un serveur peut-être endormi : « connexion au serveur… » plutôt que « navigateur uniquement ».
  const visibleSyncState: SyncState = health.status === 'checking' && syncState.kind === 'local' ? { kind: 'connecting' } : syncState;

  return {
    projects,
    presets: STARTER_PROJECT_PRESETS,
    profiles,
    activeProfile,
    switchProfile: setActiveProfileId,
    createProfile,
    saveProject,
    deleteProject,
    importProjects,
    exportProjectsJson,
    syncState: visibleSyncState,
    syncEnabled,
    storageFull,
    syncNow,
    workspaceCode,
    adoptWorkspaceCode,
  };
}

export type ProjectLibrary = ReturnType<typeof useProjectLibrary>;
