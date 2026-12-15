import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createDefaultConfig } from '../core/engine.ts';
import { createStore } from './storage.ts';
import { createShare, deleteWorkspaceProject, getShare, listWorkspaceProjects, upsertWorkspaceProject } from './workspaces.ts';

const WS = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const KEY = 'k'.repeat(43);
const project = (id: string) => ({
  id,
  ownerId: 'local-atelier',
  category: 'banc_tv',
  name: 'Banc',
  description: '',
  variantLabel: 'v1',
  updatedAtIso: '2026-12-01T10:00:00.000Z',
  config: createDefaultConfig(),
});

/** Imitation de l'API REST d'Upstash : mêmes commandes, mêmes réponses { result } / { error }. */
async function startFakeUpstash(seed: Record<string, string>) {
  const data = new Map<string, string>(Object.entries(seed));
  const ttl = new Map<string, number>();
  const commands: string[][] = [];
  let authHeader = '';
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      authHeader = req.headers.authorization ?? '';
      const cmd = (JSON.parse(body) as unknown[]).map(String);
      commands.push(cmd);
      const [name, key, ...rest] = cmd;
      let result: unknown = null;
      switch (name.toUpperCase()) {
        case 'GET':
          result = data.get(key) ?? null;
          break;
        case 'SET':
          data.set(key, rest[0]);
          if (rest[1] === 'EX') ttl.set(key, Number(rest[2]));
          result = 'OK';
          break;
        case 'DEL':
          result = data.delete(key) ? 1 : 0;
          break;
        case 'INCRBY': {
          const n = Number(data.get(key) ?? 0) + Number(rest[0]);
          data.set(key, String(n));
          result = n;
          break;
        }
        case 'EXPIRE':
          ttl.set(key, Number(rest[0]));
          result = 1;
          break;
        default:
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `commande refusée : ${name}` }));
          return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ result }));
    });
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', () => r()));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    data,
    ttl,
    commands,
    auth: () => authHeader,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

test('Upstash partagé : clés préfixées « meuble: », données des autres sites intactes', async () => {
  const others = { 'kv:quiz-scores': '{"a":1}', 'pong-line:store': '{"top":[1,2,3]}', 'ws:autre-site': '"ne pas toucher"' };
  const fake = await startFakeUpstash(others);
  try {
    const store = createStore({ UPSTASH_REDIS_REST_URL: fake.url, UPSTASH_REDIS_REST_TOKEN: 'jeton-test' });
    assert.equal(store.mode, 'upstash');
    assert.equal(store.durable, true);

    await upsertWorkspaceProject(store, WS, KEY, project('proj-1'));
    await upsertWorkspaceProject(store, WS, KEY, project('proj-2'));
    await deleteWorkspaceProject(store, WS, KEY, 'proj-2');
    assert.equal((await listWorkspaceProjects(store, WS, KEY)).length, 1);
    const snap = await createShare(store, { title: 'Banc', config: createDefaultConfig() });
    assert.equal((await getShare(store, snap.shareId))?.title, 'Banc');

    assert.equal(fake.auth(), 'Bearer jeton-test');
    // Chaque commande vise une clé de ce site ; aucune commande globale (FLUSHALL, KEYS, SCAN…).
    for (const cmd of fake.commands) {
      assert.ok(['GET', 'SET', 'DEL', 'INCRBY', 'EXPIRE'].includes(cmd[0]), cmd.join(' '));
      assert.ok(cmd[1].startsWith('meuble:'), cmd.join(' '));
    }
    for (const [k, v] of Object.entries(others)) assert.equal(fake.data.get(k), v);
    // Les liens courts et les compteurs du jour s'effacent seuls.
    assert.equal(fake.ttl.get(`meuble:share:${snap.shareId}`), 180 * 86_400);
    assert.equal(fake.ttl.get(`meuble:quota:shares:${snap.createdAtIso.slice(0, 10)}`), 2 * 86_400);
    assert.equal(fake.ttl.has(`meuble:ws:${WS}`), false);
  } finally {
    await fake.close();
  }
});

test('Upstash en panne : erreur explicite, pas de repli silencieux', async () => {
  const store = createStore({ UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:9', UPSTASH_REDIS_REST_TOKEN: 'x' });
  await assert.rejects(store.get('x'), /Upstash injoignable/);
});

test('fichier local : préfixe par défaut, préfixe personnalisable', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atelier-kv-'));
  try {
    const file = path.join(dir, 'kv.json');
    const store = createStore({ DATA_FILE: file, DATA_FILE_DURABLE: '1' });
    await store.set('ws:test', { ok: true });
    assert.equal(await store.incrBy('compteur', 5), 5);
    assert.equal(await store.incrBy('compteur', -2), 3);
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>;
    assert.deepEqual(Object.keys(raw).sort(), ['meuble:compteur', 'meuble:ws:test']);

    const custom = createStore({ DATA_FILE: path.join(dir, 'kv2.json'), KV_PREFIX: 'atelier-test:' });
    await custom.set('a', 1);
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'kv2.json'), 'utf-8'))), ['atelier-test:a']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
