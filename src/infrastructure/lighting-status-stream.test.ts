import { movingHeadProjection, observePreview, outputPreview, previewTimeoutMs, rigPreview } from '../application/lighting-preview';
import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { LightingStatusStream } from './lighting-status-stream';
import type { LightingOutputStatus } from '../domain/lighting-output-status';
import { observeLightingOutput } from './lighting-status-source';
import { APE_LABS_RGBW_16, apeLabsSentPreviewRgb } from '../domain/fixture-profile';
import { decodeMonitorUniverse } from '../domain/lighting-patch';

const status: LightingOutputStatus = { transport: 'art-net', device: 'Showtec', address: '192.0.2.19', universe: 1,
  state: 'sending', sentFrames: 1, lastSentMs: 100, error: null, lastFrame: decodeMonitorUniverse(new Uint8Array(512)) };

test('rig preview distinguishes fixtures sharing one position in the draft and active patch', () => {
  const trusses = [{ id: 'middle', name: 'Midtruss', positions: [{ id: 'Mitte', sourceId: 'L1' as const }] }];
  const fixtures = [
    { fixtureId: 'fixture-1', name: 'M1', positionId: 'Mitte', trussId: 'middle', startAddress: '161' },
    { fixtureId: 'fixture-2', name: 'M2', positionId: 'Mitte', trussId: 'middle', startAddress: '169' }
  ];
  const saved = { trusses, fixtures };
  const catalog = [{ id: 'fixture-1', name: 'M1 aus Katalog', profileId: APE_LABS_RGBW_16.id }];
  const [result] = rigPreview({ saved, active: { trusses, fixtures: fixtures.slice(0, 1) }, catalog });
  assert.equal(result.name, 'Midtruss');
  assert.deepEqual(result.direct, [{
    positionId: 'Mitte', status: 'shared', fixtures: [
      { fixtureKey: 'fixture-1', outputId: 'fixture-1', label: 'M1 aus Katalog', sourceId: 'L1', startAddress: 161, status: 'shared' },
      { fixtureKey: 'fixture-2', outputId: 'fixture-2', label: 'M2', sourceId: 'L1', startAddress: 169, status: 'draft' },
    ],
  }]);
  assert.deepEqual(rigPreview({ saved, active: saved })[0].direct[0].fixtures.map(fixture => fixture.status), ['shared', 'shared']);
});

test('rig preview preserves empty positions and shows both sides of moves and address changes', () => {
  const front = { id: 'front', name: 'Fronttruss' };
  const back = { id: 'back', name: 'Backtruss' };
  const side = { id: 'side', name: 'Side', positions: [
    { id: 'Seitlich', sourceId: 'R1' as const }, { id: 'Frei', sourceId: 'L1' as const }
  ] };
  const former = { id: 'old', name: 'Old' };
  const first = { fixtureId: 'first', positionId: 'L1', trussId: 'front', startAddress: '1' };
  const second = { fixtureId: 'second', positionId: 'B1', trussId: 'back', startAddress: '65' };
  const saved = { trusses: [{ ...front, name: 'Front neu' }, back, side], fixtures: [
    { ...first, trussId: 'side', positionId: 'Seitlich' }, { ...second, startAddress: '97' }
  ] };
  const active = { trusses: [front, back, former], fixtures: [first, second] };
  const [frontView, sideView, oldView, backView] = rigPreview({ saved, active });
  assert.deepEqual([frontView.status, sideView.status, oldView.status, backView.status], ['changed', 'draft', 'active', 'shared']);
  const left = frontView.areas[0].fixtures;
  assert.deepEqual(left.map(position => position.positionId), ['L1', 'L2', 'L3', 'L4']);
  assert.deepEqual(left[0].fixtures.map(fixture => [fixture.outputId, fixture.status]), [['L1', 'active']]);
  assert.deepEqual(sideView.direct[0].fixtures.map(fixture => [fixture.outputId, fixture.sourceId, fixture.status]), [['first', 'R1', 'draft']]);
  assert.deepEqual(sideView.direct[1], { positionId: 'Frei', status: 'draft', fixtures: [] });
  assert.deepEqual(backView.direct[0].fixtures.map(fixture => [fixture.startAddress, fixture.status]), [[97, 'draft'], [65, 'active']]);
});

test('rig preview still shows standard and reported output when the rig is unavailable', () => {
  const [front, back] = rigPreview(undefined);
  assert.equal(front.areas[1].fixtures[0].fixtures[0].outputId, 'R1');
  assert.equal(back.direct[3].fixtures[0].startAddress, 89);
  const list = rigPreview(undefined, [{ id: 'custom-fixture', positionName: 'Mitte', sourceId: 'B1', startAddress: 161 }]);
  assert.deepEqual(list.find(truss => truss.id === 'other')?.direct[0].fixtures.map(fixture =>
    [fixture.outputId, fixture.sourceId, fixture.startAddress, fixture.status]), [['custom-fixture', 'B1', 161, 'shared']]);
});

class Response extends EventEmitter {
  frames: string[] = [];
  writable = true;
  ended = false;
  headers: unknown;
  writeHead(_code: number, headers: unknown) { this.headers = headers; }
  flushHeaders() {}
  write(value: string) { this.frames.push(value); return this.writable; }
  end() { this.ended = true; this.emit('close'); }
  asResponse() { return this as unknown as ServerResponse; }
}

test('SSE sends initial status, complete frames, deduplicates and cleans up clients', () => {
  const stream = new LightingStatusStream();
  const client = new Response();
  stream.connect(client.asResponse(), status);
  stream.publish({ ...status, sentFrames: 2 });
  stream.publish({ ...status, sentFrames: 2 });
  assert.equal(client.frames.length, 2);
  assert.match(client.frames[1]!, /^data: .*\n\n$/);
  assert.equal(JSON.parse(client.frames[1]!.slice(6)).sentFrames, 2);
  client.emit('close');
  stream.publish({ ...status, sentFrames: 3 });
  assert.equal(client.frames.length, 2);
  const second = new Response(); stream.connect(second.asResponse(), status);
  stream.close(); stream.close();
  assert.ok(second.ended);
  assert.equal(second.listenerCount('drain'), 0);
});

test('backpressure retains only the newest pending frame without blocking other readers', () => {
  const stream = new LightingStatusStream();
  const slow = new Response(); slow.writable = false;
  const fast = new Response();
  stream.connect(slow.asResponse(), status); stream.connect(fast.asResponse(), status);
  for (let i = 2; i <= 100; i++) stream.publish({ ...status, sentFrames: i });
  assert.equal(slow.frames.length, 1);
  assert.equal(fast.frames.length, 100);
  slow.writable = true; slow.emit('drain');
  assert.equal(slow.frames.length, 2);
  assert.equal(JSON.parse(slow.frames[1]!.slice(6)).sentFrames, 100);
  stream.close();
});

test('browser SSE validates frames, clears disconnected data, resumes and closes without late updates', () => {
  const updates: (LightingOutputStatus | null)[] = [];
  const source = { onmessage: null as EventSource['onmessage'], onerror: null as EventSource['onerror'], close() { closed++; } };
  let closed = 0;
  const stop = observeLightingOutput(value => updates.push(value), url => {
    assert.equal(url, '/api/lighting-output/events'); return source as EventSource;
  });
  const message = source.onmessage!;
  const deliver = (data: string) => message.call(source as EventSource, { data } as MessageEvent);
  deliver(JSON.stringify(status));
  assert.equal(updates.at(-1)!.sentFrames, 1);
  const rigRevision = '00000000-0000-4000-8000-000000000001';
  deliver(JSON.stringify({ ...status, rigRevision }));
  assert.equal(updates.at(-1)?.rigRevision, rigRevision);
  const djayInput = { deckLevelsDb: [-9, -300, null, null], crossfader: 0.75, deck1: { section: 'Verse', nextSection: 'Chorus' } };
  deliver(JSON.stringify({ ...status, djayInput }));
  assert.deepEqual(updates.at(-1)?.djayInput, djayInput);
  deliver(JSON.stringify({ ...status, djayInput: { ...djayInput, crossfader: -1 } }));
  assert.equal(updates.at(-1), null);
  deliver('{broken'); assert.equal(updates.at(-1), null);
  deliver(JSON.stringify({ ...status, lastFrame: [{ id: 'L1', startAddress: 1, values: [65536, 0, 0, 0] }] }));
  assert.equal(updates.at(-1), null);
  deliver(JSON.stringify(status));
  source.onerror!.call(source as EventSource, {} as Event); assert.equal(updates.at(-1), null);
  deliver(JSON.stringify(status)); assert.ok(updates.at(-1));
  stop(); const length = updates.length; deliver(JSON.stringify(status));
  assert.equal(updates.length, length); assert.equal(closed, 1);
});

test('sent-frame display uses exact quantized values without a second dimmer application', () => {
  assert.deepEqual(apeLabsSentPreviewRgb([65535, 0, 0, 0]), [255, 0, 0]);
  assert.deepEqual(apeLabsSentPreviewRgb([0, 32768, 0, 0]), [0, 188, 0]);
  assert.deepEqual(apeLabsSentPreviewRgb([0, 0, 65535, 0]), [0, 0, 255]);
  assert.deepEqual(apeLabsSentPreviewRgb([0, 0, 0, 0]), [0, 0, 0]);
});

test('preview accepts complete snapshots on late join and rejects stale or mismatched patches', () => {
  const frame = status.lastFrame!;
  const late = outputPreview({ ...status, sentFrames: 65000, lastFrame: [...frame].reverse() });
  assert.equal(late.source, 'sent');
  assert.equal(late.values.size, 12);
  assert.equal(outputPreview({ ...status, state: 'disabled' }).source, 'local');
  assert.equal(outputPreview({ ...status, state: 'ready' }).source, 'waiting');
  assert.equal(outputPreview({ ...status, state: 'error' }).source, 'missing');
  assert.equal(outputPreview({ ...status, frameStale: true }).source, 'stale');
  assert.equal(outputPreview({ ...status, lastFrame: null }).source, 'missing');
  assert.equal(outputPreview({ ...status, lastFrame: [...frame.slice(1), frame[1]!] }).source, 'missing');
  assert.equal(outputPreview({ ...status, lastFrame: [{ ...frame[0]!, id: 'B4' }, ...frame.slice(1)] }).source, 'missing');
});

test('preview expires without new sends, reconnects and cleans up its timer', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const updates: string[] = [];
  const revisions: string[] = [];
  let receive!: (value: LightingOutputStatus | null) => void;
  let closed = false;
  const stop = observePreview(callback => {
    receive = callback;
    return () => { closed = true; };
  }, preview => updates.push(preview.source), revision => revisions.push(revision));
  receive({ ...status, rigRevision: 'initial' });
  t.mock.timers.tick(previewTimeoutMs - 1);
  receive({ ...status, rigRevision: 'new-layout' });
  receive({ ...status, rigRevision: 'new-layout' });
  assert.deepEqual(updates, ['sent']);
  assert.deepEqual(revisions, ['initial', 'new-layout']);
  t.mock.timers.tick(1);
  receive(status);
  assert.deepEqual(updates, ['sent', 'stale']);
  receive({ ...status, lastSentMs: 200, sentFrames: 2 });
  receive(null);
  receive(status);
  stop();
  t.mock.timers.tick(previewTimeoutMs);
  assert.deepEqual(updates, ['sent', 'stale', 'sent', 'missing', 'sent']);
  assert.ok(closed);
});

test('moving-head preview maps Pan and Tilt independently, even during dark positioning', () => {
  const aim = { pan: 0, tilt: 32768, panTarget: 1024, lowerTilt: 0, panTilt: 0 };
  const dark = { color: 5, gobo: 0, dimmer: 0 };
  const parked = movingHeadProjection(aim, { ...dark, pan: 0, tilt: 32768 })!;
  const forward = movingHeadProjection(aim, { ...dark, pan: 0, tilt: 0 })!;
  const halfway = movingHeadProjection(aim, { ...dark, pan: 512, tilt: 0 })!;
  const side = movingHeadProjection(aim, { ...dark, pan: 1024, tilt: 0 })!;
  assert.equal(parked.x, forward.x);
  assert.ok(parked.y < forward.y);
  assert.equal(side.y, forward.y);
  assert.ok(forward.x < halfway.x && halfway.x < side.x);
  assert.notEqual(parked.beam, forward.beam);
  assert.notEqual(forward.beam, side.beam);
  assert.equal(movingHeadProjection(aim, dark), undefined);
});
