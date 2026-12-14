import fs from 'fs';
import path from 'path';
import { STARTER_PROJECT_PRESETS } from '../core/presets.ts';
import type { SavedProject, SharedProjectSnapshot } from '../core/types.ts';

interface StoreSchema {
  projects: SavedProject[];
  shares: Record<string, SharedProjectSnapshot>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'atelier-db.json');

let memoryStore: StoreSchema | null = null;

function loadStore(): StoreSchema {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(DB_PATH)) {
      const raw = fs.readFileSync(DB_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<StoreSchema>;
      memoryStore = {
        projects: Array.isArray(parsed.projects) && parsed.projects.length > 0
          ? parsed.projects
          : structuredClone(STARTER_PROJECT_PRESETS),
        shares: parsed.shares && typeof parsed.shares === 'object' ? parsed.shares : {},
      };
      return memoryStore;
    }
  } catch {
    // Fall back gracefully
  }
  memoryStore = {
    projects: structuredClone(STARTER_PROJECT_PRESETS),
    shares: {},
  };
  persistStore(memoryStore);
  return memoryStore;
}

function persistStore(store: StoreSchema): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(DB_PATH, JSON.stringify(store, null, 2), 'utf-8');
  } catch {
    // In read-only / ephemeral environments, memoryStore still preserves session state
  }
}

export function listProjects(ownerId?: string): SavedProject[] {
  const store = loadStore();
  if (!ownerId) return store.projects;
  return store.projects.filter((p) => p.ownerId === ownerId || p.ownerId === 'local-atelier');
}

export function upsertProject(project: SavedProject): SavedProject {
  const store = loadStore();
  const idx = store.projects.findIndex((p) => p.id === project.id);
  const next: SavedProject = {
    ...project,
    updatedAtIso: new Date().toISOString(),
  };
  if (idx >= 0) {
    store.projects[idx] = next;
  } else {
    store.projects.unshift(next);
  }
  persistStore(store);
  return next;
}

export function deleteProjectById(id: string): boolean {
  const store = loadStore();
  const before = store.projects.length;
  store.projects = store.projects.filter((p) => p.id !== id);
  if (store.projects.length !== before) {
    persistStore(store);
    return true;
  }
  return false;
}

export function createShareSnapshot(
  input: Omit<SharedProjectSnapshot, 'shareId' | 'createdAtIso' | 'readOnly'>,
): SharedProjectSnapshot {
  const store = loadStore();
  const shareId = `sh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const snapshot: SharedProjectSnapshot = {
    ...input,
    shareId,
    createdAtIso: new Date().toISOString(),
    readOnly: true,
  };
  store.shares[shareId] = snapshot;
  persistStore(store);
  return snapshot;
}

export function getShareSnapshot(shareId: string): SharedProjectSnapshot | null {
  const store = loadStore();
  return store.shares[shareId] ?? null;
}
