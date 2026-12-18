import assert from 'node:assert/strict';
import test from 'node:test';
import { computeStructuralChecks, countModuleHardware, getEffectiveModuleDims, validateConstraints } from './engine.ts';
import { STARTER_PROJECT_PRESETS } from './presets.ts';
import { normalizeSavedProject } from './sanitize.ts';

const NEW_PRESETS = ['preset-mural-suspendu', 'preset-bibliotheque-haute', 'preset-placard-coulissant'];

function preset(id: string) {
  const p = STARTER_PROJECT_PRESETS.find((x) => x.id === id);
  assert.ok(p, `préréglage ${id} introuvable`);
  return p;
}

test('nouveaux préréglages : aucune erreur de validation ni flèche critique, relus sans perte', () => {
  for (const id of NEW_PRESETS) {
    const p = preset(id);
    const errors = validateConstraints(p.config).filter((v) => v.severity === 'error');
    assert.deepEqual(errors, [], id);
    assert.ok(!computeStructuralChecks(p.config).some((c) => c.status === 'critical'), id);
    const again = normalizeSavedProject(JSON.parse(JSON.stringify(p)));
    assert.ok(again, id);
    assert.deepEqual(again.config.modules, p.config.modules, id);
  }
  assert.equal(new Set(STARTER_PROJECT_PRESETS.map((p) => p.id)).size, STARTER_PROJECT_PRESETS.length);
});

test('meuble mural suspendu : modules hauts sur rails, socle suspendu', () => {
  const { config } = preset('preset-mural-suspendu');
  assert.equal(config.baseStyle, 'suspendu');
  assert.ok(config.modules.every((m) => m.level === 'upper_wall' && (m.elevationMm ?? 0) >= 1200));
  assert.ok(config.modules.every((m) => countModuleHardware(m, config).wallRails === 1));
});

test('bibliothèque haute : colonnes de 2000 mm ou plus, une tablette tous les 300 à 350 mm', () => {
  const { config } = preset('preset-bibliotheque-haute');
  for (const m of config.modules) {
    const dims = getEffectiveModuleDims(m, config);
    assert.equal(m.level, 'column');
    assert.ok(dims.heightMm >= 2000);
    const pitch = (dims.heightMm - 2 * config.visibleThicknessMm) / (m.interior.shelvesCount + 1);
    assert.ok(pitch >= 300 && pitch <= 350, `${m.name} : pas de ${pitch} mm`);
  }
});

test('placard coulissant : vantaux coulissants, penderie derrière les rails', () => {
  const { config } = preset('preset-placard-coulissant');
  assert.ok(config.modules.every((m) => m.exterior.frontType === 'coulissantes'));
  assert.ok(config.modules.some((m) => m.interior.wardrobeRod));
  assert.deepEqual(validateConstraints(config), []);
});
