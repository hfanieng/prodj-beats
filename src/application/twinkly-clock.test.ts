import assert from 'node:assert/strict';
import test from 'node:test';
import { ProDjLinkSession } from './session';
import { TwinklyClock } from './twinkly-clock';

function setup() {
  const clock = new TwinklyClock();
  const session = new ProDjLinkSession();
  const send = (type: string, ms: number, payload: object) =>
    clock.update(session.applyRaw({ type, version: 2, ms, payload }));
  const beat = (ms: number, trackBeat: number | null, beatWithinBar = 1, player = 1, tempo = 120) =>
    send('beat', ms, { player, trackBeat, beatWithinBar, tempo });
  send('master', 1, { player: 1, tempo: 120, bpm: 120, pitchPercent: 0,
    beatWithinBar: 1, synced: false, bpmOnlySynced: false, handoff: null });
  return { clock, session, send, beat };
}

test('live fan follows master tempo and seeks without free-running', () => {
  const { clock, beat } = setup();
  beat(100, 1);
  beat(110, 1);
  beat(130, 73, 1, 2);
  assert.deepEqual(clock.sample(350), { variant: 'classic', beat: 0.5, gain: 1 });
  assert.equal(clock.sample(850)?.beat, 1.5);
  beat(900, 37, 1, 1, 150);
  assert.deepEqual(clock.sample(1100, 0.5), { variant: 'smooth', beat: 36.5, gain: 0.5 });
  beat(1300, 73);
  assert.equal(clock.sample(1300)?.variant, 'cascade');
  beat(1800, 7, 3);
  assert.equal(clock.sample(1800)?.beat, 6);
});

test('missing positions use a local counter and disconnect clears state', () => {
  const { clock, session, beat } = setup();
  beat(100, null, 3);
  beat(600, null, 4);
  assert.equal(clock.sample(600)?.beat, 1);
  clock.update(session.disconnect());
  assert.equal(clock.sample(610), null);
});

test('pause stops output immediately', () => {
  const { clock, send, beat } = setup();
  const source = { id: 1, player: 1, slot: 'USB_SLOT' };
  send('track', 10, { player: 1, source, title: 'Test' });
  beat(100, 1);
  assert.ok(clock.sample(110));
  send('position', 120, { player: 1, source, positionMs: 100, playbackStatus: 'paused' });
  assert.equal(clock.sample(120), null);
});

test('beat-only XDJ packets follow a sole deck and stop on ambiguity', () => {
  const session = new ProDjLinkSession();
  const clock = new TwinklyClock();
  const beat = (ms: number, player: number, beatWithinBar: number) =>
    clock.update(session.applyRaw({ type: 'beat', version: 2, ms,
      payload: { player, beatWithinBar, tempo: 100, trackBeat: null } }));
  beat(100, 1, 3);
  beat(103, 1, 3);
  assert.equal(clock.sample(400)?.beat, 0.5);
  beat(700, 1, 4);
  assert.equal(clock.sample(700)?.beat, 1);
  beat(800, 2, 1);
  assert.equal(clock.sample(810), null);
  beat(3200, 2, 1);
  assert.equal(clock.sample(3200)?.beat, 0);
});

test('one dropped pulse crosses a fan boundary and the next real position wins', () => {
  const { clock, beat } = setup();
  beat(100, 31, 3);
  beat(600, 32, 4);
  assert.deepEqual(clock.sample(1350, 0.6), { variant: 'smooth', beat: 32.5, gain: 0.6 });
  beat(1610, 34, 2);
  assert.equal(clock.sample(1610)?.beat, 33);
  beat(2110, 1, 1);
  assert.equal(clock.sample(2110)?.beat, 0);
});

test('one missing pulse without track position is counted once, then silence fades out', () => {
  const { clock, beat } = setup();
  beat(100, null, 1);
  beat(600, null, 2);
  assert.equal(clock.sample(1350)?.beat, 2.5);
  beat(1600, null, 4);
  assert.equal(clock.sample(1600)?.beat, 3);
  assert.equal(clock.sample(2725)?.gain, 0.5);
  assert.equal(clock.sample(2850), null);
  assert.equal(clock.sample(5000), null);
});

test('solo deck uses current tempo and cancels prediction on ambiguous input', () => {
  const session = new ProDjLinkSession();
  const clock = new TwinklyClock();
  for (const [ms, player, beatWithinBar] of [[100,1,1],[700,1,2],[1700,2,1]]) {
    clock.update(session.applyRaw({ type: 'beat', version: 2, ms,
      payload: { player, beatWithinBar, tempo: 100, trackBeat: null } }));
    if (ms === 700) assert.equal(clock.sample(1600)?.beat, 2.5);
  }
  assert.equal(clock.sample(1700), null);
});

test('first live beat bridges a missing second beat in every fan variant', () => {
  for (const [index, variant] of ['classic', 'smooth', 'cascade'].entries()) {
    const { clock, beat } = setup();
    assert.equal(clock.sample(0), null);
    const start = index * 32;
    beat(100, start + 1, 1, 1, 150);
    assert.deepEqual(clock.sample(700, 0.7), { variant, beat: start + 1.5, gain: 0.7 });
    beat(900, start + 3, 3, 1, 150);
    assert.equal(clock.sample(900)?.beat, start + 2);
  }
});

test('startup prediction ends after one missing pulse even without track positions', () => {
  const { clock, beat } = setup();
  beat(100, null);
  assert.equal(clock.sample(1100)?.gain, 1);
  assert.equal(clock.sample(1225)?.gain, 0.5);
  assert.equal(clock.sample(1350), null);
});

test('solo deck bridges the second pulse without counting it twice', () => {
  const session = new ProDjLinkSession();
  const clock = new TwinklyClock();
  for (const ms of [100, 1100]) {
    clock.update(session.applyRaw({ type: 'beat', version: 2, ms,
      payload: { player: 1, beatWithinBar: ms === 100 ? 1 : 3, tempo: 120, trackBeat: null } }));
    if (ms === 100) assert.equal(clock.sample(850)?.beat, 1.5);
  }
  assert.equal(clock.sample(1100)?.beat, 2);
});

test('two-beat crossfades land on the next eight-bar block, including wraparound', () => {
  const { clock, beat } = setup();
  for (const [i, to] of ['smooth', 'cascade', 'classic'].entries()) {
    const ms = 100 + i * 16000;
    beat(ms, 31 + 32 * i, 3);
    assert.equal(clock.sample(ms)?.blend, undefined);
    assert.deepEqual(clock.sample(ms + 500)?.blend, { to, amount: 0.5 });
    beat(ms + 1000, 33 + 32 * i);
    assert.equal(clock.sample(ms + 1000)?.variant, to);
    assert.equal(clock.sample(ms + 1000)?.blend, undefined);
  }
});

function arranged(kinds: string[], lengths: number[]) {
  const live = setup();
  const source = { id: 21, player: 1, slot: 'SD_SLOT' };
  live.send('track', 10, { player: 1, source, title: 'Test' });
  let startBeat = 1;
  const phrases = kinds.map((kind, i) => {
    const phrase = { startBeat, beats: lengths[i]!, kind };
    startBeat += phrase.beats;
    return phrase;
  });
  const analyze = (ms: number) => live.send('structure', ms, { player: 1, source, mood: 'mid', bank: 'default', phrases });
  return { ...live, analyze };
}

test('phrase changes follow uneven lengths, skip identical looks and bridge a missed downbeat', () => {
  const { beat, clock, analyze } = arranged(['intro', 'verse-1', 'verse-2', 'chorus', 'outro'], [19, 44, 16, 52, 8]);
  analyze(20);
  beat(100, 19);
  assert.deepEqual(clock.sample(100)?.blend, { to: 'classic', amount: 0.5 });
  assert.equal(clock.sample(650)?.variant, 'classic');
  beat(1100, 63);
  assert.deepEqual(clock.sample(1100), { variant: 'classic', gain: 1, beat: 62 });
  beat(1600, 79);
  assert.deepEqual(clock.sample(1600)?.blend, { to: 'cascade', amount: 0.5 });
  beat(2100, 80);
  assert.equal(clock.sample(2100)?.variant, 'cascade');
  beat(2600, 132);
  assert.equal(clock.sample(2600)?.variant, 'smooth');
  beat(3100, 80);
  assert.equal(clock.sample(3100)?.variant, 'cascade');
});

test('late analysis, short phrases, unknown labels and track changes use current data only', () => {
  const { beat, clock, analyze, send } = arranged(['down', 'up', 'chorus', 'unknown'], [8, 1, 8, 8]);
  beat(100, 1);
  assert.equal(clock.sample(100)?.variant, 'classic');
  analyze(120);
  assert.equal(clock.sample(130)?.variant, 'smooth');
  beat(600, 9);
  assert.equal(clock.sample(600)?.blend, undefined);
  assert.deepEqual(clock.sample(850)?.blend, { to: 'cascade', amount: 0.5 });
  beat(1100, 18);
  assert.equal(clock.sample(1100)?.variant, 'classic');
  send('track', 1200, { player: 1, source: { id: 22, player: 1, slot: 'SD_SLOT' }, title: 'Next' });
  beat(1600, 1);
  assert.equal(clock.sample(1600)?.variant, 'classic');
});

test('a local beat counter never selects a phrase without track position', () => {
  const { beat, clock, analyze } = arranged(['chorus'], [128]);
  analyze(20);
  beat(100, null);
  assert.equal(clock.sample(100)?.variant, 'classic');
});
