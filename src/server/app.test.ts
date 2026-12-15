import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createDefaultConfig } from '../core/engine.ts';
import { createApp } from './app.ts';
import { createMemoryStore } from './storage.ts';

const WS = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const KEY = 'k'.repeat(43);

/** Démarre l'application de production sur un port libre, avec un faux dossier `dist`. */
async function startTestServer(durable: boolean) {
  const distPath = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-dist-'));
  fs.mkdirSync(path.join(distPath, 'assets'));
  fs.writeFileSync(path.join(distPath, 'index.html'), '<!doctype html><title>Atelier</title>');
  fs.writeFileSync(path.join(distPath, 'assets', 'app-abc.js'), 'console.log(1)');
  const app = await createApp({ store: createMemoryStore(durable), isProd: true, distPath });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(distPath, { recursive: true, force: true });
    },
  };
}

const project = {
  id: 'proj-http',
  ownerId: 'local-atelier',
  category: 'banc_tv',
  name: 'Banc HTTP',
  description: '',
  variantLabel: 'v1',
  updatedAtIso: '2026-12-01T10:00:00.000Z',
  config: createDefaultConfig(),
};

test('API HTTP : santé, espaces à clé, partages, erreurs propres', async () => {
  const srv = await startTestServer(true);
  try {
    const health = await fetch(`${srv.base}/api/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).durable, true);
    assert.ok(health.headers.get('content-security-policy'));
    assert.equal(health.headers.get('x-powered-by'), null);

    const put = await fetch(`${srv.base}/api/workspaces/${WS}/projects/${project.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-workspace-key': KEY },
      body: JSON.stringify({ project }),
    });
    assert.equal(put.status, 200);
    const list = await fetch(`${srv.base}/api/workspaces/${WS}/projects`, { headers: { 'x-workspace-key': KEY } });
    assert.equal((await list.json()).projects.length, 1);
    const wrongKey = await fetch(`${srv.base}/api/workspaces/${WS}/projects`, { headers: { 'x-workspace-key': 'z'.repeat(43) } });
    assert.equal(wrongKey.status, 403);
    const noKey = await fetch(`${srv.base}/api/workspaces/${WS}/projects`);
    assert.equal(noKey.status, 401);

    const share = await fetch(`${srv.base}/api/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Banc', authorName: 'Atelier', config: createDefaultConfig() }),
    });
    assert.equal(share.status, 200);
    const shareId = (await share.json()).snapshot.shareId as string;
    const read = await fetch(`${srv.base}/api/shares/${shareId}`);
    assert.equal((await read.json()).snapshot.config.modules.length, createDefaultConfig().modules.length);
    assert.equal((await fetch(`${srv.base}/api/shares/inconnu123`)).status, 404);

    const unknown = await fetch(`${srv.base}/api/nimporte-quoi`);
    assert.equal(unknown.status, 404);
    assert.match(unknown.headers.get('content-type') ?? '', /json/);

    const tooBig = await fetch(`${srv.base}/api/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blob: 'x'.repeat(400_000) }),
    });
    assert.equal(tooBig.status, 413);
    assert.deepEqual(await tooBig.json(), { error: 'Requête trop volumineuse' });

    const broken = await fetch(`${srv.base}/api/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{pas du json',
    });
    assert.equal(broken.status, 400);
    assert.ok(!(await broken.text()).includes('at '), 'aucune pile d’erreur renvoyée');
  } finally {
    await srv.close();
  }
});

test('API HTTP : stockage non durable → pas de lien court, application servie', async () => {
  const srv = await startTestServer(false);
  try {
    const share = await fetch(`${srv.base}/api/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Banc', config: createDefaultConfig() }),
    });
    assert.equal(share.status, 503);
    const page = await fetch(`${srv.base}/un/chemin/de/l-app`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<title>Atelier<\/title>/);
    const asset = await fetch(`${srv.base}/assets/app-abc.js`);
    assert.match(asset.headers.get('cache-control') ?? '', /immutable/);
    assert.equal((await fetch(`${srv.base}/assets/absent.js`)).status, 404);
  } finally {
    await srv.close();
  }
});
