import assert from 'node:assert/strict';
import test from 'node:test';
import { ProDjLinkSession } from '../application/session';
import { decodeMixerOnAir, ProdjMixerOnAir } from './prodj-mixer-on-air';

const address = '192.0.2.33';
const device = { player: 33, address, name: 'XDJ-XZ', active: true };

function packet(channels: number[], subtype = 2) {
  const length = subtype === 3 ? 17 : 9;
  const payload = Buffer.alloc(0x24 + length);
  payload.write('Qspt1WmJOL');
  payload[0x0a] = 3;
  payload[0x20] = subtype;
  payload[0x21] = device.player;
  payload.writeUInt16BE(length, 0x22);
  const offsets = [0x24, 0x25, 0x26, 0x27, 0x2d, 0x2e];
  for (const channel of channels) payload[offsets[channel - 1]] = 1;
  return payload;
}

test('decodes the 45-byte XDJ-XZ packet and six-channel reports without accepting beat or truncated packets', () => {
  assert.deepEqual(decodeMixerOnAir(packet([1, 4])), { player: 33, channels: [1, 4] });
  assert.deepEqual(decodeMixerOnAir(packet([2, 6], 3)), { player: 33, channels: [2, 6] });
  assert.deepEqual(decodeMixerOnAir(packet([])), { player: 33, channels: [] });
  assert.equal(decodeMixerOnAir(packet([1]).subarray(0, 37)), undefined);
  assert.equal(decodeMixerOnAir(packet([1], 7)), undefined);
  const beat = packet([1]);
  beat[0x0a] = 0x28;
  assert.equal(decodeMixerOnAir(beat), undefined);
});

test('accepts mixer reports from the announced device and preserves silence, snapshots and loss semantics', () => {
  const session = new ProDjLinkSession();
  const state = new ProdjMixerOnAir(event => session.applyRaw(event));
  state.receive(packet([2]), address, 1);
  state.device(device, 2);
  state.receive(packet([2]), '192.0.2.42', 3);
  assert.equal(session.snapshot().onAir, null);

  state.receive(packet([2]), address, 4);
  assert.deepEqual(session.snapshot().onAir?.payload.channels, [2]);
  state.receive(packet([]), address, 5);
  assert.deepEqual(session.snapshot().onAir?.payload.channels, []);
  assert.deepEqual(state.snapshot(6).map(event => [event.type, event.ms, event.restored]),
    [['device', 6, true], ['onAir', 6, true]]);

  state.expire(5005);
  assert.equal(session.snapshot().onAir?.payload.channels, null);
  state.receive(packet([1]), address, 5006);
  state.device({ ...device, active: false }, 5007);
  state.receive(packet([1]), address, 5008);
  assert.equal(session.snapshot().onAir?.payload.channels, null);
  assert.deepEqual(state.snapshot(5009).map(event => event.type), ['onAir']);
  state.device(device, 5010);
  state.receive(packet([1, 2]), address, 5011);
  assert.deepEqual(session.snapshot().onAir?.payload.channels, [1, 2]);
});

test('one latest packet per IP, including repeated announcements but excluding restored snapshots', () => {
  const state = new ProdjMixerOnAir(() => {});
  state.device(device, 10);
  state.device({ ...device, player: 1 }, 20);
  state.device(device, 30);
  state.snapshot(40);
  assert.deepEqual(state.lastPackets(), [{ address, kind: 'Announce', receivedAt: 30 }]);
  state.received(1, 'Beat', 50);
  assert.deepEqual(state.lastPackets(), [{ address, kind: 'Beat', receivedAt: 50 }]);
  state.device({ ...device, active: false, player: 1 }, 60);
  state.device({ ...device, active: false }, 70);
  assert.deepEqual(state.lastPackets(), []);
});
