import assert from 'node:assert/strict';
import test from 'node:test';
import { EventParser } from './events';
import { fixtureEvents } from '../infrastructure/fixtures';

const parser = new EventParser();
const beat = { type: 'beat', version: 2, ms: 1, payload: { player: 1, beatWithinBar: 3, trackBeat: 263 } };

test('parses all canonical fixtures and preserves distinct beat positions', () => {
  assert.equal(parser.parseMany(fixtureEvents).length, fixtureEvents.length);
  assert.deepEqual(parser.parse(beat), beat);
});

test('rejects ambiguous legacy beats, unsupported versions and missing player', () => {
  for (const input of [
    { ...beat, version: 1 }, { ...beat, version: 3 },
    { ...beat, payload: { beat: 263, player: 1 } },
    { ...beat, payload: { beatWithinBar: 1, trackBeat: 263 } },
    { ...beat, payload: { ...beat.payload, beatWithinBar: 5 } },
    { ...beat, payload: { ...beat.payload, trackBeat: 0 } }
  ]) assert.throws(() => parser.parse(input));
  assert.doesNotThrow(() => parser.parse({ ...beat, payload: { player: 1, beatWithinBar: null, trackBeat: null } }));
});

test('validates device and diagnostic IP addresses including IPv4 and IPv6', () => {
  const device = { type: 'device', version: 2, ms: 1, payload: { active: true, name: 'player', player: 1 } };
  const diagnostics = { type: 'diagnostics', version: 2, ms: 1, payload: {
    running: true, address: null, interfaceName: null, interfaceLabel: null, player: null,
    sendingStatus: null, interfaces: [{ name: 'en0', label: 'Ethernet', addresses: [] as string[] }], statuses: []
  } };
  for (const address of ['192.168.1.1', '2001:db8::1']) {
    assert.doesNotThrow(() => parser.parse({ ...device, payload: { ...device.payload, address } }));
    assert.doesNotThrow(() => parser.parse({ ...diagnostics, payload: {
      ...diagnostics.payload, address, interfaces: [{ name: 'en0', label: 'Ethernet', addresses: [address] }]
    } }));
  }
  assert.throws(() => parser.parse({ ...device, payload: { ...device.payload, address: 'invalid' } }));
  assert.throws(() => parser.parse({ ...diagnostics, payload: { ...diagnostics.payload, address: 'invalid' } }));
  assert.throws(() => parser.parse({ ...diagnostics, payload: {
    ...diagnostics.payload, interfaces: [{ name: 'en0', label: 'Ethernet', addresses: ['invalid'] }]
  } }));
});

test('requires asset identity and supports explicit unload and artwork removal', () => {
  assert.throws(() => parser.parse({ type: 'art', version: 2, ms: 1, payload: { player: 1, jpg: 'abc' } }));
  assert.doesNotThrow(() => parser.parse({ type: 'track', version: 2, ms: 1, payload: { player: 1, source: null } }));
  assert.doesNotThrow(() => parser.parse({ type: 'art', version: 2, ms: 1, payload: { player: 1, source: { id: 1, player: 2, slot: 'USB' }, jpg: null } }));
});

 test('master contract rejects invalid beat, tempo and handoff values', () => {
  const event = fixtureEvents.find(event => event.type === 'master')!;
  for (const patch of [{ beatWithinBar: 5 }, { bpm: 0 }, { tempo: -1 }, { handoff: 0 }])
    assert.throws(() => parser.parse({ ...event, payload: { ...event.payload, ...patch } }));
});
