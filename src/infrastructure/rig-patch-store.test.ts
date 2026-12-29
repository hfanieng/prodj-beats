import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { DmxControl } from '../application/dmx-control';
import { outputPreview } from '../application/lighting-preview';
import { LightingOutput } from './lighting-output';
import { RigPatchStore } from './rig-patch-store';

async function request(store: RigPatchStore, control: DmxControl, command?: unknown) {
  const incoming = Object.assign(Readable.from(command ? [JSON.stringify(command)] : []), {
    method: command ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, socket: {}
  });
  let status = 0;
  let body: unknown;
  const outgoing = { writeHead(code: number) { status = code; }, end(text?: string) {
    body = text === undefined ? undefined : JSON.parse(text);
  } };
  await store.handle(incoming as unknown as IncomingMessage, outgoing as unknown as ServerResponse,
    patch => control.setPatch(patch));
  return { status, body };
}

const fixtures = [{ name: 'Front', positionId: 'L1', startAddress: '105', trussId: 'side' }];
const patch = { trusses: [{ id: 'side', name: 'Seitentraverse' }], fixtures };

test('a saved draft survives reload while explicit apply changes manual, automatic and preview output', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-rig-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, '.local', 'rig-patch.json');
  const unexpectedWarning = (message: string) => assert.fail(message);
  const store = new RigPatchStore(path, unexpectedWarning);
  const control = new DmxControl(store.outputPatch());
  control.apply({ type: 'mode', value: 'manual' });
  control.apply({ type: 'level', target: 'L1', parameter: 'red', value: 100 });
  assert.equal(control.frame(() => ({ spots: [] }))[0], 255);
  assert.equal((await request(store, control, { action: 'save', patch })).status, 204);
  const reloaded = new RigPatchStore(path, unexpectedWarning);
  const stored = await request(reloaded, control);
  assert.equal(stored.status, 200);
  assert.deepEqual((stored.body as { saved: unknown }).saved, patch);
  assert.equal(reloaded.outputPatch()[0].startAddress, 1);
  assert.equal(control.frame(() => ({ spots: [] }))[0], 255);

  const overlap = { ...patch, fixtures: [...fixtures, { name: 'Overlap', positionId: 'R1', startAddress: '106', trussId: 'side' }] };
  const unassigned = { ...patch, trusses: [] };
  assert.equal((await request(reloaded, control, { action: 'apply', patch: overlap })).status, 400);
  assert.equal((await request(reloaded, control, { action: 'apply', patch: unassigned })).status, 400);
  assert.deepEqual(await request(reloaded, control), stored);
  assert.equal((await request(reloaded, control, { action: 'apply', patch })).status, 204);
  const restarted = new RigPatchStore(path, unexpectedWarning);
  assert.deepEqual(restarted.outputPatch(), [{ id: 'L1', startAddress: 105 }]);
  assert.deepEqual((await request(restarted, control)).body, { saved: patch, active: patch });

  const sent: Uint8Array[] = [];
  const output = await LightingOutput.open({}, async () => ({
    async send(_universe, data) { sent.push(data); }, async close() {}
  }), undefined, () => control.patch);
  t.after(() => output.close());
  assert.equal(output.status().state, 'disabled');
  const manual = control.frame(() => ({ spots: [] }));
  assert.deepEqual([...manual.subarray(104, 112)], [255, 255, 0, 0, 0, 0, 0, 0]);
  assert.ok(manual.subarray(0, 104).every(value => value === 0));
  await output.send(0, manual);
  assert.equal(sent.length, 1);
  assert.deepEqual(output.monitorStatus().lastFrame, [{ id: 'L1', startAddress: 105, values: [65535, 0, 0, 0] }]);
  const preview = outputPreview(output.status());
  assert.equal(preview.source, 'local');
  assert.deepEqual('patch' in preview && preview.patch, [{ id: 'L1', startAddress: 105 }]);
  const reported = { ...output.status(), state: 'sending' as const, sentFrames: 1, lastSentMs: 1,
    lastFrame: output.monitorStatus().lastFrame };
  const sentPreview = outputPreview(reported);
  assert.equal(sentPreview.source, 'sent');
  assert.deepEqual(sentPreview.source === 'sent' && sentPreview.values.get('L1'), [65535, 0, 0, 0]);
  assert.equal(outputPreview({ ...reported, lastFrame: [{ id: 'L1', startAddress: 1, values: [65535, 0, 0, 0] }] }).source, 'missing');

  control.apply({ type: 'mode', value: 'automatic' });
  const automatic = control.frame(() => ({ spots: [
    { id: 'L1', intensity: 1, color: [0, 1, 0, 0] },
    { id: 'B1', intensity: 1, color: [1, 0, 0, 0] }
  ] }));
  assert.deepEqual([...automatic.subarray(104, 112)], [0, 0, 255, 255, 0, 0, 0, 0]);
  assert.equal(automatic.filter(Boolean).length, 2);
});

test('a failed local write does not activate or report the new patch as saved', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-rig-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const parent = join(dir, '.local');
  const warnings: string[] = [];
  const store = new RigPatchStore(join(parent, 'rig-patch.json'), message => warnings.push(message));
  const control = new DmxControl(store.outputPatch());
  const previous = await request(store, control);
  writeFileSync(parent, 'blocks creation of the patch directory');
  assert.equal((await request(store, control, { action: 'apply', patch })).status, 500);
  assert.deepEqual(await request(store, control), previous);
  assert.equal(control.patch[0].startAddress, 1);
  assert.equal(warnings.length, 1);
});

test('a legacy patch retains its saved and active addresses while gaining default truss assignments', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-rig-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'rig-patch.json');
  const front = { name: 'F', positionId: 'R1', startAddress: '151' };
  const back = { name: 'B', positionId: 'B1', startAddress: '201' };
  writeFileSync(path, JSON.stringify({ saved: [front], active: [back] }));
  const store = new RigPatchStore(path, message => assert.fail(message));
  const control = new DmxControl(store.outputPatch());
  const trusses = [{ id: 'front', name: 'Fronttruss' }, { id: 'back', name: 'Backtruss' }];
  assert.deepEqual((await request(store, control)).body, {
    saved: { trusses, fixtures: [{ ...front, trussId: 'front' }] },
    active: { trusses, fixtures: [{ ...back, trussId: 'back' }] }
  });
  assert.deepEqual(control.patch, [{ id: 'B1', startAddress: 201 }]);
});
