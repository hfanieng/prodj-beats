import { phraseTimeline, type PhraseRange, type Section } from './phrase-model';
export type { PhraseRange, Section } from './phrase-model';

export type BeatPoint = { ms: number; barBeat: number };
export type Passage = {
  start: number; end: number; beats: BeatPoint[]; sections: Section[]; phaseSamples: number;
};

const round = (n: number) => Math.round(n * 100) / 100;
function median(values: number[]) {
  const a = [...values].sort((x, y) => x - y);
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
}

function absoluteStats(errors: number[]) {
  if (!errors.length) return null;
  const a = errors.map(Math.abs).sort((x, y) => x - y);
  return { count: a.length, medianMs: round(median(a)), p95Ms: round(a[Math.ceil(a.length * 0.95) - 1]),
    maxMs: round(a[a.length - 1]) };
}

function period(beats: BeatPoint[]) {
  return median(beats.slice(1).map((b, i) => b.ms - beats[i].ms));
}

type BeatPair = { x: number; y: number; oscOne: boolean; rbOne: boolean };
export const windowPairs = 16;
export const verificationPairs = 32;
export const verificationLimitMs = 20;
export function predictionP95(errors: number[]) {
  return absoluteStats(errors)?.p95Ms;
}

// Robust local line (Theil–Sen). The target's observed offset is deliberately
// unavailable here. One late OSC packet should not pull the next beats with it.
export function predictOffset(history: { x: number; y: number }[], targetMs: number) {
  const slopes: number[] = [];
  for (const [i, p] of history.entries()) {
    for (let j = 0; j < i; j++) {
      const q = history[j];
      slopes.push((p.y - q.y) / (p.x - q.x));
    }
  }
  const slope = median(slopes);
  const offset = median(history.map(p => p.y + slope * (targetMs - p.x)));
  return { slope, offset };
}

function rollingTest(pairs: BeatPair[], start: number) {
  const errors: number[] = [], downbeats: number[] = [];
  let lastPrediction = 0, lastSlope = 0, largeErrors = 0;
  for (let i = start; i < pairs.length; i++) {
    const p = pairs[i];
    const history = pairs.slice(Math.max(0, i - windowPairs), i);
    const { slope, offset } = predictOffset(history, p.x);
    const error = p.y - offset;
    errors.push(error);
    if (p.oscOne && p.rbOne) downbeats.push(error);
    if (Math.abs(error) >= (p.x - pairs[i - 1].x) / 2) largeErrors++;
    lastPrediction = offset;
    lastSlope = slope;
  }
  return {
    ...absoluteStats(errors)!, windowPairs, within40Ms: errors.filter(e => Math.abs(e) <= 40).length,
    halfIntervalExceeded: largeErrors, pairedDownbeats: absoluteStats(downbeats),
    lastPredictedOffsetMs: round(lastPrediction), lastDriftMsPerMinute: round(lastSlope * 60000)
  };
}

export function crossingTime(beforeMs: number, ms: number, beforePhase?: number, phase?: number) {
  if (phase == null || beforePhase == null || beforePhase <= phase) return ms;
  return beforeMs + (ms - beforeMs) * (1 - beforePhase) / (1 - beforePhase + phase);
}

export function initialAlignment(osc: BeatPoint[], grid: BeatPoint[]) {
  const local = grid.filter(b => b.ms >= osc[0].ms && b.ms <= osc.at(-1)!.ms);
  if (local.length < 3) return { status: 'outside-grid' } as const;
  const rate = period(local) / period(osc);
  const strides = [[1, 1], [2, 1], [1, 2]];
  const [a, b] = strides.find(([i, j]) => Math.abs(rate * j / i - 1) <= 0.05) ?? [];
  if (!a) return { status: 'unsupported-ratio', measured: round(rate) } as const;
  // Pick the closest phase among the first complete cycle of the faster grid.
  let anchor = { osc: 0, rb: 0, distance: Infinity };
  for (let i = 0; i < a; i++) {
    for (let j = 0; j < grid.length; j++) {
      const distance = Math.abs(osc[i].ms - grid[j].ms);
      if (distance < anchor.distance) anchor = { osc: i, rb: j, distance };
    }
  }
  return { status: 'ok', anchor, a, b, local } as const;
}

// Establish the phase once. Repeating nearest-neighbour searches would hide drift by slipping a beat.
function pairedBeats(osc: BeatPoint[], grid: BeatPoint[]) {
  if (osc.length < 8 || grid.length < 4) return { status: 'too-short' } as const;
  osc = osc.filter(b => b.ms >= grid[0].ms && b.ms <= grid.at(-1)!.ms);
  if (osc.length < 8) return { status: 'outside-grid' } as const;
  const alignment = initialAlignment(osc, grid);
  if (alignment.status !== 'ok') return alignment;
  const { anchor, a, b, local } = alignment;
  const pairs = [];
  const shifts = new Set<number>();
  let rawSlips = 0;
  for (let i = anchor.osc, j = anchor.rb; i < osc.length && j < grid.length; i += a, j += b) {
    const delta = osc[i].ms - grid[j].ms;
    const direction = delta < 0 ? -1 : 1;
    const neighbour = grid[j + direction] ?? grid[j - direction];
    const oscNeighbour = osc[i - direction] ?? osc[i + direction];
    const interval = Math.min(Math.abs(neighbour.ms - grid[j].ms), Math.abs(oscNeighbour.ms - osc[i].ms));
    if (Math.abs(delta) * 2 >= interval) rawSlips++;
    shifts.add((grid[j].barBeat - osc[i].barBeat + 4) % 4);
    pairs.push({ x: grid[j].ms - grid[anchor.rb].ms, y: delta,
      oscOne: osc[i].barBeat === 1, rbOne: grid[j].barBeat === 1 });
  }
  const shift = a === b && shifts.size === 1 ? [...shifts][0] : null;
  return { status: 'ok', pairs, a, b, local, osc, shift, rawSlips } as const;
}

// A small corrected error alone can also occur with an unrelated constant-tempo track.
// Reject phase slips on the original timeline, including the calibration segment.
export function checkCandidateGrid(osc: BeatPoint[], grid: BeatPoint[]) {
  const aligned = pairedBeats(osc, grid);
  if (aligned.status !== 'ok') return { status: aligned.status, passed: false };
  const { pairs, a, b, shift, rawSlips } = aligned;
  const info = { ratio: a + ':' + b, pairs: pairs.length, barOffsetBeats: shift, rawSlips };
  if (pairs.length < verificationPairs) return { ...info, status: 'too-short', passed: false };
  const n = calibrationSize(pairs);
  if (n < 4) return { ...info, status: 'too-short', passed: false };
  const rolling = rollingTest(pairs, n);
  const status = rawSlips || rolling.halfIntervalExceeded ? 'phase-slip'
    : a === b && shift == null ? 'bar-conflict'
    : rolling.p95Ms > verificationLimitMs ? 'timing-error' : 'consistent';
  return { ...info, status, passed: status === 'consistent', rawP95Ms: absoluteStats(pairs.map(p => p.y))!.p95Ms,
    correctedP95Ms: rolling.p95Ms, tested: rolling.count, correctedSlips: rolling.halfIntervalExceeded };
}

function calibrationSize(pairs: BeatPair[]) {
  return Math.min(Math.floor(pairs.length / 2), pairs.filter(p => p.x < 60000).length);
}

export function compareBeats(osc: BeatPoint[], grid: BeatPoint[]) {
  const aligned = pairedBeats(osc, grid);
  if (aligned.status !== 'ok') return aligned;
  const { pairs, a, b, local } = aligned;
  osc = aligned.osc;
  const info = {
    ratio: a + ':' + b, pairs: pairs.length, firstOffsetMs: round(pairs[0].y),
    lastOffsetMs: round(pairs.at(-1)!.y), raw: absoluteStats(pairs.map(p => p.y)),
    pairedDownbeats: pairs.filter(p => p.oscOne && p.rbOne).length,
    oscDownbeats: osc.filter(p => p.barBeat === 1).length,
    rbDownbeats: local.filter(p => p.barBeat === 1).length
  };
  // Reserve at least half the pairs for an out-of-sample test on short passages.
  const n = calibrationSize(pairs);
  if (n < 4) return { ...info, status: 'too-short' };
  const fit = pairs.slice(0, n);
  const x = fit.reduce((s, p) => s + p.x, 0) / n;
  const y = fit.reduce((s, p) => s + p.y, 0) / n;
  const slope = fit.reduce((s, p) => s + (p.x - x) * (p.y - y), 0) /
    fit.reduce((s, p) => s + (p.x - x) ** 2, 0);
  const intercept = y - slope * x;
  const test = pairs.slice(n);
  return { ...info, status: 'ok', calibrationPairs: n, offsetAtAnchorMs: round(intercept),
    driftMsPerMinute: round(slope * 60000), uncorrectedTest: absoluteStats(test.map(p => p.y)),
    correctedTest: absoluteStats(test.map(p => p.y - intercept - slope * p.x)),
    rollingTest: rollingTest(pairs, n) };
}

// Compare on the original track timeline. Never move a section boundary to improve its score.
export function compareSections(p: Passage, phrases: PhraseRange[], allowLibraryFallback = false) {
  const relevant = phrases.filter(r => r.end > p.start && r.start < p.end);
  const boundaries = relevant.filter(r => r.start > p.start);
  const changes = p.sections.filter(s => s.kind && s.ms > p.start && s.ms < p.end);
  const transitions = changes.map(s => {
    const current = relevant.find(r => r.start <= s.ms && s.ms < r.end);
    const nearest = boundaries.reduce<PhraseRange | undefined>((best, r) =>
      !best || Math.abs(r.start - s.ms) < Math.abs(best.start - s.ms) ? r : best, undefined);
    return { positionMs: round(s.ms), osc: s.kind, rekordbox: current?.kind ?? null,
      nearestStartMs: nearest?.start ?? null, nearestKind: nearest?.kind ?? null,
      deltaMs: nearest ? round(s.ms - nearest.start) : null, leadMs: s.leadMs == null ? null : round(s.leadMs) };
  });
  return { oscSections: p.sections.filter(s => s.kind).length, rekordboxPhrases: relevant.length,
    ...phraseTimeline(p, relevant, allowLibraryFallback),
    boundaryDistance: absoluteStats(transitions.flatMap(t => t.deltaMs == null ? [] : [t.deltaMs])),
    transitions, rekordbox: relevant };
}
