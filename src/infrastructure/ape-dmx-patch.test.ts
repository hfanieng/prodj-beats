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

test('two fixed CONNECT groups share one patch: every RGBW pair is isolated and both trusses black out together', () => {
  const desk = new DmxControl();
  desk.apply({ type: 'mode', value: 'manual' });
  desk.apply({ type: 'master', value: 8 });
  const fixtures = ['L1', 'L2', 'L3', 'L4', 'R1', 'R2', 'R3', 'R4', 'B1', 'B2', 'B3', 'B4'];
  const parameters = ['red', 'green', 'blue', 'white'] as const;
  const frame = () => desk.frame(() => assert.fail('Manual control must not use a song'));
  const all = Buffer.alloc(512);
  for (const [spot, target] of fixtures.entries()) {
    for (const [channel, parameter] of parameters.entries()) {
      const expected = Buffer.alloc(512);
      expected.writeUInt16BE(5243, spot * 8 + channel * 2);
      assert.ok(desk.apply({ type: 'level', target, parameter, value: 100 }));
      assert.deepEqual(Buffer.from(frame()), expected, target + ' · ' + parameter);
      desk.apply({ type: 'level', target, parameter, value: 0 });
    }
  }
  for (const [spot, target] of fixtures.entries()) {
    const front = spot < 8;
    desk.apply({ type: 'level', target, parameter: front ? 'red' : 'white', value: 100 });
    all.writeUInt16BE(5243, spot * 8 + (front ? 0 : 6));
  }
  assert.deepEqual(Buffer.from(frame()), all);
  desk.apply({ type: 'blackout', value: true });
  assert.deepEqual(Buffer.from(frame()), Buffer.alloc(512));
});
