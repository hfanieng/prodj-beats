import assert from 'node:assert/strict';
import test from 'node:test';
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
