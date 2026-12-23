// Espaces de travail anonymes : chaque navigateur crée un identifiant + une clé secrète aléatoires.
// Le serveur ne garde que l'empreinte SHA-256 de la clé ; sans elle, impossible de lire, modifier ou
// supprimer les projets d'un autre. Aucun compte, aucun email, aucune donnée personnelle.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cleanText, normalizeConfig, normalizeRoomContext, normalizeSavedProject, withoutRoomPhoto } from '../core/sanitize.ts';
import type { SavedProject, SharedProjectSnapshot } from '../core/types.ts';
import type { KvStore } from './storage.ts';

// Plafonds : un projet réel pèse 2 à 3 Ko (environ 30 Ko au maximum autorisé par la validation).
// Ils bornent la place que ce site peut prendre dans une base partagée avec d'autres applications,
// même si quelqu'un tente de la remplir volontairement.
export const MAX_PROJECTS_PER_WORKSPACE = 300;
export const MAX_PROJECT_BYTES = 64_000;
/** Taille maximale d'un espace (tous ses projets). */
export const MAX_WORKSPACE_BYTES = 1_000_000;
/** Place totale de tous les espaces réunis. */
export const MAX_TOTAL_WORKSPACE_BYTES = 20_000_000;
/** Durée de vie d'un lien de partage court. */
export const SHARE_TTL_DAYS = 180;
/** Volume de nouveaux partages accepté par jour (au-delà, le navigateur crée un lien autonome). */
export const MAX_SHARE_BYTES_PER_DAY = 100_000;

const USAGE_KEY = 'usage:workspaces:bytes';
const DAY_SECONDS = 86_400;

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

/** Dernière écriture en cours par espace : chacune relit l'espace après la précédente. */
const writeQueues = new Map<string, Promise<unknown>>();

/**
 * Écritures d'un même espace l'une après l'autre. Un espace est lu, modifié puis réécrit en entier : deux
 * enregistrements simultanés se feraient perdre un projet. Un refus ne bloque pas la file.
 */
function inOrder<T>(workspaceId: string, job: () => Promise<T>): Promise<T> {
  const previous = writeQueues.get(workspaceId) ?? Promise.resolve();
  const run = previous.then(job, job);
  const tail = run
    .catch(() => undefined)
    .then(() => {
      if (writeQueues.get(workspaceId) === tail) writeQueues.delete(workspaceId);
    });
  writeQueues.set(workspaceId, tail);
  return run;
}

/** Nombre d'espaces dont une écriture est en cours (tests). */
export function pendingWorkspaceWrites(): number {
  return writeQueues.size;
}

export function upsertWorkspaceProject(
  store: KvStore,
  workspaceId: string,
  key: string,
  rawProject: unknown,
): Promise<SavedProject> {
  return inOrder(workspaceId, () => writeProject(store, workspaceId, key, rawProject));
}

async function writeProject(store: KvStore, workspaceId: string, key: string, rawProject: unknown): Promise<SavedProject> {
  const normalized = normalizeSavedProject(rawProject);
  if (!normalized || normalized.id.startsWith('preset-')) {
    throw new ApiError(400, 'Projet invalide');
  }
  // La photo du mur reste dans le navigateur : trop lourde et personnelle pour le serveur.
  const project: SavedProject = { ...normalized, roomContext: withoutRoomPhoto(normalized.roomContext) };
  if (JSON.stringify(project).length > MAX_PROJECT_BYTES) {
    throw new ApiError(413, 'Projet trop volumineux');
  }

  const stored = await loadWorkspace(store, workspaceId, key);
  const record = stored ?? {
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
  const previousBytes = stored ? byteSize(stored) : 0;
  record.projects[project.id] = project;
  const nextBytes = byteSize(record);
  if (nextBytes > MAX_WORKSPACE_BYTES && nextBytes > previousBytes) {
    throw new ApiError(413, 'Espace plein sur le serveur : supprimez d’anciens projets (ils restent exportables)');
  }
  await saveWorkspace(store, workspaceId, record, nextBytes - previousBytes);
  return project;
}

function byteSize(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

/**
 * Enregistre un espace en tenant le compte de la place occupée par tous les espaces : une
 * croissance qui dépasserait le plafond global est refusée (507) avant toute écriture.
 */
async function saveWorkspace(store: KvStore, workspaceId: string, record: WorkspaceRecord, deltaBytes: number) {
  if (deltaBytes > 0) {
    const total = await store.incrBy(USAGE_KEY, deltaBytes);
    if (total > MAX_TOTAL_WORKSPACE_BYTES) {
      await store.incrBy(USAGE_KEY, -deltaBytes);
      throw new ApiError(507, 'Stockage du serveur plein : vos projets restent enregistrés dans ce navigateur');
    }
    try {
      await store.set(`ws:${workspaceId}`, record);
    } catch (err) {
      await store.incrBy(USAGE_KEY, -deltaBytes).catch(() => undefined);
      throw err;
    }
    return;
  }
  await store.set(`ws:${workspaceId}`, record);
  if (deltaBytes < 0) await store.incrBy(USAGE_KEY, deltaBytes);
}

export function deleteWorkspaceProject(
  store: KvStore,
  workspaceId: string,
  key: string,
  projectId: string,
): Promise<boolean> {
  return inOrder(workspaceId, () => removeProject(store, workspaceId, key, projectId));
}

async function removeProject(store: KvStore, workspaceId: string, key: string, projectId: string): Promise<boolean> {
  const record = await loadWorkspace(store, workspaceId, key);
  if (!record || !record.projects[projectId]) return false;
  const previousBytes = byteSize(record);
  delete record.projects[projectId];
  await saveWorkspace(store, workspaceId, record, byteSize(record) - previousBytes);
  return true;
}

export async function createShare(store: KvStore, body: unknown): Promise<SharedProjectSnapshot> {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const config = normalizeConfig(b.config);
  if (!config) throw new ApiError(400, 'Configuration à partager invalide');
  const now = new Date();
  const snapshot: SharedProjectSnapshot = {
    shareId: randomBytes(9).toString('base64url'),
    title: cleanText(b.title, config.projectName, 100),
    authorName: cleanText(b.authorName, 'Atelier Modul’3D', 60),
    createdAtIso: now.toISOString(),
    expiresAtIso: new Date(now.getTime() + SHARE_TTL_DAYS * DAY_SECONDS * 1000).toISOString(),
    readOnly: true,
    config,
    roomContext: b.roomContext === undefined ? undefined : withoutRoomPhoto(normalizeRoomContext(b.roomContext)),
  };
  const size = byteSize(snapshot);
  if (size > MAX_PROJECT_BYTES) throw new ApiError(413, 'Projet trop volumineux');
  // Volume quotidien borné : au-delà, le navigateur bascule sur un lien autonome (#p=).
  const quotaKey = `quota:shares:${snapshot.createdAtIso.slice(0, 10)}`;
  const usedToday = await store.incrBy(quotaKey, size, 2 * DAY_SECONDS);
  if (usedToday > MAX_SHARE_BYTES_PER_DAY) {
    await store.incrBy(quotaKey, -size);
    throw new ApiError(429, 'Trop de liens courts créés aujourd’hui');
  }
  await store.set(`share:${snapshot.shareId}`, snapshot, SHARE_TTL_DAYS * DAY_SECONDS);
  return snapshot;
}

export async function getShare(store: KvStore, shareId: string): Promise<SharedProjectSnapshot | null> {
  if (!SHARE_ID_RE.test(shareId)) return null;
  const snapshot = await store.get<SharedProjectSnapshot>(`share:${shareId}`);
  // Redis efface seul les partages expirés ; les autres moteurs le font ici, à la lecture.
  if (snapshot?.expiresAtIso && snapshot.expiresAtIso <= new Date().toISOString()) {
    await store.del(`share:${shareId}`);
    return null;
  }
  return snapshot;
}
