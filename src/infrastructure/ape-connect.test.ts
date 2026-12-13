import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { ConnectionsProbe } from './connections-probe';
import { parseApeConnect } from './ape-connect';

const controller_properties = { controller_state: 'attrib_on' };
const ble = { device_services: '0x400000 < BLE >', device_address: 'private' };

test('only connected CONNECT BLE names reach the overview', () => {
  assert.deepEqual(parseApeConnect({ SPBluetoothDataType: [{
    controller_properties,
    device_connected: [{ 'APE-9-0-1234': ble }, { Headphones: ble }, { 'APE-9-0-55': {} }],
    device_not_connected: [{ 'APE-9-0-99': ble }]
  }] }), ['APE-9-0-1234']);
});

test('missing connection, disabled Bluetooth and unavailable report are distinct', () => {
  assert.deepEqual(parseApeConnect({ SPBluetoothDataType: [{ controller_properties }] }), []);
  assert.equal(parseApeConnect({ SPBluetoothDataType: [{ controller_properties: { controller_state: 'attrib_off' } }] }), 'off');
  assert.equal(parseApeConnect({ SPBluetoothDataType: [] }), 'unavailable');
});

test('only Connections subscribers share the Bluetooth probe and the last close stops it', async () => {
  let calls = 0;
  const monitor = new ConnectionsProbe(async () => {
    calls++;
    return ['APE-9-0-1234'];
  });
  const decks = new EventEmitter();
  monitor.observe('/', decks);
  await monitor.refresh(0);
  assert.equal(calls, 0);

  const first = new EventEmitter();
  const second = new EventEmitter();
  monitor.observe('/?view=connections', first);
  monitor.observe('/?view=connections', second);
  await Promise.all([monitor.refresh(0), monitor.refresh(250)]);
  assert.deepEqual(monitor.status, ['APE-9-0-1234']);
  first.emit('close');
  await monitor.refresh(4999);
  assert.equal(calls, 1);
  const pending = monitor.refresh(5000);
  second.emit('close');
  await pending;
  await monitor.refresh(10000);
  assert.equal(calls, 2);
  assert.equal(monitor.status, null);
});
