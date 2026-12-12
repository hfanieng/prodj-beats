import { apeDmxPackets, apeChannels, darkRig, ApeRateMeter, apeLevels } from './ape-ble-dmx';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { encodeMonitorUniverse } from './lighting-patch';

// Offline reproduction of the 2026-12-12 group 1 experiment. No BLE writes.
// The CONNECT sender ID is synthetic. See docs/apelabs/dmx/README.md.
test('CONNECT 3.8.4 BLE experiment swaps red and warm white at DMX 1 and 9', () => {
  const red = [1, 0, 0, 0] as const;
  const white = [0, 0, 0, 1] as const;
  const hash = createHash('sha256');
  for (let sequence = 1; sequence <= 68; sequence++) {
    const intensity = sequence <= 64 ? 0.08 : 0;
    const swapped = sequence > 32;
    const universe = encodeMonitorUniverse({ spots: [
      { id: 'L1', color: swapped ? white : red, intensity },
      { id: 'L2', color: swapped ? red : white, intensity }
    ] });
    const [announcement, data] = apeDmxPackets(0x123456, sequence, universe.slice(0, 16));
    const levels = Array.from({ length: 8 }, (_, i) => data[9 + 2 * i] * 256 + data[10 + 2 * i]);
    const on = intensity ? 5243 : 0;
    assert.deepEqual(levels, swapped ? [0, 0, 0, on, on, 0, 0, 0] : [on, 0, 0, 0, 0, 0, 0, on]);
    hash.update(announcement).update(data);
  }
  assert.equal(hash.digest('hex'), '39a4e5c7b58c84a9a46fcfe289e7f7c2274e7419592301724e6c844647e6427a');
});

test('all twelve ApeCoins occupy independent 16-bit RGBW slots in four contiguous packets', () => {
  for (let spot = 0; spot < 12; spot++) {
    const rig = darkRig();
    rig[spot] = [100, 50, 25, 0, 100];
    const packets = apeDmxPackets(0x123456, 256, apeChannels(rig));
    assert.equal(packets.length, 5);
    assert.deepEqual([...packets[0].slice(0, 16)], [89, 3, 97, 112, 119, 145, 86, 52, 18, 88, 1, 5, 0, 96, 0, 0]);
    const slots = new Uint8Array(96);
    for (const [i, packet] of packets.slice(1).entries()) {
      assert.equal(packet.length, 34);
      assert.deepEqual([...packet.slice(0, 9)], [89, 5, 68, 145, 1, 0, i * 24, i === 3 ? 176 : 48, 0]);
      assert.equal(packet[33], packet.slice(2, 33).reduce((a, b) => a + b, 95) & 255);
      slots.set(packet.subarray(9, 33), packet[6]);
    }
    const expected = new Uint8Array(96);
    expected.set([255, 255, 128, 0, 64, 0, 0, 0], spot * 8);
    assert.deepEqual(slots, expected);
  }
  assert.equal(apeLevels.safeParse(darkRig().slice(1)).success, false);
  const invalid = darkRig();
  invalid[0][4] = 101;
  assert.equal(apeLevels.safeParse(invalid).success, false);
  assert.throws(() => apeDmxPackets(0, 1, new Uint8Array(96)));
});

test('BLE rate counts acknowledged sets over elapsed time and retains peak and first sustained sample', () => {
  const meter = new ApeRateMeter(200);
  for (let frame = 1; frame <= 100; frame++) {
    const sample = meter.complete(200 + frame * 100);
    if (frame % 10) assert.equal(sample, null);
    else assert.deepEqual(sample, { current: 10, peak: 10, sustained: frame === 100 ? 10 : null });
  }
  assert.deepEqual(meter.complete(12200), { current: 0.5, peak: 10, sustained: 10 });
});
