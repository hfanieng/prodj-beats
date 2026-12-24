import assert from 'node:assert/strict';
import test from 'node:test';
import { DmxControl } from '../application/dmx-control';
import { LightingMonitor } from '../application/lighting-monitor';
import { countRbDmx1, RbDmx1Adapter, rbDmx1Reports } from './rb-dmx1';

test('USB inventory only counts distinct RB-DMX1 HID devices', () => {
  const device = { type: 'device', VendorID: 11123, ProductID: 34, PrimaryUsagePage: 65440,
    PrimaryUsage: 1, Transport: 'USB', IORegistryEntryID: 1 };
  const rows = [device, device, { ...device, type: 'service', IORegistryEntryID: 2 },
    { ...device, PrimaryUsagePage: 1, IORegistryEntryID: 3 }, { ...device, ProductID: 33, IORegistryEntryID: 4 },
    { ...device, IORegistryEntryID: 5 }];
  assert.equal(countRbDmx1(rows.map(row => JSON.stringify(row)).join('\n')), 2);
  assert.equal(countRbDmx1(''), 0);
  assert.throws(() => countRbDmx1('invalid'));
});

function unpack(reports: Uint8Array[]) {
  assert.equal(reports.length, 9);
  const bytes = reports.flatMap((report, index) => {
    assert.equal(report.length, 64);
    assert.deepEqual([...report.slice(0, 6)], [0, 0x11, index + 1, 0, 9, 0]);
    return [...report.slice(6)];
  });
  assert.equal(bytes[0], 0);
  assert.deepEqual(bytes.slice(513), Array(9).fill(0));
  return Uint8Array.from(bytes.slice(1, 513));
}

test('RB-DMX1 preserves all 512 channels across report boundaries and zero pads the tail', () => {
  const channels = Uint8Array.from({ length: 512 }, (_, index) => index % 255 + 1);
  const reports = rbDmx1Reports(channels);
  assert.deepEqual(unpack(reports), channels);
  assert.equal(reports[0]![63], channels[56]);
  assert.equal(reports[1]![6], channels[57]);
  assert.equal(reports[8]![54], channels[511]);
  for (const length of [0, 511, 513]) assert.throws(() => rbDmx1Reports(new Uint8Array(length)), RangeError);
});

test('central DMX control supplies identical USB values, blackout and shutdown through the existing monitor', async () => {
  const writes: Uint8Array[] = [];
  let closed = 0;
  const adapter = await RbDmx1Adapter.open({
    async write(report) { writes.push(report); }, async close() { closed++; }
  });
  const control = new DmxControl();
  const monitor = new LightingMonitor({ subscribe: () => () => {} }, adapter, () => 0, control);
  control.apply({ type: 'mode', value: 'manual' });
  control.apply({ type: 'level', target: 'B4', parameter: 'green', value: 100 });
  control.apply({ type: 'master', value: 50 });
  await monitor.tick();
  const config = writes.shift()!;
  assert.equal(config.length, 64);
  assert.deepEqual([...config.slice(0, 14)], [0, 16, 1, 0, 1, 0, 176, 0, 20, 0, 0, 0, 12, 0]);
  const frame = unpack(writes.splice(0));
  assert.equal(frame[90], 128);
  assert.deepEqual(frame, control.frame(() => ({ spots: [] })));
  control.apply({ type: 'blackout', value: true });
  await monitor.tick();
  assert.deepEqual(unpack(writes.splice(0)), new Uint8Array(512));
  await monitor.close();
  assert.deepEqual(unpack(writes), new Uint8Array(512));
  await adapter.close();
  assert.equal(closed, 1);
  await assert.rejects(adapter.send(0, frame));
});

test('initialization failures close the session and a failed report stops the frame', async () => {
  let closed = 0, writes = 0;
  const close = async () => { closed++; };
  await assert.rejects(RbDmx1Adapter.open({ close, async write() { throw new Error('init'); } }), /init/);
  assert.equal(closed, 1);
  const adapter = await RbDmx1Adapter.open({ close, async write() { if (++writes === 4) throw new Error('lost'); } });
  await assert.rejects(adapter.send(0, new Uint8Array(512)), /lost/);
  assert.equal(writes, 4);
  await adapter.close();
  assert.equal(closed, 2);
});

test('concurrent calls cannot interleave frames and close waits for the last report', async () => {
  let count = 0;
  const adapter = await RbDmx1Adapter.open({ async write() { count++; }, async close() { assert.equal(count, 10); } });
  const first = adapter.send(0, new Uint8Array(512));
  const other = adapter.send(0, new Uint8Array(512));
  await Promise.all([first, assert.rejects(other, /busy/), adapter.close()]);
});
