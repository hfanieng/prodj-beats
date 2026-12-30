import { phrasePalette } from '../domain/lighting-color';
import assert from 'node:assert/strict';
import test from 'node:test';
import { observeSession } from '../application/event-source';
import { LightingMonitor } from '../application/lighting-monitor';
import { ProDjLinkSession } from '../application/session';
import { EventParser } from '../domain/events';
import { djayKeyLabel } from '../domain/djay-key';
import { playbackTime } from '../domain/playback-time';
import { musicalEnergy } from '../domain/lighting-music';
import { playingBands } from '../domain/frequency';
import { lightingFrame } from '../domain/lighting';
import { encodeMonitorUniverse } from '../domain/lighting-patch';
import { liveInputConfig } from '../domain/live-input';
import { currentLrcText } from '../domain/lrc';
import { DjayOscEventSource } from './djay-osc-source';

function send(source: DjayOscEventSource, player: number, ms: number, fields: Record<string, unknown>) {
  source.accept(Object.entries(fields).map(([field, value]) => ({
    address: `/djay/turntable${player}/${field}`, args: [value]
  })), ms);
}

function beat(source: DjayOscEventSource, player: number, ms: number, bar: number, count: number, time: number) {
  send(source, player, ms, { 'playback/bar': bar, 'playback/beat': count, 'playback/time': time });
}

test('timed lines follow OSC positions between beats, during pause and after a backward scrub', () => {
  const source = new DjayOscEventSource(1);
  const session = new ProDjLinkSession();
  const stop = observeSession(source, session, () => {}, () => {});
  const lines = [{ timeMs: 50, text: 'Blau' }, { timeMs: 110, text: 'Weiß' }];
  const deck = () => session.snapshot().decks[0]!;
  const text = () => currentLrcText(lines, deck().positionMs);
  send(source, 1, 1000, { 'song/loaded': 1, 'playback/playing': 1, 'playback/bar': 1,
    'playback/beat': 1, 'playback/time': 0 });
  assert.equal(text(), null);
  beat(source, 1, 1050, 1, 1, 0.05);
  assert.equal(deck().positionMs, 0);
  beat(source, 1, 1120, 1, 1, 0.12);
  assert.equal(text(), 'Weiß');
  send(source, 1, 1140, { 'playback/playing': 0 });
  assert.equal(deck().playbackStatus, 'paused');
  assert.equal(text(), 'Weiß');
  send(source, 1, 1150, { 'playback/time': 0.05 });
  assert.equal(text(), 'Blau');
  send(source, 1, 1160, { 'song/loaded': 0 });
  assert.equal(text(), null);
  stop();
});

test('a paused rewind with zero bar and beat retains the track for lyrics when playback resumes', t => {
  const source = new DjayOscEventSource(1);
  const session = new ProDjLinkSession();
  t.after(observeSession(source, session, () => {}, () => {}));
  const deck = () => session.snapshot().decks[0]!;
  const lyrics = [{ timeMs: 400, text: 'Erste Zeile' }, { timeMs: 800, text: 'Zweite Zeile' }];
  const line = () => currentLrcText(lyrics, deck().positionMs);
  send(source, 1, 1000, { 'song/loaded': 1, 'song/title': 'Testtitel', 'song/artist': 'Testduo',
    'playback/playing': 1, 'playback/bar': 14, 'playback/beat': 2, 'playback/time': 29.2 });
  const track = deck().track?.source;
  assert.ok(track);
  send(source, 1, 1100, { 'playback/playing': 0 });
  assert.equal(line(), 'Zweite Zeile');

  for (let ms = 1150; ms <= 3650; ms += 500) {
    beat(source, 1, ms, 0, 0, 0);
    source.expire(ms);
  }
  assert.equal(deck().positionMs, 0);
  assert.equal(deck().beat?.beatWithinBar, null);
  assert.equal(line(), null);
  assert.equal(source.trackFor(1, track.id)?.title, 'Testtitel');

  send(source, 1, 3750, { 'playback/playing': 1, 'playback/bar': 0, 'playback/beat': 0, 'playback/time': 0 });
  beat(source, 1, 4250, 1, 1, 0.5);
  assert.deepEqual(deck().track?.source, track);
  assert.equal(deck().playbackStatus, 'playing');
  assert.equal(line(), 'Erste Zeile');

  beat(source, 2, 5700, 1, 1, 0.5);
  beat(source, 2, 5750, 1, 1, 0.55);
  assert.equal(source.trackFor(1, track.id), undefined);
  assert.equal(deck().track, null);
});

test('restores both deck cards from matched cache entries and replaces stale metadata on track change', () => {
  const source = new DjayOscEventSource(1);
  const snapshot = new ProDjLinkSession();
  const stop = observeSession(source, snapshot, () => {}, () => {});
  const tracks = [
    { player: 1, title: 'First', artist: 'First artist', duration: 240, baseBpm: 133, liveBpm: 132, key: 1 },
    { player: 2, title: 'Second', artist: 'Second artist', album: 'Saved album', duration: 200, baseBpm: 142, liveBpm: 133, key: 23 }
  ];
  source.accept(tracks.flatMap(({ player }) => Object.entries({ bar: 2, beat: 4, time: 20, playing: 0 })
    .map(([field, value]) => ({ address: `/djay/turntable${player}/playback/${field}`, args: [value] }))), 1000, tracks);
  const [first, second] = snapshot.snapshot().decks;
  assert.equal(first?.track?.album, null);
  assert.equal(second?.track?.album, 'Saved album');
  assert.deepEqual([first, second].map(deck => [deck?.track?.artist, deck?.track?.title, deck?.track?.tempo,
    deck?.liveBpm, djayKeyLabel(deck?.playbackKey), playbackTime(deck!).remainingMs]), [
    ['First artist', 'First', 133, 132, '8A', 220000], ['Second artist', 'Second', 142, 133, '1A', 180000]
  ]);
  send(source, 2, 1020, { 'playback/key': 0, 'playback/bpm': 140, 'playback/time': 30 });
  assert.equal(snapshot.snapshot().decks[1]?.liveBpm, 140);
  assert.equal(djayKeyLabel(snapshot.snapshot().decks[1]?.playbackKey), '8B');
  assert.equal(playbackTime(snapshot.snapshot().decks[1]!).remainingMs, 170000);
  const joined = new ProDjLinkSession();
  const leave = observeSession(source, joined, () => {}, () => {});
  assert.equal(joined.snapshot().decks[1]?.playbackKey, 0);
  leave();
  send(source, 2, 1030, { 'song/title': 'Replacement', 'song/loaded': 1 });
  const replaced = snapshot.snapshot().decks[1]!;
  assert.equal(replaced.track?.title, 'Replacement');
  assert.equal(replaced.track?.artist, null);
  assert.equal(replaced.track?.album, null);
  assert.equal(replaced.track?.tempo, null);
  assert.equal(replaced.liveBpm, undefined);
  assert.equal(replaced.playbackKey, undefined);
  assert.equal(playbackTime(replaced).remainingMs, null);
  assert.equal(snapshot.snapshot().decks[0]?.track?.title, 'First');
  send(source, 2, 1031, { 'song/album': '  New album  ' });
  assert.equal(snapshot.snapshot().decks[1]?.track?.album, 'New album');
  assert.deepEqual(snapshot.snapshot().decks[1]?.track?.source, replaced.track?.source);
  send(source, 2, 1032, { 'song/album': '' });
  assert.equal(snapshot.snapshot().decks[1]?.track?.album, null);
  stop();
});

test('enables automatic OSC tempo selection unless a lead deck is configured', () => {
  assert.deepEqual(liveInputConfig({}), { source: 'prodj-link', leader: null });
  assert.deepEqual(liveInputConfig({ PUBLIC_PRODJ_LIVE_SOURCE: 'djay-osc' }), { source: 'djay-osc', leader: null });
  assert.deepEqual(liveInputConfig({ PUBLIC_PRODJ_LIVE_SOURCE: 'djay-osc', PUBLIC_PRODJ_DJAY_LEAD_DECK: '4' }), { source: 'djay-osc', leader: 4 });
  assert.throws(() => liveInputConfig({ PUBLIC_PRODJ_LIVE_SOURCE: 'djay-osc', PUBLIC_PRODJ_DJAY_LEAD_DECK: '5' }), /deck from 1 to 4/);
});

test('keeps the automatic tempo source through a mix and hands off on pause or signal loss', () => {
  const source = new DjayOscEventSource(null);
  const session = new ProDjLinkSession();
  const stop = observeSession(source, session, () => {}, () => {});
  for (const player of [1, 2]) {
    send(source, player, 1000, { 'playback/playing': 1, 'playback/bar': 1,
      'playback/beat': 1, 'playback/time': 0, 'playback/bpm': 120 });
  }
  beat(source, 1, 1500, 1, 2, 0.5);
  assert.equal(session.snapshot().master?.payload.player, 1);
  beat(source, 2, 1510, 1, 2, 0.5);
  assert.equal(source.leader, 1);
  assert.equal(session.snapshot().master?.payload.player, 1);

  send(source, 1, 1600, { 'playback/playing': 0 });
  assert.equal(source.leader, 2);
  assert.equal(session.snapshot().master?.payload.player, null);
  beat(source, 2, 2010, 1, 3, 1);
  assert.equal(session.snapshot().lighting.player, 2);

  send(source, 1, 2100, { 'playback/playing': 1 });
  beat(source, 1, 2500, 1, 3, 1);
  beat(source, 1, 3000, 1, 4, 1.5);
  assert.equal(source.leader, 2);
  source.expire(3510);
  assert.equal(source.leader, 1);
  assert.equal(session.snapshot().master?.payload.player, null);
  source.expire(4500);
  assert.equal(source.leader, null);
  assert.equal(session.snapshot().master, null);
  stop();
});

test('waits with two simultaneous candidates and supports a manual override followed by automatic mode', () => {
  const source = new DjayOscEventSource(null);
  const session = new ProDjLinkSession();
  const stop = observeSession(source, session, () => {}, () => {});
  const bundle = (count: number, ms: number) => source.accept([1, 2].flatMap(player =>
    Object.entries({ playing: 1, bar: 1, beat: count, time: (count - 1) / 2, bpm: 120 })
      .map(([field, value]) => ({ address: `/djay/turntable${player}/playback/${field}`, args: [value] }))), ms);
  bundle(1, 1000);
  bundle(2, 1500);
  assert.equal(source.leader, null);
  assert.equal(session.snapshot().master, null);

  assert.equal(source.selectLeader(2, 1510), true);
  assert.equal(source.leaderOverride, 2);
  bundle(3, 2000);
  assert.equal(session.snapshot().master?.payload.player, 2);
  assert.equal(source.selectLeader(null, 2010), true);
  assert.equal(source.leaderOverride, null);
  bundle(4, 2500);
  assert.equal(session.snapshot().master?.payload.player, 2);
  source.disconnect();
  assert.equal(source.leader, null);
  stop();
});

test('lighting readout reports live deck levels, the mixer and Deck 1 sections independently of beats', () => {
  const source = new DjayOscEventSource(2);
  source.accept([
    { address: '/djay/mixer/turntable1/meter', args: [-8.5] },
    { address: '/djay/mixer/turntable2/meter', args: [-300] },
    { address: '/djay/mixer/crossfader', args: [0] },
    { address: '/djay/mixer/turntable2/lineFader', args: [0.4] }
  ], 1000);
  send(source, 1, 1010, { 'playback/playing': 0, 'playback/segment/type': 'Verse', 'playback/segment/upcomingType': 'Chorus' });
  send(source, 2, 1010, { 'playback/segment/type': 'Drop', 'playback/bar': 5, 'playback/beat': 2, 'playback/time': 9 });
  const { decks, ...lighting } = source.lightingInput(1010);
  assert.deepEqual(lighting, {
    deckLevelsDb: [-8.5, -300, null, null], crossfader: 0, deck1: { section: 'Verse', nextSection: 'Chorus' }
  });
  assert.deepEqual(decks?.[1], { bar: 5, beat: 2, section: 'Drop', nextSection: null, lineFader: 0.4 });
  source.accept([{ address: '/djay/mixer/crossfader', args: [0.75] }], 2000);
  source.accept([{ address: '/djay/mixer/crossfader', args: [2] }], 2001);
  send(source, 1, 2400, { 'song/loaded': 0 });
  assert.deepEqual(source.lightingInput(2500).deckLevelsDb, [null, null, null, null]);
  assert.deepEqual(source.lightingInput(2500).deck1, { section: null, nextSection: null });
  assert.equal(source.lightingInput(2500).crossfader, 0.75);
  source.expire(3900);
  assert.equal(source.lightingInput(3900).crossfader, null);
  assert.equal(source.lightingInput(3900).decks?.[1]?.lineFader, null);
});

test('song structure covers observed playback and leaves seeks and unobserved positions open', () => {
  const source = new DjayOscEventSource(1);
  send(source, 1, 1000, { 'playback/playing': 1, 'playback/segment/type': 'Verse', 'playback/bar': 1, 'playback/beat': 2, 'playback/time': 1 });
  beat(source, 1, 1100, 1, 2, 1.1);
  send(source, 1, 1200, { 'playback/segment/type': 'Chorus', 'playback/bar': 1, 'playback/beat': 2, 'playback/time': 1.2 });
  beat(source, 1, 1300, 1, 2, 1.3);
  send(source, 1, 1400, { 'playback/segment/type': 'Drop', 'playback/bar': 20, 'playback/beat': 2, 'playback/time': 30 });
  beat(source, 1, 1500, 20, 2, 30.1);
  send(source, 1, 1600, { 'playback/segment/type': 'Intro', 'playback/bar': 1, 'playback/beat': 1, 'playback/time': 0.9 });
  beat(source, 1, 1800, 1, 1, 1.05);
  assert.deepEqual(source.lightingInput(1800).decks?.[0]?.observedSections, [
    { startMs: 900, endMs: 1050, kind: 'Intro' },
    { startMs: 1050, endMs: 1200, kind: 'Verse' },
    { startMs: 1200, endMs: 1300, kind: 'Chorus' },
    { startMs: 30000, endMs: 30100, kind: 'Drop' }
  ]);
  send(source, 1, 1810, { 'song/loaded': 0 });
  assert.equal(source.lightingInput(1810).decks?.[0]?.observedSections, undefined);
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
  const lead = snapshot.music.leader;
  assert.equal(lead, snapshot.music.decks[1]);
  assert.equal(lead?.input, 'djay-osc');
  assert.equal(lead?.current?.role, 'peak');
  assert.equal(lead?.upcoming?.role, 'outro');
  assert.equal(lead?.sectionChangeOffsetMs, null); // The initial label is not a transition.
  assert.equal(lead?.trackBeat, null);
  assert.equal(lead?.beatWithinBar, 1);
  assert.equal(lead?.remainingBeats, null);
  assert.equal(lead?.dynamics, null);
  assert.equal(snapshot.music.decks[0].isLeader, false);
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

test('only actual section changes within the inclusive 40 ms downbeat window emit one cue', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const parser = new EventParser();
  for (const offset of [-41, -40, 0, 40, 41]) {
    const source = new DjayOscEventSource(1);
    const events: (number | undefined)[] = [];
    const stop = source.subscribe({ status() {}, error: assert.fail, event(raw) {
      const event = parser.parse(raw);
      if (event.type === 'beat') events.push(event.payload.sectionChangeOffsetMs);
    } });
    send(source, 1, 1000, { 'playback/playing': 1, 'playback/bar': 1, 'playback/beat': 4, 'playback/time': 1.5,
      'playback/segment/type': 'Buildup', 'playback/segment/upcomingType': 'Drop' });
    if (offset < 0) send(source, 1, 1500 + offset, { 'playback/segment/type': 'Drop' });
    beat(source, 1, 1500, 2, 1, 2);
    if (offset >= 0) send(source, 1, 1500 + offset, { 'playback/segment/type': 'Drop' });
    t.mock.timers.tick(41);
    send(source, 1, 1550, { 'playback/segment/type': 'Drop' });
    beat(source, 1, 2000, 2, 2, 2.5);
    beat(source, 1, 2500, 2, 3, 3);
    beat(source, 1, 3000, 2, 4, 3.5);
    beat(source, 1, 3500, 3, 1, 4);
    t.mock.timers.tick(41);
    assert.deepEqual(events, [Math.abs(offset) <= 40 ? offset : undefined, undefined, undefined, undefined, undefined], `offset ${offset}`);
    stop();
  }
});

test('Deck 1 preview and Art-Net share the section, finished-beat peak and finite cue', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const source = new DjayOscEventSource(1);
  const session = new ProDjLinkSession();
  const stop = observeSession(source, session, () => {}, () => {});
  const frames: Uint8Array[] = [];
  let now = 0;
  const monitor = new LightingMonitor(source, { async send(_, frame) { frames.push(frame); }, async close() {} }, () => now);
  const meter = (player: number, ms: number, ...values: number[]) => source.accept(values.map(value => ({
    address: `/djay/mixer/turntable${player}/meter`, args: [value]
  })), ms);
  for (const player of [1, 2]) {
    send(source, player, 1000, { 'playback/playing': 1, 'playback/bpm': 120,
      'playback/bar': 1, 'playback/beat': 4, 'playback/time': 1.5, 'playback/segment/type': 'Build-up' });
  }
  beat(source, 1, 1500, 2, 1, 2);
  t.mock.timers.tick(41);
  assert.equal(session.snapshot().lighting.pattern, 'buildup');
  assert.equal(session.snapshot().lighting.sectionCue, false);
  assert.equal(session.snapshot().lighting.beatBrightness, undefined);
  beat(source, 1, 2000, 2, 2, 2.5);
  const buildupSpots = session.snapshot().lighting.spots.filter(spot => spot.intensity > 0);
  assert.equal(buildupSpots.filter(spot => spot.side !== 'back').length, 4);
  assert.deepEqual(buildupSpots.filter(spot => spot.side === 'back').map(spot => spot.id), ['B2']);
  beat(source, 1, 2500, 2, 3, 3);
  beat(source, 1, 3000, 2, 4, 3.5);
  meter(1, 3100, -48, -27, -39);
  meter(2, 3110, 12);
  send(source, 1, 3480, { 'playback/segment/type': 'Drop' });
  source.accept([
    { address: '/djay/turntable1/playback/bar', args: [3] },
    { address: '/djay/turntable1/playback/beat', args: [1] },
    { address: '/djay/turntable1/playback/time', args: [4] },
    { address: '/djay/mixer/turntable1/meter', args: [-6] }
  ], 3500);
  t.mock.timers.tick(41);
  const { lighting: cue, music } = session.snapshot();
  assert.equal(music.leader?.sectionChangeOffsetMs, -20);
  assert.equal(music.leader?.previousBeatPeakDb, -27);
  assert.equal(music.leader?.current?.kind, 'drop');
  assert.equal(cue.player, 1);
  assert.equal(cue.pattern, 'all');
  assert.ok(Math.abs(cue.beatBrightness! - 0.6) < 1e-9);
  assert.ok(cue.sectionCue);
  assert.deepEqual(cue.animation.trussFade, { from: [0.2, 1], to: [1, 1], at: 3500, duration: 500 });
  assert.ok(lightingFrame(cue, 3500).spots.every(spot =>
    spot.intensity === cue.beatBrightness! * (spot.side === 'back' ? 1 : 0.2)));
  assert.deepEqual(lightingFrame(cue, 3750).spots, lightingFrame({ ...cue, sectionCue: false }, 3750).spots);
  now += 80;
  await monitor.tick();
  assert.deepEqual(frames.at(-1), encodeMonitorUniverse(lightingFrame(cue, 3580)));

  const joined = new ProDjLinkSession();
  const disconnect = observeSession(source, joined, () => {}, () => {});
  assert.equal(joined.snapshot().lighting.sectionCue, false);
  disconnect();
  beat(source, 1, 4000, 3, 2, 4.5);
  assert.equal(session.snapshot().lighting.beatBrightness, 0.8);
  assert.equal(session.snapshot().lighting.sectionCue, false);
  beat(source, 1, 4500, 3, 3, 5);
  assert.equal(session.snapshot().lighting.beatBrightness, undefined);
  stop();
  await monitor.close();
});

test('complete OSC metadata resolves a bounded position window and corrections clear it', t => {
  let calls = 0;
  const source = new DjayOscEventSource(1, identity => {
    calls++;
    if (identity.album === 'Release') return { grade: 'strict', spectrum: { sampleMs: 50, levels: Array(500).fill(0xff0000) } };
    return { grade: 'incomplete' };
  });
  const session = new ProDjLinkSession();
  t.after(observeSession(source, session, () => {}, () => {}));
  const window = () => session.snapshot().decks[0]?.spectrumWindow;
  source.accept([{ address: '/djay/turntable1/playback/time', args: [1] }], 10,
    [{ player: 1, artist: 'Artist', title: 'Title', album: 'Release', duration: 25, baseBpm: 120 }]);
  assert.equal(calls, 0);
  send(source, 1, 100, { 'song/loaded': 1, 'song/title': 'Title', 'song/artist': 'Artist',
    'song/duration': 25, 'song/bpm': 120, 'playback/time': 1, 'playback/playing': 1 });
  assert.equal(calls, 1);
  assert.equal(window(), undefined);
  send(source, 1, 110, { 'song/album': 'Release' });
  assert.equal(window()?.levels.length, 30);
  assert.equal(window()?.startMs, 1000);
  send(source, 1, 120, { 'song/album': 'Release' });
  assert.equal(calls, 2);
  beat(source, 1, 130, 1, 2, 1);
  beat(source, 1, 150, 6, 2, 11);
  assert.equal(window()?.startMs, 11000);
  send(source, 1, 160, { 'song/album': 'Different' });
  assert.equal(window(), undefined);
  send(source, 1, 170, { 'song/album': 'Release' });
  assert.ok(window());
  send(source, 1, 180, { 'song/loaded': 0 });
  assert.equal(window(), undefined);
});

test('OSC uses playback key before song key, falls back on invalid codes and replays the same colors', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const source = new DjayOscEventSource(1), session = new ProDjLinkSession(), replay = new ProDjLinkSession();
  t.after(source.subscribe({ status() {}, error: assert.fail, event(e) {
    session.applyRaw(e);
    replay.applyRaw(JSON.parse(JSON.stringify(e)));
  } }));
  send(source, 1, 0, { 'song/loaded': 1, 'song/title': 'First', 'song/key': 1, 'playback/key': 4,
    'playback/playing': 1, 'playback/bpm': 120, 'playback/segment/type': 'Chorus' });
  beat(source, 1, 100, 1, 4, 1.5);
  const downbeat = (bar: number) => {
    const ms = (bar - 2) * 2000 + 600;
    if (bar > 2) beat(source, 1, ms - 500, bar - 1, 4, (bar - 1) * 2 - 0.5);
    beat(source, 1, ms, bar, 1, (bar - 1) * 2);
    t.mock.timers.tick(50);
    const s = session.snapshot();
    assert.deepEqual(encodeMonitorUniverse(lightingFrame(s.lighting, ms + 1100)),
      encodeMonitorUniverse(lightingFrame(replay.snapshot().lighting, ms + 1100)));
    return s.lighting.spots[0].color;
  };
  assert.deepEqual(downbeat(2), phrasePalette('chorus', 0.5, null, null, '10B')[0]);
  assert.equal(session.snapshot().music.leader?.originalCamelot, '8A');
  send(source, 1, 650, { 'playback/key': 99 });
  beat(source, 1, 1100, 2, 2, 2.5);
  assert.deepEqual(downbeat(3), phrasePalette('chorus', 0.5, null, null, '8A')[0]);
  send(source, 1, 2700, { 'playback/key': 0 });
  send(source, 1, 2800, { 'song/title': 'Second' });
  beat(source, 1, 3100, 3, 2, 4.5);
  assert.equal(session.snapshot().music.leader?.playbackCamelot, null);
  assert.equal(session.snapshot().music.leader?.originalCamelot, null);
  assert.deepEqual(downbeat(4), phrasePalette('chorus')[0]);
});

test('supplemented supplies per-deck bands and energy until an original key correction or unload', t => {
  const source = new DjayOscEventSource(null, identity => ({
    grade: identity.song_key === 0 ? 'supplemented' : 'incomplete',
    spectrum: { sampleMs: 50, levels: Array(500).fill(0xff0000) }
  }));
  const session = new ProDjLinkSession();
  t.after(observeSession(source, session, () => {}, () => {}));
  const grades = () => source.lightingInput(150).decks!.slice(0, 2).map(d => d.matchGrade);
  const fields = { 'song/loaded': 1, 'song/title': 'Title', 'song/duration': 25, 'song/bpm': 120,
    'playback/time': 1, 'playback/playing': 1 };
  send(source, 1, 100, { ...fields, 'song/key': 0 });
  send(source, 2, 100, fields);
  assert.deepEqual(grades(), ['supplemented', 'incomplete']);
  const music = (player: number) => session.snapshot().music.decks.find(d => d.player === player)!;
  assert.deepEqual(playingBands(music(1).spectrum, 100), { bass: 1, mid: 0, high: 0 });
  assert.equal(musicalEnergy(music(1), 100).energy, Math.sqrt(1 / 3));
  assert.equal(musicalEnergy(music(2), 100).energy, null);
  send(source, 1, 110, { 'playback/key': 1, 'playback/bpm': 123 });
  assert.equal(grades()[0], 'supplemented');
  assert.equal(music(1).spectrum?.startMs, 1000);
  send(source, 1, 120, { 'song/key': 1 });
  send(source, 2, 120, { 'song/key': 0 });
  assert.deepEqual(grades(), ['incomplete', 'supplemented']);
  assert.equal(music(1).spectrum, undefined);
  assert.equal(musicalEnergy(music(1), 120).energy, null);
  assert.equal(musicalEnergy(music(2), 120).energy, Math.sqrt(1 / 3));
  send(source, 2, 130, { 'song/loaded': 0 });
  assert.equal(grades()[1], undefined);
  assert.equal(music(2).spectrum, undefined);
});

test('supplemented lighting follows the current position and drops the spectrum on replacement', t => {
  const source = new DjayOscEventSource(1, identity => ({
    grade: identity.title === 'Title' ? 'supplemented' : 'ambiguous',
    spectrum: { sampleMs: 50, levels: Array(500).fill(0xff0000) }
  }));
  const session = new ProDjLinkSession();
  t.after(observeSession(source, session, () => {}, () => {}));
  send(source, 1, 100, { 'song/loaded': 1, 'song/title': 'Title', 'song/duration': 25,
    'song/key': 0, 'song/bpm': 120, 'playback/bpm': 120, 'playback/playing': 1 });
  assert.equal(session.snapshot().decks[0]?.spectrumWindow, undefined);
  beat(source, 1, 110, 1, 1, 0);
  beat(source, 1, 610, 1, 2, 0.5);
  const scene = session.snapshot().lighting;
  assert.equal(scene.spectrum?.startMs, 500);
  const frame = lightingFrame(scene, 750);
  const neutral = lightingFrame({ ...scene, spectrum: undefined }, 750);
  assert.ok(frame.spots.some((spot, i) => spot.intensity < neutral.spots[i].intensity));
  send(source, 1, 800, { 'song/title': 'Other' });
  assert.equal(session.snapshot().lighting.spectrum, undefined);
  assert.equal(session.snapshot().decks[0]?.spectrumWindow, undefined);
});

test('live grids stay independent through metadata corrections, pause and unload without changing OSC beats', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const source = new DjayOscEventSource(null, identity => ({
    grade: identity.song_key === 1 ? 'ambiguous' : identity.artist ? 'strict' : 'supplemented',
    grid: Array.from({ length: 60 }, (_, i) => ({ ms: i * 500, barBeat: (i + (identity.artist ? 0 : 3)) % 4 + 1 }))
  }));
  const session = new ProDjLinkSession();
  t.after(observeSession(source, session, () => {}, () => {}));
  for (const deck of [1, 2]) {
    send(source, deck, 1, { 'song/loaded': 1, 'song/title': 'Test', 'song/duration': 30,
      ...(deck === 1 ? { 'song/artist': 'Artist', 'song/album': 'Album' } : {}),
      'song/key': 0, 'song/bpm': 120, 'playback/playing': 1 });
  }
  for (let i = 0; i <= 90; i++) {
    for (const deck of [1, 2]) send(source, deck, 10 + i * 50, {
      'playback/time': i * 0.05 + 0.025, 'playback/beat': Math.floor(i / 10) % 4 + 1,
      'playback/bar': Math.floor(i / 40) + 1, 'playback/phase': (i % 10 + 0.5) / 10
    });
  }
  const grids = () => source.lightingInput(4550).decks!.slice(0, 2).map(d => d.beatgrid);
  assert.deepEqual(grids().map(g => g?.barOffsetBeats), [0, 3]);
  assert.deepEqual(grids().map(g => g?.offsetMs), [0, 0]);
  assert.equal(session.snapshot().decks[1].beat?.beatWithinBar, 2);
  assert.equal(session.snapshot().decks[1].beat?.trackBeat, null);
  send(source, 1, 4520, { 'playback/playing': 0 });
  assert.deepEqual(grids().map(g => g?.status), ['waiting', 'validated']);
  send(source, 2, 4530, { 'song/key': 1 });
  assert.equal(grids()[1], undefined);
  send(source, 2, 4540, { 'song/key': 0 });
  assert.equal(grids()[1]?.status, 'waiting');
  send(source, 2, 4550, { 'song/loaded': 0 });
  assert.equal(grids()[1], undefined);
});

test('grid verification gates PWV7 per deck and clears energy on stale samples, pause or metadata change', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const candidate = {
    grid: Array.from({ length: 160 }, (_, i) => ({ ms: i * 500, barBeat: i % 4 + 1 })),
    spectrum: { sampleMs: 50 as const, levels: Array(1600).fill(0xff0000) }
  };
  const source = new DjayOscEventSource(null, identity => identity.song_key === 0
    ? { grade: 'review', candidate } : { grade: 'incomplete' });
  const session = new ProDjLinkSession();
  t.after(observeSession(source, session, () => {}, () => {}));
  for (const deck of [1, 2]) send(source, deck, 0, {
    'song/loaded': 1, 'song/title': 'Test', 'song/duration': 80, 'song/album': 'Album',
    'song/key': 0, 'song/bpm': 60, 'playback/playing': 1
  });
  function play(start: number, end: number) {
    for (let i = start; i <= end; i++) for (const deck of [1, 2]) {
      beat(source, deck, i * 100, Math.floor(i / 20) + 1, Math.floor(i / 5) % 4 + 1, i / 10);
    }
  }
  const grades = (now: number) => source.lightingInput(now).decks!.slice(0, 2).map(d => d.matchGrade);
  const energy = (player: number, now: number) =>
    musicalEnergy(session.snapshot().music.decks.find(d => d.player === player)!, now).energy;
  play(0, 159);
  assert.deepEqual(grades(15900), ['review', 'review']);
  assert.equal(energy(1, 15900), null);
  play(160, 161);
  assert.deepEqual(grades(16100), ['grid-verified', 'grid-verified']);
  assert.equal(energy(1, 16100), Math.sqrt(1 / 3));
  assert.equal(energy(2, 16100), Math.sqrt(1 / 3));
  send(source, 1, 16110, { 'song/key': 1 });
  assert.equal(energy(1, 16110), null);
  assert.deepEqual(grades(16110), ['incomplete', 'grid-verified']);
  source.expire(16351);
  assert.deepEqual(grades(16351), ['incomplete', 'review']);
  assert.equal(energy(2, 16351), null);
  play(164, 330);
  assert.deepEqual(grades(33000), ['incomplete', 'grid-verified']);
  send(source, 2, 33010, { 'playback/playing': 0 });
  assert.equal(energy(2, 33010), null);
  assert.deepEqual(grades(33010), ['incomplete', 'review']);
});
