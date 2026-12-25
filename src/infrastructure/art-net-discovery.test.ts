import type { Socket } from 'node:dgram';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ArtNetDiscovery, ArtNetInventory, subnetBroadcast } from './art-net-discovery';
import { decodeArtPollReply, encodeArtPoll } from './art-net-packet';
import { interfaceForPeer } from './local-ipv4';
import type { NetworkInterfaceInfoIPv4 } from 'node:os';

function reply(binding = 1, length = 240) {
  const packet = Buffer.alloc(length);
  packet.write('Art-Net\0');
  packet.writeUInt16LE(0x2100, 8);
  packet.set([192, 0, 2, 10], 10);
  packet.write('Port ' + binding, 26);
  packet.write('Test node', 44);
  packet[173] = 1;
  packet[174] = 128;
  packet[190] = 1;
  if (length > 211) packet[211] = binding;
  return packet;
}

test('ArtPoll is discovery only and uses the directed subnet broadcast', () => {
  assert.equal(encodeArtPoll().toString('hex'), '4172742d4e6574000020000e0010');
  assert.equal(subnetBroadcast('192.0.2.65', '255.255.255.192'), '192.0.2.127');
});

test('a detected peer uses the local interface with the most specific matching subnet', () => {
  const iface = (name: string, address: string, netmask: string, prefix: number) => ({
    name, info: { family: 'IPv4', address, netmask, cidr: `${address}/${prefix}`, internal: false,
      mac: '00:00:00:00:00:00' } satisfies NetworkInterfaceInfoIPv4
  });
  const wide = iface('en0', '192.0.2.3', '255.255.255.0', 24);
  const narrow = iface('en5', '192.0.2.66', '255.255.255.192', 26);
  assert.equal(interfaceForPeer('192.0.2.70', [wide, narrow]), narrow);
  assert.equal(interfaceForPeer('192.0.2.10', [wide, narrow]), wide);
  assert.equal(interfaceForPeer('198.51.100.10', [wide, narrow]), undefined);
});

test('legacy reply, zero universe, both directions and full 15-bit port addresses', () => {
  const packet = reply(1, 207);
  packet[174] = 192;
  packet[178] = 128;
  assert.deepEqual(decodeArtPollReply(packet)?.ports, [
    { name: 'Port 1', direction: 'output', universe: 1, active: false },
    { name: 'Port 1', direction: 'input', universe: 0, active: true }
  ]);
  packet[18] = 127;
  packet[19] = 15;
  packet[190] = 15;
  packet[178] = 1;
  assert.deepEqual(decodeArtPollReply(packet)?.ports.map(port => port.universe), [32767]);
});

test('repeated replies update one binding and preserve other ports on the same device', () => {
  const inventory = new ArtNetInventory();
  const second = reply(2);
  second[174] = 64;
  second[186] = 2;
  inventory.accept(second, 100);
  inventory.accept(reply(), 90);
  const first = reply();
  first[182] = 128;
  inventory.accept(first, 120);
  inventory.accept(second, 100);
  assert.deepEqual(inventory.nodes(), [{ receivedAt: 120, address: '192.0.2.10', name: 'Test node', ports: [
    { name: 'Port 1', direction: 'output', universe: 1, active: true },
    { name: 'Port 2', direction: 'input', universe: 2, active: false }
  ] }]);
});

test('truncated, unrelated and invalid replies cannot create detected devices', () => {
  const inventory = new ArtNetInventory();
  inventory.accept(reply().subarray(0, 206));
  const packet = reply();
  packet[9] = 0x50;
  inventory.accept(packet);
  packet[9] = 0x21;
  packet[0] = 0;
  inventory.accept(packet);
  packet[0] = 65;
  packet.fill(0, 10, 14);
  inventory.accept(packet);
  assert.deepEqual(inventory.nodes(), []);
});

test('missing configuration and unavailable adapter remain distinct from an empty scan', () => {
  const status = (address: string) => new ArtNetDiscovery(address, assert.fail, () => []).status(0);
  assert.equal(status('').state, 'unconfigured');
  assert.equal(status('127.0.0.1').state, 'unavailable');
});

test('ArtPollReply MAC survives grouping when only one binding supplies it', () => {
  const inventory = new ArtNetInventory();
  const packet = reply(2);
  packet.set([2, 0xab, 0xcd, 0, 0, 1], 201);
  inventory.accept(reply(1));
  inventory.accept(packet);
  assert.equal(inventory.nodes()[0]?.mac, '02:AB:CD:00:00:01');
});

function discoveryHarness(share: boolean) {
  const local = '192.0.2.3';
  const sockets: Probe[] = [];
  class Probe extends EventEmitter {
    address = '';
    closed = false;
    polls: string[] = [];
    bind(port: number, address: string, ready: () => void) {
      assert.equal(port, 6454);
      this.address = address;
      ready();
    }
    setBroadcast(value: boolean) { assert.equal(value, true); }
    send(data: Buffer, port: number, target: string) {
      assert.deepEqual(data, encodeArtPoll());
      assert.equal(port, 6454);
      this.polls.push(target);
    }
    close() { this.closed = true; }
  }
  const discovery = new ArtNetDiscovery(local, () => {}, () => [{
    name: 'en0', info: { family: 'IPv4', address: local, netmask: '255.255.255.0',
      cidr: local + '/24', internal: false, mac: '00:00:00:00:00:00' }
  }], share, reuse => {
    assert.equal(reuse, share);
    const socket = new Probe();
    sockets.push(socket);
    return socket as unknown as Socket;
  });
  discovery.status(0);
  return { discovery, sockets, local };
}

test('shared port collects broadcast and unicast replies with one poll and excludes local monitors', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { discovery, sockets, local } = discoveryHarness(true);
  assert.deepEqual(sockets.map(s => [s.address, s.polls]), [['0.0.0.0', []], [local, ['192.0.2.255']]]);
  sockets[0]!.emit('message', reply(1), { address: '192.0.2.10' });
  sockets[1]!.emit('message', reply(2), { address: '192.0.2.10' });
  sockets[1]!.emit('message', reply(3), { address: local });
  sockets[0]!.emit('message', reply(4), { address: '127.0.0.1' });
  t.mock.timers.tick(3000);
  const result = discovery.status(3000);
  assert.ok(result.state === 'complete');
  assert.deepEqual(result.nodes.map(n => n.ports.map(p => p.name)), [['Port 1', 'Port 2']]);
  assert.ok(sockets.every(s => s.closed));
  discovery.status(29999);
  assert.equal(sockets.length, 2);
  discovery.status(30000);
  assert.equal(sockets.length, 4);
  discovery.close();
  assert.ok(sockets.every(s => s.closed));
});

test('a port conflict on either shared socket closes the scan and preserves busy until retry', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const index of [0, 1]) {
    const { discovery, sockets } = discoveryHarness(true);
    sockets[index]!.emit('error', Object.assign(new Error('occupied'), { code: 'EADDRINUSE' }));
    assert.ok(sockets.every(s => s.closed));
    t.mock.timers.tick(3000);
    assert.equal(discovery.status(3000).state, 'busy');
    discovery.status(30000);
    sockets[index]!.emit('error', new Error('late error'));
    assert.equal(sockets[2]!.closed, false);
    discovery.close();
  }
});

test('without port sharing the wildcard socket still sends the directed poll', () => {
  const { discovery, sockets } = discoveryHarness(false);
  assert.deepEqual(sockets.map(s => [s.address, s.polls]), [['0.0.0.0', ['192.0.2.255']]]);
  discovery.close();
});
