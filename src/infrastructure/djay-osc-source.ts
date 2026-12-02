import type { EventObserver, EventSource, SourceStatus } from '../application/event-source';
import type { BeatEvent, DeviceEvent, MasterEvent, PositionEvent, TrackEvent } from '../domain/events';

export interface DjayOscMessage { address: string; args: readonly unknown[] }
type Event = BeatEvent | DeviceEvent | MasterEvent | PositionEvent | TrackEvent;
type Sample = { bar: number; beat: number; seconds: number; ms: number };
type Downbeat = { sample: Sample; section: string | null; next: string | null; timer: ReturnType<typeof setTimeout> };
interface Deck {
  id?: number;
  loading?: boolean;
  playing?: boolean;
  tempo?: number | null;
  bpm?: number | null;
  duration?: number | null;
  artist?: string | null;
  title?: string | null;
  section?: string | null;
  next?: string | null;
  last?: Sample;
  downbeat?: Downbeat;
}

const cueWindowMs = 40;
const signalTimeoutMs = 1500;
const address = /^\/djay\/turntable([1-4])\/(playback\/(?:bar|beat|time|playing|bpm|segment\/(?:type|upcomingType))|song\/(?:loaded|artist|title|duration|bpm))$/;

/** Adapts the existing OSC recorder's decoded datagrams to event v2. */
export class DjayOscEventSource implements EventSource {
  private readonly decks = new Map<number, Deck>();
  private readonly observers = new Set<EventObserver>();
  private readonly retained = new Map<string, Event>();
  private lastPacket: number | undefined;
  private nextId = 0;
  private status: SourceStatus = 'connecting';

  constructor(readonly leader: number) {}

  subscribe(observer: EventObserver): () => void {
    this.observers.add(observer);
    observer.status(this.status);
    // Rebuild dependencies first for tabs opened during a performance.
    for (const type of ['device', 'track', 'position', 'master', 'beat']) {
      for (const event of this.retained.values()) {
        if (event.type === type) observer.event({ ...event, ms: this.lastPacket ?? event.ms });
      }
    }
    return () => { this.observers.delete(observer); };
  }

  accept(messages: readonly DjayOscMessage[], ms: number): void {
    const updates = new Map<number, Map<string, unknown>>();
    for (const { address: path, args } of messages) {
      const match = address.exec(path);
      if (!match) continue;
      const player = Number(match[1]);
      const fields = updates.get(player) ?? new Map<string, unknown>();
      fields.set(match[2]!, args[0]);
      updates.set(player, fields);
    }
    if (!updates.size) return;
    this.expire(ms);
    this.lastPacket = ms;
    this.setStatus('live');
    for (const [player, fields] of updates) this.update(player, fields, ms);
  }

  expire(now: number): void {
    if (this.lastPacket !== undefined && now - this.lastPacket >= signalTimeoutMs) {
      this.disconnect();
      return;
    }
    for (const [player, deck] of this.decks) {
      if (!deck.last || now - deck.last.ms < signalTimeoutMs) continue;
      this.clearTrack(player, deck, now);
      this.decks.delete(player);
    }
  }

  disconnect(): void {
    for (const deck of this.decks.values()) clearTimeout(deck.downbeat?.timer);
    this.decks.clear();
    this.retained.clear();
    this.lastPacket = undefined;
    this.setStatus('offline');
  }

  private update(player: number, fields: Map<string, unknown>, ms: number) {
    let deck = this.decks.get(player) ?? {};
    const loaded = fields.get('song/loaded');
    if (loaded === 0) {
      this.clearTrack(player, deck, ms);
      deck = { loading: true };
    } else if (loaded === 1) {
      deck.loading = false;
    }
    this.decks.set(player, deck);

    const bar = number(fields.get('playback/bar'));
    const beat = number(fields.get('playback/beat'));
    const seconds = number(fields.get('playback/time'));
    const sample = bar !== null && Number.isInteger(bar) && bar >= 1 && beat !== null && Number.isInteger(beat) &&
      beat >= 1 && beat <= 4 && seconds !== null && seconds >= 0 ? { bar, beat, seconds, ms } : undefined;
    const before = deck.last;
    const seek = !!(before && sample && (sample.seconds < before.seconds - 0.02 ||
      sample.seconds - before.seconds > Math.max(0.25, 2 * (ms - before.ms) / 1000)));
    if (seek) {
      deck.section = deck.next = undefined;
      this.cancelDownbeat(deck);
    }
    if (fields.has('playback/segment/type')) deck.section = label(fields.get('playback/segment/type'));
    if (fields.has('playback/segment/upcomingType')) deck.next = label(fields.get('playback/segment/upcomingType'));
    if (deck.downbeat && ms - deck.downbeat.sample.ms <= cueWindowMs) {
      deck.downbeat.section = deck.section ?? null;
      deck.downbeat.next = deck.next ?? null;
    }

    const oldPlaying = deck.playing;
    const playing = fields.get('playback/playing');
    if (playing === 0 || playing === 1) deck.playing = playing === 1;
    else if (deck.playing === undefined && before && sample && !seek && sample.seconds > before.seconds) deck.playing = true;
    if (deck.playing === false) this.cancelDownbeat(deck);

    if (fields.has('playback/bpm')) deck.tempo = positive(fields.get('playback/bpm'));
    const metadata = fields.has('song/artist') || fields.has('song/title') || fields.has('song/duration') || fields.has('song/bpm');
    if (fields.has('song/artist')) deck.artist = label(fields.get('song/artist'));
    if (fields.has('song/title')) deck.title = label(fields.get('song/title'));
    if (fields.has('song/bpm')) deck.bpm = positive(fields.get('song/bpm'));
    if (fields.has('song/duration')) {
      const duration = positive(fields.get('song/duration'));
      deck.duration = duration === null ? null : Math.round(duration * 1000);
    }
    if (deck.loading || (!deck.id && !sample && loaded !== 1)) return;

    const newTrack = !deck.id;
    if (newTrack) {
      deck.id = ++this.nextId;
      this.publish({ type: 'device', version: 2, ms, payload: { player, name: 'djay Pro', active: true } });
    }
    if (newTrack || metadata) {
      this.publish({ type: 'track', version: 2, ms, payload: { player, source: this.source(player, deck), cues: [],
        artist: deck.artist ?? null, title: deck.title ?? null, duration: deck.duration ?? null, tempo: deck.bpm ?? null } });
    }
    if (sample) deck.last = sample;
    if (newTrack || seek || oldPlaying !== deck.playing) this.position(player, deck, ms, deck.last);
    if (seek) {
      this.publish({ type: 'beat', version: 2, ms, payload: { player, beatWithinBar: null, trackBeat: null } });
    }
    if (!sample || !before || seek || deck.playing !== true ||
        (sample.bar === before.bar && sample.beat === before.beat)) return;

    if (sample.beat !== 1) {
      this.finishDownbeat(player, deck);
      this.beat(player, deck, sample, deck.section ?? null, deck.next ?? null);
      return;
    }
    this.finishDownbeat(player, deck);
    deck.downbeat = { sample, section: deck.section ?? null, next: deck.next ?? null,
      timer: setTimeout(() => this.finishDownbeat(player, deck), cueWindowMs + 1) };
  }

  private source(player: number, deck: Deck) { return { id: deck.id!, player, slot: 'djay-osc' }; }

  private clearTrack(player: number, deck: Deck, ms: number) {
    this.cancelDownbeat(deck);
    if (!deck.id) return;
    for (const type of ['track', 'position', 'beat']) this.retained.delete(`${type}:${player}`);
    if (player === this.leader) this.retained.delete('master:0');
    this.publish({ type: 'device', version: 2, ms, payload: { player, name: 'djay Pro', active: false } });
  }

  private position(player: number, deck: Deck, ms: number, sample?: Sample) {
    this.publish({ type: 'position', version: 2, ms, payload: { player, source: this.source(player, deck),
      positionMs: sample ? Math.round(sample.seconds * 1000) : null,
      playbackStatus: deck.playing === true ? 'playing' : deck.playing === false ? 'paused' : 'unknown' } });
  }

  private cancelDownbeat(deck: Deck) {
    clearTimeout(deck.downbeat?.timer);
    deck.downbeat = undefined;
  }

  private finishDownbeat(player: number, deck: Deck) {
    const downbeat = deck.downbeat;
    this.cancelDownbeat(deck);
    if (downbeat) this.beat(player, deck, downbeat.sample, downbeat.section, downbeat.next);
  }

  private beat(player: number, deck: Deck, sample: Sample, section: string | null, upcomingSection: string | null) {
    const ms = sample.ms;
    this.position(player, deck, ms, sample);
    if (player === this.leader) {
      this.publish({ type: 'master', version: 2, ms, payload: { player, beatWithinBar: sample.beat,
        tempo: deck.tempo ?? null, bpm: deck.bpm ?? null, pitchPercent: null, synced: null, bpmOnlySynced: null, handoff: null } });
    }
    this.publish({ type: 'beat', version: 2, ms, payload: { player, beatWithinBar: sample.beat, trackBeat: null,
      tempo: deck.tempo ?? null, section, upcomingSection } });
  }

  private publish(event: Event) {
    const player = event.type === 'master' ? 0 : event.payload.player;
    this.retained.set(`${event.type}:${player}`, event);
    for (const observer of this.observers) observer.event(event);
  }

  private setStatus(status: SourceStatus) {
    if (status === this.status) return;
    this.status = status;
    for (const observer of this.observers) observer.status(status);
  }
}

const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const positive = (value: unknown) => (number(value) ?? 0) > 0 ? value as number : null;
const label = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
