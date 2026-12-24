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
