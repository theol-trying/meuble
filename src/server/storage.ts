// Stockage clé → valeur JSON du serveur, avec trois moteurs choisis par variables d'environnement :
//   1. Upstash Redis (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN) : durable, gratuit, sans dépendance ;
//   2. PostgreSQL (DATABASE_URL) : durable ;
//   3. fichier JSON local (data/atelier-kv.json) : pour le développement. Sur Render (plan gratuit) ce
//      disque est effacé à chaque redémarrage : il est donc déclaré NON durable et le navigateur ne s'y fie pas.
// Aucun repli silencieux : si le moteur configuré échoue, l'erreur remonte (HTTP 503) au lieu de
// basculer en douce sur un autre stockage.
// Toutes les clés sont préfixées (« meuble: » par défaut, variable KV_PREFIX) : la base peut être
// partagée avec d'autres applications sans qu'aucune ne lise ou n'écrase les données d'une autre.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

export type StorageMode = 'upstash' | 'postgres' | 'file';

export interface KvStore {
  readonly mode: StorageMode;
  readonly durable: boolean;
  get<T>(key: string): Promise<T | null>;
  /**
   * `ttlSeconds` : effacement automatique par Redis (Upstash). Les autres moteurs gardent la valeur ;
   * l'application vérifie elle-même les dates d'expiration qu'elle enregistre.
   */
  set(key: string, value: unknown, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
  /** Ajoute `amount` (entier, éventuellement négatif) à un compteur et renvoie sa nouvelle valeur, atomiquement. */
  incrBy(key: string, amount: number, ttlSeconds?: number): Promise<number>;
}

export const DEFAULT_KEY_PREFIX = 'meuble:';

export class StorageUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

function createUpstashStore(url: string, token: string): KvStore {
  const endpoint = url.replace(/\/+$/, '');
  async function command(args: unknown[]): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(5000),
      });
    } catch (err) {
      throw new StorageUnavailableError(`Upstash injoignable (${err instanceof Error ? err.message : 'réseau'})`);
    }
    const payload = (await res.json().catch(() => null)) as { result?: unknown; error?: string } | null;
    if (!res.ok || !payload || payload.error) {
      throw new StorageUnavailableError(`Upstash a refusé la commande (${payload?.error ?? `HTTP ${res.status}`})`);
    }
    return payload.result;
  }
  return {
    mode: 'upstash',
    durable: true,
    async get<T>(key: string) {
      const raw = await command(['GET', key]);
      return typeof raw === 'string' ? (JSON.parse(raw) as T) : null;
    },
    async set(key, value, ttlSeconds) {
      const args: unknown[] = ['SET', key, JSON.stringify(value)];
      if (ttlSeconds && ttlSeconds > 0) args.push('EX', String(Math.ceil(ttlSeconds)));
      await command(args);
    },
    async del(key) {
      await command(['DEL', key]);
    },
    async incrBy(key, amount, ttlSeconds) {
      const result = Number(await command(['INCRBY', key, String(Math.trunc(amount))]));
      if (ttlSeconds && ttlSeconds > 0) await command(['EXPIRE', key, String(Math.ceil(ttlSeconds))]);
      return result;
    },
  };
}

function createPostgresStore(connectionString: string): KvStore {
  const needsSsl = /render\.com|sslmode=require|neon\.tech|supabase/.test(connectionString);
  const pool = new pg.Pool({
    connectionString,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    max: 4,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 4000,
  });
  let ready: Promise<void> | null = null;
  const ensureTable = () => {
    ready ??= pool
      .query(
        `CREATE TABLE IF NOT EXISTS atelier_kv (
           key TEXT PRIMARY KEY,
           value JSONB NOT NULL,
           updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         )`,
      )
      .then(() => undefined)
      .catch((err: unknown) => {
        ready = null; // nouvelle tentative au prochain appel
        throw new StorageUnavailableError(`PostgreSQL indisponible (${err instanceof Error ? err.message : 'erreur'})`);
      });
    return ready;
  };
  const run = async <R>(fn: () => Promise<R>): Promise<R> => {
    await ensureTable();
    try {
      return await fn();
    } catch (err) {
      throw new StorageUnavailableError(`PostgreSQL : ${err instanceof Error ? err.message : 'erreur'}`);
    }
  };
  return {
    mode: 'postgres',
    durable: true,
    get: <T>(key: string) =>
      run(async () => {
        const res = await pool.query('SELECT value FROM atelier_kv WHERE key = $1', [key]);
        return (res.rows[0]?.value ?? null) as T | null;
      }),
    set: (key, value) =>
      run(async () => {
        await pool.query(
          `INSERT INTO atelier_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
          [key, JSON.stringify(value)],
        );
      }),
    del: (key) =>
      run(async () => {
        await pool.query('DELETE FROM atelier_kv WHERE key = $1', [key]);
      }),
    incrBy: (key, amount) =>
      run(async () => {
        const res = await pool.query(
          `INSERT INTO atelier_kv (key, value, updated_at) VALUES ($1, to_jsonb($2::bigint), NOW())
           ON CONFLICT (key) DO UPDATE
             SET value = to_jsonb(COALESCE((atelier_kv.value #>> '{}')::bigint, 0) + $2::bigint), updated_at = NOW()
           RETURNING (value #>> '{}')::bigint AS n`,
          [key, Math.trunc(amount)],
        );
        return Number(res.rows[0]?.n ?? 0);
      }),
  };
}

function createFileStore(filePath: string, durable: boolean): KvStore {
  let cache: Record<string, unknown> | null = null;
  const load = (): Record<string, unknown> => {
    if (cache) return cache;
    try {
      cache = fs.existsSync(filePath) ? (JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Record<string, unknown>) : {};
    } catch {
      cache = {};
    }
    return cache;
  };
  const persist = () => {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(cache), 'utf-8');
      fs.renameSync(tmp, filePath);
    } catch (err) {
      throw new StorageUnavailableError(`Écriture du fichier impossible (${err instanceof Error ? err.message : 'erreur'})`);
    }
  };
  return {
    mode: 'file',
    durable,
    async get<T>(key: string) {
      const v = load()[key];
      return v === undefined ? null : (structuredClone(v) as T);
    },
    async set(key, value) {
      load()[key] = structuredClone(value);
      persist();
    },
    async del(key) {
      delete load()[key];
      persist();
    },
    async incrBy(key, amount) {
      const data = load();
      const next = (Number(data[key]) || 0) + Math.trunc(amount);
      data[key] = next;
      persist();
      return next;
    },
  };
}

/** Préfixe toutes les clés : plusieurs applications peuvent partager une même base sans se gêner. */
export function withKeyPrefix(store: KvStore, prefix: string): KvStore {
  if (!prefix) return store;
  return {
    mode: store.mode,
    durable: store.durable,
    get: <T>(key: string) => store.get<T>(prefix + key),
    set: (key, value, ttlSeconds) => store.set(prefix + key, value, ttlSeconds),
    del: (key) => store.del(prefix + key),
    incrBy: (key, amount, ttlSeconds) => store.incrBy(prefix + key, amount, ttlSeconds),
  };
}

/** Choisit le moteur d'après l'environnement (appelé une fois au démarrage). */
export function createStore(env: NodeJS.ProcessEnv = process.env): KvStore {
  const prefix = env.KV_PREFIX?.trim() || DEFAULT_KEY_PREFIX;
  return withKeyPrefix(createEngine(env), prefix);
}

function createEngine(env: NodeJS.ProcessEnv): KvStore {
  const upstashUrl = env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (upstashUrl && upstashToken) return createUpstashStore(upstashUrl, upstashToken);
  const dbUrl = env.DATABASE_URL?.trim();
  if (dbUrl) return createPostgresStore(dbUrl);
  // Un disque persistant monté (Render Disk, VPS…) peut être déclaré durable explicitement.
  const filePath = env.DATA_FILE?.trim() || path.resolve(process.cwd(), 'data', 'atelier-kv.json');
  return createFileStore(filePath, env.DATA_FILE_DURABLE === '1');
}

/** Moteur en mémoire, pour les tests. */
export function createMemoryStore(durable = true): KvStore {
  const map = new Map<string, string>();
  return {
    mode: 'file',
    durable,
    async get<T>(key: string) {
      const v = map.get(key);
      return v === undefined ? null : (JSON.parse(v) as T);
    },
    async set(key, value) {
      map.set(key, JSON.stringify(value));
    },
    async del(key) {
      map.delete(key);
    },
    async incrBy(key, amount) {
      const next = (Number(map.get(key) ?? 0) || 0) + Math.trunc(amount);
      map.set(key, JSON.stringify(next));
      return next;
    },
  };
}
