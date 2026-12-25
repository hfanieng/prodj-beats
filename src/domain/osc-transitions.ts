import { describePhrase } from './phrase-model';

export type Deck = 1 | 2;
export type DeckState = {
  track?: number; playing?: boolean; position?: number; positionAt?: number; movingAt?: number;
  bar?: number; beat?: number; phase?: number; bpm?: number; meter?: number; meterAt?: number;
  section?: string; upcoming?: string; lineFader?: number;
};
type Point = { at: number; value: number };
const round = (v: number) => Math.round(v * 100) / 100;
export const tailMs = 250;

function state(d: DeckState, at: number) {
  const fresh = d.positionAt != null && at - d.positionAt <= 100;
  return {
    track: d.track, positionMs: fresh ? d.position : undefined, ageMs: fresh ? round(at - d.positionAt!) : undefined,
    bar: fresh ? d.bar : undefined, beat: fresh ? d.beat : undefined, phase: fresh ? d.phase : undefined,
    bpm: d.bpm, section: d.section, upcoming: d.upcoming, lineFader: d.lineFader,
    currentPhrase: describePhrase('djay', d.section), upcomingPhrase: describePhrase('djay', d.upcoming),
    meter: d.meterAt != null && at - d.meterAt <= 100 ? d.meter : undefined
  };
}

export class Transition {
  private initial?: Point;
  private latest?: Point;
  private count = 0;
  private maxStep = 0;
  private marks: { progress: number; afterMs: number; from: ReturnType<typeof state>; to: ReturnType<typeof state> }[] = [];
  private reverse = 0;
  private gap = 0;
  private first;
  private last?: ReturnType<Transition['context']>;
  stopped?: number;
  private thresholds = [0.1, 0.25, 0.5, 0.75, 0.9];

  constructor(readonly from: Deck, readonly to: Deck, readonly start: number,
    private decks: Record<Deck, DeckState>, readonly inferredStart: boolean) {
    this.first = this.context(start);
  }

  private context(at: number) {
    return { from: state(this.decks[this.from], at), to: state(this.decks[this.to], at) };
  }

  stop(at: number) {
    this.stopped = at;
    this.last = this.context(at);
  }

  crossfader(at: number, value: number) {
    if (!Number.isFinite(value) || value < 0 || value > 1) return;
    // 0 is left, 1 is right. Report progress towards the incoming deck.
    const progress = this.to === 2 ? value : 1 - value;
    const prev = this.latest;
    if (prev) {
      this.maxStep = Math.max(this.maxStep, Math.abs(progress - prev.value));
      this.reverse += Math.max(0, prev.value - progress);
      this.gap = Math.max(this.gap, at - prev.at);
      for (const threshold of this.thresholds) {
        if (prev.value < threshold && progress >= threshold && !this.marks.some(m => m.progress === threshold)) {
          this.marks.push({ progress: threshold, afterMs: round(at - this.start), ...this.context(at) });
        }
      }
    }
    this.latest = { at, value: progress };
    this.initial ??= this.latest;
    this.count++;
  }

  result(end: 'closed' | 'open' | 'interrupted') {
    const first = this.initial, last = this.latest;
    const complete = first && last && first.value <= 0.05 && last.value >= 0.95 && this.marks.length === 5;
    const quality = !first ? 'missing' : !complete ? 'partial' : this.gap > tailMs || this.maxStep > 0.100001 ? 'sparse'
      : this.reverse > 0.02 ? 'non-monotonic' : 'continuous';
    const mark = (p: number) => this.marks.find(m => m.progress === p);
    const mid = mark(0.5);
    const phase = mid?.from.phase != null && mid.to.phase != null && mid.from.ageMs === mid.to.ageMs ? mid.to.phase - mid.from.phase : null;
    const beatDelta = (side: 'from' | 'to') => {
      const start = this.first[side], stop = this.last?.[side];
      if (!start.bar || !stop?.bar || !start.beat || !stop.beat || start.phase == null || stop.phase == null) return null;
      return round(4 * (stop.bar - start.bar) + stop.beat - start.beat + stop.phase - start.phase);
    };
    return {
      fromBeatDelta: beatDelta('from'), toBeatDelta: beatDelta('to'),
      from: this.from, to: this.to, end, inferredOutgoingPlayback: this.inferredStart,
      overlapMs: this.stopped == null ? null : round(this.stopped - this.start),
      start: this.first, stop: this.last, quality, samples: this.count,
      firstProgress: first?.value, lastProgress: last?.value,
      firstAfterMs: first && round(first.at - this.start),
      lastAfterStopMs: last && this.stopped != null ? round(last.at - this.stopped) : null,
      observedSpanMs: this.count > 1 ? round(last!.at - first!.at) : null,
      maxSampleGapMs: this.count > 1 ? round(this.gap) : null,
      maxStepPct: round(100 * this.maxStep), reversePct: round(100 * this.reverse), midpointMs: mid?.afterMs ?? null,
      coreFadeMs: quality === 'continuous' ? round(mark(0.9)!.afterMs - mark(0.1)!.afterMs) : null,
      midpointPhaseDeltaBeats: phase == null ? null : Math.round((phase - Math.round(phase)) * 1000) / 1000,
      marks: this.marks
    };
  }
}
