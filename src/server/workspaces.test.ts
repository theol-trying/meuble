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
