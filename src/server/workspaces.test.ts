import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultConfig } from '../core/engine.ts';
import { createMemoryStore } from './storage.ts';
import {
  ApiError,
  assertCredentials,
  createShare,
  deleteWorkspaceProject,
  getShare,
  listWorkspaceProjects,
  MAX_SHARE_BYTES_PER_DAY,
  MAX_TOTAL_WORKSPACE_BYTES,
  MAX_WORKSPACE_BYTES,
  pendingWorkspaceWrites,
  SHARE_TTL_DAYS,
  upsertWorkspaceProject,
} from './workspaces.ts';

const WS = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const KEY = 'k'.repeat(43);
const OTHER_KEY = 'z'.repeat(43);

const project = (id: string, updatedAtIso: string, name = 'Banc') => ({
  id,
  ownerId: 'local-atelier',
  category: 'banc_tv',
  name,
  description: '',
  variantLabel: 'v1',
  updatedAtIso,
  config: createDefaultConfig(),
});

test('identifiants d’espace : format vérifié', () => {
  assert.throws(() => assertCredentials('court', KEY), (e: unknown) => e instanceof ApiError && e.status === 400);
  assert.throws(() => assertCredentials(WS, undefined), (e: unknown) => e instanceof ApiError && e.status === 401);
  assert.deepEqual(assertCredentials(WS, KEY), { workspaceId: WS, key: KEY });
});

test('un espace ne s’ouvre qu’avec sa clé', async () => {
  const store = createMemoryStore();
  await upsertWorkspaceProject(store, WS, KEY, project('proj-1', '2026-12-01T10:00:00.000Z'));
  assert.equal((await listWorkspaceProjects(store, WS, KEY)).length, 1);
  await assert.rejects(listWorkspaceProjects(store, WS, OTHER_KEY), (e: unknown) => e instanceof ApiError && e.status === 403);
  await assert.rejects(
    upsertWorkspaceProject(store, WS, OTHER_KEY, project('proj-2', '2026-12-01T10:00:00.000Z')),
    (e: unknown) => e instanceof ApiError && e.status === 403,
  );
  await assert.rejects(deleteWorkspaceProject(store, WS, OTHER_KEY, 'proj-1'));
  // Un espace inconnu est simplement vide (aucune fuite d'existence).
  assert.deepEqual(await listWorkspaceProjects(store, 'f'.repeat(32), KEY), []);
});

test('la version la plus récente d’un projet gagne', async () => {
  const store = createMemoryStore();
  await upsertWorkspaceProject(store, WS, KEY, project('proj-1', '2026-12-02T10:00:00.000Z', 'Récent'));
  const kept = await upsertWorkspaceProject(store, WS, KEY, project('proj-1', '2026-12-01T10:00:00.000Z', 'Ancien'));
  assert.equal(kept.name, 'Récent');
  const [stored] = await listWorkspaceProjects(store, WS, KEY);
  assert.equal(stored.name, 'Récent');
});

test('projets invalides, modèles et photos refusés ou nettoyés', async () => {
  const store = createMemoryStore();
  await assert.rejects(upsertWorkspaceProject(store, WS, KEY, { id: 'x', config: {} }));
  await assert.rejects(upsertWorkspaceProject(store, WS, KEY, project('preset-banc-tv', '2026-12-01T10:00:00.000Z')));
  const withPhoto = {
    ...project('proj-photo', '2026-12-01T10:00:00.000Z'),
    roomContext: { enabled: true, photoDataUrl: 'data:image/png;base64,AAAA' },
  };
  const saved = await upsertWorkspaceProject(store, WS, KEY, withPhoto);
  assert.equal(saved.roomContext?.photoDataUrl, undefined);
});

test('suppression d’un projet', async () => {
  const store = createMemoryStore();
  await upsertWorkspaceProject(store, WS, KEY, project('proj-1', '2026-12-01T10:00:00.000Z'));
  assert.equal(await deleteWorkspaceProject(store, WS, KEY, 'proj-1'), true);
  assert.equal(await deleteWorkspaceProject(store, WS, KEY, 'proj-1'), false);
  assert.deepEqual(await listWorkspaceProjects(store, WS, KEY), []);
});

test('partage : configuration nettoyée, identifiant aléatoire, relecture', async () => {
  const store = createMemoryStore();
  await assert.rejects(createShare(store, { config: { modules: 'pas une liste' } }));
  const snap = await createShare(store, {
    title: 'Mon banc',
    authorName: 'Atelier',
    config: { ...createDefaultConfig(), totalWidthMm: 1e9 },
    roomContext: { enabled: true, photoDataUrl: 'data:image/png;base64,AAAA' },
  });
  assert.match(snap.shareId, /^[A-Za-z0-9_-]{12}$/);
  assert.ok(snap.config.totalWidthMm <= 20000);
  assert.equal(snap.roomContext?.photoDataUrl, undefined);
  assert.equal((await getShare(store, snap.shareId))?.title, 'Mon banc');
  assert.equal(await getShare(store, '../etc/passwd'), null);
});

const USAGE = 'usage:workspaces:bytes';

/** Projet proche du maximum accepté (40 modules aux noms longs, environ 20 Ko). */
const heavyProject = (id: string) => {
  const config = createDefaultConfig();
  while (config.modules.length < 40) {
    config.modules.push({ ...structuredClone(config.modules[0]), id: `m${config.modules.length}`, name: 'x'.repeat(80) });
  }
  return { ...project(id, '2026-12-01T10:00:00.000Z'), config };
};

test('place occupée : comptée à l’ajout, rendue à la suppression', async () => {
  const store = createMemoryStore();
  assert.equal((await store.get<number>(USAGE)) ?? 0, 0);
  await upsertWorkspaceProject(store, WS, KEY, project('proj-1', '2026-12-01T10:00:00.000Z'));
  const afterOne = (await store.get<number>(USAGE)) ?? 0;
  const record = await store.get(`ws:${WS}`);
  assert.equal(afterOne, Buffer.byteLength(JSON.stringify(record), 'utf8'));
  await upsertWorkspaceProject(store, WS, KEY, project('proj-2', '2026-12-01T10:00:00.000Z'));
  assert.ok(((await store.get<number>(USAGE)) ?? 0) > afterOne);
  await deleteWorkspaceProject(store, WS, KEY, 'proj-2');
  assert.equal(await store.get<number>(USAGE), afterOne);
});

test('un espace ne dépasse pas sa taille maximale', async () => {
  const store = createMemoryStore();
  let refused: unknown = null;
  for (let i = 0; i < 80 && !refused; i++) {
    await upsertWorkspaceProject(store, WS, KEY, heavyProject(`proj-${i}`)).catch((e: unknown) => {
      refused = e;
    });
  }
  assert.ok(refused instanceof ApiError && refused.status === 413, 'espace plein refusé');
  const size = Buffer.byteLength(JSON.stringify(await store.get(`ws:${WS}`)), 'utf8');
  assert.ok(size <= MAX_WORKSPACE_BYTES);
  // Supprimer reste toujours possible et libère la place.
  assert.equal(await deleteWorkspaceProject(store, WS, KEY, 'proj-0'), true);
});

test('plafond global : rien n’est écrit quand le serveur est plein', async () => {
  const store = createMemoryStore();
  await store.incrBy(USAGE, MAX_TOTAL_WORKSPACE_BYTES - 100);
  await assert.rejects(
    upsertWorkspaceProject(store, WS, KEY, project('proj-1', '2026-12-01T10:00:00.000Z')),
    (e: unknown) => e instanceof ApiError && e.status === 507,
  );
  assert.equal(await store.get(`ws:${WS}`), null);
  assert.equal(await store.get<number>(USAGE), MAX_TOTAL_WORKSPACE_BYTES - 100);
});

test('partages : durée de vie, quota quotidien, expiration', async () => {
  const store = createMemoryStore();
  const snap = await createShare(store, { title: 'Banc', config: createDefaultConfig() });
  const lifeDays = (Date.parse(snap.expiresAtIso ?? '') - Date.parse(snap.createdAtIso)) / 86_400_000;
  assert.equal(lifeDays, SHARE_TTL_DAYS);

  const quotaKey = `quota:shares:${snap.createdAtIso.slice(0, 10)}`;
  await store.incrBy(quotaKey, MAX_SHARE_BYTES_PER_DAY);
  const before = await store.get<number>(quotaKey);
  await assert.rejects(
    createShare(store, { title: 'Encore', config: createDefaultConfig() }),
    (e: unknown) => e instanceof ApiError && e.status === 429,
  );
  assert.equal(await store.get<number>(quotaKey), before);

  await store.set(`share:expired12345`, { ...snap, shareId: 'expired12345', expiresAtIso: '2020-01-01T00:00:00.000Z' });
  assert.equal(await getShare(store, 'expired12345'), null);
  assert.equal(await store.get(`share:expired12345`), null);
});

test('enregistrements simultanés dans un même espace : aucun projet perdu, un refus ne bloque pas la suite', async () => {
  const memory = createMemoryStore();
  // Lecture lente, comme une base distante : sans file, chaque écriture repartirait du même état.
  const store = {
    ...memory,
    get: async <T>(key: string) => {
      await new Promise((resolve) => setTimeout(resolve, 2));
      return memory.get<T>(key);
    },
  } as typeof memory;
  const at = '2026-12-03T10:00:00.000Z';
  const jobs: Array<Promise<unknown>> = Array.from({ length: 10 }, (_, i) =>
    upsertWorkspaceProject(store, WS, KEY, project(`proj-${i}`, at)),
  );
  const refused = upsertWorkspaceProject(store, WS, OTHER_KEY, project('intrus', at));
  jobs.push(deleteWorkspaceProject(store, WS, KEY, 'proj-0'), deleteWorkspaceProject(store, WS, KEY, 'proj-1'));
  await assert.rejects(refused, (e: unknown) => e instanceof ApiError && e.status === 403);
  await Promise.all(jobs);
  const ids = (await listWorkspaceProjects(store, WS, KEY)).map((p) => p.id).sort();
  assert.deepEqual(ids, Array.from({ length: 8 }, (_, i) => `proj-${i + 2}`));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(pendingWorkspaceWrites(), 0);
});
