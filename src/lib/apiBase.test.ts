import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import {
  apiUrl,
  fetchWithWakeRetry,
  joinApiUrl,
  normalizeApiBase,
  retryDelayMs,
  ServerUnreachableError,
} from './apiBase.ts';

/** Horloge simulée : les attentes avancent le temps sans dormir réellement. */
function fakeClock() {
  let t = 0;
  const waits: number[] = [];
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
    waits,
    wait: async (ms: number) => {
      waits.push(ms);
      t += ms;
    },
  };
}

/** Faux fetch qui rejoue une suite de réponses (nombre = code HTTP en JSON, 'html' = page 200, 'reseau' = TypeError). */
function scriptedFetch(script: Array<number | 'html' | 'reseau'>, onCall?: () => void) {
  const calls: string[] = [];
  const impl = (async (url: string | URL | Request) => {
    calls.push(String(url));
    onCall?.();
    const step = script[Math.min(calls.length - 1, script.length - 1)];
    if (step === 'reseau') throw new TypeError('Failed to fetch');
    if (step === 'html') return new Response('<!doctype html><title>Réveil…</title>', { headers: { 'Content-Type': 'text/html' } });
    return new Response(JSON.stringify({ ok: step < 400 }), { status: step, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { impl, calls };
}

test('adresse de l’API : même origine par défaut, base http(s) sans barre finale', () => {
  assert.equal(normalizeApiBase(undefined), '');
  assert.equal(normalizeApiBase(''), '');
  assert.equal(normalizeApiBase('  https://api.example.org/ '), 'https://api.example.org');
  assert.equal(normalizeApiBase('http://localhost:3000//'), 'http://localhost:3000');
  assert.equal(normalizeApiBase('javascript:alert(1)'), '');
  assert.equal(normalizeApiBase('api.example.org'), '');
  assert.equal(joinApiUrl('', '/api/health'), '/api/health');
  assert.equal(joinApiUrl('https://api.example.org', '/api/shares/x'), 'https://api.example.org/api/shares/x');
  assert.equal(joinApiUrl('https://api.example.org', 'api/health'), 'https://api.example.org/api/health');
  // Hors de Vite (tests node), aucune variable : appels relatifs à la page.
  assert.equal(apiUrl('/api/health'), '/api/health');
});

test('réveil : délais croissants plafonnés à 15 s', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 9].map(retryDelayMs), [1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000]);
  assert.equal(retryDelayMs(0), 1_000);
});

test('réveil : réponse directe sans réessai', async () => {
  const clock = fakeClock();
  const { impl, calls } = scriptedFetch([200]);
  const retries: number[] = [];
  const res = await fetchWithWakeRetry('/api/health', {}, {
    budgetMs: 90_000,
    fetchImpl: impl,
    wait: clock.wait,
    now: clock.now,
    onRetry: (n) => retries.push(n),
  });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.deepEqual(retries, []);
});

test('réveil : erreurs réseau, 502 / 503 et page HTML d’attente réessayés jusqu’à la réponse', async () => {
  const clock = fakeClock();
  const { impl, calls } = scriptedFetch(['reseau', 502, 'html', 503, 200]);
  const retries: number[] = [];
  const res = await fetchWithWakeRetry('/api/x', {}, {
    budgetMs: 90_000,
    fetchImpl: impl,
    wait: clock.wait,
    now: clock.now,
    onRetry: (n) => retries.push(n),
  });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 5);
  assert.deepEqual(retries, [1, 2, 3, 4]);
  assert.deepEqual(clock.waits, [1_000, 2_000, 4_000, 8_000]);
});

test('réveil : les erreurs « métier » (404, 401, 429) ne sont pas réessayées', async () => {
  for (const status of [404, 401, 429, 500]) {
    const clock = fakeClock();
    const { impl, calls } = scriptedFetch([status]);
    const res = await fetchWithWakeRetry('/api/x', {}, { budgetMs: 90_000, fetchImpl: impl, wait: clock.wait, now: clock.now });
    assert.equal(res.status, status);
    assert.equal(calls.length, 1);
  }
});

test('réveil : délai épuisé → dernière réponse, ou ServerUnreachableError sans réponse', async () => {
  const clock = fakeClock();
  const { impl } = scriptedFetch([503]);
  const res = await fetchWithWakeRetry('/api/x', {}, { budgetMs: 70_000, fetchImpl: impl, wait: clock.wait, now: clock.now });
  assert.equal(res.status, 503);
  assert.ok(clock.now() < 70_000, 'aucune attente au-delà du délai accordé');

  const clock2 = fakeClock();
  const { impl: down, calls } = scriptedFetch(['reseau']);
  await assert.rejects(
    fetchWithWakeRetry('/api/x', {}, { budgetMs: 90_000, fetchImpl: down, wait: clock2.wait, now: clock2.now }),
    ServerUnreachableError,
  );
  // 1 + 2 + 4 + 8 + 15 × 5 = 90 s : le dernier essai tombe juste avant la limite.
  assert.ok(calls.length >= 6 && calls.length <= 10, `nombre d’essais raisonnable (${calls.length})`);
  assert.ok(clock2.now() <= 90_000);
});

test('réveil : une requête retenue par le proxy consomme le délai', async () => {
  // Premier essai retenu 65 s pendant le réveil puis 502 : il reste juste le temps d'un réessai.
  const clock = fakeClock();
  let first = true;
  const { impl, calls } = scriptedFetch([502, 200], () => {
    if (first) clock.advance(65_000);
    first = false;
  });
  const res = await fetchWithWakeRetry('/api/x', {}, { budgetMs: 70_000, fetchImpl: impl, wait: clock.wait, now: clock.now });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);

  // Retenu 69,5 s : plus le temps d'attendre, la réponse du proxy est rendue telle quelle.
  const clock2 = fakeClock();
  const { impl: held, calls: calls2 } = scriptedFetch([502], () => clock2.advance(69_500));
  const res2 = await fetchWithWakeRetry('/api/x', {}, { budgetMs: 70_000, fetchImpl: held, wait: clock2.wait, now: clock2.now });
  assert.equal(res2.status, 502);
  assert.equal(calls2.length, 1);
});

test('réveil : annulation par l’appelant → AbortError, plus aucun essai', async () => {
  const controller = new AbortController();
  const clock = fakeClock();
  const { impl, calls } = scriptedFetch(['reseau']);
  const pending = fetchWithWakeRetry('/api/x', {}, {
    budgetMs: 90_000,
    signal: controller.signal,
    fetchImpl: impl,
    now: clock.now,
    onRetry: () => controller.abort(),
  });
  await assert.rejects(pending, (err: unknown) => err instanceof DOMException && err.name === 'AbortError');
  assert.equal(calls.length, 1);
});

/** Petit serveur réel : `handler` reçoit le numéro de la requête (1, 2…). */
async function startServer(handler: (n: number, res: http.ServerResponse) => void) {
  let n = 0;
  const server = http.createServer((_req, res) => handler(++n, res));
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/health`,
    requests: () => n,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

test('réveil (vrai réseau) : 503 du proxy puis réponse du serveur réveillé', async () => {
  const srv = await startServer((n, res) => {
    res.writeHead(n === 1 ? 503 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: n > 1 }));
  });
  try {
    const res = await fetchWithWakeRetry(srv.url, {}, { budgetMs: 10_000 });
    assert.equal(res.status, 200);
    assert.equal(srv.requests(), 2);
  } finally {
    await srv.close();
  }
});

test('réveil (vrai réseau) : requête sans réponse interrompue à la fin du délai', async () => {
  const srv = await startServer(() => undefined); // ne répond jamais
  try {
    const started = Date.now();
    await assert.rejects(fetchWithWakeRetry(srv.url, {}, { budgetMs: 800 }), ServerUnreachableError);
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 700 && elapsed < 3_000, `abandon au bout du délai (${elapsed} ms)`);
  } finally {
    await srv.close();
  }
});
