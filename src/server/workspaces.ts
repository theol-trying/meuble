// Espaces de travail anonymes : chaque navigateur crée un identifiant + une clé secrète aléatoires.
// Le serveur ne garde que l'empreinte SHA-256 de la clé ; sans elle, impossible de lire, modifier ou
// supprimer les projets d'un autre. Aucun compte, aucun email, aucune donnée personnelle.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cleanText, normalizeConfig, normalizeRoomContext, normalizeSavedProject, withoutRoomPhoto } from '../core/sanitize.ts';
import type { SavedProject, SharedProjectSnapshot } from '../core/types.ts';
import type { KvStore } from './storage.ts';

export const MAX_PROJECTS_PER_WORKSPACE = 300;
export const MAX_PROJECT_BYTES = 200_000;

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface WorkspaceRecord {
  keyHash: string;
  createdAtIso: string;
  projects: Record<string, SavedProject>;
}

const WORKSPACE_ID_RE = /^[A-Za-z0-9-]{16,64}$/;
const WORKSPACE_KEY_RE = /^[A-Za-z0-9_-]{32,128}$/;
const SHARE_ID_RE = /^[A-Za-z0-9_-]{8,40}$/;

function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

function sameHash(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function assertCredentials(workspaceId: unknown, key: unknown): { workspaceId: string; key: string } {
  if (typeof workspaceId !== 'string' || !WORKSPACE_ID_RE.test(workspaceId)) {
    throw new ApiError(400, 'Identifiant d’espace invalide');
  }
  if (typeof key !== 'string' || !WORKSPACE_KEY_RE.test(key)) {
    throw new ApiError(401, 'Clé d’espace manquante ou invalide');
  }
  return { workspaceId, key };
}

async function loadWorkspace(store: KvStore, workspaceId: string, key: string): Promise<WorkspaceRecord | null> {
  const record = await store.get<WorkspaceRecord>(`ws:${workspaceId}`);
  if (!record) return null;
  if (!sameHash(record.keyHash, hashKey(key))) {
    throw new ApiError(403, 'Clé d’espace incorrecte');
  }
  return record;
}

export async function listWorkspaceProjects(store: KvStore, workspaceId: string, key: string): Promise<SavedProject[]> {
  const record = await loadWorkspace(store, workspaceId, key);
  if (!record) return [];
  return Object.values(record.projects).sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
}

export async function upsertWorkspaceProject(
  store: KvStore,
  workspaceId: string,
  key: string,
  rawProject: unknown,
): Promise<SavedProject> {
  const normalized = normalizeSavedProject(rawProject);
  if (!normalized || normalized.id.startsWith('preset-')) {
    throw new ApiError(400, 'Projet invalide');
  }
  // La photo du mur reste dans le navigateur : trop lourde et personnelle pour le serveur.
  const project: SavedProject = { ...normalized, roomContext: withoutRoomPhoto(normalized.roomContext) };
  if (JSON.stringify(project).length > MAX_PROJECT_BYTES) {
    throw new ApiError(413, 'Projet trop volumineux');
  }

  const record = (await loadWorkspace(store, workspaceId, key)) ?? {
    keyHash: hashKey(key),
    createdAtIso: new Date().toISOString(),
    projects: {},
  };
  const existing = record.projects[project.id];
  if (!existing && Object.keys(record.projects).length >= MAX_PROJECTS_PER_WORKSPACE) {
    throw new ApiError(409, `Limite de ${MAX_PROJECTS_PER_WORKSPACE} projets atteinte`);
  }
  // Le plus récent gagne : un onglet resté ouvert ne doit pas écraser une version plus neuve.
  if (existing && existing.updatedAtIso > project.updatedAtIso) {
    return existing;
  }
  record.projects[project.id] = project;
  await store.set(`ws:${workspaceId}`, record);
  return project;
}

export async function deleteWorkspaceProject(
  store: KvStore,
  workspaceId: string,
  key: string,
  projectId: string,
): Promise<boolean> {
  const record = await loadWorkspace(store, workspaceId, key);
  if (!record || !record.projects[projectId]) return false;
  delete record.projects[projectId];
  await store.set(`ws:${workspaceId}`, record);
  return true;
}

export async function createShare(store: KvStore, body: unknown): Promise<SharedProjectSnapshot> {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const config = normalizeConfig(b.config);
  if (!config) throw new ApiError(400, 'Configuration à partager invalide');
  const snapshot: SharedProjectSnapshot = {
    shareId: randomBytes(9).toString('base64url'),
    title: cleanText(b.title, config.projectName, 100),
    authorName: cleanText(b.authorName, 'Atelier Modul’3D', 60),
    createdAtIso: new Date().toISOString(),
    readOnly: true,
    config,
    roomContext: b.roomContext === undefined ? undefined : withoutRoomPhoto(normalizeRoomContext(b.roomContext)),
  };
  if (JSON.stringify(snapshot).length > MAX_PROJECT_BYTES) throw new ApiError(413, 'Projet trop volumineux');
  await store.set(`share:${snapshot.shareId}`, snapshot);
  return snapshot;
}

export async function getShare(store: KvStore, shareId: string): Promise<SharedProjectSnapshot | null> {
  if (!SHARE_ID_RE.test(shareId)) return null;
  return store.get<SharedProjectSnapshot>(`share:${shareId}`);
}
