import test from 'node:test';
import assert from 'node:assert/strict';
import { playerInterface, targetXdjMac, virtualPlayerId, xdjAddress, xdjMac } from './prodj-interface';

const info = { address: '192.0.2.1', netmask: '255.255.255.0', internal: false,
  cidr: '192.0.2.1/24', family: 'IPv4', mac: '02:00:00:00:00:00' } as const;

test('virtual player uses only the explicitly selected interface MAC without modifying shared state', () => {
  assert.equal(playerInterface('en5', info, undefined, () => undefined).source, 'placeholder');
  const result = playerInterface('en5', info, 'en5=02:AA:BB:CC:DD:01');
  assert.equal(result.source, 'explicit');
  assert.deepEqual(result.info, { ...info, mac: '02:aa:bb:cc:dd:01' });
  assert.equal(info.mac, '02:00:00:00:00:00');
  assert.equal(playerInterface('en5', result.info).source, 'system');
  assert.throws(() => playerInterface('en5', result.info, 'en5=02:aa:bb:cc:dd:02'));
});

test('rejects mismatched adapters, missing values, multicast and placeholders', () => {
  for (const value of ['en0=02:aa:bb:cc:dd:01', 'en5=', 'en5=invalid', 'en5=01:aa:bb:cc:dd:01',
    'en5=02:00:00:00:00:00', 'en5=00:00:00:00:00:00']) {
    assert.throws(() => playerInterface('en5', info, value));
  }
});

test('virtual player defaults to 5 and allows explicit player 3 for the XDJ-XZ comparison', () => {
  assert.equal(virtualPlayerId(), 5);
  assert.equal(virtualPlayerId('3'), 3);
  assert.equal(virtualPlayerId('5'), 5);
  for (const invalid of ['', '1', '2', '5x', '33']) assert.throws(() => virtualPlayerId(invalid));
});

test('only masked addresses trigger a lookup on the selected interface', () => {
  const found = playerInterface('en5', info, undefined, name => {
    assert.equal(name, 'en5');
    return '02:aa:bb:cc:dd:01';
  });
  assert.equal(found.source, 'ifconfig');
  assert.equal(found.info.mac, '02:aa:bb:cc:dd:01');
  assert.equal(playerInterface('en5', found.info, undefined, () => assert.fail()).source, 'system');
  assert.equal(playerInterface('en5', info, 'en5=02:aa:bb:cc:dd:02', () => assert.fail()).source, 'explicit');
  for (const mac of ['invalid', info.mac, 'ff:ff:ff:ff:ff:ff']) {
    assert.equal(playerInterface('en5', info, undefined, () => mac).source, 'placeholder');
  }
});

test('XDJ-XZ hardware address comes from deck 1 only', () => {
  const bytes = Uint8Array.of(0x02, 0xab, 0xcd, 0, 0, 1);
  assert.equal(xdjMac(1, bytes), '02:AB:CD:00:00:01');
  for (const id of [2, 33]) assert.equal(xdjMac(id, bytes), undefined);
  assert.equal(xdjMac(1, bytes.slice(1)), undefined);
  assert.equal(xdjMac(1, new Uint8Array(6)), undefined);
});

test('the receiver accepts a local target MAC but rejects invalid hardware identities', () => {
  assert.equal(targetXdjMac(), undefined);
  assert.equal(targetXdjMac('  02:ab:cd:00:00:01 '), '02:AB:CD:00:00:01');
  for (const mac of ['invalid', 'ff:ff:ff:ff:ff:ff', info.mac, '00:00:00:00:00:00']) {
    assert.throws(() => targetXdjMac(mac));
  }
});

test('XDJ-XZ discovery needs no GUI or fixed IP and checks only deck 1 for the physical MAC', () => {
  const target = '02:AB:CD:00:00:01';
  const peer = (id: number, address: string, name = 'XDJ-XZ') =>
    ({ name, ip: { address }, macAddr: Uint8Array.of(2, 0xab, 0xcd, 0, 0, id) });
  for (const ip of ['192.0.2.2', '192.0.2.44']) {
    const devices = new Map([[33, peer(33, ip)], [2, peer(2, ip)]]);
    assert.equal(xdjAddress(devices, target), undefined);
    devices.set(1, peer(1, ip));
    assert.equal(xdjAddress(devices, target), ip);
    assert.equal(xdjAddress(devices, '02:AB:CD:00:00:02'), undefined);
    devices.set(2, peer(2, '192.0.2.99'));
    assert.equal(xdjAddress(devices, target), undefined);
    devices.set(2, peer(2, ip, 'CDJ-3000'));
    assert.equal(xdjAddress(devices, target), undefined);
    devices.delete(33);
    devices.set(2, peer(2, ip));
    assert.equal(xdjAddress(devices, target), undefined);
  }
});
