import LightingPreview from './LightingPreview';
import DeckJogwheel from './DeckJogwheel';
import DeckSongStructure from './DeckSongStructure';
import { CachedEventSource } from '../application/cached-event-source';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { connectedDevices, lightingTempoDeck, masterDeck, masterTempo, ProDjLinkSession, type SessionSnapshot } from '../application/session';
import { playbackTime, formatTime } from '../domain/playback-time';
import type { MixerEvent } from '../domain/events';
import { deckBpm, type DeckState } from '../domain/deck';

import { observeSession, type EventSource, type SourceStatus } from '../application/event-source';
import { DjayOscBrowserSource, WebSocketEventSource, ReplayEventSource, resolveLightingBank } from '../infrastructure/event-sources';
import { fixtureEvents } from '../infrastructure/fixtures';
import { liveInputConfig, workspaceSource } from '../domain/live-input';
import { djayKeyLabel } from '../domain/djay-key';
import type { DjayDeckReadout, DjayLightingInput } from '../domain/lighting-output-status';
import { useInputOverview } from './useInputOverview';
import { observeLightingOutput } from '../infrastructure/lighting-status-source';
import DeckReception from './DeckReception';
import { ArtNetFooterStatus } from './ArtNetOverview';

export default function LiveDeckMonitor({ source, view = 'decks' }: { source?: EventSource; view?: 'decks' | 'lighting' }) {
  const session = useMemo(() => new ProDjLinkSession(), []);
  const [snapshot, setSnapshot] = useState<SessionSnapshot>(() => session.snapshot());
  const [status, setStatus] = useState<SourceStatus>('connecting');
  const [query, setQuery] = useState<string | null>(null);
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  const [footerTrack, setFooterTrack] = useState<HTMLElement | null>(null);
  const [djayInput, setDjayInput] = useState<DjayLightingInput>();

  const overview = useInputOverview();
  const config = liveInputConfig(import.meta.env.DEV ? import.meta.env : {});
  useEffect(() => {
    setQuery(window.location.search);
    setFooter(document.getElementById('view-footer-status'));
    setFooterTrack(document.getElementById('lighting-footer-track'));
  }, []);
  const selection = workspaceSource(query ?? '', view, config.source);
  const osc = selection === 'djay-osc';
  const leader = osc ? (overview ? overview.leader : config.leader) : null;
  const selected = useMemo<EventSource | null>(() => {
    if (selection === null) return null;
    if (source) return source;
    if (selection === 'replay') return new ReplayEventSource(fixtureEvents, 1);
    return selection === 'djay-osc' ? new DjayOscBrowserSource() : new WebSocketEventSource(import.meta.env.PUBLIC_PRODJ_OSC_ONLY === 'true' ? null : undefined);
  }, [source, selection]);

  useEffect(() => {
    if (query === null || selected === null) return;
    return observeSession(new CachedEventSource(selected, resolveLightingBank), session, setSnapshot, setStatus);
  }, [query, session, selected]);
  useEffect(() => {
    if (query !== null && view === 'decks' && osc) return observeLightingOutput(output => setDjayInput(output?.djayInput));
  }, [query, view, osc]);

  // Static HTML has no query string. Wait for this tab's source before subscribing.
  if (query === null) return <p role="status">Ansicht wird geladen …</p>;

  if (view === 'lighting') {
    const track = selection ? lightingTempoDeck(snapshot) : null;
    const trackLabel = track?.title && [track.artist, track.title].filter(Boolean).join(' | ');
    return (
      <>
        {footerTrack && createPortal(<span title={trackLabel ?? undefined}>{trackLabel ?? '–'}</span>, footerTrack)}
        {footer && createPortal(<ArtNetFooterStatus overview={overview} />, footer)}
        <LightingPreview lighting={selection ? snapshot.lighting : undefined} eventMs={snapshot.lastEvent?.ms ?? 0}
          timeScale={selected?.timeScale ?? 1} running={!!selection && (status === 'live' || status === 'replay')}
          selection={selection} />
      </>
    );
  }

  if (selection === null) return <p role="status">Keine Quelle ausgewählt. <a href={`/connections/${query}`}>Quelle in Connections wählen</a></p>;

  // HMR can retain a snapshot created before the mixer field was added.
  const mixers = snapshot.mixers ?? [];
  const decks = snapshot.decks.filter((deck) => deck.player >= 1 && deck.player <= 6 && (deck.player <= 2 || deck.player === leader || deck.device?.active));

  return (
    <>
      {footer && createPortal(<DeckReception selection={selection} overview={overview} />, footer)}
      <section class={osc ? 'deck-grid deck-grid--osc' : 'deck-grid'} aria-label="Player">
        <div class="players-grid">
          {decks.map((deck) => <DeckCardView key={deck.player} deck={deck} osc={osc} leader={leader}
            readout={djayInput?.decks?.[deck.player - 1]} level={djayInput?.deckLevelsDb[deck.player - 1]} />)}
        </div>
        {!osc && <aside class="mixer-column" aria-label="Mixer">
          <OnAirCard channels={snapshot.onAir?.payload.channels ?? null} snapshot={snapshot} status={status} />
          {mixers.map((event) => (
            <MixerCard key={event.payload.player} event={event} device={snapshot.decks.find((deck) => deck.player === event.payload.player)?.device ?? null} />
          ))}
        </aside>}
      </section>
    </>
  );
}

function ConnectionSummary({ snapshot, status }: { snapshot: SessionSnapshot; status: SourceStatus }) {
  return (
        <div class="connection-summary">
          <div class={`session-pill session-pill--${status}`}>
            <span class="pulse" aria-hidden="true" />
            {status === 'live' ? 'Live bridge' : status === 'connecting' ? 'Connecting' : status === 'replay' ? 'Replay' : status === 'complete' ? 'Replay complete' : 'Offline'}
          </div>
          {status === 'live' && (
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

function OnAirCard({ channels, snapshot, status }: { channels: number[] | null; snapshot: SessionSnapshot; status: SourceStatus }) {
  const master = masterTempo(snapshot);
  const deck = masterDeck(snapshot);
  const beat = deck?.beat;
  const structure = deck?.structure;
  return (
    <article class="deck-card mixer-card on-air-card" aria-label="Mixer on-air channels">
      <header><h2>Mixer</h2></header>
      <ConnectionSummary snapshot={snapshot} status={status} />
      <dl class="facts">
        <Fact label="Master BPM" value={master?.tempo == null ? '-' : `${master.tempo.toFixed(2)} BPM`} />
        <Fact label="Tempo source" value={master ? `Player ${master.player}` : '-'} />
        <div>
          <dt>Beat in bar</dt>
          <BeatDisplay current={master?.beatWithinBar ?? beat?.beatWithinBar} />
        </div>
        <Fact label="Mood" value={structure?.mood ?? '–'} />
        <Fact label="Phrase" value={beat?.phrase?.kind ?? '–'} />
        <Fact label="Phrase progress" value={phraseProgress(deck)} />
        {(beat?.section || beat?.upcomingSection) && <>
          <div class="deck-current-section"><dt>Section</dt><dd>{beat.section ?? '–'}</dd></div>
          <Fact label="Next section" value={beat.upcomingSection ?? '–'} />
        </>}
        <Fact label="Bank" value={structure ? `${structure.bank || '-'} · ${structure.bankOrigin === 'sqlite' ? `SQLite cache (Player: ${structure.playerBank})` : 'Player / ProDJ Link'}` : '–'} fullWidth />
        <Fact label="Base BPM" value={master?.bpm?.toFixed(2) ?? '-'} />
        <Fact label="Pitch" value={master?.pitchPercent == null ? '-' : `${master.pitchPercent > 0 ? '+' : ''}${master.pitchPercent.toFixed(2)} %`} />
        <Fact label="Sync" value={master?.synced == null ? '-' : master.synced ? master.bpmOnlySynced === true ? 'BPM sync' : master.bpmOnlySynced === false ? 'Beat sync' : 'Synced' : 'Off'} />
        {master?.handoff != null && <Fact label="Master handoff" value={`To Player ${master.handoff}`} fullWidth />}
        <Fact label="On-air channels" value={channels === null ? '-' : channels.length ? channels.map(channel => `CH ${channel}`).join(', ') : 'None'} />
      </dl>
      <p class="mixer-note">{channels === null ? 'Waiting for on-air data from the bridge.' : 'Reported mixer channel state; independent of track playback.'}</p>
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

function DjayDeckLevel({ level }: { level: number | null | undefined }) {
  return level == null ? '–' : <span class="djay-deck-level">
    <meter aria-hidden="true" min={-60} max={24} low={-30} high={0} optimum={-15} value={Math.max(-60, Math.min(24, level))} />
    <span>{level.toFixed(1)} dB</span>
  </span>;
}

function DeckCardView({ deck, osc, leader, readout, level }: { deck: DeckState; osc: boolean; leader: number | null; readout?: DjayDeckReadout; level?: number | null }) {
  const time = playbackTime(deck);
  const duration = deck.track?.duration;
  const progress = time.playingMs !== null && duration != null && duration > 0 ? Math.min(1, time.playingMs / duration) : null;
  const section = readout ? readout.section : deck.beat?.section;
  const nextSection = readout ? readout.nextSection : deck.beat?.upcomingSection;
  const beat = readout ? readout.beat : deck.beat?.beatWithinBar;

  return (
    <article class="deck-card deck-card--song" data-player={deck.player} data-input={osc ? 'djay' : undefined}>
      <header class="deck-card__header">
        <div>
          <p class="eyebrow">Player {deck.player}</p>
          <h2>{deck.track?.title ?? (!deck.track ? 'No track loaded' : osc ? 'Waiting for track metadata' : `Track ${deck.track.source.id} · Title unavailable`)}</h2>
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
          {osc && <dl class="facts deck-structure-facts" aria-label="Musical structure">
            <div class="fact--wide"><dt>Beat</dt><BeatDisplay current={beat} /></div>
            <Fact label="Bar" value={readout?.bar ?? '–'} />
            <div class="deck-current-section"><dt>Section</dt><dd>{section ?? '–'}</dd></div>
            <Fact label="Next section" value={nextSection ?? '–'} />
          </dl>}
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
              <Fact label="BPM" value={deckBpm(deck)?.toFixed(2) ?? '-'} />
              <Fact label="Track beat" value={deck.beat?.trackBeat ?? '-'} />
            </>}
            <Fact label="Playing time" value={formatTime(time.playingMs)} timing />
            <Fact label="Remaining time" value={formatTime(time.remainingMs)} timing warning={time.ending} />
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

function phraseProgress(deck?: DeckState) {
  const phrase = deck?.beat?.phrase;
  if (!phrase || phrase.progressBeats === null) {
    return '-';
  }
  return `${phrase.progressBeats}/${phrase.beats}`;
}
