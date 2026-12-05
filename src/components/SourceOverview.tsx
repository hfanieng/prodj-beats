import type { InputOverview } from '../application/input-status';
import { liveSources, sourceNames, viewUrl, type LiveSource, type ViewSource } from '../domain/live-input';
import ArtNetOverview from './ArtNetOverview';
import { useInputOverview } from './useInputOverview';

type Reception = InputOverview['inputs'][LiveSource];

function lightingHint(input: Reception, osc: boolean) {
  const lead = osc ? `Führungsdeck ${input.leader}` : `Master · Player ${input.leader}`;
  switch (input.lighting) {
    case 'no-leader': return osc ? 'Kein Führungsdeck konfiguriert' : 'Warte auf Tempo-Master';
    case 'paused': return `${lead} pausiert`;
    case 'ready': return `${lead} synchronisiert`;
    case 'stale': return `${lead} · Keine aktuellen Beats`;
    case 'waiting': return `${lead} · Warte auf Beats`;
  }
}

function receptionLabel(input: Reception | undefined, osc: boolean) {
  if (!input) return 'Status nicht verfügbar';
  if (!input.connected) return osc ? 'OSC-Empfänger offline' : 'Bridge offline';
  if (input.stale) return 'Empfang unterbrochen';
  if (input.receiving) return 'Datenempfang aktiv';
  if (input.decks.length) return 'Geräte erkannt · warte auf Status oder Beats';
  return osc ? 'Empfänger wartet auf OSC' : 'Bridge wartet auf Daten';
}

function ViewLinks({ source }: { source: ViewSource }) {
  return <nav class="source-links" aria-label={sourceNames[source]}>
    {(['decks', 'lighting'] as const).map(view => {
      const label = view === 'decks' ? 'Decks' : 'Lighting';
      return <a key={view} href={viewUrl(view, source)} aria-label={`${label} · ${sourceNames[source]}`}>
        {label}<span aria-hidden="true">→</span>
      </a>;
    })}
  </nav>;
}

function SourceCard({ source, input }: { source: LiveSource; input?: Reception }) {
  const osc = source === 'djay-osc';
  const tone = !input ? 'waiting' : !input.connected || input.stale ? 'offline'
    : input.ready && input.lighting === 'ready' ? 'live'
    : input.receiving || input.decks.length ? 'partial' : 'waiting';
  const decks = input?.decks ?? [];
  return <article class="source-card">
    <header class="source-heading">
      <h2>{sourceNames[source]}</h2>
      <p class={`source-signal signal-${tone}`} role="status">{receptionLabel(input, osc)}</p>
    </header>
    <dl class="source-readiness" aria-live="polite" aria-atomic="true">
      <div>
        <dt>Decks</dt>
        <dd class={input?.ready ? 'signal-live' : undefined}>{!input ? 'Status unbekannt' : input.ready ? 'Bereit' : decks.length ? 'Warte auf Deckdaten' : 'Keine Decks erkannt'}</dd>
      </div>
      <div>
        <dt>Lighting</dt>
        <dd class={input?.lighting === 'ready' ? 'signal-live' : undefined}>{input ? lightingHint(input, osc) : 'Status unbekannt'}</dd>
      </div>
    </dl>
    {decks.length > 0 && <ul class="source-decks">{decks.map(deck =>
      <li key={deck.player}>
        <div class="source-player">
          <strong>{osc ? 'Deck' : 'Player'} {deck.player}</strong>
          {deck.device && <small>{deck.device.name.toLowerCase() === 'freedj-3000' ? 'FreeDJ-3000' : deck.device.name}</small>}
          {deck.device?.address && <small>{deck.device.address}</small>}
        </div>
        <span>{[deck.artist, deck.title].filter(Boolean).join(' · ') || (deck.current ? 'Kein Titel' : 'Kein aktueller Status')}</span>
        <span class="source-metrics">{deck.paused ? 'Pausiert' : [
          deck.tempo != null && deck.tempo.toFixed(2) + ' BPM',
          deck.beatWithinBar != null && 'Beat ' + deck.beatWithinBar + '/4',
          deck.trackBeat != null && 'Trackbeat ' + deck.trackBeat
        ].filter(Boolean).join(' · ') || (deck.current ? 'Status aktiv' : deck.title ? 'Veraltet' : '')}</span>
      </li>)}</ul>}
    {osc && input?.connected && !decks.length && <p class="source-detail">
      {input.receiving ? 'OSC-Daten kommen an. Für die Deckanzeige fehlen noch Deckdaten.' : 'In djay Pro die OSC-Ausgabe an diesen Rechner senden.'}
    </p>}
    <ViewLinks source={source} />
  </article>;
}

export default function SourceOverview() {
  const overview = useInputOverview(true);
  return <div class="source-overview">
    <header class="source-title">
      <p class="eyebrow">ProDJ Beats</p>
      <h1>Quellen und Ausgabe</h1>
    </header>
    <div class="source-grid">
      {liveSources.map(source => <SourceCard key={source} source={source} input={overview?.inputs[source]} />)}
    </div>
    <ArtNetOverview overview={overview} />
    <section class="source-demo">
      <div><h2>Replay</h2><p>Demo mit 32 Beats und drei Phrasenwechseln</p></div>
      <ViewLinks source="replay" />
    </section>
  </div>;
}
