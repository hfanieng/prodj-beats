import { LiveBeatgrid } from '../domain/live-beatgrid';
import type { BeatPoint } from '../domain/osc-comparison';
import { djayKeyLabel } from '../domain/djay-key';
import { spectrumWindow, type Spectrum } from '../domain/frequency';
import { allowsOscAnalysis, type OscIdentity, type MetadataGrade } from '../domain/osc-identification';
import type { EventObserver, EventSource, SourceStatus } from '../application/event-source';
import type { DjayMix, BeatEvent, DeviceEvent, MasterEvent, PositionEvent, TrackEvent } from '../domain/events';
import type { DjayLightingInput, ObservedSongSection } from '../domain/lighting-output-status';
import type { RestoredTrack } from '../../scripts/record-djay-osc.mjs';

export interface DjayOscMessage { address: string; args: readonly unknown[] }
type Event = BeatEvent | DeviceEvent | MasterEvent | PositionEvent | TrackEvent;
type Sample = { bar: number; beat: number; seconds: number; ms: number; phase?: number; mix?: DjayMix };
type Downbeat = { sample: Sample; section: string | null; next: string | null; peak?: number; cueOffset?: number; timer: ReturnType<typeof setTimeout> };
type GridCandidate = { grid: BeatPoint[]; spectrum?: Spectrum };
interface Deck {
  id?: number;
  loading?: boolean;
  playing?: boolean;
  restored?: boolean;
  spectrum?: Spectrum;
  beatgrid?: LiveBeatgrid;
  identityKey?: string;
  matchGrade?: MetadataGrade;
  candidate?: GridCandidate;
  originalKey?: number | null;
  tempo?: number | null;
  key?: number | null;
  songKey?: string | null;
  bpm?: number | null;
  duration?: number | null;
  artist?: string | null;
  title?: string | null;
  album?: string | null;
  section?: string | null;
  next?: string | null;
  positionSeconds?: number;
  sectionChangedAt?: number;
  peak?: number;
  last?: Sample;
  lastBeatMs?: number;
  lastTransportMs?: number;
  observedSections?: ObservedSongSection[];
  downbeat?: Downbeat;
}

const cueWindowMs = 40;
const positionIntervalMs = 100;
const signalTimeoutMs = 1500;
const beatTimeoutMs = 2000;
const readyToTransfer = (mix: DjayMix, leader: number) =>
  leader === mix.from ? mix.progress >= 0.5 : mix.progress <= 0.4;
const address = /^\/djay\/turntable([1-4])\/(playback\/(?:bar|beat|time|phase|playing|bpm|key|segment\/(?:type|upcomingType))|song\/(?:loaded|artist|title|album|duration|bpm|key))$/;
const meterAddress = /^\/djay\/mixer\/turntable([1-4])\/(meter)$/;
const lineFaderAddress = /^\/djay\/mixer\/turntable([1-4])\/lineFader$/;

/** Adapts the existing OSC recorder's decoded datagrams to event v2. */
export class DjayOscEventSource implements EventSource {
  private readonly decks = new Map<number, Deck>();
  private readonly observers = new Set<EventObserver>();
  private readonly retained = new Map<string, Event>();
  private readonly levels = new Map<number, { db: number; ms: number }>();
  private readonly lineFaders = new Map<number, { value: number; ms: number }>();
  private crossfader: number | null = null;
  private mix?: DjayMix;
  private faderAt = -Infinity;
  private flushPulse?: () => void;
  private pendingPulse?: ReturnType<typeof setTimeout>;

  private lastPacket: number | undefined;
  private nextId = 0;
  private status: SourceStatus = 'connecting';

  private autoLeader: number | null = null;

  constructor(private manualLeader: number | null,
    private readonly identifyOsc?: (identity: OscIdentity) => { grade: MetadataGrade; spectrum?: Spectrum; grid?: BeatPoint[]; candidate?: GridCandidate } | undefined) {}

  get leader() { return this.manualLeader ?? this.autoLeader; }
  get leaderOverride() { return this.manualLeader; }

  selectLeader(player: number | null, ms: number) {
    if (player !== null && !this.hasTransport(player, ms)) return false;
    const previous = this.leader;
    this.manualLeader = player;
    this.mix = undefined;
    this.cancelPulse();
    // On returning to automatic mode, keep the current deck if its beat is still fresh.
    this.autoLeader = player === null ? previous : null;
    this.updateLeader(ms, previous);
    const master = this.retained.get('master:0');
    if (player === previous && master?.type === 'master' && master.payload.djayMix) {
      this.publish({ ...master, ms, payload: { ...master.payload, djayMix: undefined } });
    }
    return true;
  }

  private updateLeader(ms: number, previous = this.leader) {
    if (this.manualLeader === null && !this.hasFreshBeat(this.autoLeader, ms)) {
      const candidates = [...this.decks.keys()].filter(player => this.hasFreshBeat(player, ms));
      const pausedLeader = this.autoLeader !== null && this.hasTransport(this.autoLeader, ms)
        && this.decks.get(this.autoLeader)?.playing === false;
      this.autoLeader = candidates.length === 1 ? candidates[0]! : pausedLeader ? this.autoLeader : null;
    }
    if (this.leader === previous) return;
    this.mix = undefined;
    this.cancelPulse();
    this.publish({ type: 'master', version: 2, ms, payload: { player: null, beatWithinBar: null,
      tempo: null, bpm: null, pitchPercent: null, synced: null, bpmOnlySynced: null, handoff: null } });
  }

  private hasFreshBeat(player: number | null, ms: number) {
    if (player === null || !this.hasTransport(player, ms)) return false;
    const beat = this.decks.get(player)?.lastBeatMs;
    return beat !== undefined && ms - beat < beatTimeoutMs;
  }

  subscribe(observer: EventObserver): () => void {
    this.observers.add(observer);
    observer.status(this.status);
    // Rebuild dependencies first for tabs opened during a performance.
    for (const type of ['device', 'track', 'position', 'master', 'beat']) {
      for (const event of this.retained.values()) {
        if (event.type !== type) continue;
        // A newly opened preview restores the scene without replaying a transient cue.
        const restored = event.type === 'beat' ? { ...event, payload: { ...event.payload, sectionChangeOffsetMs: undefined } } : event;
        observer.event({ ...restored, restored: true, ms: this.lastPacket ?? event.ms });
      }
    }
    return () => { this.observers.delete(observer); };
  }

  accept(messages: readonly DjayOscMessage[], ms: number, restoredTracks?: readonly RestoredTrack[]): void {
    const updates = new Map<number, Map<string, unknown>>();
    let crossfader: number | undefined;
    const lineFaders = new Map<number, number>();
    for (const { address: path, args } of messages) {
      if (path === '/djay/mixer/crossfader') {
        const value = number(args[0]);
        if (value !== null && value >= 0 && value <= 1) crossfader = value;
        continue;
      }
      const lineFader = lineFaderAddress.exec(path);
      if (lineFader) {
        const value = number(args[0]);
        if (value !== null && value >= 0 && value <= 1) lineFaders.set(Number(lineFader[1]), value);
        continue;
      }
      const match = address.exec(path) ?? meterAddress.exec(path);
      if (!match) continue;
      const player = Number(match[1]);
      const fields = updates.get(player) ?? new Map<string, unknown>();
      const field = match[2]!;
      if (field === 'meter') {
        const meter = number(args[0]);
        if (meter === null) continue;
        fields.set(field, Math.max(number(fields.get(field)) ?? meter, meter));
      } else {
        fields.set(field, args[0]);
      }
      updates.set(player, fields);
    }
    if (!updates.size && crossfader === undefined && !lineFaders.size) return;
    this.expireDecks(ms);
    if (crossfader !== undefined) this.crossfader = crossfader;
    this.lastPacket = ms;
    this.setStatus('live');
    const pendingBeats: (() => void)[] = [];
    let incomingOne: number | undefined;
    for (const [player, fields] of updates) {
      const meter = number(fields.get('meter'));
      if (meter !== null) this.levels.set(player, { db: meter, ms });
      const publishBeat = this.update(player, fields, ms, restoredTracks?.find(track => track.player === player));
      if (publishBeat) {
        pendingBeats.push(publishBeat);
        if (player <= 2 && player !== this.autoLeader && this.decks.get(player)?.last?.beat === 1) incomingOne = player;
      }
    }
    for (const [player, value] of lineFaders) this.lineFaders.set(player, { value, ms });
    // Evaluate the whole bundle before assigning a tempo source to a beat.
    this.updateLeader(ms);
    this.updateMix(ms, crossfader, incomingOne);
    for (const publishBeat of pendingBeats) publishBeat();
  }

  // Qualify a sweep on the outgoing side. A static midpoint, joining halfway
  // through a mix or a stale meter value cannot establish its direction.
  private updateMix(ms: number, value: number | undefined, incomingOne?: number) {
    const left = this.decks.get(1), right = this.decks.get(2);
    const leader = this.autoLeader;
    if (this.manualLeader !== null || (leader !== 1 && leader !== 2) ||
        !left?.id || !right?.id || !left.playing || !right.playing ||
        this.hasFreshBeat(3, ms) || this.hasFreshBeat(4, ms)) {
      this.mix = undefined;
      return;
    }
    if (ms - this.faderAt >= signalTimeoutMs || this.mix?.leftId !== left.id || this.mix.rightId !== right.id) {
      this.mix = undefined;
    }
    if (value !== undefined) {
      this.faderAt = ms;
      const from = this.mix?.from ?? leader;
      const progress = from === 1 ? value : 1 - value;
      if (this.mix || progress <= 0.25) this.mix = { ...this.mix, from, progress, leftId: left.id, rightId: right.id };
    }
    if (!this.mix) return;
    // djay sends changes in bursts. Keep each side for this sweep only.
    const leftFader = this.lineFaders.get(1), rightFader = this.lineFaders.get(2);
    if (leftFader && ms - leftFader.ms < signalTimeoutMs && leftFader.value !== this.mix.leftFader)
      this.mix = { ...this.mix, leftFader: leftFader.value };
    if (rightFader && ms - rightFader.ms < signalTimeoutMs && rightFader.value !== this.mix.rightFader)
      this.mix = { ...this.mix, rightFader: rightFader.value };
    if (!this.hasFreshBeat(1, ms) || !this.hasFreshBeat(2, ms)) return;
    // Commit at the observed boundary, before either deck publishes a beat.
    const target = leader === 1 ? 2 : 1;
    const incoming = target === 1 ? left : right;
    if (readyToTransfer(this.mix, leader) && incomingOne === target) {
      this.autoLeader = target;
      this.publishMaster(target, incoming, ms, 1, this.mix);
      // The former leader may have arrived just before the incoming beat.
      // Its event can now update its deck without advancing the lighting clock.
      this.flushPulse?.();
    }
  }

  hasTransport(player: number, now: number): boolean {
    const last = this.decks.get(player)?.lastTransportMs;
    return last !== undefined && now - last < signalTimeoutMs;
  }

  currentSection(player: number, now: number): string | null {
    return this.hasTransport(player, now) ? this.decks.get(player)?.section ?? null : null;
  }

  trackFor(player: number, trackId: number) {
    const event = this.retained.get(`track:${player}`);
    if (this.status === 'live' && event?.type === 'track' && event.payload.source?.id === trackId) return event.payload;
  }

  lightingInput(now: number): DjayLightingInput {
    const players = [1, 2, 3, 4];
    const decks = players.map(player => {
      const deck = this.decks.get(player);
      const transport = this.hasTransport(player, now) ? deck : undefined;
      const position = transport?.last;
      const freshPosition = position && now - position.ms < signalTimeoutMs ? position : undefined;
      const beatgrid = transport?.beatgrid?.snapshot(now);
      const matchGrade = transport?.candidate && beatgrid?.verification?.passed
        ? 'grid-verified' as const : transport?.matchGrade;
      return { bar: freshPosition?.bar ?? null, beat: freshPosition?.beat ?? null, section: transport?.section ?? null,
        nextSection: transport?.next ?? null, lineFader: this.lineFaders.get(player)?.value ?? null,
        ...(beatgrid ? { beatgrid } : {}),
        ...(matchGrade ? { matchGrade } : {}),
        ...(transport?.observedSections ? { observedSections: transport.observedSections.map(section => ({ ...section })) } : {}) };
    });
    return {
      deckLevelsDb: players.map(player => {
        const level = this.levels.get(player);
        return level && now - level.ms < signalTimeoutMs ? level.db : null;
      }),
      crossfader: this.crossfader,
      deck1: { section: decks[0]!.section, nextSection: decks[0]!.nextSection },
      decks
    };
  }

  expire(now: number): void {
    this.expireDecks(now);
    this.updateLeader(now);
  }

  private expireDecks(now: number): void {
    if (this.lastPacket !== undefined && now - this.lastPacket >= signalTimeoutMs) {
      this.disconnect();
      return;
    }
    for (const [player, deck] of this.decks) {
      if (deck.candidate && deck.last && now - deck.last.ms > 250 && now - deck.last.ms < signalTimeoutMs) {
        deck.beatgrid?.reset();
        if (deck.spectrum) {
          deck.spectrum = undefined;
          this.position(player, deck, now, deck.positionSeconds);
        }
      }
      // Transport still arrives at the start cue even when bar and beat are zero.
      if (deck.lastTransportMs === undefined || this.hasTransport(player, now)) continue;
      this.clearTrack(player, deck, now);
      this.decks.delete(player);
    }
  }

  disconnect(leader = this.manualLeader): void {
    this.manualLeader = leader;
    this.autoLeader = null;
    for (const deck of this.decks.values()) clearTimeout(deck.downbeat?.timer);
    this.decks.clear();
    this.retained.clear();
    this.levels.clear();
    this.lineFaders.clear();
    this.crossfader = null;
    this.mix = undefined;
    this.faderAt = -Infinity;
    this.cancelPulse();
    this.lastPacket = undefined;
    this.setStatus('offline');
  }

  private refreshIdentity(deck: Deck) {
    if (!this.identifyOsc) return;
    const { artist, title, album, duration, bpm } = deck;
    const identity = !deck.restored && title && duration && bpm
      ? { artist: artist ?? null, title, album: album ?? null, duration_ms: duration, base_bpm: bpm,
          song_key: deck.originalKey ?? null } : undefined;
    const key = JSON.stringify(identity);
    if (deck.identityKey === key) return;
    deck.identityKey = key;
    deck.matchGrade = undefined;
    deck.candidate = undefined;
    deck.spectrum = undefined;
    deck.beatgrid = undefined;
    if (identity) {
      try {
        const match = this.identifyOsc(identity);
        deck.matchGrade = match?.grade;
        if (match && allowsOscAnalysis(match.grade)) {
          deck.spectrum = match.spectrum;
          if (match.grid?.length) deck.beatgrid = new LiveBeatgrid(match.grid);
        } else if (match?.candidate && (match.grade === 'review' || match.grade === 'incomplete')) {
          deck.candidate = match.candidate;
          deck.beatgrid = new LiveBeatgrid(match.candidate.grid, true);
        }
      } catch { /* Missing library data must not interrupt OSC reception. */ }
    }
  }

  private update(player: number, fields: Map<string, unknown>, ms: number, restored?: RestoredTrack) {
    let deck = this.decks.get(player) ?? {};
    const oldKey = deck.key;
    const loaded = fields.get('song/loaded');
    const changedTitle = fields.has('song/title') && label(fields.get('song/title')) !== deck.title;
    const changedArtist = fields.has('song/artist') && label(fields.get('song/artist')) !== deck.artist;
    const newIdentity = deck.restored && (loaded === 1 || changedTitle || changedArtist);
    if ((deck.title && changedTitle) || (deck.artist && changedArtist)) {
      this.lineFaders.delete(player);
      if (player <= 2) this.mix = undefined;
      deck.album = undefined;
      deck.songKey = undefined;
      deck.originalKey = undefined;
      deck.key = undefined;
    }
    if (loaded === 0 || newIdentity) {
      this.clearTrack(player, deck, ms);
      deck = { loading: loaded === 0 };
    }
    if (loaded === 1) {
      deck.loading = false;
    }
    this.decks.set(player, deck);
    if (loaded === 0) return;
    if (fields.size > (fields.has('meter') ? 1 : 0)) deck.lastTransportMs = ms;

    const bar = number(fields.get('playback/bar'));
    const beat = number(fields.get('playback/beat'));
    const seconds = number(fields.get('playback/time'));
    const phase = number(fields.get('playback/phase'));
    const sample: Sample | undefined = bar !== null && Number.isInteger(bar) && bar >= 1 && beat !== null && Number.isInteger(beat) &&
      beat >= 1 && beat <= 4 && seconds !== null && seconds >= 0 ? { bar, beat, seconds, ms,
        phase: phase != null && phase >= 0 && phase < 1 ? phase : undefined } : undefined;
    const before = deck.last;
    const oldPosition = deck.positionSeconds;
    if (seconds !== null && seconds >= 0) deck.positionSeconds = seconds;
    const backwardSeek = seconds !== null && seconds >= 0 && oldPosition !== undefined && seconds < oldPosition - 0.02;
    const seek = backwardSeek || !!(before && sample && (sample.seconds < before.seconds - 0.02 ||
      sample.seconds - before.seconds > Math.max(0.25, 2 * (ms - before.ms) / 1000)));
    const oldPlaying = deck.playing;
    const previousSection = deck.section;
    const oldTempo = deck.tempo;
    if (restored && !deck.loading && !newIdentity) {
      deck.restored = true;
      deck.artist = label(restored.artist);
      deck.title = label(restored.title);
      if (deck.album === undefined && restored.album !== undefined) deck.album = label(restored.album);
      deck.bpm ??= restored.baseBpm;
      if (deck.tempo === undefined) deck.tempo = restored.liveBpm;
      if (deck.key === undefined) deck.key = restored.key;
      if (restored.duration !== undefined) deck.duration ??= Math.round(restored.duration * 1000);
    }
    const playing = fields.get('playback/playing');
    if (playing === 0 || playing === 1) deck.playing = playing === 1;
    else if (deck.playing === undefined && before && sample && !seek && sample.seconds > before.seconds) deck.playing = true;

    if (seek) {
      deck.section = deck.next = undefined;
      if (!sample) deck.last = undefined;
    }
    if (seek || deck.playing === false) {
      if (seek || oldPlaying === true) this.lineFaders.delete(player);
      if (player <= 2) { this.mix = undefined; this.cancelPulse(); }
      this.cancelDownbeat(deck);
      deck.sectionChangedAt = deck.peak = undefined;
      deck.lastBeatMs = undefined;
    }
    if (fields.has('playback/segment/type')) {
      const section = label(fields.get('playback/segment/type'));
      if (section !== deck.section) {
        deck.sectionChangedAt = !seek && deck.playing === true && !deck.loading && deck.section && section ? ms : undefined;
        deck.section = section;
      }
    }
    if (fields.has('playback/segment/upcomingType')) deck.next = label(fields.get('playback/segment/upcomingType'));
    if (deck.downbeat && ms - deck.downbeat.sample.ms <= cueWindowMs) {
      deck.downbeat.section = deck.section ?? null;
      deck.downbeat.next = deck.next ?? null;
      deck.downbeat.cueOffset = this.cueOffset(deck, deck.downbeat.sample.ms);
    }

    if (fields.has('playback/bpm')) deck.tempo = positive(fields.get('playback/bpm'));
    if (fields.has('playback/key')) {
      const key = number(fields.get('playback/key'));
      deck.key = key !== null && Number.isInteger(key) && key >= 0 && key <= 23 ? key : null;
    }
    if (fields.has('song/key')) {
      deck.originalKey = number(fields.get('song/key'));
      deck.songKey = djayKeyLabel(deck.originalKey);
    }
    const metadata = restored || fields.has('song/key') || fields.has('song/artist') || fields.has('song/title') || fields.has('song/album') ||
      fields.has('song/duration') || fields.has('song/bpm');
    if (fields.has('song/artist')) deck.artist = label(fields.get('song/artist'));
    if (fields.has('song/title')) deck.title = label(fields.get('song/title'));
    if (fields.has('song/album')) deck.album = label(fields.get('song/album'));
    if (fields.has('song/bpm')) deck.bpm = positive(fields.get('song/bpm'));
    if (fields.has('song/duration')) {
      const duration = positive(fields.get('song/duration'));
      deck.duration = duration === null ? null : Math.round(duration * 1000);
    }
    if (deck.loading || (!deck.id && !sample && loaded !== 1)) return;

    if (before && sample && !seek && sample.ms - before.ms <= 250 && oldPlaying === true && deck.playing === true && previousSection) {
      observeSongSection(deck, Math.round(before.seconds * 1000), Math.round(sample.seconds * 1000), previousSection);
    }

    const newTrack = !deck.id;
    if (newTrack) {
      deck.id = ++this.nextId;
      this.publish({ type: 'device', version: 2, ms, payload: { player, name: 'djay Pro', active: true } });
    }
    const previousSpectrum = deck.spectrum;
    if (newTrack || metadata) {
      this.refreshIdentity(deck);
      this.publish({ type: 'track', version: 2, ms, payload: { player, source: this.source(player, deck), cues: [],
        keyName: deck.songKey ?? null, artist: deck.artist ?? null, title: deck.title ?? null, album: deck.album ?? null,
        duration: deck.duration ?? null, tempo: deck.bpm ?? null } });
    }
    if (deck.beatgrid) {
      if (deck.playing !== true || seek || loaded === 1) deck.beatgrid.reset();
      if (sample && deck.playing === true) deck.beatgrid.observe(sample);
      if (deck.candidate) {
        deck.spectrum = deck.beatgrid.snapshot(ms).verification?.passed ? deck.candidate.spectrum : undefined;
      }
    }
    if (sample) deck.last = sample;
    const boundary = sample && before && !seek && (sample.bar !== before.bar || sample.beat !== before.beat);
    // Forward position samples between beats for views that need finer timing.
    const positionAdvanced = seconds !== null && seconds >= 0 && seconds !== oldPosition
      && (!boundary || deck.playing !== true)
      && (deck.playing === false || ms - (this.retained.get(`position:${player}`)?.ms ?? -Infinity) >= positionIntervalMs);
    if (newTrack || deck.spectrum !== previousSpectrum || seek || oldPlaying !== deck.playing || oldTempo !== deck.tempo || oldKey !== deck.key ||
        positionAdvanced || (!sample && deck.positionSeconds !== undefined && Math.floor(deck.positionSeconds) !== Math.floor(oldPosition ?? -1))) {
      this.position(player, deck, ms, deck.positionSeconds);
    }
    if (seek) {
      this.publish({ type: 'beat', version: 2, ms, payload: { player, beatWithinBar: null, trackBeat: null } });
    }
    const consecutive = boundary && sample.bar * 4 + sample.beat === before.bar * 4 + before.beat + 1;
    const previousBeatPeakDb = consecutive ? deck.peak : undefined;
    if (boundary) deck.peak = undefined;
    const meter = number(fields.get('meter'));
    // Samples in the boundary packet belong to the new beat.
    if (deck.playing === true && deck.last && meter !== null) deck.peak = Math.max(deck.peak ?? meter, meter);
    if (!boundary || deck.playing !== true) return;
    deck.lastBeatMs = ms;

    return () => {
      this.finishDownbeat(player, deck);
      // Freeze the mix before the section confirmation or handoff delay.
      sample.mix = this.mix;
      if (sample.beat !== 1) {
        this.beat(player, deck, sample, deck.section ?? null, deck.next ?? null, previousBeatPeakDb);
        return;
      }
      deck.downbeat = { sample, section: deck.section ?? null, next: deck.next ?? null, peak: previousBeatPeakDb,
        cueOffset: this.cueOffset(deck, sample.ms),
        timer: setTimeout(() => this.finishDownbeat(player, deck), cueWindowMs + 1) };
    };
  }

  private source(player: number, deck: Deck) { return { id: deck.id!, player, slot: 'djay-osc' }; }

  private clearTrack(player: number, deck: Deck, ms: number) {
    this.cancelDownbeat(deck);
    this.lineFaders.delete(player);
    if (player <= 2) { this.mix = undefined; this.cancelPulse(); }
    if (!deck.id) return;
    for (const type of ['track', 'position', 'beat']) this.retained.delete(`${type}:${player}`);
    if (player === this.leader) this.retained.delete('master:0');
    this.publish({ type: 'device', version: 2, ms, payload: { player, name: 'djay Pro', active: false } });
  }

  private position(player: number, deck: Deck, ms: number, seconds?: number) {
    const positionMs = seconds === undefined ? null : Math.round(seconds * 1000);
    const bands = spectrumWindow(deck.spectrum, positionMs);
    this.publish({ type: 'position', version: 2, ms, payload: { player, source: this.source(player, deck),
      positionMs, ...(bands ? { spectrumWindow: bands } : {}),
      playbackStatus: deck.playing === true ? 'playing' : deck.playing === false ? 'paused' : 'unknown',
      ...(deck.tempo === undefined ? {} : { liveBpm: deck.tempo }),
      ...(deck.key === undefined ? {} : { playbackKey: deck.key }) } });
  }

  private cancelPulse() {
    clearTimeout(this.pendingPulse);
    this.flushPulse = undefined;
    this.pendingPulse = undefined;
  }

  private cancelDownbeat(deck: Deck) {
    clearTimeout(deck.downbeat?.timer);
    deck.downbeat = undefined;
  }

  private finishDownbeat(player: number, deck: Deck) {
    const downbeat = deck.downbeat;
    this.cancelDownbeat(deck);
    if (!downbeat) return;
    if (deck.sectionChangedAt !== undefined && deck.sectionChangedAt <= downbeat.sample.ms + cueWindowMs) deck.sectionChangedAt = undefined;
    this.beat(player, deck, downbeat.sample, downbeat.section, downbeat.next, downbeat.peak, downbeat.cueOffset);
  }

  private cueOffset(deck: Deck, beatMs: number) {
    if (deck.sectionChangedAt === undefined) return undefined;
    const offset = deck.sectionChangedAt - beatMs;
    return Math.abs(offset) <= cueWindowMs ? offset : undefined;
  }

  private publishMaster(player: number, deck: Deck, ms: number, beat: number, mix: DjayMix | undefined) {
    this.publish({ type: 'master', version: 2, ms, payload: { player, beatWithinBar: beat,
      ...(mix && this.mix && mix.leftId === this.mix.leftId && mix.rightId === this.mix.rightId &&
        this.hasFreshBeat(1, ms) && this.hasFreshBeat(2, ms) ? { djayMix: mix } : {}),
      tempo: deck.tempo ?? null, bpm: deck.bpm ?? null, pitchPercent: null, synced: null, bpmOnlySynced: null, handoff: null } });
  }

  private beat(player: number, deck: Deck, sample: Sample, section: string | null, upcomingSection: string | null,
    previousBeatPeakDb?: number, sectionChangeOffsetMs?: number) {
    const ms = sample.ms;
    const publish = () => {
      this.position(player, deck, ms, sample.seconds);
      const master = this.retained.get('master:0');
      if (player === this.leader && !(master?.type === 'master' && master.ms === ms && master.payload.player === player)) {
        this.publishMaster(player, deck, ms, sample.beat, sample.mix);
      }
      this.publish({ type: 'beat', version: 2, ms, payload: { player, beatWithinBar: sample.beat, trackBeat: null,
        tempo: deck.tempo ?? null, section, upcomingSection,
        ...(previousBeatPeakDb === undefined ? {} : { previousBeatPeakDb }),
        ...(sectionChangeOffsetMs === undefined ? {} : { sectionChangeOffsetMs }) } });
    };
    // A non-downbeat can precede the other deck's one in a separate packet.
    // Give that boundary the same tolerance as section confirmation.
    const other = player === 1 ? 2 : 1;
    if (player === this.leader && this.mix && sample.beat !== 1 &&
        readyToTransfer(this.mix, player) &&
        this.decks.get(other)?.last?.beat === 4 && this.hasFreshBeat(other, ms)) {
      this.flushPulse?.();
      this.flushPulse = () => { this.cancelPulse(); publish(); };
      this.pendingPulse = setTimeout(this.flushPulse, cueWindowMs + 1);
    } else publish();
  }

  private publish(event: Event) {
    const player = event.type === 'master' ? 0 : event.payload.player;
    const key = `${event.type}:${player}`;
    if (event.ms >= (this.retained.get(key)?.ms ?? 0)) this.retained.set(key, event);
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

function observeSongSection(deck: Deck, startMs: number, endMs: number, kind: string) {
  if (endMs <= startMs) return;
  const sections = deck.observedSections ??= [];
  const last = sections.at(-1);
  if (last && last.endMs === startMs && last.kind === kind) {
    last.endMs = endMs;
    return;
  }
  const reported = { startMs, endMs, kind };
  if (!last || startMs >= last.endMs) {
    sections.push(reported);
  } else {
    // On a second pass keep the covered ranges and replace only the newly observed part.
    const ranges = sections.flatMap(section => {
      if (section.endMs <= startMs || section.startMs >= endMs) return [section];
      const remainder = [];
      if (section.startMs < startMs) remainder.push({ ...section, endMs: startMs });
      if (section.endMs > endMs) remainder.push({ ...section, startMs: endMs });
      return remainder;
    });
    ranges.push(reported);
    ranges.sort((a, b) => a.startMs - b.startMs);
    deck.observedSections = ranges.reduce<ObservedSongSection[]>((merged, section) => {
      const previous = merged.at(-1);
      if (previous?.kind === section.kind && previous.endMs === section.startMs) previous.endMs = section.endMs;
      else merged.push(section);
      return merged;
    }, []);
  }
  const observed = deck.observedSections;
  if (observed.length > 128) observed.splice(0, observed.length - 128);
}
