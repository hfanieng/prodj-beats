import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveBeatgrid } from './live-beatgrid';

const grid = (period = 500, shift = 0) => Array.from({ length: 200 }, (_, i) =>
  ({ ms: i * period, barBeat: (i + shift) % 4 + 1 }));

// Ten transport samples per beat, in track time. Never use wall time as a grid position.
function play(live: LiveBeatgrid, from: number, to: number, offset = 0, slope = 0) {
  for (let i = from; i <= to; i++) {
    live.observe({ ms: i * 50, seconds: (offset + i * 50 * (1 + slope)) / 1000,
      bar: Math.floor(i / 40) + 1, beat: Math.floor(i / 10) % 4 + 1, phase: (i % 10) / 10 });
  }
  return live.snapshot(to * 50);
}

test('corrects the track timeline with a bounded prediction and detects every bar rotation', () => {
  for (const shift of [0, 1, 2, 3]) {
    const live = new LiveBeatgrid(grid(500, shift));
    assert.equal(play(live, 0, 79, 45, 0.001).barOffsetBeats, null);
    const result = play(live, 80, 305, 45, 0.001);
    assert.equal(result.status, 'validated');
    assert.equal(result.barOffsetBeats, shift);
    assert.equal(result.ratio, '1:1');
    assert.equal(result.pairs, 16);
    assert.equal(result.offsetMs, 60);
    assert.equal(result.driftMsPerMinute, 60);
    assert.equal(result.correctedPositionMs, 15250);
    assert.equal(live.snapshot(15501).status, 'waiting');
  }
});

test('phase wrap interpolates the actual crossing instead of the next packet', () => {
  const live = new LiveBeatgrid(grid());
  for (let i = 0; i <= 80; i++) {
    live.observe({ ms: i * 50, seconds: (i * 50 + 25) / 1000, bar: Math.floor(i / 40) + 1,
      beat: Math.floor(i / 10) % 4 + 1, phase: (i % 10 + 0.5) / 10 });
  }
  assert.equal(live.snapshot(4000).offsetMs, 0);
});

test('rejects a late crossing before fitting it and reacquires after discontinuities', () => {
  const live = new LiveBeatgrid(grid());
  assert.equal(play(live, 0, 99).status, 'validated');
  assert.equal(play(live, 100, 100, 80).status, 'unstable');
  assert.equal(play(live, 101, 190, 80).status, 'validated');
  assert.equal(play(live, 200, 200, 80).correctedPositionMs, null);
  assert.equal(play(live, 201, 290, 80).status, 'validated');
  assert.equal(play(live, 291, 291, -4000).status, 'waiting');
  live.reset();
  assert.equal(live.snapshot(15000).barOffsetBeats, null);
});

test('half/double tempo never claims a unique bar rotation, unsupported ratios stay unvalidated', () => {
  for (const [period, ratio] of [[250, '1:2'], [1000, '2:1']] as const) {
    const result = play(new LiveBeatgrid(grid(period)), 0, 200);
    assert.equal(result.status, 'validated');
    assert.equal(result.ratio, ratio);
    assert.equal(result.barOffsetBeats, null);
  }
  assert.equal(play(new LiveBeatgrid(grid(400)), 0, 80).status, 'unsupported-ratio');
});

test('a changing grid label revokes only the bar alignment, a stalled transport loses timing', () => {
  const points = grid();
  points[9].barBeat = 4;
  const live = new LiveBeatgrid(points);
  assert.equal(play(live, 0, 80).barOffsetBeats, 0);
  assert.equal(play(live, 81, 90).barOffsetBeats, null);
  assert.equal(play(live, 91, 170).barOffsetBeats, 0);
  for (let ms = 8550; ms <= 8800; ms += 50) live.observe({ ms, seconds: 8.5, bar: 5, beat: 2 });
  assert.equal(live.snapshot(8800).correctedPositionMs, null);
});

test('rolling correction follows a drift reversal without changing the paired bar', () => {
  const live = new LiveBeatgrid(grid(500, 3));
  assert.equal(play(live, 0, 200, 30, 0.002).driftMsPerMinute, 120);
  const result = play(live, 201, 450, 70, -0.002);
  assert.equal(result.driftMsPerMinute, -120);
  assert.equal(result.barOffsetBeats, 3);
  assert.equal(result.correctedPositionMs, 22500);
});

test('identity requires 32 fixed pairs for each ratio and revokes on prediction error or seek', () => {
  for (const period of [250, 500, 1000]) {
    const live = new LiveBeatgrid(grid(period), true);
    const end = period === 1000 ? 640 : 320;
    assert.equal(play(live, 0, end - 10).verification?.passed, false);
    assert.deepEqual(play(live, end - 9, end).verification, { pairs: 32, passed: true, p95Ms: 0 });
    assert.equal(play(live, end + 1, end + 1, -1000).verification, undefined);
  }
  const live = new LiveBeatgrid(grid(), true);
  assert.equal(play(live, 0, 329).verification?.passed, true);
  assert.equal(play(live, 330, 330, 25).verification?.passed, false);
  const shifted = grid();
  shifted[33].barBeat = 4;
  const unstable = new LiveBeatgrid(shifted, true);
  assert.equal(play(unstable, 0, 329).verification?.passed, true);
  assert.equal(play(unstable, 330, 330).status, 'unstable');
});
