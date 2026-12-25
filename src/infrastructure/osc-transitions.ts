import { createReadStream, statSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { Transition, tailMs, type Deck, type DeckState } from '../domain/osc-transitions';

type Track = { id: number; player: Deck; first_byte: number; end_byte: number | null;
  session: number; sender: string; observed_ms: number; first_elapsed_ms: number; closed_ms: number | null };
type Message = { address: string; args: unknown[] };
type Packet = { sender: string; elapsedMs: number; receivedAt: string; messages: Message[] };
const other = (deck: Deck) => deck === 1 ? 2 : 1;

class Reader {
  decks: Record<Deck, DeckState> = { 1: {}, 2: {} };
  active?: Transition;
  results: ReturnType<Transition['result']>[] = [];
  private previousStop?: { deck: Deck; at: number };
  gaps: { from: Deck; to: Deck; gapMs: number }[] = [];

  finish(reason: 'closed' | 'open' | 'interrupted') {
    if (this.active) this.results.push(this.active.result(reason));
    this.active = undefined;
  }

  load(t: Track) {
    if (this.decks[t.player].track != null && this.active) this.finish('interrupted');
    const old = this.decks[t.player];
    this.decks[t.player] = old.track == null ? { ...old, track: t.id } : { track: t.id };
  }

  private playing(deck: Deck, on: boolean, at: number) {
    const d = this.decks[deck], opposite = other(deck), partner = this.decks[opposite];
    if (d.playing === on) return;
    const wasPlaying = d.playing;
    d.playing = on;
    if (on) {
      if (this.active) this.finish(this.active.stopped == null ? 'interrupted' : 'closed');
      // After a restart a moving deck may never repeat its play event.
      if (partner.playing || (partner.playing == null && partner.movingAt != null && at - partner.movingAt <= 100)) {
        this.active = new Transition(opposite, deck, at, this.decks, partner.playing == null);
      } else if (this.previousStop?.deck === opposite) {
        this.gaps.push({ from: opposite, to: deck, gapMs: Math.round(at - this.previousStop.at) });
      }
      this.previousStop = undefined;
    } else if (this.active) {
      if (this.active.from === deck && this.active.stopped == null) this.active.stop(at);
      else this.finish('interrupted');
    } else if (wasPlaying && !partner.playing) this.previousStop = { deck, at };
  }

  accept(packet: Packet) {
    const at = packet.elapsedMs;
    if (this.active?.stopped != null && at - this.active.stopped > tailMs) this.finish('closed');
    const events = new Map<Deck, boolean>();
    const unloaded = new Set<Deck>();
    let xf: number | undefined;
    for (const m of packet.messages) {
      const v = m.args[0];
      if (m.address === '/djay/mixer/crossfader' && typeof v === 'number') xf = v;
      const match = /^\/djay\/(?:mixer\/)?turntable([12])\/(?:playback\/)?(.+)$/.exec(m.address);
      if (!match) continue;
      const deck = Number(match[1]) as Deck, d = this.decks[deck], key = match[2];
      if (key === 'segment/type' || key === 'segment/upcomingType') {
        d[key === 'segment/type' ? 'section' : 'upcoming'] = typeof v === 'string' ? v : undefined;
      }
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      switch (key) {
        case 'playing': if (v === 1 || v === 0) events.set(deck, v === 1); break;
        case 'song/loaded': if (v === 0) {
          if (d.playing || (this.active?.from === deck && this.active.stopped == null)) events.set(deck, false);
          unloaded.add(deck);
        } break;
        case 'time': {
          const ms = Math.round(v * 1000);
          if (d.position != null && d.positionAt != null && at - d.positionAt <= 100 && ms > d.position && ms - d.position <= 250) d.movingAt = at;
          d.position = ms; d.positionAt = at; break;
        }
        case 'meter': d.meter = v; d.meterAt = at; break;
        case 'beat': case 'bar': case 'bpm': case 'phase': case 'lineFader': d[key] = v; break;
      }
    }
    for (const [deck, on] of events) this.playing(deck, on, at);
    for (const deck of unloaded) this.decks[deck] = {};
    if (xf != null) this.active?.crossfader(at, xf);
  }
}

// Only scan ranges indexed by the private history. Never join separate recorder sessions.
async function scan(path: string, tracks: Track[], end: number, superseded: boolean) {
  const reader = new Reader();
  let offset = tracks[0].first_byte, previous = -Infinity, i = 0;
  const closed = tracks[0].closed_ms != null || superseded;
  if (end <= offset || !Number.isSafeInteger(end)) throw new Error('Invalid range');
  const input = createReadStream(path, { start: offset, end: end - 1 });
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      const next = offset + Buffer.byteLength(line) + 1;
      if (next > end && !closed) break;
      const packet: Packet = JSON.parse(line);
      if (packet.sender !== tracks[0].sender || !Number.isFinite(packet.elapsedMs) || packet.elapsedMs < previous) {
        throw new Error('Session mismatch');
      }
      previous = packet.elapsedMs;
      while (tracks[i]?.first_byte === offset) {
        const t = tracks[i++];
        if (packet.elapsedMs !== t.first_elapsed_ms || Date.parse(packet.receivedAt) !== t.observed_ms) {
          throw new Error('Track mismatch');
        }
        reader.load(t);
      }
      reader.accept(packet);
      offset = next;
    }
  } finally { input.destroy(); }
  if (i !== tracks.length || (closed && offset !== end)) throw new Error('Incomplete range');
  reader.finish(closed ? 'interrupted' : 'open');
  return { session: tracks[0].session, transitions: reader.results, gaps: reader.gaps };
}

export async function compareTransitions(directory: string) {
  const path = join(directory, 'djay-osc.ndjson');
  const db = new DatabaseSync(join(directory, 'djay-osc-analysis.sqlite'), { readOnly: true });
  let rows: Track[], size: number;
  try {
    db.exec('PRAGMA busy_timeout=1000');
    rows = db.prepare(`SELECT t.id,t.player,t.first_byte,t.end_byte,t.observed_ms,t.first_elapsed_ms,
      s.id AS session,s.sender,s.closed_ms FROM sessions s JOIN tracks t ON t.session_id=s.id
      WHERE t.player IN (1,2) ORDER BY s.id,t.first_byte,t.id`).all() as unknown as Track[];
    size = statSync(path).size;
  } finally { db.close(); }
  const results = [];
  const sessions = [...Map.groupBy(rows, r => r.session).values()];
  for (const [index, tracks] of sessions.entries()) {
    // An unclean shutdown can leave a session open even after another recorder has started.
    const next = sessions[index + 1]?.[0];
    const end = tracks[0].closed_ms == null ? next?.first_byte ?? size
      : tracks.reduce((n, t) => Math.max(n, t.end_byte ?? 0), 0);
    if (end > size) throw new Error('Truncated recording');
    results.push(await scan(path, tracks, end, !!next));
  }
  return results;
}
