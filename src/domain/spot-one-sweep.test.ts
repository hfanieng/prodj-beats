import test from 'node:test';
import assert from 'node:assert/strict';
import { SpotOneSweep, sweepAxes, sweepLook } from './spot-one-sweep';

const vertical = { pan: 0, tilt: 32768, lowerTilt: 0 };
const both = { ...vertical, panTarget: 1024, panTilt: 0 };
const scene = { status: 'synced' as const, beatWithinBar: 1, spots: [] };

test('a missing Pan target keeps the pair together on Tilt for instrumental sections', () => {
  const axes = sweepAxes([undefined, both, vertical]);
  assert.deepEqual(axes, { pan: false, tilt: true });
  const control = new SpotOneSweep();
  const instrumental = { ...scene, phrase: 'instrumental' };
  control.sample(instrumental, 0, axes);
  const cue = control.sample(instrumental, 3000, axes);
  assert.equal(cue.sweep?.axis, 'tilt');
  assert.deepEqual(sweepLook(both, cue.sweep!, 1, true), sweepLook(vertical, cue.sweep!, 1, true));
});

test('both heads alternate chorus axes, holding the same calibrated Pan path and wheel timing', () => {
  const axes = sweepAxes([both, both]);
  const control = new SpotOneSweep();
  const at = (ms: number, phrase = 'chorus') => control.sample({ ...scene, phrase }, ms, axes);
  at(0);
  assert.equal(at(2000).sweep?.axis, 'tilt');
  at(20000, 'verse');
  at(30000);
  for (const [time, pan] of [[35000, 0], [39000, 512], [43000, 1024], [47000, 512], [51000, 0]] as const) {
    const cue = at(time);
    assert.deepEqual(at(time), cue);
    assert.equal(cue.gain, 0.15);
    assert.equal(cue.sweep?.axis, 'pan');
    const look = sweepLook(both, cue.sweep!, 1, true);
    assert.equal(look.pan, pan);
    assert.equal(look.tilt, 0);
  }
  assert.equal(at(56000).gain, 1);
  at(60000, 'instrumental');
  assert.equal(at(67000, 'instrumental').sweep?.axis, 'pan');
});

test('verse starts on the second downbeat and repeats after four resting bars, once per pair', () => {
  const control = new SpotOneSweep();
  const axes = sweepAxes([both, both]);
  const at = (ms: number, beatWithinBar = 1) =>
    control.sample({ ...scene, phrase: 'verse-1', beatWithinBar }, ms, axes);
  at(0);
  assert.deepEqual(at(1100), { gain: 1 });
  at(1500, 4);
  at(2000);
  assert.equal(at(3400).sweep?.axis, 'tilt');
  for (let ms = 20000; ms < 28000; ms += 2000) {
    at(ms, 1);
    assert.deepEqual(at(ms + 100), { gain: 1 });
    at(ms + 1500, 4);
  }
  at(28000);
  assert.equal(at(34000).sweep?.axis, 'pan');
});

test('builds trigger both heads together, breaks and missing common axes stay quiet', () => {
  for (const phrase of ['prechorus', 'buildup', 'break', 'intro']) {
    for (const tilt of [true, false]) {
      const control = new SpotOneSweep();
      const at = (ms: number) => control.sample({ ...scene, phrase }, ms, { pan: false, tilt });
      at(0);
      assert.equal(at(2000).sweep?.axis, tilt && ['prechorus', 'buildup'].includes(phrase) ? 'tilt' : undefined);
    }
  }
});
