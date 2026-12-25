import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { ProDjLinkSession } from '../application/session';
import { lightingFrame } from '../domain/lighting';
import { encodeMonitorUniverse } from '../domain/lighting-patch';
import { DjayOscEventSource } from './djay-osc-source';

function setup(t: TestContext, from = 1, manual = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const to = 3 - from;
  const source = new DjayOscEventSource(manual ? from : null);
  const session = new ProDjLinkSession();
  const events: unknown[] = [];
  const pulses: number[] = [];
  let previous = -1;
  t.after(source.subscribe({ status() {}, error: assert.fail, event(e) {
    events.push(e);
    const s = session.applyRaw(e);
    if (s.lighting.status === 'synced' && s.lighting.animation.at !== previous) {
      previous = s.lighting.animation.at;
      pulses.push(previous);
    }
  } }));
  let now = 0;
  function tick(ms: number) {
    t.mock.timers.tick(ms - now);
    now = ms;
  }
  function fader(ms: number, progress: number) {
    tick(ms);
    source.accept([{ address: '/djay/mixer/crossfader', args: [from === 1 ? progress : 1 - progress] }], ms);
  }
  function play(ms: number, player: number, index: number, playing = 1) {
    tick(ms);
    const values = { playing, time: index / 2, bar: Math.floor(index / 4) + 1, beat: index % 4 + 1,
      bpm: 120, 'segment/type': player === from ? 'Chorus' : 'Intro' };
    source.accept(Object.entries(values).map(([field, value]) => ({
      address: '/djay/turntable' + player + '/playback/' + field, args: [value]
    })), ms);
  }
  play(100, from, 0);
  play(600, from, 1);
  play(600, to, 0);
  play(1100, from, 2);
  play(1100, to, 1);
  return { session, source, from, to, play, fader, tick, events, pulses };
}

test('both sweep directions blend on the lead clock, hand over on one and replay the same frame', t => {
  for (const from of [1, 2]) {
    const { session, source, to, play, fader, tick, events, pulses } = setup(t, from);
    fader(1200, 0.1);
    fader(1500, 0.43);
    play(1600, from, 3);
    play(1600, to, 2);
    const scene = session.snapshot().lighting;
    assert.equal(scene.player, from);
    assert.equal(scene.crossfade?.to, to);
    const frame = lightingFrame(scene, 1750);
    const solo = lightingFrame({ ...scene, crossfade: undefined }, 1750);
    assert.notDeepEqual(frame.spots.map(s => s.color), solo.spots.map(s => s.color));
    assert.ok(frame.spots.every(s => !s.color[3] || !s.color.slice(0, 3).some(Boolean)));
    fader(1950, 0.51);
    play(2100, from, 4);
    play(2100, to, 3);
    tick(2150);
    assert.equal(source.leader, from);
    play(2600, from, 5);
    play(2620, to, 4);
    tick(2670);
    const after = session.snapshot().lighting;
    assert.equal(after.player, to);
    assert.equal(after.beatWithinBar, 1);
    assert.equal(after.pattern, 'fan');
    assert.deepEqual(pulses.slice(-2), [2100, 2620]);
    const replay = new ProDjLinkSession();
    for (const event of events) replay.applyRaw(event);
    assert.deepEqual(encodeMonitorUniverse(lightingFrame(after, 2780)),
      encodeMonitorUniverse(lightingFrame(replay.snapshot().lighting, 2780)));
    fader(2800, 0.48);
    for (let i = 0; i < 3; i++) {
      play(3100 + 500 * i, from, 6 + i);
      play(3120 + 500 * i, to, 5 + i);
    }
    tick(4200);
    assert.equal(source.leader, to);
    play(4300, from, 8, 0);
    assert.equal(session.snapshot().lighting.crossfade, undefined);
    source.disconnect();
    t.mock.timers.reset();
  }
});

for (const mode of ['manual', 'midpoint', 'stale', 'seek']) {
  test('no crossfade handoff with ' + mode, t => {
    const { source, session, play, fader, tick } = setup(t, 1, mode === 'manual');
    if (mode !== 'midpoint') fader(1101, 0.1);
    if (mode === 'stale') fader(1110, 0.6);
    play(1600, 1, 3);
    play(1600, 2, 2);
    play(2100, 1, 4);
    play(2100, 2, 3);
    if (mode === 'seek') play(2200, 2, 0);
    if (mode !== 'stale') fader(2500, 0.65);
    play(2620, 1, 5);
    play(2620, 2, 4);
    tick(2700);
    assert.equal(source.leader, 1);
    assert.equal(session.snapshot().lighting.crossfade, undefined);
  });
}

test('manual lock on the current deck immediately cancels an active mix', t => {
  const { source, session, play, fader } = setup(t);
  fader(1200, 0.1);
  fader(1400, 0.35);
  play(1600, 1, 3);
  assert.ok(session.snapshot().lighting.crossfade);
  assert.equal(source.selectLeader(1, 1610), true);
  assert.equal(session.snapshot().music.mix, null);
  assert.equal(session.snapshot().lighting.crossfade, undefined);
});

test('returning the fader hands back only on a fresh one and unload clears both layers', t => {
  const { source, session, play, fader, tick } = setup(t);
  fader(1200, 0.1);
  fader(1400, 0.38);
  play(1600, 1, 3);
  play(1600, 2, 2);
  play(2100, 2, 3);
  play(2100, 1, 4);
  fader(2250, 0.65);
  play(2600, 2, 4);
  play(2600, 1, 5);
  tick(2650);
  assert.equal(source.leader, 2);
  fader(2850, 0.35);
  for (let i = 0; i < 3; i++) {
    play(3100 + 500 * i, 1, 6 + i);
    play(3100 + 500 * i, 2, 5 + i);
    assert.equal(source.leader, i < 2 ? 2 : 1);
  }
  tick(4200);
  assert.equal(session.snapshot().lighting.player, 1);
  source.accept([{ address: '/djay/turntable2/song/loaded', args: [0] }], 4210);
  assert.equal(session.snapshot().music.mix, null);
  assert.equal(session.snapshot().lighting.crossfade, undefined);
});

test('both decks modulate one shared frame with the truss crossfade weight', t => {
  const { session, play, fader } = setup(t);
  fader(1200, 0.1);
  fader(1500, 0.575);
  play(1600, 1, 3);
  play(1600, 2, 2);
  const scene = session.snapshot().lighting;
  assert.ok(scene.crossfade);
  const quiet = { positionMs: 0, startMs: 0, at: 1600, rate: 1, playing: true, levels: Array(10).fill(0) };
  const full = { ...quiet, levels: Array(10).fill(0xffffff) };
  const baseline = lightingFrame(scene, 1750);
  assert.ok(baseline.spots.some(s => s.intensity > 0));
  for (const [spectrum, partnerSpectrum] of [[quiet, full], [full, quiet]]) {
    const frame = lightingFrame({ ...scene, spectrum, crossfade: { ...scene.crossfade, partnerSpectrum } }, 1750);
    frame.spots.forEach((s, i) => assert.ok(Math.abs(s.intensity - baseline.spots[i].intensity * 0.825) < 1e-8));
  }
});

test('crossfade latches the partner key on entry and refreshes it at the next lead downbeat', t => {
  const { session, source, play, fader, tick } = setup(t);
  const key = (value: number, ms: number) => {
    tick(ms);
    source.accept([{ address: '/djay/turntable2/playback/key', args: [value] }], ms);
  };
  key(0, 1150);
  fader(1200, 0.1);
  fader(1500, 0.43);
  play(1600, 1, 3);
  play(1600, 2, 2);
  const before = session.snapshot().lighting.crossfade!;
  assert.equal(before.partnerCamelot, '8B');
  key(4, 1700);
  assert.deepEqual(session.snapshot().lighting.crossfade?.partnerColors, before.partnerColors);
  play(2100, 1, 4);
  play(2100, 2, 3);
  tick(2150);
  const after = session.snapshot().lighting.crossfade!;
  assert.equal(after.partnerCamelot, '10B');
  assert.notDeepEqual(after.partnerColors, before.partnerColors);
});

function channel(source: DjayOscEventSource, player: number, value: number, ms: number) {
  source.accept([{ address: '/djay/mixer/turntable' + player + '/lineFader', args: [value] }], ms);
}

test('line faders weight the two decks in either direction without changing the clock or replay', t => {
  for (const from of [1, 2]) {
    const { source, to, session, events, play, fader, tick, pulses } = setup(t, from);
    const count = pulses.length;
    fader(1200, 0.1);
    fader(1400, 0.575);
    channel(source, from, 0.25, 1410);
    channel(source, to, 0.75, 1420);
    assert.equal(pulses.length, count);
    play(1600, from, 3);
    play(1600, to, 2);
    const scene = session.snapshot().lighting;
    assert.equal(scene.player, from);
    assert.ok(scene.crossfade);
    assert.equal(scene.crossfade.progress, 0.575);
    const weighted = lightingFrame(scene, 1750);
    const neutral = lightingFrame({ ...scene, channels: undefined }, 1750);
    // Outer RGB spot, no emitter staggering. At the midpoint the two
    // contributions are 0.125 and 0.375, so the partner owns 75% of the hue.
    const a = scene.spots[0].color, b = scene.crossfade.partnerColors[0];
    assert.notDeepEqual(a, b);
    weighted.spots[0].color.forEach((v, i) => assert.ok(Math.abs(v - (a[i] * 0.25 + b[i] * 0.75)) < 1e-8));
    assert.ok(neutral.spots.some(s => s.intensity > 0));
    weighted.spots.slice(0, 8).forEach((s, i) => assert.ok(Math.abs(s.intensity - neutral.spots[i].intensity / 2) < 1e-8));
    channel(source, from, 0, 1800);
    channel(source, to, 0, 1810);
    assert.deepEqual(session.snapshot().lighting, scene);
    play(2100, from, 4);
    play(2100, to, 3);
    tick(2150);
    assert.ok(encodeMonitorUniverse(lightingFrame(session.snapshot().lighting, 2250)).every(v => v === 0));
    channel(source, to, 1, 2300);
    fader(2450, 0.65);
    play(2600, to, 4);
    tick(2660);
    const after = session.snapshot().lighting;
    assert.equal(after.player, to);
    assert.ok(after.crossfade);
    const frame = lightingFrame(after, 2780);
    assert.deepEqual(frame.spots[0].color, after.spots[0].color);
    const replay = new ProDjLinkSession();
    for (const event of JSON.parse(JSON.stringify(events))) replay.applyRaw(event);
    assert.deepEqual(encodeMonitorUniverse(lightingFrame(replay.snapshot().lighting, 2780)), encodeMonitorUniverse(frame));
    t.mock.timers.reset();
  }
});

test('sparse fader changes are sampled on the boundary and held only for the active sweep', t => {
  const { source, session, play, fader, tick } = setup(t);
  fader(1200, 0.1);
  channel(source, 1, 0.6, 1250);
  channel(source, 2, NaN, 1260);
  channel(source, 2, -1, 1270);
  channel(source, 2, 1.5, 1280);
  fader(1350, 0.4);
  play(1600, 1, 3);
  play(1600, 2, 2);
  const mix = () => session.snapshot().lighting.channels;
  assert.equal(mix()?.leftFader, 0.6);
  assert.equal(mix()?.rightFader, undefined);
  play(2100, 1, 4);
  play(2100, 2, 3);
  channel(source, 2, 0.3, 2120);
  tick(2150);
  assert.equal(mix()?.rightFader, undefined);
  fader(2400, 0.45);
  for (let n = 5; n <= 7; n++) {
    play(100 + n * 500, 1, n);
    play(100 + n * 500, 2, n - 1);
  }
  assert.equal(mix()?.leftFader, 0.6);
  assert.equal(mix()?.rightFader, 0.3);
  fader(4000, 0.1);
  play(4100, 1, 8);
  play(4100, 2, 7);
  tick(4150);
  assert.ok(session.snapshot().lighting.crossfade);
  assert.equal(mix(), undefined);
});

test('line faders alone do not enable a crossfade or override manual selection', t => {
  for (const manual of [true, false]) {
    const { source, session, play } = setup(t, 1, manual);
    channel(source, 1, 0, 1200);
    channel(source, 2, 1, 1210);
    play(1600, 1, 3);
    assert.equal(session.snapshot().lighting.crossfade, undefined);
    assert.equal(source.leader, 1);
    assert.ok(encodeMonitorUniverse(lightingFrame(session.snapshot().lighting, 1750)).some(Boolean));
    t.mock.timers.reset();
  }
});

test('missing partner phrase permits attenuation without inventing a palette or a second pulse', t => {
  const { source, session, fader, play } = setup(t);
  fader(1200, 0.1);
  channel(source, 1, 0, 1250);
  fader(1300, 0.575);
  source.accept(Object.entries({ 'segment/type': 'Unknown', bar: 1, beat: 3, time: 1 })
    .map(([field, value]) => ({ address: '/djay/turntable2/playback/' + field, args: [value] })), 1550);
  play(1600, 1, 3);
  const scene = session.snapshot().lighting;
  assert.equal(scene.crossfade, undefined);
  assert.equal(scene.channels?.leftFader, 0);
  const neutral = lightingFrame({ ...scene, channels: undefined }, 1750);
  assert.ok(neutral.spots.some(s => s.intensity > 0));
  lightingFrame(scene, 1750).spots.forEach((s, i) => {
    assert.deepEqual(s.color, neutral.spots[i].color);
    assert.ok(Math.abs(s.intensity - neutral.spots[i].intensity / 2) < 1e-8);
  });
  source.accept([{ address: '/djay/turntable2/song/loaded', args: [0] }], 1800);
  assert.equal(session.snapshot().lighting.channels, undefined);
});
