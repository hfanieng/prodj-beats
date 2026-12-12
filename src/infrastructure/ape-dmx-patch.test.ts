import assert from 'node:assert/strict';
import test from 'node:test';
import { DmxControl } from '../application/dmx-control';
import { encodeArtDmx } from './art-net-packet';

// Offline rehearsal. Only the physical CONNECT selects the radio group.
test('L1/B1: identical universe for either CONNECT group, all other channels dark', () => {
  const desk = new DmxControl();
  desk.apply({ type: 'blackout', value: true });
  desk.apply({ type: 'mode', value: 'manual' });
  desk.apply({ type: 'master', value: 8 });
  const packet = () => encodeArtDmx({
    portAddress: 1, data: desk.frame(() => assert.fail('Unexpected automatic output'))
  });
  const dark = Buffer.alloc(512);
  for (const [l1, b1, addresses] of [
    [true, false, [1]], [false, true, [71]], [true, true, [1, 71]], [false, false, []]
  ] as const) {
    desk.apply({ type: 'level', target: 'L1', parameter: 'red', value: l1 ? 100 : 0 });
    desk.apply({ type: 'level', target: 'B1', parameter: 'white', value: b1 ? 100 : 0 });
    assert.deepEqual(packet().subarray(18), dark);
    desk.apply({ type: 'blackout', value: false });
    const data = packet();
    assert.equal(data.readUInt16LE(14), 1);
    assert.equal(data.readUInt16BE(16), 512);
    const expected = Buffer.alloc(512);
    for (const address of addresses) expected.writeUInt16BE(0x147b, address - 1);
    assert.deepEqual(data.subarray(18), expected);
    desk.apply({ type: 'blackout', value: true });
    assert.deepEqual(packet().subarray(18), dark);
  }
});
