import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readArtNetPreferences, saveArtNetPreferences } from './art-net-preferences';

test('Art-Net restores both destinations and an explicit off after restart', t => {
  const directory = mkdtempSync(join(tmpdir(), 'prodj-art-net-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'output.json');
  const first = { name: 'First', address: '192.0.2.19', universe: 1 };
  const second = { name: 'Second', address: '192.0.2.18', universe: 0 };
  const fallback = { enabled: true, targets: [first] };
  const warn = () => assert.fail('Unexpected settings error');

  assert.deepEqual(readArtNetPreferences(path, fallback, warn), fallback);
  const selected = { enabled: true, targets: [first, second] };
  assert.equal(saveArtNetPreferences(path, selected, warn), true);
  assert.deepEqual(readArtNetPreferences(path, fallback, warn), selected);
  const disabled = { ...selected, enabled: false };
  assert.equal(saveArtNetPreferences(path, disabled, warn), true);
  assert.deepEqual(readArtNetPreferences(path, fallback, warn), disabled);

  writeFileSync(path, JSON.stringify({ enabled: true, targets: [first, { ...second, universe: 1 }] }));
  const warnings: string[] = [];
  assert.deepEqual(readArtNetPreferences(path, fallback, message => warnings.push(message)), { ...fallback, enabled: false });
  assert.equal(warnings.length, 1);
});
