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
import { fixtureCatalogStateSchema, type CatalogFixture } from '../domain/fixture-catalog';
import { APE_LABS_RGBW_16 } from '../domain/fixture-profile';
import { PURELIGHT_MUVY_SPOTONE_11 } from '../domain/purelight-muvy-spotone';
import { moveRigFixture, rigFixtureAddressing, rigPatchStateSchema } from '../domain/rig-patch-draft';

async function request(store: RigPatchStore, control: DmxControl, command?: unknown, catalog = false, routingUnlocked = true) {
  const incoming = Object.assign(Readable.from(command ? [JSON.stringify(command)] : []), {
    method: command ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, socket: {}
  });
  let status = 0;
  let body: unknown;
  const outgoing = { writeHead(code: number) { status = code; }, end(text?: string) {
    body = text === undefined ? undefined : JSON.parse(text);
  } };
  const req = incoming as unknown as IncomingMessage;
  const res = outgoing as unknown as ServerResponse;
  if (catalog) await store.handleCatalog(req, res);
  else await store.handle(req, res, patch => control.setPatch(patch), () => routingUnlocked);
  return { status, body };
}

const fixtures = [{ name: 'Front', positionId: 'L1', startAddress: '105', trussId: 'side' }];
const patch = { trusses: [{ id: 'side', name: 'Seitentraverse' }], fixtures };
const linkedPatch = { trusses: patch.trusses, fixtures: [{
  fixtureId: '00000000-0000-4000-8000-000000000001', positionId: 'L1', startAddress: '105', trussId: 'side'
}] };

test('fixture universes survive reload in the draft and route output only after explicit apply', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-rig-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'rig-patch.json');
  const warn = (message: string) => assert.fail(message);
  const store = new RigPatchStore(path, warn);
  const control = new DmxControl(store.outputPatch());
  const before = rigPatchStateSchema.parse((await request(store, control)).body);
  const existing = before.catalog![0];
  const first = { ...existing, universe: 0 };
  const second = { ...existing, id: '10203040-5060-4a80-9b00-123456789abc', universe: 1, preferredStartAddress: 1 };
  assert.equal((await request(store, control, {
    action: 'update', fixture: first, expectedFields: { name: existing.name, profileId: existing.profileId }
  }, true)).status, 204);
  assert.equal((await request(store, control, { action: 'create', fixture: second }, true)).status, 204);
  const reloaded = new RigPatchStore(path, warn);
  const after = rigPatchStateSchema.parse((await request(reloaded, control)).body);
  assert.deepEqual(after.catalog?.find(fixture => fixture.id === first.id), first);
  assert.deepEqual(after.catalog?.find(fixture => fixture.id === second.id), second);
  assert.equal(after.saved.fixtures.find(row => row.fixtureId === existing.id)?.universe, 0);
  assert.deepEqual(after.active, before.active);
  assert.deepEqual(reloaded.outputPatch(), control.patch);
  assert.equal((await request(reloaded, control, { action: 'apply', patch: after.saved })).status, 204);
  assert.equal(control.patch.find(spot => spot.id === 'L1')?.universe, 0);
  assert.equal((await request(reloaded, control, {
    action: 'update', fixture: { ...first, universe: 1 },
    expectedFields: { name: existing.name, profileId: existing.profileId }
  }, true)).status, 409);
  assert.equal((await request(reloaded, control, {
    action: 'update', fixture: existing, expectedFields: first
  }, true)).status, 204);
  const finalCatalog = fixtureCatalogStateSchema.parse((await request(reloaded, control, undefined, true)).body);
  assert.equal(finalCatalog.fixtures.find(fixture => fixture.id === first.id)?.universe, undefined);
});

test('two SpotOne fixtures can be placed on towers, saved and reloaded while DMX uses supported fixtures', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-rig-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'rig-patch.json');
  const warn = (message: string) => assert.fail(message);
  const store = new RigPatchStore(path, warn);
  const output = store.outputPatch();
  const control = new DmxControl(output);
  const first = { id: '10203040-5060-4a80-9b00-123456789abc', name: 'SpotOne 1',
    profileId: PURELIGHT_MUVY_SPOTONE_11.id, preferredStartAddress: 491, universe: 0 };
  const second = { ...first, id: '10203040-5060-4a80-9b00-123456789abd', name: 'SpotOne 2', preferredStartAddress: 502 };
  for (const fixture of [first, second]) {
    assert.equal((await request(store, control, { action: 'create', fixture }, true)).status, 204);
  }
  const before = rigPatchStateSchema.parse((await request(store, control)).body);
  const existing = before.catalog!.find(entry => entry.id === linkedPatch.fixtures[0].fixtureId)!;
  assert.equal((await request(store, control, { action: 'update',
    expectedFields: { name: existing.name, profileId: existing.profileId },
    fixture: { ...existing, profileId: first.profileId } }, true)).status, 409);
  const trusses = [...before.saved.trusses, ...['Left', 'Right'].map((side, index) => ({
    id: `tower-${index}`, name: `Tower ${side}`, positions: [{ id: 'Top', sourceId: 'B1' as const }]
  }))];
  let rows = before.saved.fixtures;
  for (const [index, fixture] of [first, second].entries()) {
    const result = moveRigFixture(rows, trusses, { id: fixture.id, startAddress: String(fixture.preferredStartAddress),
      ...rigFixtureAddressing(fixture) }, { trussId: `tower-${index}`, positionId: 'Top' });
    if ('error' in result) assert.fail(result.error);
    rows = result.rows;
  }
  const overlap = moveRigFixture(rows.slice(0, -1), trusses, { id: second.id, startAddress: '501',
    ...rigFixtureAddressing(second) }, { trussId: 'tower-1', positionId: 'Top' });
  assert.ok('error' in overlap && overlap.error.includes('überlappen'));
  const draft = { trusses, fixtures: rows };
  assert.equal((await request(store, control, { action: 'save', patch: draft, expectedSaved: before.saved })).status, 204);
  const reloaded = new RigPatchStore(path, warn);
  const after = rigPatchStateSchema.parse((await request(reloaded, control)).body);
  assert.deepEqual(after.saved.fixtures.slice(-2).map(row => [row.trussId, row.positionId, row.startAddress, row.universe, row.profileId]), [
    ['tower-0', 'Top', '491', 0, first.profileId],
    ['tower-1', 'Top', '502', 0, second.profileId]
  ]);
  assert.deepEqual(after.active, before.active);
  assert.equal((await request(reloaded, control, { action: 'apply', patch: after.saved })).status, 204);
  const applied = rigPatchStateSchema.parse((await request(reloaded, control)).body);
  assert.deepEqual(applied.saved, after.saved);
  assert.deepEqual(applied.active.fixtures, before.active.fixtures);
  assert.deepEqual(control.patch, output);

  const firstAim = { pan: 0x1829, tilt: 0x3a4b };
  const secondAim = { pan: 0x4567, tilt: 0x2468 };
  for (const [fixture, frontAim] of [[first, firstAim], [second, secondAim]] as const) {
    assert.equal((await request(reloaded, control, {
      action: 'update', expectedFields: fixture, fixture: { ...fixture, frontAim }
    }, true)).status, 204);
  }
  const calibrated = rigPatchStateSchema.parse((await request(reloaded, control)).body);
  assert.deepEqual(calibrated.saved.fixtures.slice(-2).map(row => row.frontAim), [firstAim, secondAim]);
  assert.deepEqual(control.patch, output);
  const apply = { action: 'apply', patch: calibrated.saved, expectedSaved: calibrated.saved };
  assert.equal((await request(reloaded, control, apply, false, false)).status, 423);
  assert.deepEqual(control.patch, output);
  assert.equal((await request(reloaded, control, apply)).status, 204);
  const spots = control.patch.slice(-2);
  assert.deepEqual(spots.map(row => [row.id, row.startAddress, row.universe, row.spotOneAim]), [
    [first.id, 491, 0, firstAim], [second.id, 502, 0, secondAim]
  ]);
  assert.deepEqual(new RigPatchStore(path, warn).outputPatch(), control.patch);

  // Each movement target is saved independently. A live output locks both changes.
  let previousFixture = { ...first, frontAim: firstAim };
  for (const changedAim of [{ ...firstAim, lowerTilt: 0 }, { ...firstAim, lowerTilt: 0, panTarget: 0x2000, panTilt: 0x2000 }]) {
    const changed = { ...first, frontAim: changedAim };
    assert.equal((await request(reloaded, control, {
      action: 'update', expectedFields: previousFixture, fixture: changed
    }, true)).status, 204);
    const finalReload = new RigPatchStore(path, warn);
    assert.deepEqual(finalReload.outputPatch(), control.patch);
    const updated = rigPatchStateSchema.parse((await request(finalReload, control)).body);
    assert.deepEqual(updated.saved.fixtures.find(row => row.fixtureId === first.id)?.frontAim, changedAim);
    const applySweep = { action: 'apply', patch: updated.saved, expectedSaved: updated.saved };
    assert.equal((await request(reloaded, control, applySweep, false, false)).status, 423);
    assert.equal((await request(reloaded, control, applySweep)).status, 204);
    assert.deepEqual(control.patch.find(row => row.id === first.id)?.spotOneAim, changedAim);
    previousFixture = changed;
  }
});

test('an empty truss can be saved before adding a position and assigning a fixture', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-rig-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'rig-patch.json');
  const warn = (message: string) => assert.fail(message);
  const store = new RigPatchStore(path, warn);
  const control = new DmxControl(store.outputPatch());
  const before = rigPatchStateSchema.parse((await request(store, control)).body);
  const truss = { id: 'side', name: 'Backtruss 2' };
  const emptyDraft = { ...before.saved, trusses: [...before.saved.trusses, truss] };
  assert.equal((await request(store, control, { action: 'save', patch: emptyDraft, expectedSaved: before.saved })).status, 204);

  const reloaded = new RigPatchStore(path, warn);
  const state = rigPatchStateSchema.parse((await request(reloaded, control)).body);
  assert.deepEqual(state.saved, emptyDraft);
  assert.deepEqual(state.active, before.active);
  const position = { id: 'Mitte', sourceId: 'B1' };
  const draft = { ...state.saved, trusses: [...before.saved.trusses, { ...truss, positions: [position] }] };
  assert.equal((await request(reloaded, control, { action: 'save', patch: draft, expectedSaved: state.saved })).status, 204);
  const fixtures = state.saved.fixtures.map((fixture, index) => index === 0
    ? { ...fixture, trussId: truss.id, positionId: position.id } : fixture);
  const placement = { ...draft, fixtures };
  assert.equal((await request(reloaded, control, { action: 'save', patch: placement, expectedSaved: draft })).status, 204);
  const after = rigPatchStateSchema.parse((await request(reloaded, control)).body);
  assert.deepEqual(after.saved, placement);
  assert.deepEqual(after.active, before.active);
});

test('fixtures sharing a custom truss position keep separate DMX addresses after explicit apply', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-rig-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'rig-patch.json');
  const warn = (message: string) => assert.fail(message);
  const store = new RigPatchStore(path, warn);
  const control = new DmxControl(store.outputPatch());
  const position = { id: 'Mitte', sourceId: 'B1' };
  const first = { ...linkedPatch.fixtures[0], positionId: position.id, startAddress: '161' };
  const second = { ...first, fixtureId: '00000000-0000-4000-8000-000000000002', startAddress: '169' };
  const custom = {
    trusses: [{ ...linkedPatch.trusses[0], positions: [position] }, { id: 'other', name: 'Weitere Traverse' }],
    fixtures: [first, second]
  };
  const wrongTruss = { ...custom, fixtures: [first, { ...second, trussId: 'other' }] };
  const duplicate = { ...custom, trusses: [{ ...custom.trusses[0], positions: [position, { ...position, id: 'mitte' }] }] };
  const overlapping = { ...custom, fixtures: [first, { ...second, startAddress: '168' }] };
  for (const invalid of [wrongTruss, duplicate, overlapping]) {
    assert.equal((await request(store, control, { action: 'save', patch: invalid })).status, 400);
  }
  assert.equal((await request(store, control, { action: 'save', patch: custom })).status, 204);
  const reloaded = new RigPatchStore(path, warn);
  const { saved, active } = rigPatchStateSchema.parse((await request(reloaded, control)).body);
  assert.deepEqual(saved, custom);
  assert.ok(active.fixtures.every(fixture => fixture.positionId !== position.id));
  assert.equal((await request(reloaded, control, { action: 'apply', patch: saved })).status, 204);
  assert.deepEqual(control.patch, [first, second].map((fixture, automaticSlot) => ({
    automaticSlot, id: fixture.fixtureId, positionName: position.id, sourceId: position.sourceId, startAddress: Number(fixture.startAddress)
  })));
  const frame = control.frame(() => ({ spots: [{ id: 'B1', intensity: 1, color: [0, 1, 0, 0] }] }));
  assert.deepEqual([...frame.subarray(160, 176)], [0, 0, 255, 255, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 0, 0]);
});

test('trusses can each have a Mitte position with their own fixture and light signal', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-rig-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'rig-patch.json');
  const warn = (message: string) => assert.fail(message);
  const store = new RigPatchStore(path, warn);
  const control = new DmxControl(store.outputPatch());
  const before = rigPatchStateSchema.parse((await request(store, control)).body);
  const patch = {
    trusses: [
      { id: 'middle', name: 'Midtruss', positions: [{ id: 'Mitte', sourceId: 'B1' }] },
      { id: 'back-2', name: 'Backtruss 2', positions: [{ id: 'Mitte', sourceId: 'B2' }] },
    ],
    fixtures: [
      { ...before.saved.fixtures[0], trussId: 'middle', positionId: 'Mitte' },
      { ...before.saved.fixtures[1], trussId: 'back-2', positionId: 'Mitte' },
    ],
  };
  assert.equal((await request(store, control, { action: 'save', patch, expectedSaved: before.saved })).status, 204);
  const reloaded = new RigPatchStore(path, warn);
  const state = rigPatchStateSchema.parse((await request(reloaded, control)).body);
  assert.deepEqual(state.saved, patch);
  assert.deepEqual(state.active, before.active);
  assert.equal((await request(reloaded, control, { action: 'apply', patch: state.saved, expectedSaved: state.saved })).status, 204);
  assert.deepEqual(control.patch.map(row => row.automaticSlot), [0, 4]);
  assert.deepEqual(control.patch.map(({ id, sourceId, positionName }) => [id, sourceId, positionName]), [
    [patch.fixtures[0].fixtureId, 'B1', 'Mitte'],
    [patch.fixtures[1].fixtureId, 'B2', 'Mitte'],
  ]);
});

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
  assert.deepEqual(rigPatchStateSchema.parse(stored.body).saved, linkedPatch);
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
  const restartedState = rigPatchStateSchema.parse((await request(restarted, control)).body);
  assert.deepEqual(restartedState.saved, linkedPatch);
  assert.deepEqual(restartedState.active, linkedPatch);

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
  const frontId = '00000000-0000-4000-8000-000000000005';
  const backId = '00000000-0000-4000-8000-000000000009';
  const profileId = APE_LABS_RGBW_16.id;
  assert.deepEqual((await request(store, control)).body, {
    saved: { trusses, fixtures: [{ positionId: 'R1', startAddress: '151', trussId: 'front', fixtureId: frontId }] },
    active: { trusses, fixtures: [{ positionId: 'B1', startAddress: '201', trussId: 'back', fixtureId: backId }] },
    catalog: [{ id: frontId, name: front.name, profileId }, { id: backId, name: back.name, profileId }]
  });
  assert.deepEqual(control.patch, [{ id: 'B1', startAddress: 201 }]);
});

test('the local catalog seeds existing fixtures and protects saved and active placements across reloads', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-catalog-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, '.local', 'rig-patch.json');
  const warn = (message: string) => assert.fail(message);
  const store = new RigPatchStore(path, warn);
  const control = new DmxControl(store.outputPatch());
  const catalog = async (target: RigPatchStore) => fixtureCatalogStateSchema.parse((await request(target, control, undefined, true)).body);
  const initial = await catalog(store);
  assert.equal(initial.fixtures.length, 12);
  assert.equal(initial.placedIds.length, 12);
  assert.deepEqual(await catalog(new RigPatchStore(path, warn)), initial);
  const fixture: CatalogFixture = {
    id: 'f04b70c3-9c2d-44fc-b7e8-4977d0cf06fc', name: 'Ersatz', profileId: APE_LABS_RGBW_16.id
  };
  assert.equal((await request(store, control, { action: 'create', fixture }, true)).status, 204);
  const reloaded = new RigPatchStore(path, warn);
  assert.deepEqual((await catalog(reloaded)).fixtures.at(-1), fixture);

  const { saved } = rigPatchStateSchema.parse((await request(reloaded, control)).body);
  const placement = { ...saved, fixtures: [{ ...saved.fixtures[0], fixtureId: fixture.id }] };
  const erase = { action: 'remove', id: fixture.id };
  assert.equal((await request(reloaded, control, { action: 'save', patch: placement })).status, 204);
  assert.equal((await request(reloaded, control, erase, true)).status, 409);
  assert.equal((await request(reloaded, control, { action: 'apply', patch: placement })).status, 204);
  assert.equal((await request(reloaded, control, {
    action: 'update', fixture: { ...fixture, name: 'Reserve' }, expectedFields: fixture
  }, true)).status, 204);
  assert.equal((await catalog(reloaded)).fixtures.at(-1)?.name, 'Reserve');
  assert.equal(rigPatchStateSchema.parse((await request(reloaded, control)).body).active.fixtures[0]?.fixtureId, fixture.id);
  assert.equal((await request(reloaded, control, { action: 'save', patch: saved })).status, 204);
  assert.equal((await request(reloaded, control, erase, true)).status, 409);
  assert.equal((await request(reloaded, control, { action: 'apply', patch: saved })).status, 204);
  assert.equal((await request(reloaded, control, erase, true)).status, 204);
  assert.equal((await request(reloaded, control, { action: 'apply', patch: placement })).status, 409);
  assert.deepEqual(await catalog(new RigPatchStore(path, warn)), initial);
});

test('editing a catalog fixture updates only its saved DMX address and rejects invalid or stale changes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-catalog-address-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'rig-patch.json');
  const warn = (message: string) => assert.fail(message);
  const store = new RigPatchStore(path, warn);
  const original = store.outputPatch();
  const control = new DmxControl(original);
  const state = rigPatchStateSchema.parse((await request(store, control)).body);
  const fixture = state.catalog![0];
  const update = (previous: string, value: string, expectedFields = fixture) => request(store, control, {
    action: 'update-address', fixture: { ...fixture, name: 'Neue Bezeichnung' }, expectedFields, address: { previous, value }
  }, true);

  assert.equal((await update('1', '9')).status, 422);
  assert.equal((await update('1', '506')).status, 422);
  assert.equal((await update('2', '105')).status, 409);
  assert.deepEqual(rigPatchStateSchema.parse((await request(store, control)).body), state);
  assert.equal((await update('1', '0105')).status, 204);
  assert.equal((await update('1', '113', { ...fixture, name: 'Neue Bezeichnung' })).status, 409);
  assert.equal((await request(store, control, { action: 'apply', patch: state.saved, expectedSaved: state.saved })).status, 409);

  const reloaded = new RigPatchStore(path, warn);
  const persisted = rigPatchStateSchema.parse((await request(reloaded, control)).body);
  assert.deepEqual(persisted.active, state.active);
  assert.deepEqual(reloaded.outputPatch(), original);
  assert.deepEqual(persisted.catalog?.[0], { ...fixture, name: 'Neue Bezeichnung' });
  assert.deepEqual(persisted.saved.fixtures[0], { ...state.saved.fixtures[0], startAddress: '105' });
  assert.deepEqual(persisted.saved.fixtures.slice(1), state.saved.fixtures.slice(1));
});

test('a concurrent rename blocks stale address edits without changing the saved or active patch', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-catalog-rename-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new RigPatchStore(join(dir, 'rig-patch.json'), message => assert.fail(message));
  const control = new DmxControl(store.outputPatch());
  const initial = rigPatchStateSchema.parse((await request(store, control)).body);
  const fixture = initial.catalog![0];
  const renamed = { ...fixture, name: 'Neuer Name' };
  assert.equal((await request(store, control, {
    action: 'update', fixture: renamed, expectedFields: fixture
  }, true)).status, 204);
  const stale = { action: 'update-address', fixture, expectedFields: fixture, address: { previous: '1', value: '161' } };
  assert.equal((await request(store, control, stale, true)).status, 409);
  const unchanged = rigPatchStateSchema.parse((await request(store, control)).body);
  assert.deepEqual(unchanged.saved, initial.saved);
  assert.deepEqual(unchanged.active, initial.active);
  assert.deepEqual(unchanged.catalog?.[0], renamed);

  assert.equal((await request(store, control, { ...stale, fixture: renamed, expectedFields: renamed }, true)).status, 204);
  const updated = rigPatchStateSchema.parse((await request(store, control)).body);
  assert.equal(updated.saved.fixtures[0].startAddress, '161');
  assert.deepEqual(updated.active, initial.active);
  assert.deepEqual(updated.catalog?.[0], renamed);
});

test('saving and applying a layout-only change advances the preview revision even with identical DMX addresses', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-rig-revision-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new RigPatchStore(join(dir, 'rig-patch.json'), message => assert.fail(message));
  const control = new DmxControl(store.outputPatch());
  const activeOutput = store.outputPatch();
  const initial = rigPatchStateSchema.parse((await request(store, control)).body);
  const patch = {
    trusses: [...initial.saved.trusses, { id: 'middle', name: 'Midtruss' }],
    fixtures: [{ ...initial.saved.fixtures[0], trussId: 'middle' }, ...initial.saved.fixtures.slice(1)]
  };
  const initialRevision = store.revision;
  assert.equal((await request(store, control, { action: 'save', patch })).status, 204);
  const draftRevision = store.revision;
  assert.notEqual(draftRevision, initialRevision);
  assert.equal((await request(store, control, { action: 'save', patch })).status, 204);
  assert.equal(store.revision, draftRevision);
  assert.equal((await request(store, control, { action: 'apply', patch })).status, 204);
  assert.notEqual(store.revision, draftRevision);
  assert.deepEqual(store.outputPatch(), activeOutput);
});

test('a fixture can be created with a start address without changing either patch', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-catalog-create-address-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'rig-patch.json');
  const warn = (message: string) => assert.fail(message);
  const store = new RigPatchStore(path, warn);
  const control = new DmxControl(store.outputPatch());
  const before = rigPatchStateSchema.parse((await request(store, control)).body);
  const fixture = {
    id: 'f04b70c3-9c2d-44fc-b7e8-4977d0cf06fc',
    name: 'Reserve',
    profileId: APE_LABS_RGBW_16.id,
    preferredStartAddress: 505
  };
  assert.equal((await request(store, control, {
    action: 'create', fixture: { ...fixture, preferredStartAddress: 506 }
  }, true)).status, 400);
  assert.equal((await request(store, control, { action: 'create', fixture }, true)).status, 204);
  const after = rigPatchStateSchema.parse((await request(new RigPatchStore(path, warn), control)).body);
  assert.deepEqual(after.catalog?.at(-1), fixture);
  assert.deepEqual(after.saved, before.saved);
  assert.deepEqual(after.active, before.active);
});

test('an unplaced fixture retains its optional start address and name across reloads without changing the patch', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-catalog-preferred-address-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'rig-patch.json');
  const warn = (message: string) => assert.fail(message);
  const store = new RigPatchStore(path, warn);
  const control = new DmxControl(store.outputPatch());
  const fixture = { id: 'f04b70c3-9c2d-44fc-b7e8-4977d0cf06fc', name: 'Frei', profileId: APE_LABS_RGBW_16.id };
  const catalogCommand = (command: object) => request(store, control, command, true);
  assert.equal((await catalogCommand({ action: 'create', fixture })).status, 204);
  const before = rigPatchStateSchema.parse((await request(store, control)).body);
  const renamed = { ...fixture, name: 'Reserve', preferredStartAddress: 105 };
  const setAddress = { action: 'update-preferred-address', fixture: renamed, expectedFields: fixture, previous: null };
  assert.equal((await catalogCommand({ ...setAddress, fixture: { ...renamed, preferredStartAddress: 506 } })).status, 400);
  assert.equal((await catalogCommand(setAddress)).status, 204);
  assert.equal((await catalogCommand(setAddress)).status, 409);

  const after = rigPatchStateSchema.parse((await request(new RigPatchStore(path, warn), control)).body);
  assert.deepEqual(after.saved, before.saved);
  assert.deepEqual(after.active, before.active);
  assert.deepEqual(after.catalog?.at(-1), renamed);

  const nameOnly = { ...fixture, name: 'Reserve links' };
  assert.equal((await catalogCommand({ action: 'update', fixture: nameOnly, expectedFields: renamed })).status, 204);
  const withPreference = rigPatchStateSchema.parse((await request(store, control)).body);
  assert.deepEqual(withPreference.catalog?.at(-1), { ...nameOnly, preferredStartAddress: 105 });
  assert.equal((await catalogCommand({ action: 'update-preferred-address', fixture: nameOnly, expectedFields: nameOnly, previous: 105 })).status, 204);
  const cleared = rigPatchStateSchema.parse((await request(store, control)).body);
  assert.deepEqual(cleared.catalog?.at(-1), nameOnly);

  const placement = { ...before.saved, fixtures: [{ ...before.saved.fixtures[0], fixtureId: fixture.id }] };
  assert.equal((await request(store, control, { action: 'save', patch: placement })).status, 204);
  assert.equal((await catalogCommand(setAddress)).status, 409);
});
