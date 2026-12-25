import { bandEnergy, playingBands } from './frequency';
import { djayKeyLabel, normalizeMusicalKey } from './djay-key';
import type { LiveSource } from './live-input';
import type { DeckState } from './deck';
import type { DjayMix, MasterEvent, OnAirEvent } from './events';
import { describePhrase } from './phrase-model';
import { relativeSongEnergy, waveformEnergy } from './waveform';

// Keep numbered rekordbox patterns while sharing the same mapping for
// the active and announced sections.
function patternFor(section: ReturnType<typeof describePhrase> | null) {
  if (section?.role === 'build') return section.kind === 'prechorus' ? 'prechorus' : 'buildup';
  if (section?.role === 'release') return 'break';
  return section?.source === 'rekordbox' ? section.raw : section?.raw?.toLowerCase() ?? null;
}

// A projection of the accepted session state. No independent clock, lookup or deck election.
function musicalDeck(deck: DeckState, master: MasterEvent | null) {
  const { player, beat, track, structure, positionMs, playbackStatus } = deck;
  const leader = master?.payload.player === player && deck.device?.active !== false ? master.payload : null;
  const source = track?.source ?? null;
  const input: LiveSource | null = source == null ? null : source.slot === 'djay-osc' ? 'djay-osc' : 'prodj-link';
  const originalKey = normalizeMusicalKey(track?.keyName ?? '');
  const phrase = beat?.phrase;
  const boundary = phrase ? phrase.startBeat + phrase.beats : null;
  const candidates = boundary === null ? null : structure?.phrases.filter(p =>
    p.startBeat <= boundary && p.startBeat + p.beats > boundary);
  const next = candidates?.length === 1 && candidates[0].startBeat === boundary ? candidates[0] : null;
  const current = phrase ? describePhrase('rekordbox', phrase.kind)
    : beat?.section ? describePhrase('djay', beat.section) : null;
  const upcoming = phrase ? (next ? describePhrase('rekordbox', next.kind) : null)
    : beat?.upcomingSection ? describePhrase('djay', beat.upcomingSection) : null;
  const waveform = deck.waveform ?? null;
  const liveBpm = deck.liveBpm ?? beat?.tempo ?? null;
  const rate = leader?.tempo && leader.bpm ? leader.tempo / leader.bpm
    : !leader && liveBpm && track?.tempo ? liveBpm / track.tempo : 1;
  return {
    player, source, input,
    isLeader: !!leader, masterTempo: leader?.tempo ?? null,
    onAir: beat?.onAir ?? null,
    playbackStatus, paused: ['paused', 'cued', 'ended', 'stopped'].includes(playbackStatus),
    positionMs, positionAt: positionMs == null ? null : deck.positionUpdatedAt ?? null,
    liveBpm, originalBpm: track?.tempo ?? null,
    originalCamelot: originalKey ? originalKey.number + originalKey.letter : null,
    playbackCamelot: djayKeyLabel(deck.playbackKey),
    keyName: track?.keyName ?? null, playbackKey: deck.playbackKey ?? null,
    beatAt: beat?.updatedAt ?? null, restored: beat?.restored ?? false,
    beatWithinBar: beat?.beatWithinBar ?? null, trackBeat: beat?.trackBeat ?? null,
    beatTempo: beat?.tempo ?? leader?.tempo ?? null, previousBeatPeakDb: beat?.previousBeatPeakDb ?? null,
    sectionChangeOffsetMs: beat?.sectionChangeOffsetMs ?? null,
    current, upcoming, patternKey: patternFor(current), upcomingPattern: patternFor(upcoming),
    remainingBeats: phrase?.progressBeats == null ? null : phrase.beats - phrase.progressBeats,
    mood: structure?.mood ?? null, bank: structure?.bank ?? null, bankOrigin: structure?.bankOrigin ?? null,
    spectrum: deck.spectrumWindow && positionMs != null ? {
      ...deck.spectrumWindow, positionMs, at: deck.positionUpdatedAt ?? 0, rate, playing: playbackStatus === 'playing'
    } : undefined,
    waveformOrigin: deck.waveformOrigin ?? null,
    dynamics: waveform && positionMs != null ? {
      waveform, positionMs, at: deck.positionUpdatedAt ?? 0, rate, playing: playbackStatus === 'playing'
    } : null
  };
}

export type MusicalDeck = ReturnType<typeof musicalDeck>;

function musicalMix(decks: MusicalDeck[], leader: MusicalDeck | null, mix?: DjayMix) {
  if (!mix || !leader || leader.player > 2) return null;
  const left = decks.find(d => d.player === 1), right = decks.find(d => d.player === 2);
  if (!left || !right || left.source?.id !== mix.leftId || right.source?.id !== mix.rightId ||
      [left, right].some(d => d.input !== 'djay-osc' || d.playbackStatus !== 'playing')) return null;
  return { ...mix, partner: leader === left ? right : left };
}

export type MusicalMix = ReturnType<typeof musicalMix>;

export function lightingMusic(decks: DeckState[], master: MasterEvent | null, onAir: OnAirEvent | null) {
  const music = decks.map(deck => musicalDeck(deck, master));
  const leader = music.find(d => d.isLeader) ?? null;
  return { decks: music, onAirChannels: onAir?.payload.channels?.slice() ?? null, leader,
    mix: musicalMix(music, leader, master?.payload.djayMix) };
}

export function musicalEnergy(deck: MusicalDeck, at: number) {
  const d = deck.dynamics;
  if (!d) {
    const bands = playingBands(deck.spectrum, at);
    return { energy: bands ? bandEnergy(bands) : null, relative: null };
  }
  const position = d.positionMs + (d.playing ? Math.max(0, at - d.at) * d.rate : 0);
  const relative = relativeSongEnergy(d.waveform, position);
  return { energy: relative == null ? null : waveformEnergy(d.waveform, position), relative };
}
