import { midtrussPreview, observePreview, outputPreview, previewTimeoutMs } from '../application/lighting-preview';
import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { LightingStatusStream } from './lighting-status-stream';
import type { LightingOutputStatus } from '../domain/lighting-output-status';
import { observeLightingOutput } from './lighting-status-source';
import { apeLabsSentPreviewRgb } from '../domain/fixture-profile';
import { decodeMonitorUniverse } from '../domain/lighting-patch';

const status: LightingOutputStatus = { transport: 'art-net', device: 'Showtec', address: '192.0.2.19', universe: 1,
  state: 'sending', sentFrames: 1, lastSentMs: 100, error: null, lastFrame: decodeMonitorUniverse(new Uint8Array(512)) };

test('Midtruss preview distinguishes shared positions in the saved draft from the active patch', () => {
  const trusses = [{ id: 'middle', name: 'Midtruss', positions: [{ id: 'Mitte', sourceId: 'L1' as const }] }];
  const fixtures = [
    { fixtureId: 'fixture-1', name: 'M1', positionId: 'Mitte', trussId: 'middle', startAddress: '161' },
    { fixtureId: 'fixture-2', name: 'M2', positionId: 'Mitte', trussId: 'middle', startAddress: '169' }
  ];
  const saved = { trusses, fixtures };
  const result = midtrussPreview({ saved, active: { trusses, fixtures: fixtures.slice(0, 1) } });
  assert.deepEqual(result, {
    name: 'Midtruss',
    active: [{ id: 'fixture-1', label: 'M1', sourceId: 'L1', startAddress: 161 }],
    draft: [{ id: 'fixture-2', label: 'M2', sourceId: 'L1', startAddress: 169 }]
  });
  assert.deepEqual(midtrussPreview({ saved, active: saved })?.draft, []);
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
