import assert from 'node:assert/strict';
import test from 'node:test';
import { createHistory, HISTORY_LIMIT, historyReducer } from './history.ts';

test('annuler / rétablir : pile cohérente, sans doublon', () => {
  let s = createHistory(0);
  s = historyReducer(s, { type: 'apply', updater: (v) => v + 1 });
  s = historyReducer(s, { type: 'apply', updater: (v) => v + 1 });
  assert.deepEqual(s, { present: 2, past: [0, 1], future: [] });
  // Une modification qui ne change rien n'entre pas dans l'historique.
  assert.equal(historyReducer(s, { type: 'apply', updater: (v) => v }), s);
  s = historyReducer(s, { type: 'undo' });
  s = historyReducer(s, { type: 'undo' });
  assert.deepEqual(s, { present: 0, past: [], future: [1, 2] });
  assert.equal(historyReducer(s, { type: 'undo' }), s);
  s = historyReducer(s, { type: 'redo' });
  assert.deepEqual(s, { present: 1, past: [0], future: [2] });
  // Une nouvelle modification efface ce qui pouvait être rétabli.
  s = historyReducer(s, { type: 'apply', updater: () => 10 });
  assert.deepEqual(s, { present: 10, past: [0, 1], future: [] });
});

test('historique : remplacement enregistré ou non, limite de taille', () => {
  let s = createHistory('a');
  s = historyReducer(s, { type: 'replace', value: 'b', record: false });
  assert.deepEqual(s, { present: 'b', past: [], future: [] });
  s = historyReducer(s, { type: 'replace', value: 'c', record: true });
  assert.deepEqual(s, { present: 'c', past: ['b'], future: [] });
  let n = createHistory(0);
  for (let i = 0; i < HISTORY_LIMIT + 15; i++) n = historyReducer(n, { type: 'apply', updater: (v) => v + 1 });
  assert.equal(n.past.length, HISTORY_LIMIT);
  assert.equal(n.past[n.past.length - 1], n.present - 1);
});
