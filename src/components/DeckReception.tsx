import type { InputOverview } from '../application/input-status';
import { sourceNames, type LiveSource, type ViewSource } from '../domain/live-input';

type Reception = InputOverview['inputs']['prodj-link'];

export default function DeckReception({ selection, overview }: {
  selection: ViewSource; overview: InputOverview | null;
}) {
  const osc = selection === 'djay-osc';
  const input = selection === 'replay' ? undefined : overview?.inputs[selection];

  return <p class="workspace-footer-status" role="status">
    {selection !== 'replay' && <span>{sourceNames[selection]}</span>}
    <strong class={input?.receiving ? 'signal-live' : undefined}>
      {selection === 'replay' ? 'Replay-Demo' : receptionLabel(input, selection)}
    </strong>
    {input?.decks.length ? <span>
      {input.decks.map(deck => `${osc ? 'Deck' : 'Player'} ${deck.player}${deck.current ? '' : ' wartet'}`).join(' · ')}
    </span> : input && <span>Keine Decks erkannt</span>}
  </p>;
}

export function receptionLabel(input: Reception | undefined, source: LiveSource) {
  const osc = source === 'djay-osc';
  if (!input) return 'Empfangsstatus nicht verfügbar';
  if (!input.connected) return osc ? 'OSC-Empfänger offline' : 'Pro-DJ-Link-Empfänger offline';
  if (input.stale) return 'Empfang unterbrochen';
  if (input.receiving) return 'Datenempfang aktiv';
  if (input.decks.length || input.devices?.length) return 'Geräte erkannt · warte auf Deckdaten';
  return osc ? 'Warte auf OSC-Daten' : 'Warte auf Pro-DJ-Link-Daten';
}
