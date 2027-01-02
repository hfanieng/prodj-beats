import assert from 'node:assert/strict';
import test from 'node:test';
import { barAccent, lightingFrame, lightingProfile } from './lighting';
import { decodeMonitorUniverse, encodeMonitorUniverse } from './lighting-patch';
import { SpotOneDimming, spotOneLook, tiltFilters } from './purelight-muvy-spotone';
import { ProDjLinkSession } from '../application/session';

const source = { id: 10, player: 1, slot: 'USB_SLOT' };
const master = (player: number | null = 1) => ({ player, tempo: player ? 126 : null, bpm: player ? 120 : null,
  pitchPercent: player ? 5 : null, beatWithinBar: player ? 1 : null, synced: false, bpmOnlySynced: false, handoff: null });
function setup() {
  const session = new ProDjLinkSession();
  let ms = 0;
  const emit = (type: string, payload: unknown) => session.applyRaw({ type, version: 2, ms: ++ms, payload });
  const beat = (bar: number | null, track: number | null = bar, player = 1) => emit('beat', { player, tempo: 126, beatWithinBar: bar, trackBeat: track });
  emit('track', { player: 1, source, title: 'Example track' });
  emit('master', master());
  emit('position', { player: 1, source, positionMs: 0, playbackStatus: 'playing' });
  return { session, emit, beat };
}
const litFront = (session: ProDjLinkSession) =>
  session.snapshot().lighting.spots.filter(spot => spot.side !== 'back' && spot.intensity > 0).map(spot => spot.id);

test('front spots mirror actual master beats 1–4 with no free running BPM clock', () => {
  const { session, emit, beat } = setup();
  assert.equal(session.snapshot().lighting.spots.length, 12);
  assert.deepEqual(litFront(session), []);
  for (let bar = 1; bar <= 4; bar++) {
    beat(bar);
    assert.deepEqual(litFront(session), [`L${bar}`, `R${5 - bar}`]);
    assert.equal(session.snapshot().lighting.status, 'synced');
  }
  const before = session.snapshot().lighting;
  beat(4); // repeated packet at another receive timestamp
  assert.deepEqual(session.snapshot().lighting, before);
  beat(2, 2, 2); // another player cannot drive master lighting
  emit('master', { ...master(), beatWithinBar: 2 }); // status reports are not beat triggers
  assert.deepEqual(session.snapshot().lighting, before);
  beat(null, null);
  assert.deepEqual(litFront(session), []);
  assert.equal(session.snapshot().lighting.status, 'waiting');
});

test('Backtruss advances its own four-spot chase in the encoded automatic frame', () => {
  const { session, emit } = setup();
  for (let count = 1; count <= 4; count++) {
    emit('beat', { player: 1, tempo: 126, beatWithinBar: count, trackBeat: count, section: 'Build-up' });
    const state = session.snapshot().lighting;
    const rear = state.spots.filter(spot => spot.side === 'back');
    assert.deepEqual(rear.map(spot => spot.intensity), rear.map((_, index) => index === count - 1 ? 0.65 : 0));
    const front = state.spots.filter(spot => spot.side !== 'back');
    assert.notDeepEqual(rear.map(spot => spot.intensity), front.slice(2, 6).map(spot => spot.intensity));
    const frame = lightingFrame(state, state.animation.at + state.animation.duration * 0.5);
    const active = decodeMonitorUniverse(encodeMonitorUniverse(frame))
      .filter(spot => spot.startAddress >= 65 && spot.values.some(value => value > 0));
    assert.deepEqual(active.map(spot => spot.startAddress), [65 + (count - 1) * 8]);
    assert.ok(active[0]!.values[count % 2 ? 1 : 2] > 0);
  }
  assert.ok(encodeMonitorUniverse(session.disconnect().lighting).every(value => value === 0));
});

test('relative song energy switches solo trusses on downbeats even within one chorus', () => {
  const { session, emit } = setup();
  const heights = [6, 16, 26, 16].flatMap(level => Array(200).fill(level));
  emit('waveformData', { player: 1, source, data: { sampleMs: 50, heights } });
  function scene(trackBeat: number, positionMs: number) {
    const ms = trackBeat * 500;
    session.applyRaw({ type: 'position', version: 2, ms: ms - 1, payload: { player: 1, source, positionMs, playbackStatus: 'playing' } });
    session.applyRaw({ type: 'beat', version: 2, ms, payload: {
      player: 1, tempo: 120, beatWithinBar: (trackBeat - 1) % 4 + 1, trackBeat, section: 'Chorus'
    } });
    const state = session.snapshot().lighting;
    const frame = encodeMonitorUniverse(lightingFrame(state, state.animation.at + 250));
    return { target: state.animation.trussFade?.to, front: frame.subarray(0, 64).some(Boolean),
      back: frame.subarray(64, 96).some(Boolean) };
  }
  assert.deepEqual(scene(1, 8000).target, [0, 1]);
  assert.deepEqual(scene(2, 28000).target, [0, 1]);
  assert.deepEqual(scene(5, 18000), { target: [0, 1], front: false, back: true });
  assert.deepEqual(scene(9, 28000).target, [1, 0]);
  assert.deepEqual(scene(13, 38000), { target: [1, 0], front: true, back: false });
  assert.deepEqual(scene(17, 45000).target, [1, 1]);
});

test('without waveform data only the current section on beat one switches trusses and the fade lasts one beat', () => {
  const { session } = setup();
  const beat = (ms: number, trackBeat: number, section?: string, upcomingSection?: string) =>
    session.applyRaw({ type: 'beat', version: 2, ms, payload: {
      player: 1, tempo: 120, trackBeat, beatWithinBar: (trackBeat - 1) % 4 + 1, section, upcomingSection
    } }).lighting;
  const levels = (state: ReturnType<typeof beat>, ms: number) => lightingFrame(state, ms).spots
    .map(spot => spot.intensity);

  const verse = beat(500, 1, 'Verse', 'Break');
  assert.equal(verse.animation.trussFade, undefined);
  assert.ok(levels(verse, 750).slice(0, 8).some(level => level > 0));
  assert.ok(levels(verse, 750).slice(8).every(level => level === 0));
  assert.equal(beat(1000, 2, 'Break').animation.trussFade, undefined);

  const brk = beat(2500, 5, 'Break');
  assert.deepEqual(brk.animation.trussFade, { from: [1, 0], to: [0.2, 1], at: 2500, duration: 500 });
  assert.ok(levels(brk, 2500).slice(8).every(level => level === 0));
  const unweighted = levels({ ...brk, animation: {
    ...brk.animation, trussFade: { from: [1, 1], to: [1, 1], at: 2500, duration: 500 }
  } }, 2750);
  levels(brk, 2750).forEach((level, index) => {
    assert.ok(Math.abs(level - unweighted[index]! * (index < 8 ? 0.6 : 0.5)) < 1e-9);
  });
  assert.ok(levels(brk, 3000).slice(8).every(level => level > levels(brk, 3000)[0]!));
  assert.deepEqual(beat(3000, 6, 'Break', 'Chorus').animation.trussFade, brk.animation.trussFade);

  const chorus = beat(4500, 9, 'Chorus');
  assert.deepEqual(chorus.animation.trussFade, { from: [0.2, 1], to: [1, 1], at: 4500, duration: 500 });
  assert.ok(levels(chorus, 4725).every(level => level > 0));
  assert.deepEqual(beat(6500, 13).animation.trussFade?.to, [1, 0]);
});

test('pause holds a truss fade and a seek or track change clears the old scene', () => {
  const { session } = setup();
  const send = (type: string, ms: number, payload: unknown) =>
    session.applyRaw({ type, version: 2, ms, payload }).lighting;
  const beat = (ms: number, bar: number | null, section?: string) =>
    send('beat', ms, { player: 1, tempo: 120, beatWithinBar: bar, trackBeat: null, section });
  const position = (ms: number, playbackStatus: 'paused' | 'playing') =>
    send('position', ms, { player: 1, source, positionMs: 125, playbackStatus });

  const back = beat(500, 1, 'Pre-Chorus');
  assert.equal(back.pattern, 'buildup');
  assert.deepEqual(back.animation.trussFade?.to, [0.2, 1]);
  const paused = position(625, 'paused');
  assert.deepEqual(lightingFrame(paused, 3000).spots, lightingFrame(back, 625).spots);
  position(3125, 'playing');
  const resumed = beat(3250, 2, 'Pre-Chorus');
  assert.equal(resumed.animation.trussFade?.at, 3125);

  position(3500, 'paused');
  const seek = beat(3600, null);
  assert.equal(seek.animation.trussFade, undefined);
  assert.ok(lightingFrame(seek, 3600).spots.every(spot => spot.intensity === 0));
  position(3700, 'playing');
  assert.equal(beat(3800, 2).animation.trussFade, undefined);
  assert.deepEqual(beat(5000, 1, 'Drop').animation.trussFade?.to, [1, 1]);
  const changed = send('track', 5100, { player: 1, source: { ...source, id: 11 } });
  assert.equal(changed.animation.trussFade, undefined);
  assert.equal(changed.status, 'waiting');
});

test('pause holds the chase; master/track changes reset it until a new matching beat', () => {
  const { session, emit, beat } = setup();
  beat(2);
  emit('position', { player: 1, source, positionMs: 1000, playbackStatus: 'paused' });
  beat(3);
  assert.equal(session.snapshot().lighting.status, 'paused');
  assert.deepEqual(litFront(session), ['L2', 'R3']);
  emit('position', { player: 1, source, positionMs: 1000, playbackStatus: 'playing' });
  beat(4);
  assert.deepEqual(litFront(session), ['L4', 'R1']);
  emit('master', master(2));
  assert.deepEqual(litFront(session), []);
  beat(1, 5); // old master
  assert.deepEqual(litFront(session), []);
  beat(3, 3, 2);
  assert.deepEqual(litFront(session), ['L3', 'R2']);
  emit('master', master());
  beat(2, 6);
  emit('track', { player: 1, source: { ...source, id: 11 }, title: 'Next track' });
  assert.deepEqual(litFront(session), []);
  beat(1, 1);
  assert.deepEqual(litFront(session), ['L1', 'R4']);
  emit('track', { player: 1, source: null });
  assert.deepEqual(litFront(session), []);
});

test('phrase palettes use known track structure and clear with loss/reset', () => {
  const { session, emit, beat } = setup();
  emit('structure', { player: 1, source, bank: 'default', mood: 'mid', phrases: [
    { startBeat: 1, beats: 4, kind: 'intro' }, { startBeat: 5, beats: 4, kind: 'chorus' }
  ] });
  beat(1, 1);
  assert.deepEqual(session.snapshot().lighting.spots[0]!.color, [0, 30 / 255, 1, 0]);
  beat(1, 5);
  assert.deepEqual(session.snapshot().lighting.spots[2]!.color, [1, 220 / 255, 20 / 255, 0]);
  session.applyRaw({ type: 'beat', version: 2, ms: 1, payload: { player: 1, tempo: 126, beatWithinBar: 3, trackBeat: 3 } });
  assert.equal(litFront(session).length, 8);
  emit('device', { player: 1, active: false, name: 'Controller A' });
  assert.deepEqual(litFront(session), []);
  assert.equal(session.snapshot().lighting.player, null);
  assert.equal(session.snapshot().lighting.status, 'waiting');
  emit('master', master()); // a status-only report cannot revive a lost device
  assert.deepEqual(litFront(session), []);
  assert.equal(session.snapshot().lighting.tempo, null);
  assert.ok(session.disconnect().lighting.spots.every(spot => spot.intensity === 0));
  emit('master', master());
  beat(2, 6);
  assert.ok(session.reset().lighting.spots.every(spot => spot.intensity === 0));
});


test('fan travels out and back using absolute beats and seeks deterministically', () => {
  const { session, beat } = setup();
  for (const [track, left] of [[1, 1], [2, 2], [3, 3], [4, 4], [5, 3], [6, 2], [7, 1], [2, 2]]) {
    beat((track! - 1) % 4 + 1, track);
    assert.deepEqual(litFront(session), [`L${left}`, `R${5 - left!}`]);
  }
});

test('event-time fades and accented pulses are bounded, deterministic and do not free run', () => {
  const { session, beat } = setup();
  beat(1);
  const state = session.snapshot().lighting;
  const { at, duration } = state.animation;
  const frame = (fraction: number) => lightingFrame(state, at + duration * fraction);
  assert.ok(frame(0).spots.every(spot => spot.intensity === 0));
  assert.ok(frame(0.2).spots[0]!.intensity > 0);
  assert.ok(frame(0.45).spots[0]!.intensity > frame(0.2).spots[0]!.intensity);
  assert.ok(frame(0.9).spots[0]!.intensity < frame(0.45).spots[0]!.intensity);
  assert.ok(frame(10).spots.every(spot => spot.intensity === 0));
  assert.equal(frame(10).beatWithinBar, 1);
  assert.deepEqual(frame(0.3), frame(0.3));
  beat(2);
  const second = session.snapshot().lighting;
  assert.ok(lightingFrame(second, second.animation.at + second.animation.duration * 0.45).spots[1]!.intensity < frame(0.45).spots[0]!.intensity);
});

test('crossfade preserves outgoing light, freezes on pause and resets on disconnect', () => {
  const { session, emit, beat } = setup();
  beat(1);
  const first = session.snapshot().lighting;
  beat(2);
  const second = session.snapshot().lighting;
  const atStart = lightingFrame(second, second.animation.at);
  assert.ok(atStart.spots[0]!.intensity > 0);
  assert.equal(atStart.spots[1]!.intensity, 0);
  const halfway = lightingFrame(second, second.animation.at + second.animation.duration * 0.2);
  assert.ok(halfway.spots[0]!.intensity > 0 && halfway.spots[1]!.intensity > 0);
  assert.notDeepEqual(first, second);
  emit('position', { player: 1, source, positionMs: 1000, playbackStatus: 'paused' });
  const paused = session.snapshot().lighting;
  assert.deepEqual(lightingFrame(paused, 1000), lightingFrame(paused, 2000));
  assert.ok(lightingFrame(session.disconnect().lighting, 2000).spots.every(spot => spot.intensity === 0));
});


test('tempo changes adjust the next envelope without retriggering on status or duplicate beats', () => {
  const { session, emit, beat } = setup();
  beat(1);
  const first = session.snapshot().lighting;
  emit('master', { ...master(), tempo: 60 });
  beat(1);
  assert.deepEqual(session.snapshot().lighting.animation, first.animation);
  emit('beat', { player: 1, tempo: 60, beatWithinBar: 2, trackBeat: 2 });
  assert.equal(session.snapshot().lighting.animation.duration, 1000);
  emit('beat', { player: 1, tempo: 120, beatWithinBar: 3, trackBeat: 3 });
  assert.equal(session.snapshot().lighting.animation.duration, 500);
});


function structure(emit: ReturnType<typeof setup>['emit'], kind: string) {
  emit('structure', { player: 1, source, bank: 'default', mood: 'mid',
    phrases: [{ startBeat: 1, beats: 64, kind }] });
}

test('chorus alternates full-rig pulses and front groups', () => {
  const { session, emit, beat } = setup();
  structure(emit, 'chorus');
  beat(1, 1);
  assert.equal(session.snapshot().lighting.pattern, 'all');
  assert.deepEqual(litFront(session), ['L1', 'L2', 'L3', 'L4', 'R1', 'R2', 'R3', 'R4']);
  const state = session.snapshot().lighting;
  assert.ok(lightingFrame(state, state.animation.at + state.animation.duration * 0.45).spots.every(spot => spot.intensity > 0));
  beat(2, 2);
  assert.equal(session.snapshot().lighting.pattern, 'groups');
  assert.deepEqual(litFront(session), ['R1', 'R2', 'R3', 'R4']);
  beat(3, 3);
  assert.equal(litFront(session).length, 8);
});

test('verse exchanges left/right banks, then inner/outer pairs with smooth overlap', () => {
  const { session, emit, beat } = setup();
  structure(emit, 'verse-1');
  beat(1, 1);
  assert.deepEqual(litFront(session), ['L1', 'L2', 'L3', 'L4']);
  beat(2, 2);
  assert.deepEqual(litFront(session), ['L1', 'L2', 'L3', 'L4']); // two beats per step
  beat(3, 3);
  assert.deepEqual(litFront(session), ['R1', 'R2', 'R3', 'R4']);
  const state = session.snapshot().lighting;
  const mid = lightingFrame(state, state.animation.at + state.animation.duration * 0.2);
  assert.ok(mid.spots.filter(spot => spot.side !== 'back').every(spot => spot.intensity > 0 && spot.intensity <= 1));
  beat(1, 9);
  assert.deepEqual(litFront(session), ['L2', 'L3', 'R2', 'R3']);
  beat(3, 11);
  assert.deepEqual(litFront(session), ['L1', 'L4', 'R1', 'R4']);
});

test('break uses a subdued full-rig wash; intro/outro retain fanning', () => {
  for (const kind of ['break', 'intro', 'outro']) {
    const { session, emit, beat } = setup();
    structure(emit, kind);
    beat(1, 1);
    const state = session.snapshot().lighting;
    assert.equal(state.pattern, kind === 'break' ? 'wash' : 'fan');
    assert.equal(litFront(session).length, kind === 'break' ? 8 : 2);
    if (kind === 'break') assert.ok(state.spots.every(spot => spot.intensity === (spot.side === 'back' ? 0.3 : 0.55)));
  }
});

test('unknown phrases rotate every four bars; duplicates and foreign beats do not change patterns', () => {
  const { session, beat } = setup();
  for (const [track, pattern] of [[1, 'fan'], [17, 'groups'], [33, 'all'], [49, 'fan']] as const) {
    beat(1, track);
    assert.equal(session.snapshot().lighting.pattern, pattern);
    const state = session.snapshot().lighting;
    beat(1, track);
    beat(2, track + 1, 2);
    assert.deepEqual(session.snapshot().lighting, state);
  }
  beat(1, 33);
  assert.equal(session.snapshot().lighting.pattern, 'all'); // deterministic backward seek
});


test('adaptive profiles use known mood categories with neutral handling for unknown moods', () => {
  assert.equal(lightingProfile('mid', 'chorus').stepBeats, 1);
  assert.equal(lightingProfile('low', 'chorus').stepBeats, 2);
  assert.equal(lightingProfile('high', 'verse-1').stepBeats, 1);
  assert.equal(lightingProfile('mid', 'verse-1').stepBeats, 2);
  assert.equal(lightingProfile('low', 'intro').stepBeats, 4);
  assert.equal(lightingProfile('low', 'break').stepBeats, 8);
  assert.deepEqual(lightingProfile('unrecognised', 'break'), lightingProfile('mid', 'break'));
  assert.deepEqual(lightingProfile('HIGH', 'verse-1'), lightingProfile('high', 'verse-1'));
});

test('mood and phrase profiles latch on beat one; duplicates, status and other players cannot switch them', () => {
  const { session, emit, beat } = setup();
  structure(emit, 'chorus');
  beat(1, 1);
  assert.equal(session.snapshot().lighting.profile.stepBeats, 1);
  emit('structure', { player: 1, source, bank: 'default', mood: 'low',
    phrases: [{ startBeat: 1, beats: 64, kind: 'break' }] });
  beat(2, 2);
  beat(3, 3);
  beat(4, 4);
  assert.equal(session.snapshot().lighting.profile.stepBeats, 1);
  beat(1, 5, 2);
  assert.equal(session.snapshot().lighting.profile.stepBeats, 1);
  beat(1, 5);
  const state = session.snapshot().lighting;
  assert.equal(state.profile.stepBeats, 8);
  assert.equal(state.pattern, 'wash');
  beat(1, 5);
  assert.deepEqual(session.snapshot().lighting, state);
  assert.equal(session.disconnect().lighting.profile.stepBeats, 1);
});

test('slow steps keep their fade timeline across beats while each real beat retriggers only the pulse', () => {
  const { session, emit, beat } = setup();
  structure(emit, 'verse-1');
  beat(1, 1);
  const first = session.snapshot().lighting;
  beat(2, 2);
  const second = session.snapshot().lighting;
  assert.equal(second.animation.transitionAt, first.animation.transitionAt);
  assert.ok(second.animation.at > first.animation.at);
  assert.equal(second.animation.transitionDuration, first.animation.duration * 2 * 0.7);
  beat(3, 3);
  const third = session.snapshot().lighting;
  assert.ok(third.animation.transitionAt > second.animation.transitionAt);
  for (const delta of [0, 100, 500, 1000, 5000]) {
    const frame = lightingFrame(third, third.animation.at + delta);
    assert.ok(frame.spots.every(spot => spot.intensity >= 0 && spot.intensity <= 1));
  }
  assert.ok(lightingFrame(third, third.animation.at + 5000).spots.every(spot => spot.intensity === 0));
});


test('known contiguous phrase endings prepare the next phrase and seeks reset the level', () => {
  const { session, emit, beat } = setup();
  emit('structure', { player: 1, source, bank: 'default', mood: 'mid', phrases: [
    { startBeat: 1, beats: 8, kind: 'verse' }, { startBeat: 9, beats: 8, kind: 'chorus' }
  ] });
  beat(1, 5); assert.equal(session.snapshot().lighting.phraseLevel, 1);
  beat(2, 6); assert.ok(Math.abs(session.snapshot().lighting.phraseLevel - 0.9) < 1e-9);
  beat(4, 8); assert.equal(session.snapshot().lighting.phraseLevel, 0.7);
  beat(1, 9); assert.equal(session.snapshot().lighting.phraseLevel, 1);
  beat(4, 16); assert.equal(session.snapshot().lighting.phraseLevel, 1);
  beat(null, null); assert.equal(session.snapshot().lighting.status, 'waiting');
});


test('bar accents vary gently by phrase and use a neutral fallback', () => {
  assert.deepEqual([1, 2, 3, 4].map(beat => barAccent('break', beat)), [1, 0.94, 0.97, 0.94]);
  assert.deepEqual([1, 2, 3, 4].map(beat => barAccent('verse_1', beat)), [1, 0.85, 0.93, 0.85]);
  assert.deepEqual([1, 2, 3, 4].map(beat => barAccent('chorus', beat)), [1, 0.82, 0.95, 0.82]);
  assert.equal(barAccent(null, 3), 0.8);
  assert.equal(barAccent('chorus', null), 1);
});

test('beat peak and waveform brightness both preserve the phrase fade', () => {
  const { session, emit } = setup();
  emit('structure', { player: 1, source, bank: 'default', mood: 'mid', phrases: [
    { startBeat: 1, beats: 6, kind: 'verse' }, { startBeat: 7, beats: 8, kind: 'chorus' }
  ] });
  emit('beat', { player: 1, tempo: 120, beatWithinBar: 1, trackBeat: 5, previousBeatPeakDb: -27 });
  const state = session.snapshot().lighting;
  const time = state.animation.at + 225;
  const dynamics = {
    waveform: { sampleMs: 100, levels: [0.5], energyLevels: [0.5] },
    positionMs: 0, at: time, rate: 1, playing: false
  };
  const intensity = (sample: typeof state) => lightingFrame(sample, time).spots[0]!.intensity;
  const unmodulated = intensity({ ...state, phraseLevel: 1, beatBrightness: undefined });
  assert.ok(unmodulated > 0);
  assert.ok(Math.abs(state.phraseLevel - 0.8) < 1e-9);
  assert.ok(Math.abs(intensity({ ...state, dynamics }) / unmodulated - 0.6 * 0.8) < 1e-9);
  assert.ok(Math.abs(intensity({ ...state, dynamics, beatBrightness: undefined }) / unmodulated - 0.5 * 0.9 * 0.8) < 1e-9);
});

test('a long verse keeps mirrored colours within each block and returns to its palette on beat 33', () => {
  const { session, emit, beat } = setup();
  structure(emit, 'verse-1');
  beat(1, 1);
  const first = session.snapshot().lighting.spots.map(spot => spot.color);
  let accent = first;
  for (let n = 2; n <= 33; n++) {
    beat((n - 1) % 4 + 1, n);
    const colors = session.snapshot().lighting.spots.map(spot => spot.color);
    if (n === 17) {
      accent = colors;
      assert.deepEqual(accent[0], [1, 0, 0, 0]);
      assert.deepEqual(accent[3], [1, 1, 0, 0]);
      assert.notDeepEqual(accent, first);
    }
    assert.deepEqual(colors, n >= 17 && n < 33 ? accent : first);
    assert.deepEqual(colors.slice(0, 8), colors.slice(0, 8).reverse());
  }
  const front = first.slice(0, 8);
  assert.deepEqual(front, [...front].reverse());
  assert.notDeepEqual(first[0], first[3]);
});

test('a two-beat colour fade continues through the next movement step', () => {
  const { session, emit } = setup();
  emit('structure', { player: 1, source, bank: 'default', mood: 'mid', phrases: [
    { startBeat: 1, beats: 4, kind: 'intro' }, { startBeat: 5, beats: 8, kind: 'chorus' }
  ] });
  const send = (n: number) => session.applyRaw({ type: 'beat', version: 2, ms: n * 500,
    payload: { player: 1, tempo: 120, beatWithinBar: (n - 1) % 4 + 1, trackBeat: n } }).lighting;
  const initial = send(1).spots[0]!.color;
  const change = send(5);
  const target = change.spots[0]!.color;
  assert.notDeepEqual(initial, target);
  assert.deepEqual(lightingFrame(change, 2500).spots[0]!.color, initial);
  const next = send(6);
  assert.deepEqual(lightingFrame(next, 3000).spots[0]!.color, initial.map((v, i) => (v + target[i]!) / 2));
  assert.deepEqual(lightingFrame(next, 3500).spots[0]!.color, target);
});

test('chorus and drop accent successive mirrored pairs on beats one and three', () => {
  for (const kind of ['chorus', 'drop']) {
    const { session, emit, beat } = setup();
    structure(emit, kind);
    const pairs = [['L4', 'R1'], ['L3', 'R2'], ['L2', 'R3'], ['L1', 'R4']];
    for (let n = 1; n <= 8; n++) {
      beat((n - 1) % 4 + 1, n);
      const state = session.snapshot().lighting;
      const frame = lightingFrame(state, state.animation.at + 0.55 * state.animation.duration);
      const white = decodeMonitorUniverse(encodeMonitorUniverse(frame)).filter(spot => spot.values[3] > 0);
      assert.deepEqual(white.map(spot => spot.id), n % 2 ? pairs[(n - 1) / 2] : []);
      assert.ok(white.every(spot => spot.values[3] > 0.6 * 65535 && spot.values.slice(0, 3).every(v => v === 0)));
      assert.ok(encodeMonitorUniverse(lightingFrame(state, state.animation.at + 3 * state.animation.duration)).every(v => v === 0));
    }
  }
});

test('every patched spot keeps RGB and white exclusive through phrase changes and beat accents', () => {
  const { session, emit } = setup();
  const kinds = ['intro', 'verse-1', 'break', 'chorus', 'bridge', 'drop', 'outro'];
  emit('structure', { player: 1, source, bank: 'default', mood: 'mid',
    phrases: kinds.map((kind, index) => ({ kind, startBeat: 1 + index * 8, beats: 8 })) });
  for (const [index, kind] of kinds.entries()) {
    const litWhite = new Set<string>();
    for (let beat = 0; beat < 8; beat++) {
      const n = index * 8 + beat + 1;
      const state = session.applyRaw({ type: 'beat', version: 2, ms: n * 500,
        payload: { player: 1, tempo: 120, beatWithinBar: beat % 4 + 1, trackBeat: n } }).lighting;
      for (let ms = 0; ms < 500; ms += 10) {
        const frame = lightingFrame(state, n * 500 + ms);
        for (const { id, values: [r, g, b, w] } of decodeMonitorUniverse(encodeMonitorUniverse(frame))) {
          if (!w) continue;
          assert.equal(r + g + b, 0, `${kind}, beat ${n}, ${ms} ms, ${id}`);
          if (beat >= 2) litWhite.add(id);
        }
      }
    }
    if (kind === 'break') assert.equal(litWhite.size, 12);
    if (kind === 'intro' || kind === 'outro') assert.deepEqual([...litWhite].sort(), ['L2', 'R3']);
    if (kind === 'verse-1' || kind === 'bridge') assert.deepEqual([...litWhite].sort(), ['L3', 'R2']);
  }
});

test('intro and outro start at opposite ends with reduced intensity and the break keeps a quiet wash', () => {
  for (const kind of ['intro', 'outro', 'down']) {
    const { session, emit, beat } = setup();
    structure(emit, kind);
    beat(1);
    const state = session.snapshot().lighting;
    if (kind === 'down') {
      assert.equal(session.snapshot().music.leader?.current?.raw, 'down');
      assert.equal(state.pattern, 'wash');
      assert.ok(state.profile.pulseStrength < 0.1);
      assert.ok(state.spots.every(spot => spot.color[3] === 1));
      const at = state.animation.at + 80;
      assert.deepEqual(lightingFrame({ ...state, sectionCue: true }, at).spots, lightingFrame(state, at).spots);
    } else {
      assert.deepEqual(litFront(session), kind === 'intro' ? ['L1', 'R4'] : ['L4', 'R1']);
      assert.ok(state.spots.every(s => s.intensity <= (kind === 'intro' ? 0.6 : 0.45)));
    }
  }
});

test('the build opens once, grows over eight movement steps and resets after a seek', () => {
  for (const kind of ['up', 'buildup', 'pre-chorus']) {
    const { session, emit, beat } = setup();
    structure(emit, kind);
    let previous = 0;
    for (let n = 1; n <= 9; n++) {
      const scene = beat((n - 1) % 4 + 1, n).lighting;
      assert.equal(scene.pattern, 'buildup');
      assert.equal(litFront(session).length, Math.min(8, n * 2));
      const rear = scene.spots.slice(8).map(s => s.intensity);
      assert.equal(rear.filter(Boolean).length, n <= 4 ? 1 : 2);
      if (n > 4) assert.deepEqual(rear, [...rear].reverse());
      const level = scene.spots[3].intensity;
      assert.ok(n <= 8 ? level > previous : level === 1);
      previous = level;
    }
    beat(null, null);
    beat(1, 21);
    assert.deepEqual(litFront(session), ['L4', 'R1']);
  }
});

test('chorus answers front accents with rear pairs and the drop overrides an energy solo', () => {
  const { emit, beat } = setup();
  structure(emit, 'chorus');
  const rear = (n: number) => beat(n).lighting.spots.slice(8).map(s => s.intensity);
  assert.deepEqual(rear(1), [0.65, 0.65, 0.65, 0.65]);
  assert.deepEqual(rear(2), [0.2, 0.85, 0.85, 0.2]);
  rear(3);
  assert.deepEqual(rear(4), [0.85, 0.2, 0.2, 0.85]);
  emit('waveformData', { player: 1, source, data: { sampleMs: 50, heights: [...Array(200).fill(31), ...Array(200).fill(0)] } });
  assert.deepEqual(beat(1, 5).lighting.animation.trussFade?.to, [1, 0]);
  structure(emit, 'drop');
  const drop = beat(1, 9).lighting;
  assert.deepEqual(drop.animation.trussFade?.to, [1, 1]);
  assert.ok(drop.spots.every(s => s.intensity === 1));
  assert.ok(decodeMonitorUniverse(encodeMonitorUniverse(lightingFrame(drop, drop.animation.at + 250)))
    .every(spot => spot.values.some(Boolean)));
});

test('a timed lead-in hints at the next palette and joins it continuously without an early scene change', () => {
  const { session, emit } = setup();
  emit('structure', { player: 1, source, bank: 'default', mood: 'mid', phrases: [
    { startBeat: 1, beats: 8, kind: 'verse' }, { startBeat: 9, beats: 8, kind: 'chorus' }
  ] });
  const scene = (n: number) => session.applyRaw({ type: 'beat', version: 2, ms: n * 500, payload: {
    player: 1, tempo: 120, trackBeat: n, beatWithinBar: (n - 1) % 4 + 1
  } }).lighting;
  scene(1);
  assert.equal(scene(4).preparation, undefined);
  const start = scene(5);
  assert.equal(start.preparation?.startBeat, 9);
  assert.equal(start.pattern, 'groups');
  const original = start.spots[0].color;
  const target = start.preparation!.colors![0];
  assert.notDeepEqual(original, target);
  for (const n of [6, 7, 8]) {
    const state = scene(n);
    const frame = lightingFrame(state, n * 500 + 500);
    assert.equal(state.pattern, 'groups');
    assert.equal(state.whitePair, null);
    assert.equal(state.sectionCue, false);
    const ratio = (n - 5) / 10;
    frame.spots[0].color.forEach((v, i) => assert.ok(Math.abs(v - (original[i] * (1 - ratio) + target[i] * ratio)) < 1e-8));
    assert.ok(frame.spots.every(s => !s.color[3] || !s.color.slice(0, 3).some(Boolean)));
  }
  const last = lightingFrame(session.snapshot().lighting, 4500);
  const chorus = scene(9);
  assert.equal(chorus.preparation, undefined);
  assert.equal(chorus.animation.colorFade?.duration, 500);
  assert.deepEqual(lightingFrame(chorus, 4500).spots[0].color, last.spots[0].color);
  assert.equal(chorus.phraseLevel, 1);
});

test('build, release and invalid rekordbox boundaries have distinct preparation rules', () => {
  for (const kind of ['up', 'down', 'unknown', 'verse', 'gap', 'ambiguous', 'empty']) {
    const { emit, beat } = setup();
    const next = { startBeat: kind === 'gap' ? 10 : 9, beats: kind === 'empty' ? 0 : 8,
      kind: ['gap', 'ambiguous', 'empty'].includes(kind) ? 'chorus' : kind };
    emit('structure', { player: 1, source, bank: 'default', mood: 'mid', phrases: [
      { startBeat: 1, beats: 8, kind: 'verse' }, next, ...(kind === 'ambiguous' ? [next] : [])
    ] });
    const scenes = [1, 2, 3, 4].map(n => beat(n, n + 4).lighting);
    if (kind === 'up' || kind === 'down') {
      assert.deepEqual(scenes.map(s => Number(s.phraseLevel.toFixed(2))),
        kind === 'up' ? [1, 0.85, 0.9, 1] : [1, 0.9, 0.8, 0.7]);
      assert.equal(scenes[3].preparation?.target, kind === 'up' ? 'buildup' : 'break');
      const cleared = beat(null, null).lighting;
      assert.equal(cleared.preparation, undefined);
      assert.equal(cleared.phraseLevel, 1);
    } else assert.ok(scenes.every(s => s.preparation === undefined && s.phraseLevel === 1));
  }
});

test('OSC prepares without a countdown and only uses the matching downbeat confirmation', () => {
  for (const mode of ['confirmed', 'withdrawn', 'replaced', 'late', 'pause', 'change', 'seek']) {
    const { session } = setup();
    const send = (n: number, section: string, upcomingSection?: string, sectionChangeOffsetMs?: number) =>
      session.applyRaw({ type: 'beat', version: 2, ms: n * 500, payload: {
        player: 1, tempo: 120, trackBeat: null, beatWithinBar: (n - 1) % 4 + 1, section, upcomingSection, sectionChangeOffsetMs
      } }).lighting;
    const verse = send(1, 'Verse', 'Drop');
    assert.equal(verse.preparation?.remaining, null);
    assert.equal(verse.preparation?.colors, undefined);
    for (let n = 2; n < 8; n++) {
      const current = send(n, 'Verse', 'Drop');
      assert.equal(current.pattern, 'groups');
      assert.equal(current.phraseLevel, 1);
      assert.equal(current.sectionCue, false);
      assert.deepEqual(current.spots.map(s => s.color), verse.spots.map(s => s.color));
    }
    const last = send(8, 'Verse', mode === 'withdrawn' ? undefined : mode === 'replaced' ? 'Break' : 'Drop');
    if (mode === 'withdrawn') assert.equal(last.preparation, undefined);
    if (mode === 'replaced') assert.equal(last.preparation?.target, 'break');
    if (['change', 'pause', 'seek'].includes(mode)) {
      const event = mode === 'change' ? { type: 'track', payload: { player: 1, source: { ...source, id: 11 } } }
        : mode === 'pause' ? { type: 'position', payload: { player: 1, source, positionMs: 2000, playbackStatus: 'paused' } }
        : { type: 'beat', payload: { player: 1, beatWithinBar: null, trackBeat: null } };
      assert.equal(session.applyRaw({ ...event, version: 2, ms: 4100 }).lighting.preparation, undefined);
      continue;
    }
    const next = send(9, 'Drop', undefined, mode === 'late' ? undefined : 0);
    assert.equal(next.animation.colorFade?.duration, mode === 'confirmed' ? 500 : 1000);
    assert.equal(next.sectionCue, mode !== 'late');
    assert.equal(next.preparation, undefined);
  }
});

test('pause freezes a timed tint and a corrected boundary cancels it even for the same target', () => {
  const { session, emit } = setup();
  const update = (startBeat: number) => emit('structure', { player: 1, source, bank: 'default', mood: 'mid', phrases: [
    { startBeat: 1, beats: startBeat - 1, kind: 'verse' }, { startBeat, beats: 8, kind: 'chorus' }
  ] });
  update(9);
  const send = (ms: number, type: string, payload: object) =>
    session.applyRaw({ type, version: 2, ms, payload: { player: 1, source, ...payload } }).lighting;
  send(500, 'beat', { tempo: 120, beatWithinBar: 1, trackBeat: 5 });
  const scene = send(1000, 'beat', { tempo: 120, beatWithinBar: 2, trackBeat: 6 });
  const paused = send(1250, 'position', { positionMs: 1250, playbackStatus: 'paused' });
  assert.deepEqual(lightingFrame(paused, 3000).spots, lightingFrame(scene, 1250).spots);
  const corrected = send(3100, 'structure', { bank: 'default', mood: 'mid', phrases: [
    { startBeat: 1, beats: 12, kind: 'verse' }, { startBeat: 13, beats: 8, kind: 'chorus' }
  ] });
  assert.equal(corrected.preparation, undefined);
  assert.equal(corrected.phraseLevel, 1);
});

test('missing BPM uses consistent real intervals only for the light envelope', () => {
  const { session, emit } = setup();
  emit('master', { ...master(), tempo: null, bpm: null });
  const pulse = (ms: number, trackBeat: number, tempo: number | null = null) =>
    session.applyRaw({ type: 'beat', version: 2, ms, payload: {
      player: 1, tempo, beatWithinBar: (trackBeat - 1) % 4 + 1, trackBeat
    } }).lighting;
  assert.equal(pulse(100, 3).animation.duration, 500);
  assert.equal(pulse(890, 4).animation.duration, 500);
  const scene = pulse(1660, 5);
  assert.equal(scene.animation.duration, 780);
  assert.equal(scene.tempo, null);
  assert.ok(encodeMonitorUniverse(lightingFrame(scene, 2300)).some(Boolean));
  assert.ok(encodeMonitorUniverse(lightingFrame(scene, 3300)).every(value => value === 0));
  assert.equal(pulse(3400, 6).animation.duration, 500);
  assert.equal(pulse(4180, 7).animation.duration, 500);
  assert.equal(pulse(4960, 12).animation.duration, 500);
  assert.equal(pulse(5740, 13).animation.duration, 500);
  assert.equal(pulse(6520, 14, 150).animation.duration, 400);
  assert.equal(pulse(7300, 15).animation.duration, 500);
});

test('additional RGBW banks alternate pairs and reverse the chase independently of B1', () => {
  const { session, beat } = setup();
  const patch = Array.from({ length: 8 }, (_, automaticSlot) => ({
    id: String(automaticSlot), sourceId: 'B1' as const, automaticSlot, startAddress: 1 + automaticSlot * 8
  }));
  for (const [step, expected] of [[1, 2, 7], [0, 3, 6], [1, 2, 5], [0, 3, 4]].entries()) {
    beat(step + 1);
    const state = session.snapshot().lighting;
    const frame = lightingFrame(state, state.animation.at + state.animation.duration * 0.9);
    assert.equal(frame.spots.find(spot => spot.id === 'B1')!.intensity, 0);
    const data = encodeMonitorUniverse(frame, 1, patch);
    assert.deepEqual(decodeMonitorUniverse(data, patch).filter(row => row.values.some(Boolean))
      .map(row => Number(row.id)), expected);
    const dimmed = encodeMonitorUniverse(frame, 1, patch, undefined, { axis: 'tilt', progress: 0.5 });
    assert.deepEqual(dimmed, encodeMonitorUniverse(frame, 0.15, patch));
    const stale = lightingFrame(state, state.animation.at + state.animation.duration * 3);
    assert.ok(!encodeMonitorUniverse(stale, 1, patch).some(Boolean));
  }
});

test('stationary heads follow all four trusses even when their B1 colour source is dark', () => {
  const { session, beat } = setup();
  beat(1);
  const state = session.snapshot().lighting;
  const frame = lightingFrame(state, state.animation.at + state.animation.duration * 0.9);
  const rear = frame.spots.find(spot => spot.id === 'B1')!;
  assert.equal(rear.intensity, 0);
  const peaks = [frame.spots.slice(0, 8), frame.spots.slice(8), frame.banks!.slice(0, 4), frame.banks!.slice(4)]
    .map(row => Math.max(...row.map(spot => spot.intensity)));
  const intensity = 0.35 * peaks.reduce((a, b) => a + b) / 4;
  assert.ok(intensity > 0 && intensity <= 0.35);
  const dimming = new SpotOneDimming();
  dimming.sample(frame, 0);
  assert.deepEqual(dimming.sample(frame, 1000).get('B1'), spotOneLook({ color: rear.color, intensity }));
  assert.equal(dimming.sample({ ...frame, status: 'waiting' }, 1100).size, 0);
});

test('default rig alternates harmonic bars with red/yellow and green/blue on RGBW and SpotOne wheels', () => {
  const { session, emit, beat } = setup();
  emit('track', { player: 1, source, title: 'Example track', keyName: '9A' });
  structure(emit, 'chorus');
  for (let i = 0; i < 64; i++) {
    beat(i % 4 + 1, i + 1);
    if (i % 16 !== 0) continue;
    const state = session.snapshot().lighting;
    const frame = lightingFrame(state, state.animation.at + 1500);
    const filters = tiltFilters(frame);
    if (i === 0 || i === 32) {
      assert.notDeepEqual(filters, [15, 25]);
      assert.notDeepEqual(filters, [45, 35]);
    } else {
      assert.deepEqual(filters, i === 16 ? [15, 25] : [45, 35]);
      assert.deepEqual(frame.spots.slice(0, 2).map(s => s.color), i === 16
        ? [[1, 0, 0, 0], [1, 1, 0, 0]] : [[0, 1, 0, 0], [0, 0, 1, 0]]);
    }
  }
});
