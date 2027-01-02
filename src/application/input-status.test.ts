import assert from 'node:assert/strict';
import test from 'node:test';
import { activeLinkDevice, assessInput, deviceLogLabel, linkLogLine, latestOutputPacket, ObservedInput } from './input-status';
import type { EventObserver } from './event-source';
import { liveInputConfig, viewSource, viewUrl, workspaceSource } from '../domain/live-input';
import { DjayOscEventSource } from '../infrastructure/djay-osc-source';

function bridge() {
  let observer!: EventObserver;
  const input = new ObservedInput({ subscribe(value) {
    observer = value;
    return () => {};
  } });
  const emit = (type: string, ms: number, payload: unknown, restored = false) =>
    observer.event({ type, version: 2, ms, payload, ...(restored ? { restored: true } : {}) });
  observer.status('live');
  return { input, emit, observer };
}

const master = { player: 1, tempo: 120, bpm: 120, pitchPercent: 0, beatWithinBar: 1,
  synced: false, bpmOnlySynced: false, handoff: null };
const beat = { player: 1, beatWithinBar: 1, trackBeat: null, tempo: 120 };
const source = { id: 1, player: 1, slot: 'USB_SLOT' };

test('connection, announcement and restored beats wait for live data; loss and reconnect clear readiness', () => {
  const { input, emit, observer } = bridge();
  assert.equal(assessInput(input, 100).receiving, false);
  emit('device', 100, { player: 1, active: true, name: 'Player' });
  emit('track', 100, { player: 1, source, title: 'Track' }, true);
  emit('master', 100, master, true);
  emit('beat', 100, beat, true);
  assert.equal(assessInput(input, 101).decks.length, 1);
  assert.equal(assessInput(input, 101).ready, false);
  assert.equal(assessInput(input, 101).lighting, 'waiting');
  emit('beat', 110, { ...beat, beatWithinBar: 2 });
  assert.equal(assessInput(input, 111).lighting, 'ready');
  assert.equal(assessInput(input, 2200).lighting, 'stale');
  emit('device', 2300, { player: 1, active: false, name: 'Player' });
  assert.deepEqual(assessInput(input, 2300).decks, []);
  observer.status('offline');
  assert.equal(assessInput(input, 2400).connected, false);
  observer.status('live');
  assert.equal(assessInput(input, 2500).receiving, false);
  emit('beat', 2600, beat);
  assert.equal(assessInput(input, 2600).ready, true);
  assert.equal(assessInput(input, 2600).lighting, 'no-leader');
  input.close();
});

test('deck status survives a pause, requires a fresh master beat for lighting and expires independently', () => {
  const { input, emit } = bridge();
  emit('track', 1, { player: 1, source });
  emit('master', 2, master);
  emit('diagnostics', 3, { running: true, address: null, interfaceName: null, interfaceLabel: null,
    player: 3, sendingStatus: false, interfaces: [], statuses: [{ player: 1, receivedAt: 3 }] });
  emit('position', 4, { player: 1, source, positionMs: 0, playbackStatus: 'paused' });
  assert.equal(assessInput(input, 5).ready, true);
  assert.equal(assessInput(input, 5).lighting, 'paused');
  emit('position', 6, { player: 1, source, positionMs: 0, playbackStatus: 'playing' });
  emit('beat', 7, { ...beat, player: 2 });
  assert.equal(assessInput(input, 8).lighting, 'waiting');
  emit('beat', 9, { ...beat, beatWithinBar: null });
  assert.equal(assessInput(input, 10).lighting, 'waiting');
  emit('beat', 11, beat);
  assert.equal(assessInput(input, 12).lighting, 'ready');
  assert.equal(assessInput(input, 3000).ready, true);
  assert.equal(assessInput(input, 3000).lighting, 'stale');
  assert.equal(assessInput(input, 8000).ready, false);
  input.close();
});

test('both sources can receive independently on deck 1 and OSC expiry leaves the bridge intact', () => {
  const link = bridge();
  const osc = new DjayOscEventSource(1);
  const input = new ObservedInput(osc);
  const status = (now: number) => assessInput(input, now, {
    leader: osc.leader, listening: true, hasTransport: player => osc.hasTransport(player, now)
  });
  const both = (now: number) => [assessInput(link.input, now).receiving, status(now).receiving];
  assert.deepEqual(both(1), [false, false]);
  osc.accept([{ address: '/djay/mixer/crossfader', args: [0] }], 2);
  assert.deepEqual(both(2), [false, true]);
  assert.equal(status(2).ready, false);
  link.emit('track', 3, { player: 1, source, title: 'Link' });
  link.emit('beat', 4, beat);
  const sample = (ms: number, count: number) => osc.accept(Object.entries({
    'song/title': 'OSC', 'playback/playing': 1, 'playback/time': count / 2, 'playback/bar': 1, 'playback/beat': count
  }).map(([key, value]) => ({ address: '/djay/turntable1/' + key, args: [value] })), ms);
  sample(10, 1);
  sample(510, 2);
  assert.deepEqual(both(510), [true, true]);
  assert.equal(status(510).lighting, 'ready');
  assert.equal(status(510).decks[0]?.title, 'OSC');
  assert.equal(assessInput(link.input, 510).decks[0]?.title, 'Link');
  link.emit('beat', 1900, { ...beat, beatWithinBar: 2 });
  osc.expire(2011);
  assert.deepEqual(both(2011), [true, false]);
  assert.equal(status(2011).stale, true);
  assert.deepEqual(status(2011).decks, []);
  sample(2100, 3);
  assert.equal(status(2100).lighting, 'waiting');
  input.close();
  link.input.close();
});

test('OSC decks work without a lead deck; view URLs round-trip independently of the sender', () => {
  const osc = new DjayOscEventSource(null);
  const input = new ObservedInput(osc);
  osc.accept([{ address: '/djay/turntable1/song/loaded', args: [1] }], 10);
  const status = assessInput(input, 10, { leader: null, listening: true, hasTransport: player => osc.hasTransport(player, 10) });
  assert.equal(status.ready, true);
  assert.equal(status.lighting, 'no-leader');
  const config = liveInputConfig({ PUBLIC_PRODJ_DJAY_LEAD_DECK: '3' });
  assert.deepEqual(config, { source: 'prodj-link', leader: 3 });
  for (const source of ['prodj-link', 'djay-osc', 'replay'] as const) {
    for (const view of ['decks', 'lighting', 'connections'] as const) {
      const url = new URL(viewUrl(view, source), 'http://localhost:4325');
      assert.equal(url.pathname, '/' + view + '/');
      assert.equal(viewSource(url.search, config.source), source);
    }
  }
  assert.equal(viewSource('?source=invalid', 'djay-osc'), 'djay-osc');
  assert.equal(viewSource('', config.source), 'prodj-link');
  input.close();
});

test('OSC deck status shows section messages independently of beat events', () => {
  const osc = new DjayOscEventSource(null);
  const input = new ObservedInput(osc);
  const send = (path: string, value: string | number, now: number) =>
    osc.accept([{ address: '/djay/turntable1/' + path, args: [value] }], now);
  const current = (now: number) => assessInput(input, now, {
    leader: null, listening: true, hasTransport: player => osc.hasTransport(player, now),
    currentSection: player => osc.currentSection(player, now)
  }).decks[0]?.display?.phrase;
  send('song/loaded', 1, 10);
  assert.equal(current(10), null);
  send('playback/segment/type', 'Intro', 20);
  assert.equal(current(20), 'Intro');
  send('playback/segment/type', 'Verse', 30);
  assert.equal(current(30), 'Verse');
  send('song/loaded', 0, 40);
  assert.equal(current(40), undefined);
  send('song/loaded', 1, 50);
  assert.equal(current(50), null);
  input.close();
});

test('workspace assignments override legacy links independently and can disable a source', () => {
  const assigned = '?source=replay&decksSource=djay-osc&lightingSource=off';
  assert.equal(workspaceSource(assigned, 'decks', 'prodj-link'), 'djay-osc');
  assert.equal(workspaceSource(assigned, 'lighting', 'prodj-link'), null);
  assert.equal(workspaceSource('?source=replay&decksSource=djay-osc', 'lighting', 'prodj-link'), 'replay');
  assert.equal(workspaceSource('?lightingSource=unknown', 'lighting', 'prodj-link'), 'prodj-link');
});

test('a GUI-selected OSC leader must have current transport and becomes master on a fresh beat', () => {
  const osc = new DjayOscEventSource(1);
  const input = new ObservedInput(osc);
  const beatOn = (player: number, ms: number, beat: number) => osc.accept(Object.entries({
    'playback/playing': 1, 'playback/time': beat / 2, 'playback/bar': 1, 'playback/beat': beat,
    'playback/bpm': 120
  }).map(([field, value]) => ({ address: `/djay/turntable${player}/${field}`, args: [value] })), ms);
  beatOn(1, 10, 2);
  beatOn(1, 510, 3);
  assert.equal(input.snapshot.master?.payload.player, 1);
  assert.equal(osc.selectLeader(2, 520), false);
  beatOn(2, 530, 2);
  assert.equal(osc.selectLeader(2, 540), true);
  assert.equal(input.snapshot.master?.payload.player, null);
  beatOn(1, 1010, 4);
  assert.equal(input.snapshot.master?.payload.player, null);
  beatOn(2, 1030, 3);
  assert.equal(input.snapshot.master?.payload.player, 2);
  input.close();
  osc.disconnect();
});

test('overview keeps the announced device per player, including shared IPs and players without beats', () => {
  const { input, emit } = bridge();
  const controller = { name: 'XDJ-XZ', address: '192.0.2.1' };
  const other = { name: 'freedj-3000', address: '192.0.2.4' };
  for (const player of [1, 2]) emit('device', 1, { player, active: true, ...controller });
  emit('device', 1, { player: 4, active: true, ...other });
  assert.deepEqual(assessInput(input, 2).decks.map(deck => deck.device), [controller, controller, other]);
  emit('device', 3, { player: 4, active: true, name: 'CDJ-3000' });
  assert.deepEqual(assessInput(input, 4).decks[2]?.device, { name: 'CDJ-3000', address: null });
  input.close();
});

test('overview expires live beat details without estimating track position', () => {
  const { input, emit } = bridge();
  emit('beat', 2, beat);
  const live = assessInput(input, 3);
  assert.equal(live.decks[0]?.device, null);
  assert.equal(live.decks[0]?.tempo, 120);
  assert.equal(live.decks[0]?.beatWithinBar, 1);
  assert.equal(live.decks[0]?.trackBeat, null);
  assert.equal(assessInput(input, 2100).decks[0]?.tempo, null);
  input.close();
});

test('connections groups physical devices by IP, includes the mixer and drops lost players', () => {
  const { input, emit, observer } = bridge();
  const controller = { name: 'XDJ-XZ', address: '192.0.2.1' };
  for (const player of [1, 2, 33]) emit('device', 1, { player, active: true, ...controller });
  emit('device', 1, { player: 4, active: true, name: 'CDJ-3000', address: '192.0.2.4' });
  emit('beat', 2, beat);
  assert.deepEqual(assessInput(input, 3).devices, [
    { ...controller, players: [
      { number: 1, current: true }, { number: 2, current: false }, { number: 33, current: false }
    ] },
    { name: 'CDJ-3000', address: '192.0.2.4', players: [{ number: 4, current: false }] }
  ]);
  emit('device', 4, { player: 2, active: false, ...controller });
  assert.deepEqual(assessInput(input, 2002).devices[0]?.players, [
    { number: 1, current: false }, { number: 33, current: false }
  ]);
  observer.status('offline');
  assert.deepEqual(assessInput(input, 2003).devices, []);
  input.close();
});

test('a saved XDJ address remains selectable after restart until live data arrives', () => {
  const { input, emit } = bridge();
  const address = '192.0.2.1';
  const selection = (now: number, choice = address) => activeLinkDevice(assessInput(input, now).devices, choice);
  for (const player of [1, 2, 33]) emit('device', 1, { player, name: 'XDJ-XZ', address, active: true });
  emit('beat', 2, beat, true);
  assert.equal(selection(3), undefined);
  emit('beat', 10, beat);
  assert.equal(selection(11)?.address, address);
  assert.equal(selection(11, '')?.address, address);
  assert.equal(selection(11, 'replay'), undefined);
  assert.equal(selection(2010), undefined);
  input.close();
});

test('displays the latest actual packet, including replies after a successful send', () => {
  assert.equal(latestOutputPacket(null, 'HID', null), null);
  assert.deepEqual(latestOutputPacket(100, 'ArtPollReply', 120), { at: 120, direction: 'tx', kind: 'DMX' });
  assert.deepEqual(latestOutputPacket(150, 'ArtPollReply', 120), { at: 150, direction: 'rx', kind: 'ArtPollReply' });
});

test('Vite groups the XDJ-XZ MAC with its IP and logical IDs across announcement order and loss', () => {
  const { input, emit } = bridge();
  const common = { name: 'XDJ-XZ', address: '192.0.2.1', active: true };
  const log = () => assessInput(input, 100).devices.map(linkLogLine);
  emit('device', 1, { ...common, player: 33 });
  assert.deepEqual(log(), ['[Pro DJ Link] XDJ-XZ · 192.0.2.1 · Geräte-IDs 33']);
  emit('device', 2, { ...common, player: 2 });
  emit('device', 3, { ...common, player: 1, mac: '02:AB:CD:00:00:01' });
  assert.deepEqual(log(), ['[Pro DJ Link] XDJ-XZ · MAC 02:AB:CD:00:00:01 · 192.0.2.1 · Geräte-IDs 1, 2, 33']);
  emit('device', 4, { ...common, player: 1, active: false });
  assert.deepEqual(log(), ['[Pro DJ Link] XDJ-XZ · 192.0.2.1 · Geräte-IDs 2, 33']);
  input.close();
});

test('Art-Net log separates a MAC suffix once, prefers the packet and preserves other parentheses', () => {
  const node = { name: 'NetWork Node 2(02:ab:cd:00:00:01)', address: '192.0.2.2' };
  assert.equal(deviceLogLabel(node), 'NetWork Node 2 · MAC 02:AB:CD:00:00:01 · 192.0.2.2');
  assert.equal(deviceLogLabel({ ...node, mac: '02:AB:CD:00:00:02' }), 'NetWork Node 2 · MAC 02:AB:CD:00:00:02 · 192.0.2.2');
  assert.equal(deviceLogLabel({ ...node, name: 'Node (Stage)' }), 'Node (Stage) · 192.0.2.2');
});

test('tablet retains paused display values without implying fresh beats or keeping expired data', () => {
  const { input, emit } = bridge();
  emit('track', 1, { player: 1, source, title: 'Test', album: 'Album', duration: 180000, tempo: 120 });
  emit('master', 2, master);
  emit('diagnostics', 3, { running: true, address: null, interfaceName: null, interfaceLabel: null,
    player: 5, sendingStatus: false, interfaces: [], statuses: [{ player: 1, receivedAt: 3 }] });
  emit('beat', 4, { ...beat, trackBeat: 81 });
  emit('position', 5, { player: 1, source, positionMs: 40000, playbackStatus: 'paused', liveBpm: 120.6 });
  const deck = assessInput(input, 3000).decks[0];
  assert.deepEqual(deck.display, { album: 'Album', bpm: 120.6, playback: 'paused', elapsed: '0:40', remaining: '2:20',
    trackBeat: 81, barBeat: 1, phrase: null, bank: null });
  assert.equal(deck.beat, false);
  assert.equal(deck.trackBeat, null);
  assert.equal(assessInput(input, 8000).decks[0].display, null);
  input.close();
});
