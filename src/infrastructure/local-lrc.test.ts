import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readLocalLrc } from './local-lrc';

test('reads only regular LRC files directly in the configured folder and keeps valid files alongside invalid ones', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'prodj-lrc-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const lrc = '[00:00.250]Testsignal';
  writeFileSync(join(directory, 'valid.LRC'), lrc);
  writeFileSync(join(directory, 'ignored.txt'), lrc);
  mkdirSync(join(directory, 'nested'));
  writeFileSync(join(directory, 'nested', 'ignored.lrc'), lrc);
  symlinkSync('valid.LRC', join(directory, 'link.lrc'));
  writeFileSync(join(directory, 'bad.lrc'), 'Ohne Zeitmarken');
  writeFileSync(join(directory, 'encoding.lrc'), Buffer.from([0xff]));

  const result = await readLocalLrc({ PRODJ_LRC_DIR: directory });
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.files.toSorted((a, b) => a.name.localeCompare(b.name)), [
    { name: 'bad.lrc', status: 'invalid', reason: 'no-timestamps' },
    { name: 'encoding.lrc', status: 'invalid-encoding' },
    { name: 'valid.LRC', status: 'ready', metadata: {}, lines: [{ timeMs: 250, text: 'Testsignal' }] }
  ]);
});

test('distinguishes a missing folder, an empty folder and a path that is not a folder', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'prodj-lrc-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  assert.deepEqual(await readLocalLrc({ PRODJ_LRC_DIR: join(directory, 'missing') }), { status: 'missing' });
  assert.deepEqual(await readLocalLrc({ PRODJ_LRC_DIR: directory }), { status: 'ready', files: [] });
  const file = join(directory, 'file');
  writeFileSync(file, '');
  assert.deepEqual(await readLocalLrc({ PRODJ_LRC_DIR: file }), { status: 'unreadable' });
});
