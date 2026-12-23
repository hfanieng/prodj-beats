import test from 'node:test';
import assert from 'node:assert/strict';
import { playerInterface, virtualPlayerId, xdjMac } from './prodj-interface';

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
