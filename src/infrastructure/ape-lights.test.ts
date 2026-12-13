import { darkRig } from '../domain/ape-ble-dmx';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import test from 'node:test';
import { apeFrame, apeHex, encodeApeFrame, type ApeStatus } from '../domain/ape-lights';
import { ApeLights } from './ape-lights';

const frame = { type: 'dimmer', group: 3, percent: 47 } as const;

test('Ape Lights encodes individual group bits, RGBW byte order and dimmer limits', () => {
  assert.deepEqual([1, 2, 3, 4].map(group => encodeApeFrame({ ...frame, group })[2]), [1, 2, 4, 8]);
  assert.equal(apeHex(encodeApeFrame(frame)), '44 44 04 01 2F');
  assert.equal(apeHex(encodeApeFrame({ ...frame, percent: 0 })), '44 44 04 01 00');
  const color = { type: 'rgbw', group: 4, values: [255, 128, 0, 7] };
  assert.equal(apeHex(encodeApeFrame(apeFrame.parse(color))), '44 44 08 04 1E FF 80 00 07');
  for (const invalid of [{ ...frame, group: 0 }, { ...frame, group: 5 }, { ...frame, percent: 101 },
    { ...color, values: [0, -1, 0, 0] }, { ...color, values: [0, 256, 0, 0] }]) {
    assert.equal(apeFrame.safeParse(invalid).success, false);
  }
});

class Client extends EventEmitter {
  status!: ApeStatus;
  writeHead() {}
  flushHeaders() {}
  write(data: string) { this.status = JSON.parse(data.slice(6)); return true; }
  end() { this.emit('close'); }
  constructor(server: ApeLights) {
    super();
    server.handle({ method: 'GET', url: '/events' } as IncomingMessage, this as unknown as ServerResponse);
  }
}

test('only the connected tab can enable writes and disconnect clears authorization', async () => {
  const name = 'APE-9-0-1234';
  const writes: string[] = [];
  let lost!: () => void;
  let closed = 0;
  const server = new ApeLights({
    scan: async () => [name],
    connect: async (_, disconnect, receive) => {
      lost = disconnect;
      receive(new Uint8Array(20));
      return { write: async bytes => { writes.push(apeHex(bytes)); }, close: () => { closed++; } };
    }
  });
  const client = new Client(server);
  const other = new Client(server);
  const { session } = client.status;
  const send = { type: 'send', frame } as const;
  const enable = { type: 'enable', enabled: true } as const;
  assert.equal(await server.apply(session, { type: 'connect', name }), 409);
  await server.apply(session, { type: 'scan' });
  assert.equal(await server.apply(session, { type: 'connect', name }), 204);
  assert.equal(client.status.received, 20);
  assert.equal(server.connectionActivity()?.packet?.direction, 'rx');
  assert.equal(await server.apply(session, send), 409);
  assert.equal(await server.apply(other.status.session, enable), 409);
  assert.equal(await server.apply(session, enable), 204);
  assert.equal(other.status.enabled, false);
  assert.deepEqual(writes, []);
  assert.equal(await server.apply(session, send), 204);
  assert.deepEqual(writes, ['44 44 04 01 2F']);
  assert.equal(server.connectionActivity()?.packet?.direction, 'tx');
  lost();
  assert.equal(server.connectionActivity(), null);
  assert.equal(client.status.enabled, false);
  assert.equal(client.status.connected, null);
  await server.apply(session, { type: 'connect', name });
  assert.equal(await server.apply(session, send), 409);
  client.end();
  assert.equal(closed, 2);
  assert.equal(await server.apply(session, enable), 409);
  server.close();
});

test('CONNECT reports only recent fixtures and ignores stale callbacks after reconnect', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const name = 'APE-9-0-1234';
  let notify!: (data: Uint8Array) => void;
  const server = new ApeLights({
    scan: async () => [name],
    connect: async (_, _lost, receive) => {
      notify = receive;
      return { write: async () => {}, close() {} };
    }
  });
  const client = new Client(server);
  const { session } = client.status;
  await server.apply(session, { type: 'scan' });
  await server.apply(session, { type: 'connect', name });
  notify(Uint8Array.of(0x53, 0x90, 1, 2, 3, 0, 100));
  notify(Uint8Array.of(0x52, 0xa0, 1));
  notify(Uint8Array.of(0x01, 0x30, 1, 2, 3, 0, 70));
  assert.equal(client.status.fixtures.length, 0);
  notify(Uint8Array.of(0x52, 0xa0, 1, 2, 3, 0, 0, 0, 0, 0, 3));
  notify(Uint8Array.of(0x53, 0x30, 2, 0, 0, 0, 80));
  assert.deepEqual(client.status.fixtures, [
    { type: 0x30, id: 2, group: null, battery: 80, startAddress: null },
    { type: 0xa0, id: 0x030201, group: 4, battery: null, startAddress: null }
  ]);
  // Synthetic IDs and zero-based slots, including duplicate addresses and unknown layouts.
  const coin = (id: number, slot: number, flags = 0) =>
    Uint8Array.of(0x53, 0xa0, id, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 6, slot, flags, 0);
  notify(coin(3, 40));
  notify(coin(7, 8, 2));
  notify(coin(6, 8));
  notify(coin(9, 0));
  notify(coin(4, 0, 1));
  assert.deepEqual(client.status.fixtures.map(item => [item.id, item.startAddress]),
    [[9, 1], [6, 9], [7, 9], [3, 41], [2, null], [4, null], [0x030201, null]]);
  notify(coin(3, 0));
  assert.deepEqual(client.status.fixtures.map(item => item.id), [3, 9, 6, 7, 2, 4, 0x030201]);
  t.mock.timers.tick(10000);
  notify(Uint8Array.of(0x53, 0x30, 2, 0, 0, 0, 255, 0, 0, 0, 0));
  server.expireFixtures(36000);
  assert.deepEqual(client.status.fixtures, [{ type: 0x30, id: 2, group: 1, battery: null, startAddress: null }]);
  const previous = notify;
  await server.apply(session, { type: 'disconnect' });
  await server.apply(session, { type: 'connect', name });
  previous(Uint8Array.of(0x53, 0x30, 2, 0, 0, 0, 80));
  assert.deepEqual(client.status.fixtures, []);
  assert.equal(client.status.received, 0);
  server.close();
});

test('static light sends separate group commands and identify only targets a reported ID', async () => {
  const name = 'APE-9-0-1234';
  const writes: string[] = [];
  let lost!: () => void;
  const server = new ApeLights({
    scan: async () => [name],
    connect: async (_, disconnect, receive) => {
      lost = disconnect;
      receive(Uint8Array.of(0x53, 0xa0, 1, 2, 3, 0, 0));
      return { write: async bytes => { writes.push(apeHex(bytes)); }, close() {} };
    }
  });
  const client = new Client(server);
  const { session } = client.status;
  const light = { type: 'static', group: 3, values: [255, 0, 0, 0], percent: 10 } as const;
  const identify = { type: 'identify', id: 0x030201 } as const;
  await server.apply(session, { type: 'scan' });
  await server.apply(session, { type: 'connect', name });
  assert.equal(await server.apply(session, identify), 409);
  assert.equal(await server.apply(session, { ...light, values: [...light.values] }), 409);
  await server.apply(session, { type: 'enable', enabled: true });
  assert.equal(await server.apply(session, { ...identify, id: 42 }), 409);
  assert.equal(await server.apply(session, identify), 204);
  assert.equal(await server.apply(session, { ...light, values: [...light.values] }), 204);
  assert.deepEqual(writes, ['48 64 01 02 03', '44 44 04 05 00 00', '44 44 04 03 00 00',
    '44 44 04 02 00', '44 44 04 01 0A', '44 44 04 04 1E FF 00 00 00']);
  const pending = server.apply(session, { ...light, values: [...light.values] });
  lost();
  assert.equal(await pending, 409);
  assert.equal(writes.length, 6);
  server.close();
});

test('BLE-DMX starts dark only with authorization, swaps frames atomically and cancels pending writes', async () => {
  const name = 'APE-9-0-1234';
  const packets: Uint8Array[] = [];
  let ack!: () => void;
  const server = new ApeLights({
    scan: async () => [name],
    connect: async () => ({
      write: packet => new Promise<void>(resolve => { packets.push(packet); ack = resolve; }),
      close() {}
    })
  });
  const client = new Client(server);
  const other = new Client(server);
  const { session } = client.status;
  const start = { type: 'dmxStart' } as const;
  const levels = darkRig();
  levels[11] = [0, 0, 0, 100, 100];
  const edit = { type: 'dmxLevels', levels } as const;
  await server.apply(session, { type: 'scan' });
  await server.apply(session, { type: 'connect', name });
  assert.equal(await server.apply(session, start), 409);
  await server.apply(session, { type: 'enable', enabled: true });
  assert.equal(await server.apply(other.status.session, start), 409);
  assert.equal(await server.apply(session, edit), 409);
  assert.equal(packets.length, 0);
  assert.equal(await server.apply(session, start), 204);
  assert.equal(client.status.dmxActive, true);
  assert.equal(await server.apply(session, { type: 'send', frame }), 409);
  assert.equal(await server.apply(other.status.session, edit), 409);
  assert.equal(await server.apply(session, edit), 204);
  for (let i = 0; i < 9; i++) { ack(); await Promise.resolve(); }
  assert.equal(packets.length, 10);
  assert.equal(packets[4][32], 0);
  assert.equal(packets[9][32], 255);
  assert.equal(await server.apply(session, { type: 'dmxStop' }), 204);
  ack();
  await Promise.resolve();
  assert.equal(packets.length, 10);
  assert.equal(await server.apply(session, start), 204);
  await server.apply(session, { type: 'enable', enabled: false });
  ack();
  await Promise.resolve();
  assert.equal(packets.length, 11);
  assert.equal(client.status.dmxActive, false);
  await server.apply(session, { type: 'enable', enabled: true });
  await server.apply(session, start);
  client.end();
  ack();
  await Promise.resolve();
  assert.equal(packets.length, 12);
  assert.equal(other.status.connected, null);
  server.close();
});

test('Ape Lights uses one response per lit frame when available and all responses on blackout', async () => {
  const name = 'APE-9-0-1234';
  const modes: boolean[] = [];
  let proceed!: () => void;
  const write = (ack: boolean) => new Promise<void>(resolve => { modes.push(ack); proceed = resolve; });
  const server = new ApeLights({
    scan: async () => [name],
    connect: async () => ({ write: () => write(true), writeWithoutResponse: () => write(false), close() {} })
  });
  const client = new Client(server);
  const { session } = client.status;
  await server.apply(session, { type: 'scan' });
  await server.apply(session, { type: 'connect', name });
  await server.apply(session, { type: 'enable', enabled: true });
  await server.apply(session, { type: 'dmxStart' });
  const levels = darkRig();
  levels[11] = [100, 0, 0, 0, 8];
  await server.apply(session, { type: 'dmxLevels', levels });
  for (let i = 0; i < 6; i++) { proceed(); await Promise.resolve(); }
  await server.apply(session, { type: 'dmxLevels', levels: darkRig() });
  for (let i = 0; i < 8; i++) { proceed(); await Promise.resolve(); }
  const dark = [true, true, true, true, true];
  assert.deepEqual(modes, [...dark, false, false, false, false, true, ...dark]);
  await server.apply(session, { type: 'enable', enabled: false });
  proceed();
  await Promise.resolve();
  assert.equal(modes.length, 15);
  server.close();
});
