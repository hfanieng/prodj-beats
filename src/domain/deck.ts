import { spectrumWindow, type SpectrumWindow } from './frequency';
import { prepareWaveform, type WaveformEnvelope } from './waveform';
import type { WaveformDataEvent, BeatEvent, DeviceEvent, StructureEvent, TrackEvent, ArtEvent, PositionEvent, TrackSource } from './events';

export type PlayerId = number;

export interface Device {
  mac?: string;
  address: string | null;
  active: boolean;
  name: string;
  player: PlayerId;
  updatedAt: number;
}

export interface Beat {
  restored?: true;
  beatWithinBar: number | null;
  trackBeat: number | null;
  master: boolean | null;
  onAir: boolean | null;
  phrase: CurrentPhrase | null;
  section?: string | null;
  upcomingSection?: string | null;
  previousBeatPeakDb?: number;
  sectionChangeOffsetMs?: number;
  player: PlayerId;
  tempo: number | null;
  updatedAt: number;
}

export interface Track {
  source: TrackSource;
  album: string | null;
  keyName?: string | null;
  artist: string | null;
  duration: number | null;
  player: PlayerId;
  tempo: number | null;
  title: string | null;
  year: number | null;
  updatedAt: number;
}

export interface Phrase {
  startBeat: number;
  beats: number;
  kind: string;
}

export interface CurrentPhrase extends Phrase {
  progressBeats: number | null;
}

export interface Structure {
  bank: string;
  playerBank?: string;
  bankOrigin?: 'player' | 'sqlite';
  bankProvenance?: StructureEvent['payload']['cachedBank'];
  mood: string;
  phrases: Phrase[];
  player: PlayerId;
  updatedAt: number;
}

export interface DeckState {
  player: PlayerId;
  device: Device | null;
  beat: Beat | null;
  track: Track | null;
  structure: Structure | null;
  artworkDataUri: string | null;
  waveform?: WaveformEnvelope | null;
  spectrumWindow?: SpectrumWindow;
  waveformOrigin?: 'player' | 'sqlite';
  positionUpdatedAt?: number;
  positionMs: number | null;
  liveBpm?: number | null;
  playbackKey?: number | null;
  playbackStatus: NonNullable<PositionEvent['payload']['playbackStatus']>;
}

/** Status includes pitch even between beats and when the deck is stopped. */
export function deckBpm(deck: DeckState) {
  return deck.liveBpm ?? deck.beat?.tempo ?? deck.track?.tempo ?? null;
}

export class Deck {
  private readonly state: DeckState;
  private readonly timestamps = new Map<string, number>();
  private trackSince = 0;
  private library?: StructureEvent['payload']['library'];
  private libraryWaveform?: WaveformEnvelope;

  constructor(player: PlayerId) {
    this.state = {
      player,
      device: null,
      beat: null,
      track: null,
      structure: null,
      waveform: null,
      positionUpdatedAt: 0,
      positionMs: null,
      playbackStatus: 'unknown',
      artworkDataUri: null
    };
  }

  snapshot(): DeckState {
    const { waveform, ...state } = this.state;
    const snapshot = structuredClone(state);
    // Keep source values separate so later player data always wins, in either arrival order.
    if (snapshot.track && this.library) {
      snapshot.track.album ??= this.library.album ?? null;
      snapshot.track.keyName ??= this.library.keyName ?? null;
      snapshot.track.tempo ??= this.library.tempo ?? null;
      snapshot.track.year ??= this.library.year ?? null;
      if (this.library.jpg) snapshot.artworkDataUri ??= `data:image/jpeg;base64,${this.library.jpg}`;
    }
    const bands = spectrumWindow(this.library?.spectrum, snapshot.positionMs);
    if (bands) snapshot.spectrumWindow = bands;
    if (waveform) snapshot.waveformOrigin = 'player';
    else if (this.libraryWaveform) snapshot.waveformOrigin = 'sqlite';
    return { ...snapshot, waveform: waveform ?? this.libraryWaveform ?? null };
  }

  updateDevice(event: DeviceEvent): void {
    if (!this.accept(event)) return;
    this.state.device = {
      ...event.payload,
      address: event.payload.address ?? null,
      updatedAt: event.ms
    };
    if (!event.payload.active) {
      this.clearTrack();
      this.trackSince = event.ms;
    }
  }

  updateBeat(event: BeatEvent): void {
    if (!this.accept(event)) return;
    this.touchDevice(event.payload.player, event.ms);
    this.state.beat = {
      ...(event.restored ? { restored: true as const } : {}),
      beatWithinBar: event.payload.beatWithinBar,
      trackBeat: event.payload.trackBeat,
      master: event.payload.master ?? null,
      onAir: event.payload.onAir ?? null,
      phrase: null,
      ...(event.payload.previousBeatPeakDb !== undefined ? { previousBeatPeakDb: event.payload.previousBeatPeakDb } : {}),
      ...(event.payload.sectionChangeOffsetMs !== undefined ? { sectionChangeOffsetMs: event.payload.sectionChangeOffsetMs } : {}),
      ...(event.payload.section !== undefined ? { section: event.payload.section } : {}),
      ...(event.payload.upcomingSection !== undefined ? { upcomingSection: event.payload.upcomingSection } : {}),
      player: event.payload.player,
      tempo: event.payload.tempo ?? null,
      updatedAt: event.ms
    };
    this.updatePhrase();
  }

  updateTrack(event: TrackEvent): void {
    if (!this.accept(event)) return;
    this.touchDevice(event.payload.player, event.ms);
    const source = event.payload.source;
    if (!source || !sameSource(source, this.state.track?.source)) {
      this.clearTrack();
      this.trackSince = event.ms;
    }
    if (!source) return;
    const previous = this.state.track;
    const structure = this.state.structure;
    if (source.slot === 'djay-osc' && (previous?.album !== (event.payload.album ?? null) ||
        previous?.tempo !== (event.payload.tempo ?? null))) delete this.state.spectrumWindow;
    // Metadata corrections invalidate a cache match even if the export ID is unchanged.
    if (previous?.title !== (event.payload.title ?? null) ||
        previous?.artist !== (event.payload.artist ?? null) || previous?.duration !== (event.payload.duration ?? null)) {
      this.setLibrary();
      delete this.state.spectrumWindow;
      if (structure?.bankOrigin === 'sqlite') {
        structure.bank = structure.playerBank ?? 'unknown';
        structure.bankOrigin = 'player';
        structure.bankProvenance = undefined;
      }
    }
    this.state.track = {
      source,
      album: event.payload.album ?? null,
      keyName: event.payload.keyName ?? null,
      artist: event.payload.artist ?? null,
      duration: event.payload.duration ?? null,
      player: event.payload.player,
      tempo: event.payload.tempo ?? null,
      title: event.payload.title ?? null,
      year: event.payload.year ?? null,
      updatedAt: event.ms
    };
  }

  updateStructure(event: StructureEvent): void {
    if (!this.accept(event)) return;
    this.setLibrary(event.payload.library);
    this.state.structure = {
      bank: event.payload.cachedBank?.bank ?? event.payload.bank,
      playerBank: event.payload.bank,
      bankOrigin: event.payload.cachedBank ? 'sqlite' : 'player',
      bankProvenance: event.payload.cachedBank,
      mood: event.payload.mood,
      phrases: event.payload.phrases,
      player: event.payload.player,
      updatedAt: event.ms
    };
    this.updatePhrase();
  }

  updatePosition(event: PositionEvent): void {
    if (!this.accept(event)) return;
    if (event.payload.spectrumWindow && event.payload.positionMs != null && event.payload.source.slot === 'djay-osc') {
      this.state.spectrumWindow = event.payload.spectrumWindow;
    } else delete this.state.spectrumWindow;
    this.state.positionMs = event.payload.positionMs;
    this.state.positionUpdatedAt = event.ms;
    this.state.playbackStatus = event.payload.playbackStatus ?? 'unknown';
    if (event.payload.liveBpm === undefined) delete this.state.liveBpm;
    else this.state.liveBpm = event.payload.liveBpm;
    if (event.payload.playbackKey === undefined) delete this.state.playbackKey;
    else this.state.playbackKey = event.payload.playbackKey;
  }

  updateWaveform(event: WaveformDataEvent): void {
    if (!this.accept(event)) return;
    this.state.waveform = event.payload.data ? prepareWaveform(event.payload.data.heights, event.payload.data.sampleMs) : null;
  }

  updateArtwork(event: ArtEvent): void {
    if (!this.accept(event)) return;
    this.state.artworkDataUri = event.payload.jpg === null ? null : `data:image/jpeg;base64,${event.payload.jpg}`;
  }

  disconnect(): void {
    this.clearTrack();
    this.timestamps.clear();
    this.trackSince = 0;
    if (this.state.device) this.state.device.active = false;
  }

  private accept(event: DeviceEvent | BeatEvent | TrackEvent | StructureEvent | ArtEvent | PositionEvent | WaveformDataEvent): boolean {
    if (event.type === 'device' && event.ms < (this.state.device?.updatedAt ?? 0)) return false;
    if (event.ms < this.trackSince || event.ms < (this.timestamps.get(event.type) ?? 0)) return false;
    // Mismatching assets must not advance the current track's timestamp watermark.
    if ((event.type === 'art' || event.type === 'structure' || event.type === 'position' || event.type === 'waveformData') &&
        !sameSource(event.payload.source, this.state.track?.source)) return false;
    this.timestamps.set(event.type, event.ms);
    return true;
  }

  private setLibrary(assets?: StructureEvent['payload']['library']) {
    this.library = assets;
    const wave = assets?.waveform;
    this.libraryWaveform = wave && prepareWaveform(wave.heights, wave.sampleMs);
  }

  private clearTrack(): void {
    this.setLibrary();
    delete this.state.spectrumWindow;
    this.state.waveform = null;
    this.state.positionUpdatedAt = 0;
    this.state.positionMs = null;
    delete this.state.liveBpm;
    delete this.state.playbackKey;
    this.state.playbackStatus = 'unknown';
    this.state.track = null;
    this.state.beat = null;
    this.state.structure = null;
    this.state.artworkDataUri = null;
  }

  private updatePhrase(): void {
    const beat = this.state.beat;
    if (!beat) return;
    const position = beat.trackBeat;
    const phrase = position === null ? undefined : this.state.structure?.phrases.find(
      (phrase) => position >= phrase.startBeat && position < phrase.startBeat + phrase.beats
    );
    beat.phrase = phrase ? { ...phrase, progressBeats: position! - phrase.startBeat } : null;
  }

  private touchDevice(player: PlayerId, updatedAt: number): void {
    if (this.state.device) {
      this.state.device = {
        ...this.state.device,
        active: true,
        updatedAt
      };
      return;
    }

    this.state.device = {
      active: true,
      address: null,
      name: `Player ${player}`,
      player,
      updatedAt
    };
  }
}

export function sameSource(a: TrackSource | null | undefined, b: TrackSource | null | undefined): boolean {
  return !!a && !!b && a.id === b.id && a.player === b.player && a.slot === b.slot;
}
