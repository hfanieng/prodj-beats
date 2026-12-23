import alphatheta, { type BeatGrid, type CDJStatus } from 'alphatheta-connect';
import { sameSource } from '../domain/deck';
import type { ArtEvent, BeatEvent, MasterEvent, PositionEvent, StructureEvent, TrackEvent, TrackSource, WaveformDataEvent } from '../domain/events';
import { isProDjLinkPacket } from './prodj-mixer-on-air';

const { MediaSlot, CDJStatus: { PlayState } } = alphatheta;
const statusTimeoutMs = 5000;
const beatMatchMs = 180;
const slotNames = new Map<number, string>([[MediaSlot.CD, 'CD_SLOT'], [MediaSlot.SD, 'SD_SLOT'],
  [MediaSlot.USB, 'USB_SLOT'], [MediaSlot.RB, 'COLLECTION']]);

type DeckEvent = BeatEvent | PositionEvent | TrackEvent | StructureEvent | WaveformDataEvent | ArtEvent | MasterEvent;
export interface TrackAssets extends TrackExtras {
  metadata: Omit<TrackEvent['payload'], 'player' | 'source'>;
  grid: BeatGrid | null;
  extras?: () => Promise<TrackExtras>;
}
interface TrackExtras {
  structure?: Omit<StructureEvent['payload'], 'player' | 'source'>;
  waveform?: NonNullable<WaveformDataEvent['payload']['data']>;
  jpg?: string;
}

type BeatPacket = { player: number; withinBar: number | null; tempo: number | null };
interface DeckInput {
  previousBpm?: number;
  lookupAfter?: number;
  attempts?: number;
  retryAt?: number;
  status: CDJStatus.State;
  receivedAt: number;
  track: TrackEvent;
  beat?: BeatEvent;
  position?: PositionEvent;
  structure?: StructureEvent;
  waveform?: WaveformDataEvent;
  artwork?: ArtEvent;
  grid?: BeatGrid | null;
  pending?: { packet: BeatPacket; at: number };
}

const positive = (n: number | null) => n !== null && Number.isFinite(n) && n > 0 ? n : null;
const reportedBeat = (n: number | null) => n !== null && Number.isInteger(n) && n > 0 && n < 0xffffffff ? n : null;
const barBeat = (n: number) => n >= 1 && n <= 4 ? n : null;
const tempoFor = (bpm: number | null, pitch: number) => bpm === null ? null : positive(bpm * (1 + pitch / 100));

export function decodeProdjBeat(packet: Buffer): BeatPacket | undefined {
  if (!isProDjLinkPacket(packet, 0x28, 0x60) || packet[0x21] === 0) return;
  const bpm = packet.readUInt16BE(0x5a);
  return { player: packet[0x21], withinBar: barBeat(packet[0x5c]),
    tempo: bpm === 0xffff ? null : positive(bpm / 100 * packet.readUIntBE(0x55, 3) / 0x100000) };
}

function trackSource(status: CDJStatus.State): TrackSource | null {
  const slot = slotNames.get(status.trackSlot);
  if (!slot || status.trackId === 0 || status.trackDeviceId === 0) return null;
  return { id: status.trackId, player: status.trackDeviceId, slot };
}

function playback(state: CDJStatus.PlayState): PositionEvent['payload']['playbackStatus'] {
  switch (state) {
    case PlayState.Playing:
    case PlayState.Looping: return 'playing';
    case PlayState.Paused: return 'paused';
    case PlayState.Cued:
    case PlayState.Cuing: return 'cued';
    case PlayState.Ended: return 'ended';
    case PlayState.Empty:
    case PlayState.SpunDown: return 'stopped';
    default: return 'unknown';
  }
}

/** Correlates deck announcements, status, beat impulses and asynchronous assets on one timeline. */
export class ProdjDeckEvents {
  private readonly decks = new Map<number, DeckInput>();
  private readonly pendingAssets = new Set<number>();
  private master?: MasterEvent;

  constructor(private readonly emit: (event: DeckEvent) => void,
    private readonly lookup: (status: CDJStatus.State) => Promise<TrackAssets | null>) {}

  status(status: CDJStatus.State, now: number) {
    const player = status.deviceId;
    const previous = this.decks.get(player);
    let source = trackSource(status);
    // A transient Loading packet for this exact track must not reset its pending lookup.
    if (status.playState === PlayState.Loading && !sameSource(source, previous?.track.payload.source)) {
      source = null;
    }
    const changed = !previous || !(sameSource(source, previous.track.payload.source) || (!source && !previous.track.payload.source));
    // On the XDJ-XZ the ID can advance before Ended → Loading → Playing and BPM.
    // Keep the old tempo across an intermediate empty slot, never as new track data.
    const oldBpm = previous?.previousBpm ?? previous?.status.trackBPM ?? previous?.track.payload.tempo;
    const entry: DeckInput = changed ? { status, receivedAt: now,
      previousBpm: oldBpm ?? undefined,
      track: { type: 'track', version: 2, ms: now, payload: { player, source, cues: [], tempo: null } }
    } : previous;
    if (entry.previousBpm !== undefined) {
      const current = positive(status.trackBPM);
      const transitional = [PlayState.Loading, PlayState.Ended, PlayState.Empty].includes(status.playState);
      const confirmed = current !== null && (current !== entry.previousBpm || (!changed && !transitional));
      if (source && confirmed) {
        entry.previousBpm = undefined;
        entry.lookupAfter = undefined;
      } else {
        // A timeout permits an unhinted lookup, never reuse the old BPM on later packets.
        entry.lookupAfter ??= now + 1500;
        status = { ...status, trackBPM: null };
      }
    }
    if (changed && source) entry.track.payload.tempo = positive(status.trackBPM);
    entry.status = status;
    entry.receivedAt = now;
    if (changed) {
      this.decks.set(player, entry);
      this.emit(entry.track);
    }
    if (source && (!entry.attempts || now >= (entry.retryAt ?? Infinity))) this.load(player, entry);
    if (status.isMaster || this.master?.payload.player === player) this.updateMaster(status.isMaster ? status : null, now);
    this.updatePosition(entry, now);
    if (entry.pending && now - entry.pending.at <= beatMatchMs && this.matches(entry, entry.pending.packet, now)) {
      this.publishBeat(entry, entry.pending.packet, now, true);
    }
  }

  beat(packet: BeatPacket, now: number) {
    const entry = this.decks.get(packet.player);
    if (!entry || now - entry.receivedAt > statusTimeoutMs) {
      this.emit({ type: 'beat', version: 2, ms: now, payload: { player: packet.player,
        beatWithinBar: packet.withinBar, trackBeat: null, master: null, onAir: null, tempo: packet.tempo } });
    } else if (this.matches(entry, packet, now)) {
      this.publishBeat(entry, packet, now, true);
    } else {
      // On XDJ-XZ the status for the current beat usually arrives just after its impulse.
      if (entry.pending) this.publishBeat(entry, entry.pending.packet, now, false);
      entry.pending = { packet, at: now };
    }
  }

  lost(player: number, now: number) {
    this.decks.delete(player);
    if (this.master?.payload.player === player) this.updateMaster(null, now);
  }

  tick(now: number) {
    for (const [player, entry] of this.decks) {
      if (now - entry.receivedAt >= statusTimeoutMs) {
        this.lost(player, now);
        this.emit({ type: 'track', version: 2, ms: now, payload: { player, source: null, cues: [] } });
      } else if (entry.pending && now - entry.pending.at >= beatMatchMs) {
        this.publishBeat(entry, entry.pending.packet, now, false);
      }
    }
  }

  statuses() {
    return [...this.decks].map(([player, deck]) => ({ player, receivedAt: deck.receivedAt }));
  }

  snapshot(now: number): DeckEvent[] {
    const events: DeckEvent[] = [];
    if (this.master) events.push(this.master);
    for (const deck of this.decks.values()) {
      events.push(deck.track);
      for (const event of [deck.structure, deck.artwork, deck.waveform, deck.position, deck.beat]) {
        if (event) events.push(event);
      }
    }
    return events.map(event => ({ ...event, ms: now, restored: true }));
  }

  private matches(entry: DeckInput, packet: BeatPacket, now: number) {
    return now - entry.receivedAt <= beatMatchMs && packet.withinBar !== null && entry.status.beatInMeasure === packet.withinBar;
  }

  private publishBeat(entry: DeckInput, packet: BeatPacket, now: number, matched: boolean) {
    const at = entry.pending?.packet === packet ? entry.pending.at : now;
    entry.pending = undefined;
    const { status, track } = entry;
    entry.beat = { type: 'beat', version: 2, ms: at, payload: { player: packet.player,
      beatWithinBar: packet.withinBar, trackBeat: matched && track.payload.source ? reportedBeat(status.beat) : null,
      master: status.isMaster, onAir: status.isOnAir, tempo: packet.tempo } };
    this.emit(entry.beat);
  }

  private updateMaster(status: CDJStatus.State | null, now: number) {
    const bpm = positive(status?.trackBPM ?? null);
    const payload: MasterEvent['payload'] = { player: status?.deviceId ?? null, bpm,
      tempo: status ? tempoFor(bpm, status.effectivePitch) : null, pitchPercent: status?.effectivePitch ?? null,
      beatWithinBar: status ? barBeat(status.beatInMeasure) : null, synced: status?.isSync ?? null,
      bpmOnlySynced: status?.isBpmSync ?? null, handoff: null };
    if (JSON.stringify(this.master?.payload) === JSON.stringify(payload)) return;
    this.master = { type: 'master', version: 2, ms: now, payload };
    this.emit(this.master);
  }

  private updatePosition(entry: DeckInput, now: number) {
    const { status, track, grid } = entry;
    if (!track.payload.source) return;
    const beat = reportedBeat(status.beat);
    const offset = beat === null ? undefined : grid?.[beat - 1]?.offset;
    const payload: PositionEvent['payload'] = { player: status.deviceId, source: track.payload.source,
      positionMs: offset === undefined || !Number.isFinite(offset) || offset < 0 ? null : Math.round(offset),
      liveBpm: tempoFor(positive(status.trackBPM), status.effectivePitch), playbackStatus: playback(status.playState) };
    if (JSON.stringify(entry.position?.payload) === JSON.stringify(payload)) return;
    entry.position = { type: 'position', version: 2, ms: now, payload };
    this.emit(entry.position);
  }

  private load(player: number, entry: DeckInput) {
    if (this.pendingAssets.has(player) || entry.receivedAt < (entry.lookupAfter ?? 0)) return;
    this.pendingAssets.add(player);
    entry.retryAt = undefined;
    let timer: ReturnType<typeof setTimeout>;
    const query = async () => {
      entry.attempts = (entry.attempts ?? 0) + 1;
      const result = await this.lookup(entry.status);
      if (!result) throw new Error('Kein passender Datensatz');
      return result;
    };

    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Zeitlimit überschritten')), 20000);
    });
    void Promise.race([query(), deadline]).then(assets => {
      if (this.decks.get(player) !== entry) return;
      const source = entry.track.payload.source;
      if (!source) return;
      const ms = Math.max(Date.now(), entry.receivedAt);
      entry.grid = assets.grid;
      entry.track = { type: 'track', version: 2, ms, payload: { ...assets.metadata, player, source } };
      this.emit(entry.track);
      this.updatePosition(entry, ms);
      const publishExtras = (assets: TrackExtras) => {
        if (this.decks.get(player) !== entry) return;
        const ms = Math.max(Date.now(), entry.receivedAt);
        if (assets.structure) this.emit(entry.structure = { type: 'structure', version: 2, ms,
          payload: { ...assets.structure, player, source } });
        if (assets.waveform) this.emit(entry.waveform = { type: 'waveformData', version: 2, ms,
          payload: { data: assets.waveform, player, source } });
        if (assets.jpg) this.emit(entry.artwork = { type: 'art', version: 2, ms,
          payload: { jpg: assets.jpg, player, source } });
      };
      if (assets.extras) void assets.extras().then(publishExtras).catch(() => {
        console.warn(`[Pro DJ Link] Player ${player} · Track ${source.id} · Zusatzdaten fehlen`);
      });
      else publishExtras(assets);
    }).catch(error => {
      if (this.decks.get(player) !== entry) return;
      const attempt = entry.attempts!;
      const delay = [2000, 5000][attempt - 1];
      if (delay) entry.retryAt = entry.receivedAt + delay;
      const reason = error instanceof Error ? error.message : 'unbekannter Fehler';
      console.warn(`[Pro DJ Link] Player ${player} · Track ${entry.status.trackId} · Metadaten ${attempt}/3 · ${reason} · ${delay ? 'erneut in ' + delay / 1000 + ' s' : 'keine weiteren Versuche'}`);
    }).finally(() => {
      clearTimeout(timer);
      this.pendingAssets.delete(player);
      const current = this.decks.get(player);
      if (current && current !== entry && current.track.payload.source) this.load(player, current);
    });
  }
}
