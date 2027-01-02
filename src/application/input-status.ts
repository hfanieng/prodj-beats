import { deckBpm } from '../domain/deck';
import { playbackTime, formatTime } from '../domain/playback-time';
import { observeSession, type EventSource, type SourceStatus } from './event-source';
import { ProDjLinkSession, type SessionSnapshot } from './session';
import type { ArtNetDiscoveryStatus, ArtNetTarget } from '../domain/art-net-discovery';
import type { LiveSource } from '../domain/live-input';
import type { LightingOutputStatus } from '../domain/lighting-output-status';
import type { DmxControlState } from '../domain/dmx-control';

/** Keep one current snapshot per server input, even with no browser connected. */
export class ObservedInput {
  snapshot: SessionSnapshot;
  status: SourceStatus = 'connecting';
  readonly close: () => void;

  constructor(source: EventSource, onUpdate?: (snapshot: SessionSnapshot) => void) {
    const session = new ProDjLinkSession();
    this.snapshot = session.snapshot();
    this.close = observeSession(source, session, snapshot => {
      this.snapshot = snapshot;
      onUpdate?.(snapshot);
    }, status => { this.status = status; });
  }
}

export type ApeConnectStatus = 'off' | 'unavailable' | string[];

export interface PacketActivity {
  at: number;
  direction: 'rx' | 'tx';
  kind: string;
}

export function latestOutputPacket(received: number | null | undefined, kind: string, sent?: number | null): PacketActivity | null {
  if (sent != null && (received == null || sent > received)) return { at: sent, direction: 'tx', kind: 'DMX' };
  return received == null ? null : { at: received, direction: 'rx', kind };
}

type TwinklyPhase = 'off' | 'starting' | 'waiting' | 'muted' | 'playing' | 'stopping' | 'error';
export type TwinklyStatus = { address: string | null; phase: TwinklyPhase; variant?: import('./twinkly-clock').FanCue['variant'] };

export interface InputOverview {
  configuredArtNetTarget?: ArtNetTarget | null;
  savedArtNetTargets?: ArtNetTarget[];
  twinkly?: TwinklyStatus;
  linkPackets?: import('../domain/events').DiagnosticsEvent['payload']['lastPackets'];
  usbPacketAt: number | null;
  apeLink: { name: string; packet: PacketActivity | null } | null;
  usbAuthorizationAvailable: boolean;
  rbDmx1: number | 'unavailable' | null;
  apeConnect: ApeConnectStatus | null;
  sender: LiveSource;
  control: Pick<DmxControlState, 'mode' | 'blackout'>;
  output: LightingOutputStatus['state'];
  target: Pick<LightingOutputStatus, 'transport' | 'device' | 'address' | 'universe' | 'lastSentMs' | 'secondaryTarget'> & { recent: boolean };
  discovery: ArtNetDiscoveryStatus | null;
  oscSenders: { selected: string | null; devices: { address: string; seenAt: number; djay: boolean }[]; endpoints: string[] };
  leader: number | null;
  leaderOverride: number | null;
  inputs: Record<LiveSource, ReturnType<typeof assessInput>>;
}

// A device URL can survive a receiver restart. Announcements alone do not confirm a selection.
export function activeLinkDevice(devices: InputOverview['inputs']['prodj-link']['devices'], choice: string) {
  if (choice === 'replay') return undefined;
  const live = devices.filter(device => device.address && device.players.some(player => player.current));
  return live.find(device => device.address === choice) ?? (live.length === 1 ? live[0] : undefined);
}

// Bridge diagnostics refresh every five seconds. Allow one interval plus jitter.
const statusWindow = 7000;
const beatWindow = 2000;

export function deviceLogLabel(device: { name: string; address: string | null; mac?: string }) {
  // Some Art-Net nodes append their MAC to the long name.
  const suffix = /\s*\(((?:[\da-f]{2}:){5}[\da-f]{2})\)$/i.exec(device.name);
  const name = suffix ? device.name.slice(0, suffix.index) : device.name;
  const mac = device.mac ?? suffix?.[1];
  return [name || 'Gerät', mac && 'MAC ' + mac.toUpperCase(), device.address ?? 'IP unbekannt'].filter(Boolean).join(' · ');
}

export function linkLogLine(device: InputOverview['inputs']['prodj-link']['devices'][number]) {
  return `[Pro DJ Link] ${deviceLogLabel(device)} · Geräte-IDs ${device.players.map(p => p.number).join(', ')}`;
}

function announcedDevices(snapshot: SessionSnapshot, currentPlayers: Set<number>) {
  const devices = new Map<string, {
    name: string; address: string | null; mac?: string; players: { number: number; current: boolean }[];
  }>();
  for (const { device } of snapshot.decks) {
    if (!device?.active || snapshot.connection.devices[device.player]?.device == null) continue;
    const key = device.address ?? `player-${device.player}`;
    const group = devices.get(key) ?? { name: device.name, address: device.address, players: [] };
    if (device.mac) group.mac = device.mac;
    group.players.push({ number: device.player, current: currentPlayers.has(device.player) });
    devices.set(key, group);
  }
  return [...devices.values()];
}

export function assessInput(input: Pick<ObservedInput, 'snapshot' | 'status'>, now: number,
  osc?: { leader: number | null; listening: boolean; hasTransport: (player: number) => boolean;
    currentSection?: (player: number) => string | null }) {
  const { snapshot, status } = input;
  const fresh = (ms: number | null | undefined, window: number) => ms != null && ms <= now && now - ms < window;
  const leader = osc ? osc.leader : snapshot.master?.payload.player ?? null;
  const decks = snapshot.decks.filter(deck => deck.player >= 1 && deck.player <= (osc ? 4 : 6)).flatMap(deck => {
    const reception = snapshot.connection.devices[deck.player];
    if (!deck.device?.active && !reception?.active) return [];
    const beat = deck.beat;
    const recentBeat = !!beat && !beat.restored && fresh(beat.updatedAt, beatWindow);
    const current = osc ? osc.hasTransport(deck.player) : recentBeat || fresh(reception?.status, statusWindow);
    const time = playbackTime(deck);
    return [{
      display: current ? {
        bpm: deckBpm(deck), playback: deck.playbackStatus, album: deck.track?.album ?? null,
        trackBeat: beat?.trackBeat ?? null,
        barBeat: !osc && deck.player === leader ? snapshot.master?.payload.beatWithinBar ?? beat?.beatWithinBar ?? null : null,
        elapsed: formatTime(time.playingMs), remaining: formatTime(time.remainingMs),
        phrase: osc?.currentSection ? osc.currentSection(deck.player) : beat?.phrase?.kind ?? null,
        bank: deck.structure?.bank ?? null
      } : null,
      player: deck.player, title: deck.track?.title ?? null, current,
      device: !osc && status === 'live' && reception?.device != null && deck.device?.active
        ? { name: deck.device.name, address: deck.device.address } : null,
      artist: deck.track?.artist ?? null,
      tempo: current && recentBeat ? beat.tempo : null,
      trackBeat: current && recentBeat ? beat.trackBeat : null,
      beatWithinBar: current && recentBeat ? beat.beatWithinBar : null,
      paused: current && deck.playbackStatus === 'paused',
      beat: current && recentBeat && beat.beatWithinBar !== null,
      stale: !!beat && !beat.restored && !recentBeat || (!current && reception?.status != null)
    }];
  });
  const lead = decks.find(deck => deck.player === leader);
  const connected = osc ? osc.listening : status === 'live';
  const currentMixers = snapshot.mixers.filter(event => !event.restored && fresh(event.ms, statusWindow));
  const receiving = connected && (osc ? status === 'live' : decks.some(deck => deck.current) || currentMixers.length > 0);
  const devices = !osc && connected ? announcedDevices(snapshot, new Set([
    ...decks.filter(deck => deck.current).map(deck => deck.player),
    ...currentMixers.map(event => event.payload.player)
  ])) : [];
  const stale = connected && !receiving && (osc ? status === 'offline' : decks.some(deck => deck.stale));
  const ready = receiving && decks.some(deck => deck.current);
  let lighting: 'ready' | 'no-leader' | 'waiting' | 'paused' | 'stale' = 'waiting';
  if (leader === null) lighting = 'no-leader';
  else if (receiving && lead?.paused) lighting = 'paused';
  else if (receiving && lead?.beat && snapshot.lighting.player === leader && snapshot.lighting.status === 'synced') lighting = 'ready';
  else if (stale || lead?.stale) lighting = 'stale';
  return { connected, receiving, stale, ready, lighting, leader, decks, devices };
}
