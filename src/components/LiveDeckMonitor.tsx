import LightingPreview, { DjayDeckLevel } from './LightingPreview';
import DeckJogwheel from './DeckJogwheel';
import DeckSongStructure from './DeckSongStructure';
import { CachedEventSource } from '../application/cached-event-source';
import ConnectionDiagnostics from './ConnectionDiagnostics';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { connectedDevices, masterTempo, ProDjLinkSession, type SessionSnapshot } from '../application/session';
import { playbackTime, formatTime } from '../domain/playback-time';
import type { MixerEvent } from '../domain/events';
import type { DeckState } from '../domain/deck';

import { observeSession, type EventSource, type SourceStatus } from '../application/event-source';
import { DjayOscBrowserSource, WebSocketEventSource, ReplayEventSource, resolveLightingBank } from '../infrastructure/event-sources';
import { fixtureEvents } from '../infrastructure/fixtures';
import { liveInputConfig } from '../domain/live-input';
import { djayKeyLabel } from '../domain/djay-key';
import type { DjayDeckReadout, DjayLightingInput } from '../domain/lighting-output-status';
import { observeLightingOutput } from '../infrastructure/lighting-status-source';

export default function LiveDeckMonitor({ source, view = 'decks' }: { source?: EventSource; view?: 'decks' | 'lighting' }) {
  const session = useMemo(() => new ProDjLinkSession(), []);
  const [snapshot, setSnapshot] = useState<SessionSnapshot>(() => session.snapshot());
  const [status, setStatus] = useState<SourceStatus>('connecting');
  const [query, setQuery] = useState('');
  const [djayInput, setDjayInput] = useState<DjayLightingInput>();

  const replay = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('source') === 'replay';
  const leader = import.meta.env.DEV && !source && !replay ? liveInputConfig(import.meta.env).leader : null;
  const selected = useMemo<EventSource>(() => source ?? (replay ? new ReplayEventSource(fixtureEvents, 20)
    : leader !== null ? new DjayOscBrowserSource() : new WebSocketEventSource()), [source, replay, leader]);

  useEffect(() => {
    return observeSession(new CachedEventSource(selected, resolveLightingBank), session, setSnapshot, setStatus);
  }, [session, selected]);
  useEffect(() => {
    if (view === 'decks' && leader !== null) return observeLightingOutput(output => setDjayInput(output?.djayInput));
  }, [view, leader]);

  // The static HTML has no query string. Update the link targets after hydration.
  useEffect(() => setQuery(replay ? '?source=replay' : ''), [replay]);
  const navigation = (
    <nav class="monitor-nav" aria-label="Monitor-Ansichten">
      <a href={`/${query}`} aria-current={view === 'decks' ? 'page' : undefined}>Decks</a>
      <a href={`/lighting/${query}`} aria-current={view === 'lighting' ? 'page' : undefined}>Lighting</a>
    </nav>
  );
  if (view === 'lighting') {
    return (
      <>
        <h1 class="sr-only">ProDJ Beats Lighting</h1>
        {navigation}
        <LightingPreview lighting={snapshot.lighting} eventMs={snapshot.lastEvent?.ms ?? 0}
          timeScale={selected.timeScale ?? 1} running={status === 'live' || status === 'replay'}
          replay={status === 'replay' || status === 'complete'} leadDeck={leader} />
      </>
    );
  }

  // HMR can retain a snapshot created before the mixer field was added.
  const mixers = snapshot.mixers ?? [];
  const decks = snapshot.decks.filter((deck) => deck.player >= 1 && deck.player <= 6 && (deck.player <= 2 || deck.player === leader || deck.device?.active));

  return (
    <>
      <h1 class="sr-only">ProDJ Beats Monitor</h1>
      {navigation}

      <section class="deck-grid" aria-label="Player">
        <div class="players-grid">
          {decks.map((deck) => <DeckCardView key={deck.player} deck={deck} leader={leader}
            readout={djayInput?.decks?.[deck.player - 1]} level={djayInput?.deckLevelsDb[deck.player - 1]} />)}
        </div>
        <aside class="mixer-column" aria-label="Mixer">
          <OnAirCard channels={snapshot.onAir?.payload.channels ?? null} snapshot={snapshot} status={status} leader={leader} />
          {leader === null && <ConnectionDiagnostics connection={snapshot.connection} />}
          {mixers.map((event) => (
            <MixerCard key={event.payload.player} event={event} device={snapshot.decks.find((deck) => deck.player === event.payload.player)?.device ?? null} />
          ))}
        </aside>
      </section>
    </>
  );
}

function ConnectionSummary({ snapshot, status, osc }: { snapshot: SessionSnapshot; status: SourceStatus; osc: boolean }) {
  return (
        <div class="connection-summary">
          <div class={`session-pill session-pill--${status}`}>
            <span class="pulse" aria-hidden="true" />
            {status === 'live' ? osc ? 'Live OSC' : 'Live bridge' : status === 'connecting' ? 'Connecting' : status === 'replay' ? 'Replay' : status === 'complete' ? 'Replay complete' : 'Offline'}
          </div>
          {status === 'live' && !osc && (
            <ul class="connected-devices" aria-label="Connected devices">
              {connectedDevices(snapshot).map((device) => (
                <li key={device.address!}>
                  <span>{device.name}</span>
                  <span class="device-address">{device.address}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
  );
}

function OnAirCard({ channels, snapshot, status, leader }: { channels: number[] | null; snapshot: SessionSnapshot; status: SourceStatus; leader: number | null }) {
  const master = masterTempo(snapshot);
  return (
    <article class="deck-card mixer-card on-air-card" aria-label={leader === null ? 'Mixer on-air channels' : 'djay OSC input'}>
      <header><h2>{leader === null ? 'Mixer' : 'djay Pro OSC'}</h2></header>
      <ConnectionSummary snapshot={snapshot} status={status} osc={leader !== null} />
      <dl class="facts">
        <Fact label={leader === null ? 'Master BPM' : 'Lead BPM'} value={master?.tempo == null ? '-' : `${master.tempo.toFixed(2)} BPM`} fullWidth />
        <Fact label={leader === null ? 'Tempo source' : 'Lead deck (manual)'} value={leader !== null ? `Deck ${leader}` : master ? `Player ${master.player}` : '-'} fullWidth />
        <div class="fact--wide">
          <dt>Beat in bar</dt>
          <BeatDisplay current={master?.beatWithinBar} />
        </div>
        <Fact label="Base BPM" value={master?.bpm?.toFixed(2) ?? '-'} />
        {leader === null && <>
          <Fact label="Pitch" value={master?.pitchPercent == null ? '-' : `${master.pitchPercent > 0 ? '+' : ''}${master.pitchPercent.toFixed(2)} %`} />
          <Fact label="Sync" value={master?.synced == null ? '-' : master.synced ? master.bpmOnlySynced === true ? 'BPM sync' : master.bpmOnlySynced === false ? 'Beat sync' : 'Synced' : 'Off'} fullWidth />
          {master?.handoff != null && <Fact label="Master handoff" value={`To Player ${master.handoff}`} fullWidth />}
          <Fact label="On-air channels" value={channels === null ? '-' : channels.length ? channels.map(channel => `CH ${channel}`).join(', ') : 'None'} fullWidth />
        </>}
      </dl>
      {leader === null && <p class="mixer-note">{channels === null ? 'Waiting for on-air data from the bridge.' : 'Reported mixer channel state; independent of track playback.'}</p>}
    </article>
  );
}

function MixerCard({ event, device }: { event: MixerEvent; device: DeckState['device'] }) {
  const mixer = event.payload;
  const flag = (value: boolean | null) => value === null ? '-' : value ? 'Yes' : 'No';
  return (
    <article class="deck-card mixer-card" data-mixer={mixer.player}>
      <header class="deck-card__header">
        <div><p class="eyebrow">Mixer</p><h2>{device?.name ?? 'Mixer'}</h2></div>
        <span class="status status--active">online</span>
      </header>
      <dl class="facts">
        <Fact label="LAN address" value={device?.address ?? '-'} fullWidth />
        <Fact label="Device number" value={mixer.player} />
        <Fact label="BPM" value={mixer.bpm?.toFixed(2) ?? '-'} />
        <Fact label="Effective BPM" value={mixer.tempo?.toFixed(2) ?? '-'} />
        <Fact label="Pitch" value={mixer.pitchPercent === null ? '-' : `${mixer.pitchPercent.toFixed(2)} %`} />
        <Fact label="Tempo master" value={flag(mixer.master)} />
        <Fact label="Sync" value={flag(mixer.synced)} />
        <Fact label="Beat in bar (reported)" value={mixer.beatWithinBar ?? '-'} />
        <Fact label="Beat reliable" value={flag(mixer.beatMeaningful)} />
        {mixer.masterHandoff != null && mixer.masterHandoff > 0 && mixer.masterHandoff !== 255 && <Fact label="Master handoff to device" value={mixer.masterHandoff} fullWidth />}
      </dl>
      <p class="mixer-note">Mixer status — Beat FX settings are not available via this connection.</p>
    </article>
  );
}

function DeckCardView({ deck, leader, readout, level }: { deck: DeckState; leader: number | null; readout?: DjayDeckReadout; level?: number | null }) {
  const osc = leader !== null;
  const time = playbackTime(deck);
  const duration = deck.track?.duration;
  const progress = time.playingMs !== null && duration != null && duration > 0 ? Math.min(1, time.playingMs / duration) : null;
  const phrase = deck.beat?.phrase;
  const section = readout ? readout.section : deck.beat?.section;
  const nextSection = readout ? readout.nextSection : deck.beat?.upcomingSection;
  const beat = readout ? readout.beat : deck.beat?.beatWithinBar;

  return (
    <article class="deck-card deck-card--song" data-player={deck.player} data-input={osc ? 'djay' : undefined}>
      <header class="deck-card__header">
        <div>
          <p class="eyebrow">Player {deck.player}</p>
          <h2>{deck.track?.title ?? (osc && deck.track ? 'Waiting for track metadata' : 'No track loaded')}</h2>
        </div>
        <div class="deck-statuses">
          {deck.player === leader && <span class="status status--active">Lighting Lead</span>}
          <span class={`status ${deck.device?.active ? 'status--active' : ''}`}>
            {deck.device?.active ? 'online' : 'idle'}
          </span>
          {deck.track && (
            <span class={`status status--${deck.playbackStatus}`} aria-label="Track playback status">
              {{ playing: 'Playing', paused: 'Paused', cued: 'Cued', ended: 'Ended', stopped: 'Stopped', unknown: 'Status unknown' }[deck.playbackStatus]}
            </span>
          )}
        </div>
      </header>

      <div class="deck-song">
        <div class="deck-song-position">
          <DeckJogwheel key={deck.track?.source.id} positionMs={time.playingMs} progress={progress}
            playing={deck.playbackStatus === 'playing'} />
          <DeckSongStructure deck={deck} osc={osc} observed={readout?.observedSections} section={section} />
          <dl class="facts deck-structure-facts" aria-label="Musical structure">
            <div class="fact--wide"><dt>Beat</dt><BeatDisplay current={beat} /></div>
            <Fact label="Bar" value={readout?.bar ?? '–'} />
            {!osc && <Fact label="Phrase" value={phrase?.kind ?? '–'} />}
            <div class="deck-current-section"><dt>Section</dt><dd>{section ?? '–'}</dd></div>
            <Fact label="Next section" value={nextSection ?? '–'} />
            {!osc && <Fact label="Phrase progress" value={phraseProgress(deck)} />}
          </dl>
        </div>

        <section class="deck-song-details" aria-label="Song">
          <h3>Song</h3>
          <dl class="facts">
            <Fact label="Artist" value={deck.track?.artist ?? '-'} />
            {(!osc || deck.track?.album) && <Fact label="Album" value={deck.track?.album ?? '-'} />}
            {osc ? <>
              <Fact label="Base BPM" value={deck.track?.tempo?.toFixed(2) ?? '-'} />
              <Fact label="Live BPM" value={deck.liveBpm?.toFixed(2) ?? '-'} />
              <Fact label="Current key" value={djayKeyLabel(deck.playbackKey) ?? '-'} />
              <div class="fact--wide deck-track-progress"><dt>Track progress</dt><dd>{progress === null ? '–' : <>
                <progress max={1} value={progress} aria-hidden="true" /><span>{Math.floor(progress * 100)} %</span>
              </>}</dd></div>
              <div><dt>Pre-fader level</dt><dd><DjayDeckLevel level={level} /></dd></div>
              <Fact label="Channel fader" value={readout?.lineFader == null ? '–' : `${Math.round(readout.lineFader * 100)} %`} />
            </> : <>
              <Fact label="BPM" value={deck.beat?.tempo?.toFixed(2) ?? deck.track?.tempo?.toFixed(2) ?? '-'} />
              <Fact label="Track beat" value={deck.beat?.trackBeat ?? '-'} />
            </>}
            <Fact label="Playing time" value={formatTime(time.playingMs)} timing />
            <Fact label="Remaining time" value={formatTime(time.remainingMs)} timing warning={time.ending} />
            {!osc && <>
              <Fact label="Mood" value={deck.structure?.mood ?? '-'} />
              <Fact label="Bank" value={deck.structure ? `${deck.structure.bank || '-'} · ${deck.structure.bankOrigin === 'sqlite' ? `SQLite cache (Player: ${deck.structure.playerBank})` : 'Player / ProDJ Link'}` : '-'} fullWidth />
            </>}
          </dl>
        </section>
      </div>
    </article>
  );
}

function BeatDisplay({ current }: { current?: number | null }) {
  return <dd class="master-beats" aria-label={current ? `Beat ${current} of 4` : 'Beat unknown'}>
    {[1, 2, 3, 4].map(beat => <span key={beat} class={current === beat ? 'master-beat master-beat--active' : 'master-beat'}>{beat}</span>)}
  </dd>;
}

function Fact({ label, value, timing = false, fullWidth = false, warning = false }: { label: string; value: string | number; timing?: boolean; fullWidth?: boolean; warning?: boolean }) {
  return (
    <div class={fullWidth ? 'fact--wide' : timing ? 'fact--timing' : undefined}>
      <dt>{label}</dt>
      <dd class={warning ? 'time--ending' : undefined}>{value}</dd>
    </div>
  );
}

function phraseProgress(deck: DeckState) {
  const phrase = deck.beat?.phrase;
  if (!phrase || phrase.progressBeats === null) {
    return '-';
  }
  return `${phrase.progressBeats}/${phrase.beats}`;
}
