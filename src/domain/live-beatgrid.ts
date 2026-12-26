import { crossingTime, initialAlignment, predictOffset, predictionP95, verificationLimitMs, verificationPairs, windowPairs, type BeatPoint } from './osc-comparison';

type Sample = { ms: number; seconds: number; bar: number; beat: number; phase?: number };
type Pair = { x: number; y: number; shift: number };
export type GridStatus = {
  status: 'waiting' | 'calibrating' | 'validated' | 'outside-grid' | 'unsupported-ratio' | 'unstable';
  pairs: number;
  verification?: { pairs: number; p95Ms?: number; passed: boolean };
  ratio?: string;
  offsetMs?: number;
  driftMsPerMinute?: number;
  errorMs?: number;
  barOffsetBeats: number | null;
  correctedPositionMs: number | null;
};

const round = (n: number) => Math.round(n * 100) / 100;
const empty = (status: GridStatus['status']): GridStatus =>
  ({ status, pairs: 0, barOffsetBeats: null, correctedPositionMs: null });

// Each deck owns its anchor. Never slide to a neighbouring beat to hide a bad prediction.
export class LiveBeatgrid {
  private before?: Sample;
  private initial: BeatPoint[] = [];
  private alignment?: { a: number; b: number; index: number; skip: number };
  private history: Pair[] = [];
  private lastAdvance = -Infinity;
  private result = empty('waiting');
  private correction?: { gridMs: number; offset: number; slope: number };

  private previousCrossing?: number;
  private verificationErrors: number[] = [];
  private verifiedPairs = 0;

  constructor(private readonly grid: BeatPoint[], private readonly verifyIdentity = false) {}

  reset() {
    this.before = undefined;
    this.clearAlignment('waiting');
  }

  private clearAlignment(status: GridStatus['status']) {
    this.alignment = undefined;
    this.correction = undefined;
    this.history = [];
    this.previousCrossing = undefined;
    this.verificationErrors = [];
    this.verifiedPairs = 0;
    this.initial = [];
    this.result = empty(status);
  }

  snapshot(now: number): GridStatus {
    if (!this.before || now - this.before.ms > 250) return empty('waiting');
    const fit = this.correction;
    if (!fit) return this.result;
    // Invert djayTime = gridTime + predictedOffset(gridTime), in track milliseconds.
    const ms = fit.gridMs + (this.before.seconds * 1000 - fit.gridMs - fit.offset) / (1 + fit.slope);
    if (ms < this.grid[0].ms || ms > this.grid.at(-1)!.ms) return empty('outside-grid');
    return { ...this.result, correctedPositionMs: round(ms) };
  }

  observe(sample: Sample) {
    const prev = this.before;
    this.before = sample;
    if (!prev) { this.lastAdvance = sample.ms; return; }
    if (sample.seconds > prev.seconds) this.lastAdvance = sample.ms;
    const dt = sample.ms - prev.ms;
    const advance = (sample.seconds - prev.seconds) * 1000;
    const step = (sample.bar - prev.bar) * 4 + sample.beat - prev.beat;
    if (dt < 0 || dt > 250 || sample.ms - this.lastAdvance > 250 ||
        advance < -20 || advance > Math.max(250, dt * 2) || step < 0 || step > 1) {
      this.clearAlignment('waiting');
      this.lastAdvance = sample.ms;
      return;
    }
    if (!step) return;
    const ms = crossingTime(prev.seconds * 1000, sample.seconds * 1000, prev.phase, sample.phase);
    const point = { ms, barBeat: sample.beat };
    if (ms < this.grid[0].ms || ms > this.grid.at(-1)!.ms) {
      this.clearAlignment('outside-grid');
    } else if (this.alignment) {
      this.pair(point);
    } else {
      this.initial.push(point);
      this.result = empty('calibrating');
      if (this.initial.length < 8) return;
      const fit = initialAlignment(this.initial, this.grid);
      if (fit.status !== 'ok') { this.clearAlignment(fit.status); return; }
      this.alignment = { a: fit.a, b: fit.b, index: fit.anchor.rb, skip: fit.anchor.osc };
      for (const beat of this.initial) {
        this.pair(beat);
        if (!this.alignment) break;
      }
      this.initial = [];
    }
  }

  private pair(beat: BeatPoint) {
    const clock = this.alignment!;
    const previous = this.previousCrossing;
    this.previousCrossing = beat.ms;
    if (clock.skip > 0) { clock.skip--; return; }
    const ref = this.grid[clock.index];
    if (!ref) { this.clearAlignment('outside-grid'); return; }
    const neighbour = this.grid[clock.index - 1] ?? this.grid[clock.index + 1];
    clock.index += clock.b;
    clock.skip = clock.a - 1;
    const point = { x: ref.ms, y: beat.ms - ref.ms, shift: (ref.barBeat - beat.barBeat + 4) % 4 };
    const h = this.history;
    if (this.verifyIdentity) {
      // Keep the original anchor even after the rolling fit has learned the offset.
      const interval = Math.min(Math.abs(ref.ms - neighbour.ms), previous == null ? Infinity : beat.ms - previous);
      if (Math.abs(point.y) * 2 >= interval ||
          (clock.a === clock.b && h.length && h.at(-1)!.shift !== point.shift)) {
        this.clearAlignment('unstable');
        return;
      }
    }
    const ratio = clock.a + ':' + clock.b;
    this.result = { ...empty('calibrating'), ratio, pairs: Math.min(h.length + 1, windowPairs) };
    if (h.length >= 4) {
      const { offset, slope } = predictOffset(h, point.x);
      const error = point.y - offset;
      if (Math.abs(error) > 40 || Math.abs(error) >= (point.x - h.at(-1)!.x) / 2 || Math.abs(slope) > 0.05) {
        this.clearAlignment('unstable');
        return;
      }
      if (this.verifyIdentity) {
        this.verificationErrors.push(error);
        if (this.verificationErrors.length > windowPairs) this.verificationErrors.shift();
      }
      if (h.length >= 7) {
        const stableBar = clock.a === clock.b && h.slice(-7).every(p => p.shift === point.shift);
        this.correction = { gridMs: point.x, offset, slope };
        this.result = { ...this.result, status: 'validated', offsetMs: round(offset),
          driftMsPerMinute: round(slope * 60000), errorMs: round(error),
          barOffsetBeats: stableBar ? point.shift : null };
      }
    }
    if (this.verifyIdentity) {
      // As in the offline 32-pair test, score the second half out of sample.
      const pairs = this.verifiedPairs = Math.min(verificationPairs, this.verifiedPairs + 1);
      const p95Ms = predictionP95(this.verificationErrors);
      this.result.verification = { pairs, p95Ms, passed: pairs === verificationPairs &&
        p95Ms != null && p95Ms <= verificationLimitMs && this.result.status === 'validated' };
    }
    h.push(point);
    if (h.length > windowPairs) h.shift();
  }
}
