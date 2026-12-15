import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultConfig } from '../core/engine.ts';
import type { SavedProject } from '../core/types.ts';
import { mergeProjects } from './projectMerge.ts';
import { decodeLegacyPayload, decodeSharePayload, encodeSharePayload, readShareLocation } from './share.ts';

const proj = (id: string, updatedAtIso: string, name = id): SavedProject => ({
  id,
  ownerId: 'local-atelier',
  category: 'sur_mesure',
  name,
  description: '',
  variantLabel: 'v1',
  updatedAtIso,
  config: createDefaultConfig(),
});

test('fusion : rien n’est perdu, le plus récent gagne, les suppressions tiennent', () => {
  // Ancien bug : la liste du serveur remplaçait la liste locale (projets locaux perdus).
  const local = [proj('a', '2026-12-03T00:00:00.000Z', 'A local'), proj('b', '2026-12-01T00:00:00.000Z', 'B local'), proj('c', '2026-12-01T00:00:00.000Z')];
  const server = [proj('b', '2026-12-02T00:00:00.000Z', 'B serveur'), proj('d', '2026-12-04T00:00:00.000Z'), proj('c', '2026-12-05T00:00:00.000Z')];
  const { merged, toUpload } = mergeProjects(local, server, new Set(['c']));
  assert.deepEqual(merged.map((p) => p.id), ['d', 'a', 'b']);
  assert.equal(merged.find((p) => p.id === 'b')?.name, 'B serveur');
  assert.deepEqual(toUpload.map((p) => p.id), ['a']);
});

test('lien de partage compressé : aller-retour, photo retirée, nettement plus court', async () => {
  const config = createDefaultConfig();
  const payload = {
    title: 'Banc',
    authorName: 'Atelier',
    config,
    roomContext: { enabled: true, wallWidthMm: 3200, wallHeightMm: 2500, outlets: [], switches: [], baseboardHeightMm: 80, obstacles: [], photoDataUrl: 'data:image/png;base64,AAAA' },
  };
  const encoded = await encodeSharePayload(payload as never);
  assert.equal(encoded[0], 'z');
  const legacyLength = Buffer.from(JSON.stringify(payload)).toString('base64url').length;
  assert.ok(encoded.length < legacyLength / 2, `${encoded.length} vs ${legacyLength}`);
  const snap = await decodeSharePayload(encoded);
  assert.ok(snap);
  assert.deepEqual(snap.config, config);
  assert.equal(snap.roomContext?.photoDataUrl, undefined);
  assert.equal(snap.readOnly, true);
});

test('liens abîmés : null, jamais d’exception', async () => {
  assert.equal(await decodeSharePayload('zpasdudeflate'), null);
  assert.equal(await decodeSharePayload('x123'), null);
  assert.equal(decodeLegacyPayload('%%%', 'id'), null);
  const noModules = Buffer.from(JSON.stringify({ config: { name: 'x' } })).toString('base64url');
  assert.equal(decodeLegacyPayload(noModules, 'id'), null);
  const legacy = Buffer.from(JSON.stringify({ title: 'Ancien', config: createDefaultConfig() })).toString('base64url');
  assert.equal(decodeLegacyPayload(legacy, 'id')?.title, 'Ancien');
});

test('lecture de l’adresse : nouveaux et anciens formats', () => {
  assert.deepEqual(readShareLocation({ search: '?s=abc', hash: '' }), { serverId: 'abc', hashPayload: null, legacyPayload: null });
  assert.deepEqual(readShareLocation({ search: '?share=old&d=xyz', hash: '' }), { serverId: 'old', hashPayload: null, legacyPayload: 'xyz' });
  assert.deepEqual(readShareLocation({ search: '', hash: '#p=zAAA' }), { serverId: null, hashPayload: 'zAAA', legacyPayload: null });
});
