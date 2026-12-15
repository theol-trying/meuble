import assert from 'node:assert/strict';
import test from 'node:test';
import { formatForBoutiqueDuBois, formatForGsbCounterHtml, formatForIlicut, formatForTosize } from './assistantExport.ts';
import { buildCutList, calculateProjectCost, createDefaultConfig } from './engine.ts';
import { csvCell, escapeHtml, plainField } from './escape.ts';
import { buildWorkshopLabels, generateWorkshopLabelsHtml } from './workshopLabels.ts';

test('échappement HTML et CSV', () => {
  assert.equal(escapeHtml('<img src=x onerror="a">&\''), '&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;');
  assert.equal(csvCell('simple'), 'simple');
  assert.equal(csvCell('a;b'), '"a;b"');
  assert.equal(csvCell('il a dit "oui"'), '"il a dit ""oui"""');
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(plainField('a\tb\nc'), 'a b c');
  assert.equal(plainField('a | b', '|'), 'a   b');
});

test('exports : un nom de projet ou de module piégé reste du texte', () => {
  const cfg = createDefaultConfig();
  cfg.projectName = '<script>alert(1)</script>';
  cfg.modules[0].name = 'Coffre <b>"gras"</b>; =1+1';
  const cut = buildCutList(cfg);
  const cost = calculateProjectCost(cfg, cut);
  const html = formatForGsbCounterHtml(cfg, cut, cost, 'Leroy Merlin');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<b>'));
  const labelsHtml = generateWorkshopLabelsHtml(cfg, buildWorkshopLabels(cfg, cut, []));
  assert.ok(!labelsHtml.includes('<script>') && !labelsHtml.includes('<b>'));
  // Ilicut : une seule colonne « nom » même avec un point-virgule dans le nom du module.
  const ilicut = formatForIlicut(cut, cfg).split('\n');
  const columns = ilicut[0].split(';').length;
  for (const line of ilicut.slice(1)) {
    const cells = line.match(/("([^"]|"")*"|[^;]*)(;|$)/g)?.filter((c) => c !== '') ?? [];
    assert.equal(cells.length, columns, line);
  }
  assert.ok(!formatForTosize(cut, cfg).split('\n').some((l) => l.split('\t').length !== 7));
  assert.ok(!formatForBoutiqueDuBois(cut, cfg).split('\n').some((l) => l.split(' | ').length !== 6));
});
