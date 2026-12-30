import { crossingTime } from '../domain/osc-comparison';
import { createReadStream, openSync, readSync, closeSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Passage, Section } from '../domain/osc-comparison';

export type Interval = {
  player: number; sender: string; first_byte: number; first_elapsed_ms: number; observed_ms: number;
  start_byte: number; started_ms: number; end_byte: number; ended_ms: number; end_reason: string;
};
type Packet = { sender: string; elapsedMs: number; receivedAt: string; messages: { address: string; args: unknown[] }[] };
type Sample = { at: number; ms: number; index: number; phase?: number };
type Cue = { kind: string; at: number };
type ObservedPassage = Omit<Passage, 'sections'> & { sections: (Section & { trackBeat: number })[] };
const label = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : null;
export const OSC_SAMPLE_GAP_MS = 250;

// Use the receiver's monotonic clock only for interpolation and announcement lead times.
export class PassageReader {
  readonly passages: ObservedPassage[] = [];
  private previous?: Sample;
  private positionStart: number | null = null;
  private lastPosition?: { at: number; ms: number };
  private current?: string | null;
  private next?: Cue;
  private prior?: Cue;
  private pending: (Section & { at: number })[] = [];

  get observedStartMs() { return this.positionStart; }
  get observedEndMs() { return this.lastPosition?.ms ?? null; }

  accept(fields: Map<string, unknown>, at: number, active: boolean) {
    if (active && fields.has('segment/upcomingType')) {
      const kind = label(fields.get('segment/upcomingType'));
      if (kind !== this.next?.kind) {
        this.prior = this.next;
        this.next = kind ? { at, kind } : undefined;
      }
    }
    const before = this.previous;
    if (fields.has('segment/type')) {
      const kind = label(fields.get('segment/type'));
      if (kind !== this.current) {
        // Match the recorder's 40 ms allowance for reordered section announcements.
        const recent = this.next && at - this.next.at <= 40 ? this.prior : undefined;
        const cue = [this.next, recent].find(c => c && c.kind === kind && c.at < at);
        if (active && before) this.pending.push({ at, ms: 0, kind, leadMs: cue ? at - cue.at : undefined });
        this.current = kind;
        this.prior = undefined;
        if (this.next?.kind === kind) this.next = undefined;
      }
    }
    if (!active) return;
    const time = fields.get('time'), bar = fields.get('bar'), beat = fields.get('beat'), phase = fields.get('phase');
    if (typeof time !== 'number' || !Number.isFinite(time) || time < 0) return;
    const ms = time * 1000;
    const last = this.lastPosition;
    const positionGap = last ? at - last.at : Infinity;
    const advance = last ? ms - last.ms : Infinity;
    const continuous = positionGap <= OSC_SAMPLE_GAP_MS && advance >= -20 &&
      advance <= Math.max(OSC_SAMPLE_GAP_MS, positionGap * 2);
    if (!before) {
      // The intro may have positions before djay reports a valid bar and beat.
      if (!continuous) this.positionStart = ms;
      this.lastPosition = { at, ms };
    }
    if (typeof bar !== 'number' || !Number.isInteger(bar) || bar < 1 ||
        typeof beat !== 'number' || !Number.isInteger(beat) || beat < 1 || beat > 4) {
      // djay can keep sending position through the outro after the beat grid ends.
      if (before) this.lastPosition = continuous ? { at, ms } : undefined;
      return;
    }
    this.lastPosition = { at, ms };
    const sample: Sample = { at, ms, index: (bar - 1) * 4 + beat - 1,
      phase: typeof phase === 'number' && phase >= 0 && phase < 1 ? phase : undefined };
    this.previous = sample;
    const dt = before ? at - before.at : 0;
    const step = before ? sample.index - before.index : 0;
    if (!before || dt > OSC_SAMPLE_GAP_MS || sample.ms < before.ms - 20 ||
        sample.ms - before.ms > Math.max(OSC_SAMPLE_GAP_MS, dt * 2)
        || step < 0 || step > 1) {
      // Do not infer continuity through seeks, loops or missing packets.
      if (before) {
        if (!this.pending.length) this.current = undefined;
        this.prior = this.next = undefined;
      }
      this.pending = [];
      this.passages.push({ start: sample.ms, end: sample.ms, beats: [], phaseSamples: 0,
        sections: this.current ? [{ ms: sample.ms, kind: this.current, trackBeat: sample.index + 1 }] : [] });
      return;
    }
    const p = this.passages.at(-1)!;
    p.end = Math.max(p.end, sample.ms);
    const crossing = step === 1 ? crossingTime(before.ms, sample.ms, before.phase, sample.phase) : null;
    for (const change of this.pending) {
      const fraction = dt ? (change.at - before.at) / dt : 1;
      const ms = before.ms + fraction * (sample.ms - before.ms);
      const trackBeat = (crossing !== null && ms >= crossing ? sample.index : before.index) + 1;
      p.sections.push({ ms, kind: change.kind, leadMs: change.leadMs, trackBeat });
    }
    this.pending = [];
    if (crossing !== null) {
      if (sample.phase != null && before.phase != null && before.phase > sample.phase) p.phaseSamples++;
      p.beats.push({ ms: crossing, barBeat: beat });
    }
  }
}

function ending(path: string, span: Interval) {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    const bytes = readSync(fd, buffer, 0, buffer.length, span.end_byte);
    const line = buffer.subarray(0, bytes).indexOf(10);
    if (line < 0) throw new Error('Missing end packet');
    return JSON.parse(buffer.toString('utf8', 0, line)) as Packet;
  } finally { closeSync(fd); }
}

export async function readPlayback(path: string, span: Interval) {
  if (![span.first_byte, span.start_byte, span.end_byte].every(Number.isSafeInteger) ||
      span.first_byte < 0 || span.first_byte > span.start_byte || span.start_byte >= span.end_byte) {
    throw new Error('Invalid recording range');
  }
  const prefix = '/djay/turntable' + span.player + '/';
  const end = ending(path, span);
  const marker = span.end_reason === 'stop' ? 'playback/playing' : 'song/loaded';
  if (end.sender !== span.sender || Date.parse(end.receivedAt) !== span.ended_ms ||
      !end.messages.some(m => m.address === prefix + marker && m.args[0] === 0)) throw new Error('End mismatch');
  const stream = createReadStream(path, { start: span.first_byte, end: span.end_byte - 1 });
  const reader = new PassageReader();
  // Only trust the deck's original song fields before the validated end marker.
  // Loading can refine BPM. A change during playback invalidates this evidence.
  let originalBpm: number | null = null, originalKey: number | null = null;
  let conflict = false;
  let offset = span.first_byte, started = false, previous = -Infinity;
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      const packet: Packet = JSON.parse(line);
      const at = packet.elapsedMs, wall = Date.parse(packet.receivedAt);
      if (packet.sender !== span.sender || !Number.isFinite(at) || at < previous ||
          (offset === span.first_byte && (wall !== span.observed_ms || at !== span.first_elapsed_ms))) {
        throw new Error('Recording mismatch');
      }
      if (offset === span.start_byte) {
        if (wall !== span.started_ms) throw new Error('Start mismatch');
        started = true;
      }
      previous = at;
      const fields = new Map<string, unknown>();
      for (const m of packet.messages) {
        const value = m.args[0];
        if (m.address === prefix + 'song/key') {
          if (started && originalKey != null && originalKey !== value) conflict = true;
          originalKey = typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 23 ? value : null;
        }
        if (m.address === prefix + 'song/bpm') {
          const bpm = typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
          if (started && originalBpm != null && (bpm == null || Math.round(bpm * 100) !== Math.round(originalBpm * 100))) conflict = true;
          originalBpm = bpm;
        }
        if (m.address.startsWith(prefix + 'playback/')) fields.set(m.address.slice(prefix.length + 9), m.args[0]);
      }
      if (fields.size) reader.accept(fields, at, started);
      offset += Buffer.byteLength(line) + 1;
    }
  } finally { stream.destroy(); }
  if (!started || offset !== span.end_byte || !Number.isFinite(end.elapsedMs) || previous > end.elapsedMs) throw new Error('Incomplete recording');
  return { passages: reader.passages, observedStartMs: reader.observedStartMs,
    observedEndMs: reader.observedEndMs, originalBpm, originalKey, conflict };
}
