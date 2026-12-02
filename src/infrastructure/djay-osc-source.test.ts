import assert from 'node:assert/strict';
import test from 'node:test';
import { observeSession } from '../application/event-source';
import { LightingMonitor } from '../application/lighting-monitor';
import { ProDjLinkSession } from '../application/session';
import { liveInputConfig } from '../domain/live-input';
import { DjayOscEventSource } from './djay-osc-source';

function send(source: DjayOscEventSource, player: number, ms: number, fields: Record<string, unknown>) {
  source.accept(Object.entries(fields).map(([field, value]) => ({
    address: `/djay/turntable${player}/${field}`, args: [value]
  })), ms);
}

function beat(source: DjayOscEventSource, player: number, ms: number, bar: number, count: number, time: number) {
  send(source, player, ms, { 'playback/bar': bar, 'playback/beat': count, 'playback/time': time });
}

test('requires a manual lead deck when enabling OSC', () => {
  assert.deepEqual(liveInputConfig({}), { source: 'prodj-link', leader: null });
  assert.deepEqual(liveInputConfig({ PUBLIC_PRODJ_LIVE_SOURCE: 'djay-osc', PUBLIC_PRODJ_DJAY_LEAD_DECK: '4' }), { source: 'djay-osc', leader: 4 });
  assert.throws(() => liveInputConfig({ PUBLIC_PRODJ_LIVE_SOURCE: 'djay-osc' }), /deck from 1 to 4/);
});

test('only the configured OSC deck advances lighting and its confirmed section shapes Art-Net frames', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const source = new DjayOscEventSource(2);
  const session = new ProDjLinkSession();
  const stop = observeSession(source, session, () => {}, () => {});
  let now = 0;
  const frames: Uint8Array[] = [];
  const monitor = new LightingMonitor(source, { async send(port, data) {
    assert.equal(port, 0);
    frames.push(data);
  }, async close() {} }, () => now);

  for (const player of [1, 2]) {
    send(source, player, 1000, { 'song/loaded': 1, 'playback/playing': 1, 'playback/bpm': 120,
      'song/title': `Track ${player}`, 'playback/bar': 1, 'playback/beat': 4, 'playback/time': 1.5 });
  }
  beat(source, 1, 1500, 2, 1, 2);
  t.mock.timers.tick(41);
  await monitor.tick();
  assert.ok(frames.at(-1)?.every((value) => value === 0));

  beat(source, 2, 1510, 2, 1, 2);
  send(source, 2, 1532, { 'playback/segment/type': 'Chorus', 'playback/segment/upcomingType': 'Outro' });
  t.mock.timers.tick(41);
  now += 42;
  await monitor.tick();
  const snapshot = session.snapshot();
  assert.equal(snapshot.lighting.player, 2);
  assert.equal(snapshot.lighting.phrase, 'chorus');
  assert.equal(snapshot.decks[1]?.beat?.trackBeat, null);
  assert.equal(snapshot.decks[1]?.beat?.upcomingSection, 'Outro');
  assert.ok(frames.at(-1)?.some((value) => value > 0));

  const joined = new ProDjLinkSession();
  const disconnect = observeSession(source, joined, () => {}, () => {});
  assert.equal(joined.snapshot().decks[1]?.track?.title, 'Track 2');
  assert.equal(joined.snapshot().lighting.phrase, 'chorus');
  disconnect();

  beat(source, 1, 2850, 2, 2, 2.5);
  source.expire(3032);
  await monitor.tick();
  assert.equal(session.snapshot().master, null);
  assert.equal(session.snapshot().decks[0]?.device?.active, true);
  assert.ok(frames.at(-1)?.every((value) => value === 0));
  source.expire(4350);
  assert.equal(session.snapshot().decks[0]?.device?.active, false);
  stop();
  await monitor.close();
});

test('a stop cancels a pending downbeat and an unload invalidates the track and its assets', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const source = new DjayOscEventSource(1);
  const session = new ProDjLinkSession();
  const stop = observeSession(source, session, () => {}, () => {});
  send(source, 1, 1000, { 'song/loaded': 1, 'song/title': 'Old', 'playback/playing': 1,
    'playback/bar': 1, 'playback/beat': 4, 'playback/time': 1.5 });
  beat(source, 1, 1500, 2, 1, 2);
  send(source, 1, 1510, { 'playback/playing': 0 });
  t.mock.timers.tick(41);
  assert.equal(session.snapshot().master, null);
  assert.equal(session.snapshot().decks[0]?.playbackStatus, 'paused');
  const oldSource = session.snapshot().decks[0]?.track?.source;
  send(source, 1, 1600, { 'song/loaded': 0 });
  beat(source, 1, 1610, 2, 1, 2);
  assert.equal(session.snapshot().decks[0]?.track, null);
  send(source, 1, 1700, { 'song/title': 'New', 'song/loaded': 1 });
  assert.notDeepEqual(session.snapshot().decks[0]?.track?.source, oldSource);
  assert.equal(session.snapshot().decks[0]?.track?.title, 'New');
  assert.equal(session.snapshot().decks[0]?.beat, null);
  stop();
});

test('joining during playback starts at the next observed boundary and seeking clears the previous section', () => {
  const source = new DjayOscEventSource(3);
  const session = new ProDjLinkSession();
  const stop = observeSession(source, session, () => {}, () => {});
  beat(source, 3, 1000, 20, 1, 30);
  assert.equal(session.snapshot().master, null);
  send(source, 3, 1100, { 'playback/segment/type': 'Verse' });
  beat(source, 3, 1500, 20, 2, 30.5);
  assert.equal(session.snapshot().decks[2]?.beat?.section, 'Verse');
  beat(source, 3, 1520, 5, 2, 8);
  assert.equal(session.snapshot().lighting.status, 'waiting');
  assert.equal(session.snapshot().decks[2]?.beat?.section, undefined);
  beat(source, 3, 2000, 5, 3, 8.5);
  assert.equal(session.snapshot().decks[2]?.beat?.beatWithinBar, 3);
  stop();
});
