export type BeatPoint = { ms: number; barBeat: number };
export type Section = { ms: number; kind: string | null; leadMs?: number };
export type Passage = {
  start: number; end: number; beats: BeatPoint[]; sections: Section[]; phaseSamples: number;
};
export type PhraseRange = { start: number; end: number; kind: string };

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

// Establish the phase once. Repeating nearest-neighbour searches would hide drift by slipping a beat.
export function compareBeats(osc: BeatPoint[], grid: BeatPoint[]) {
  if (osc.length < 8 || grid.length < 4) return { status: 'too-short' };
  osc = osc.filter(b => b.ms >= grid[0].ms && b.ms <= grid.at(-1)!.ms);
  if (osc.length < 8) return { status: 'outside-grid' };
  const local = grid.filter(b => b.ms >= osc[0].ms && b.ms <= osc.at(-1)!.ms);
  if (local.length < 3) return { status: 'outside-grid' };
  const rate = period(local) / period(osc);
  const strides = [[1, 1], [2, 1], [1, 2]];
  const [a, b] = strides.find(([i, j]) => Math.abs(rate * j / i - 1) <= 0.05) ?? [];
  if (!a) return { status: 'unsupported-ratio', measured: round(rate) };
  // Pick the closest phase among the first complete cycle of the faster grid.
  let anchor = { osc: 0, rb: 0, distance: Infinity };
  for (let i = 0; i < a; i++) {
    for (let j = 0; j < grid.length; j++) {
      const distance = Math.abs(osc[i].ms - grid[j].ms);
      if (distance < anchor.distance) anchor = { osc: i, rb: j, distance };
    }
  }
  const pairs = [];
  for (let i = anchor.osc, j = anchor.rb; i < osc.length && j < grid.length; i += a, j += b) {
    pairs.push({ x: grid[j].ms - grid[anchor.rb].ms, y: osc[i].ms - grid[j].ms,
      oscOne: osc[i].barBeat === 1, rbOne: grid[j].barBeat === 1 });
  }
  const info = {
    ratio: a + ':' + b, pairs: pairs.length, firstOffsetMs: round(pairs[0].y),
    lastOffsetMs: round(pairs.at(-1)!.y), raw: absoluteStats(pairs.map(p => p.y)),
    pairedDownbeats: pairs.filter(p => p.oscOne && p.rbOne).length,
    oscDownbeats: osc.filter(p => p.barBeat === 1).length,
    rbDownbeats: local.filter(p => p.barBeat === 1).length
  };
  // Reserve at least half the pairs for an out-of-sample test on short passages.
  const n = Math.min(Math.floor(pairs.length / 2), pairs.filter(p => p.x < 60000).length);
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
    correctedTest: absoluteStats(test.map(p => p.y - intercept - slope * p.x)) };
}

function category(kind: string) {
  return kind.toLowerCase().replace(/[-_ ]/g, '').replace(/^(verse|intro|chorus|outro)\d+[a-z]?$/, '$1');
}

// Compare on the original track timeline. Never move a section boundary to improve its score.
export function compareSections(p: Passage, phrases: PhraseRange[]) {
  let known = 0, same = 0;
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
  for (const [i, section] of p.sections.entries()) {
    if (!section.kind || category(section.kind) === 'unknown') continue;
    const end = p.sections[i + 1]?.ms ?? p.end;
    for (const r of relevant) {
      if (category(r.kind) === 'unknown') continue;
      const duration = Math.max(0, Math.min(end, r.end) - Math.max(section.ms, r.start));
      known += duration;
      if (category(section.kind) === category(r.kind)) same += duration;
    }
  }
  return { oscSections: p.sections.filter(s => s.kind).length, rekordboxPhrases: relevant.length,
    comparableMs: round(known), sameCategoryPct: known ? round(100 * same / known) : null,
    boundaryDistance: absoluteStats(transitions.flatMap(t => t.deltaMs == null ? [] : [t.deltaMs])),
    transitions, rekordbox: relevant };
}
