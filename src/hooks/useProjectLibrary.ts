// Bibliothèque de projets : le navigateur est la source de vérité (localStorage), le serveur n'est
// qu'une copie de sauvegarde synchronisée, utilisée seulement s'il annonce un stockage durable.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { STARTER_PROJECT_PRESETS } from '../core/presets';
import { normalizeProfile, normalizeSavedProject } from '../core/sanitize';
import type { AtelierUserProfile, SavedProject } from '../core/types';
import { randomHexId, randomToken, readJson, readString, STORAGE_KEYS, writeJson, writeString } from '../lib/browserStorage';
import { mergeProjects } from '../lib/projectMerge';

export const DEFAULT_PROFILES: AtelierUserProfile[] = [
  { id: 'local-atelier', displayName: 'Atelier Perso', roleLabel: 'Particulier' },
  { id: 'pro-menuiserie', displayName: 'Agence Menuiserie Pro', roleLabel: 'Pro / Artisan' },
];

export interface ServerHealth {
  reachable: boolean;
  storage: string | null;
  durable: boolean;
}

export type SyncState =
  | { kind: 'local' }
  | { kind: 'syncing' }
  | { kind: 'synced'; atIso: string }
  | { kind: 'error'; message: string };

interface WorkspaceCredentials {
  id: string;
  key: string;
}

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

async function api<T>(url: string, creds: WorkspaceCredentials, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-Workspace-Key': creds.key, ...(init.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || `Erreur serveur (${res.status})`);
  return body;
}

export function useServerHealth(): ServerHealth {
  const [health, setHealth] = useState<ServerHealth>({ reachable: false, storage: null, durable: false });
  useEffect(() => {
    let cancelled = false;
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((h: { storage?: string; durable?: boolean } | null) => {
        if (!cancelled && h) setHealth({ reachable: true, storage: h.storage ?? null, durable: h.durable === true });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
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
  const deletedIds = useRef<Set<string>>(loadDeletedIds());
  const syncEnabled = health.reachable && health.durable;

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? DEFAULT_PROFILES[0],
    [profiles, activeProfileId],
  );

  useEffect(() => {
    setStorageFull(!writeJson(STORAGE_KEYS.projects, projects));
  }, [projects]);

  useEffect(() => {
    writeJson(STORAGE_KEYS.profiles, profiles);
    writeString(STORAGE_KEYS.activeProfile, activeProfileId);
  }, [profiles, activeProfileId]);

  const persistDeleted = () => writeJson(STORAGE_KEYS.deletedProjects, [...deletedIds.current]);

  const ensureWorkspace = useCallback((): WorkspaceCredentials => {
    if (workspace) return workspace;
    const creds = { id: randomHexId(16), key: randomToken(32) };
    writeJson(STORAGE_KEYS.workspace, creds);
    setWorkspace(creds);
    return creds;
  }, [workspace]);

  const pushProject = useCallback(
    async (project: SavedProject) => {
      const creds = ensureWorkspace();
      await api(`/api/workspaces/${creds.id}/projects/${encodeURIComponent(project.id)}`, creds, {
        method: 'PUT',
        body: JSON.stringify({ project }),
      });
    },
    [ensureWorkspace],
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
      for (const id of [...deletedIds.current]) {
        await api(`/api/workspaces/${creds.id}/projects/${encodeURIComponent(id)}`, creds, { method: 'DELETE' });
        deletedIds.current.delete(id);
      }
      persistDeleted();
      const { projects: remoteRaw } = await api<{ projects: unknown[] }>(`/api/workspaces/${creds.id}/projects`, creds);
      const remote = (Array.isArray(remoteRaw) ? remoteRaw : [])
        .map(normalizeSavedProject)
        .filter((p): p is SavedProject => p !== null);
      const { merged, toUpload } = mergeProjects(projectsRef.current, remote, deletedIds.current);
      for (const p of toUpload) await pushProject(p);
      setProjects(merged);
      setSyncState({ kind: 'synced', atIso: new Date().toISOString() });
    } catch (err) {
      setSyncState({ kind: 'error', message: err instanceof Error ? err.message : 'Synchronisation impossible' });
    }
  }, [syncEnabled, ensureWorkspace, pushProject]);

  // Synchronisation au chargement (et quand le serveur se révèle durable), puis à chaque changement d'espace.
  useEffect(() => {
    if (syncEnabled) void syncNow();
  }, [syncEnabled, workspace?.id]);

  const saveProject = useCallback(
    (project: SavedProject) => {
      deletedIds.current.delete(project.id);
      persistDeleted();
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
      setProjects((prev) => prev.filter((p) => p.id !== id));
      if (!syncEnabled) return;
      deletedIds.current.add(id);
      persistDeleted();
      const creds = ensureWorkspace();
      api(`/api/workspaces/${creds.id}/projects/${encodeURIComponent(id)}`, creds, { method: 'DELETE' })
        .then(() => {
          deletedIds.current.delete(id);
          persistDeleted();
        })
        .catch(() => setSyncState({ kind: 'error', message: 'Suppression en attente (serveur injoignable)' }));
    },
    [syncEnabled, ensureWorkspace],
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
      const next = mergeProjects(valid, projectsRef.current, new Set()).merged;
      setProjects(next);
      if (syncEnabled) for (const p of valid) void pushProject(p).catch(() => undefined);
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

  const adoptWorkspaceCode = useCallback((code: string): boolean => {
    const m = WORKSPACE_CODE_RE.exec(code.trim());
    if (!m) return false;
    const creds = { id: m[1], key: m[2] };
    writeJson(STORAGE_KEYS.workspace, creds);
    setWorkspace(creds); // l'effet de synchronisation fusionne alors les deux bibliothèques
    return true;
  }, []);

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
    syncState,
    syncEnabled,
    storageFull,
    syncNow,
    workspaceCode,
    adoptWorkspaceCode,
  };
}

export type ProjectLibrary = ReturnType<typeof useProjectLibrary>;
