import fs from 'fs';
import path from 'path';
import pg from 'pg';
import { STARTER_PROJECT_PRESETS } from '../core/presets.ts';
import type { AtelierUserProfile, SavedProject, SharedProjectSnapshot } from '../core/types.ts';

const { Pool } = pg;

interface StoreSchema {
  profiles: AtelierUserProfile[];
  projects: SavedProject[];
  shares: Record<string, SharedProjectSnapshot>;
}

const DEFAULT_PROFILE: AtelierUserProfile = {
  id: 'local-atelier',
  displayName: 'Atelier Menuiserie',
  email: 'atelier@modul3d.fr',
  roleLabel: 'Espace local / Render',
};

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'atelier-db.json');

let memoryStore: StoreSchema | null = null;
let pgPool: pg.Pool | null = null;
let pgInitialized = false;
let pgUnavailable = false;
let pgInitPromise: Promise<void> | null = null;

function hasPostgresUrl(): boolean {
  if (pgUnavailable) return false;
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) return false;
  // Reject obvious placeholder hostnames
  if (raw.includes('://user:pass@') || raw.includes('@host:') || raw.includes('@base/') || raw.includes('@base:')) {
    return false;
  }
  return true;
}

export function getStorageMode(): 'postgres' | 'json' {
  return hasPostgresUrl() ? 'postgres' : 'json';
}

function getPool(): pg.Pool {
  if (!pgPool) {
    const connStr = process.env.DATABASE_URL!.trim();
    const needsSsl =
      connStr.includes('render.com') ||
      connStr.includes('sslmode=require') ||
      process.env.NODE_ENV === 'production';
    pgPool = new Pool({
      connectionString: connStr,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
      max: 6,
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 3000,
    });
  }
  return pgPool;
}

async function ensurePgTables(): Promise<boolean> {
  if (!hasPostgresUrl()) return false;
  if (pgInitialized) return true;
  if (pgInitPromise) {
    try {
      await pgInitPromise;
      return pgInitialized;
    } catch {
      return false;
    }
  }

  pgInitPromise = (async () => {
    const pool = getPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS atelier_profiles (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        email TEXT NOT NULL,
        role_label TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS atelier_projects (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        category TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        variant_label TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        config JSONB NOT NULL,
        room_context JSONB
      );
      CREATE TABLE IF NOT EXISTS atelier_shares (
        share_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        author_name TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        config JSONB NOT NULL,
        room_context JSONB
      );
    `);

    const profRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM atelier_profiles');
    if ((profRes.rows[0]?.cnt ?? 0) === 0) {
      await pool.query(
        'INSERT INTO atelier_profiles (id, display_name, email, role_label) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
        [DEFAULT_PROFILE.id, DEFAULT_PROFILE.displayName, DEFAULT_PROFILE.email, DEFAULT_PROFILE.roleLabel],
      );
    }

    const projRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM atelier_projects');
    if ((projRes.rows[0]?.cnt ?? 0) === 0) {
      for (const preset of STARTER_PROJECT_PRESETS) {
        await pool.query(
          `INSERT INTO atelier_projects (id, owner_id, category, name, description, variant_label, updated_at, config, room_context)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)
           ON CONFLICT (id) DO NOTHING`,
          [
            preset.id,
            preset.ownerId,
            preset.category,
            preset.name,
            preset.description,
            preset.variantLabel,
            preset.updatedAtIso,
            JSON.stringify(preset.config),
            preset.roomContext ? JSON.stringify(preset.roomContext) : null,
          ],
        );
      }
    }

    pgInitialized = true;
  })();

  try {
    await pgInitPromise;
    return true;
  } catch {
    pgInitPromise = null;
    pgUnavailable = true;
    return false;
  }
}

function loadJsonStore(): StoreSchema {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(DB_PATH)) {
      const raw = fs.readFileSync(DB_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<StoreSchema>;
      memoryStore = {
        profiles:
          Array.isArray(parsed.profiles) && parsed.profiles.length > 0
            ? parsed.profiles
            : [DEFAULT_PROFILE],
        projects:
          Array.isArray(parsed.projects) && parsed.projects.length > 0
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
    profiles: [DEFAULT_PROFILE],
    projects: structuredClone(STARTER_PROJECT_PRESETS),
    shares: {},
  };
  persistJsonStore(memoryStore);
  return memoryStore;
}

function persistJsonStore(store: StoreSchema): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(DB_PATH, JSON.stringify(store, null, 2), 'utf-8');
  } catch {
    // In read-only / ephemeral environments, memoryStore still preserves session state
  }
}

export async function listProfiles(): Promise<AtelierUserProfile[]> {
  if (await ensurePgTables()) {
    const res = await getPool().query(
      'SELECT id, display_name, email, role_label FROM atelier_profiles ORDER BY updated_at ASC',
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      displayName: String(r.display_name),
      email: String(r.email),
      roleLabel: String(r.role_label),
    }));
  }
  return loadJsonStore().profiles;
}

export async function upsertProfile(profile: AtelierUserProfile): Promise<AtelierUserProfile> {
  if (await ensurePgTables()) {
    await getPool().query(
      `INSERT INTO atelier_profiles (id, display_name, email, role_label, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (id) DO UPDATE SET
         display_name = EXCLUDED.display_name,
         email = EXCLUDED.email,
         role_label = EXCLUDED.role_label,
         updated_at = NOW()`,
      [profile.id, profile.displayName, profile.email, profile.roleLabel],
    );
    return profile;
  }
  const store = loadJsonStore();
  const idx = store.profiles.findIndex((p) => p.id === profile.id);
  if (idx >= 0) {
    store.profiles[idx] = profile;
  } else {
    store.profiles.push(profile);
  }
  persistJsonStore(store);
  return profile;
}

export async function listProjects(ownerId?: string): Promise<SavedProject[]> {
  if (await ensurePgTables()) {
    const query = ownerId
      ? 'SELECT * FROM atelier_projects WHERE owner_id = $1 OR owner_id = $2 ORDER BY updated_at DESC'
      : 'SELECT * FROM atelier_projects ORDER BY updated_at DESC';
    const params = ownerId ? [ownerId, 'local-atelier'] : [];
    const res = await getPool().query(query, params);
    return res.rows.map((r) => ({
      id: String(r.id),
      ownerId: String(r.owner_id),
      category: r.category as SavedProject['category'],
      name: String(r.name),
      description: String(r.description),
      variantLabel: String(r.variant_label),
      updatedAtIso: new Date(r.updated_at).toISOString(),
      config: r.config,
      roomContext: r.room_context ?? undefined,
    }));
  }

  const store = loadJsonStore();
  if (!ownerId) return store.projects;
  return store.projects.filter((p) => p.ownerId === ownerId || p.ownerId === 'local-atelier');
}

export async function upsertProject(project: SavedProject): Promise<SavedProject> {
  const next: SavedProject = {
    ...project,
    updatedAtIso: new Date().toISOString(),
  };

  if (await ensurePgTables()) {
    await getPool().query(
      `INSERT INTO atelier_projects (id, owner_id, category, name, description, variant_label, updated_at, config, room_context)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         owner_id = EXCLUDED.owner_id,
         category = EXCLUDED.category,
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         variant_label = EXCLUDED.variant_label,
         updated_at = EXCLUDED.updated_at,
         config = EXCLUDED.config,
         room_context = EXCLUDED.room_context`,
      [
        next.id,
        next.ownerId,
        next.category,
        next.name,
        next.description,
        next.variantLabel,
        next.updatedAtIso,
        JSON.stringify(next.config),
        next.roomContext ? JSON.stringify(next.roomContext) : null,
      ],
    );
    return next;
  }

  const store = loadJsonStore();
  const idx = store.projects.findIndex((p) => p.id === project.id);
  if (idx >= 0) {
    store.projects[idx] = next;
  } else {
    store.projects.unshift(next);
  }
  persistJsonStore(store);
  return next;
}

export async function deleteProjectById(id: string): Promise<boolean> {
  if (await ensurePgTables()) {
    const res = await getPool().query('DELETE FROM atelier_projects WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  const store = loadJsonStore();
  const before = store.projects.length;
  store.projects = store.projects.filter((p) => p.id !== id);
  if (store.projects.length !== before) {
    persistJsonStore(store);
    return true;
  }
  return false;
}

export async function createShareSnapshot(
  input: Omit<SharedProjectSnapshot, 'shareId' | 'createdAtIso' | 'readOnly'>,
): Promise<SharedProjectSnapshot> {
  const shareId = `sh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const snapshot: SharedProjectSnapshot = {
    ...input,
    shareId,
    createdAtIso: new Date().toISOString(),
    readOnly: true,
  };

  if (await ensurePgTables()) {
    await getPool().query(
      `INSERT INTO atelier_shares (share_id, title, author_name, created_at, config, room_context)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
      [
        snapshot.shareId,
        snapshot.title,
        snapshot.authorName,
        snapshot.createdAtIso,
        JSON.stringify(snapshot.config),
        snapshot.roomContext ? JSON.stringify(snapshot.roomContext) : null,
      ],
    );
    return snapshot;
  }

  const store = loadJsonStore();
  store.shares[shareId] = snapshot;
  persistJsonStore(store);
  return snapshot;
}

export async function getShareSnapshot(shareId: string): Promise<SharedProjectSnapshot | null> {
  if (await ensurePgTables()) {
    const res = await getPool().query('SELECT * FROM atelier_shares WHERE share_id = $1', [shareId]);
    const row = res.rows[0];
    if (!row) return null;
    return {
      shareId: String(row.share_id),
      title: String(row.title),
      authorName: String(row.author_name),
      createdAtIso: new Date(row.created_at).toISOString(),
      readOnly: true,
      config: row.config,
      roomContext: row.room_context ?? undefined,
    };
  }

  const store = loadJsonStore();
  return store.shares[shareId] ?? null;
}
