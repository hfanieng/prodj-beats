import { useEffect, useState } from 'preact/hooks';
import { liveInputConfig, viewSource, type ViewSource } from '../domain/live-input';
import ArtNetOverview from './ArtNetOverview';
import { useInputOverview } from './useInputOverview';
import { receptionLabel } from './DeckReception';

export default function ConnectionsOverview() {
  const [query, setQuery] = useState<string | null>(null);
  useEffect(() => {
    const syncQuery = () => setQuery(window.location.search);
    syncQuery();
    window.addEventListener('popstate', syncQuery);
    return () => window.removeEventListener('popstate', syncQuery);
  }, []);
  const config = liveInputConfig(import.meta.env.DEV ? import.meta.env : {});
  const selection = query === null ? null : viewSource(query, config.source);
  const overview = useInputOverview(true);
  const link = overview?.inputs['prodj-link'];
  const osc = overview?.inputs['djay-osc'];
  const devices = link?.devices ?? [];
  const oscDecks = osc?.decks ?? [];
  const selectedDevice = new URLSearchParams(query ?? '').get('device');
  const deviceKey = (device: typeof devices[number]) => device.address ?? `player-${device.players[0]?.number}`;
  const activeDevice = selection === 'prodj-link' ? devices.find(device => deviceKey(device) === selectedDevice) : undefined;
  const visibleDevices = activeDevice ? [activeDevice] : devices;

  function chooseSource(source: ViewSource, device?: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('source', source);
    if (device) url.searchParams.set('device', device);
    else url.searchParams.delete('device');
    window.history.pushState(null, '', url);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }

  return <div class="connections-grid">
    <section class="connections-card" aria-labelledby="connections-prodj">
      <h2 id="connections-prodj">Pro DJ Link</h2>
      <div class="connection-choice">
        <label for="connection-prodj">Quelle für Decks und Lighting</label>
        <select id="connection-prodj" value={selection === 'replay' ? 'replay' : activeDevice ? deviceKey(activeDevice) : ''}
          onChange={event => {
            const value = event.currentTarget.value;
            if (value === 'replay') chooseSource('replay');
          else chooseSource('prodj-link', value || undefined);
          }}>
          <option value="" disabled={!devices.length || selection !== 'prodj-link'}>
            {!devices.length ? 'Keine Pro-DJ-Link-Geräte erkannt' : selection === 'prodj-link' ? 'Alle erkannten Geräte' : 'Gerät auswählen'}
          </option>
          {devices.map(device => <option key={deviceKey(device)} value={deviceKey(device)}>
            {device.name}{device.address ? ` · ${device.address}` : ` · Player ${device.players[0]?.number}`}
          </option>)}
          <optgroup label="Demo"><option value="replay">Replay</option></optgroup>
        </select>
      </div>
      <p role="status">{receptionLabel(link, 'prodj-link')}</p>
      {visibleDevices.length > 0 && <ul>
        {visibleDevices.map(device => <li key={deviceKey(device)}>
          <strong>{device.name}</strong>
          <span>{device.address ?? 'IP-Adresse unbekannt'}</span>
          <ul aria-label="Player und Mixer">
            {device.players.map(player => <li key={player.number}>
              {player.number === 33 ? 'Mixer' : `Player ${player.number}`} · {player.current ? 'Datenempfang aktiv' : 'Erkannt'}
            </li>)}
          </ul>
        </li>)}
      </ul>}
    </section>
    <section class="connections-card" aria-labelledby="connections-osc">
      <h2 id="connections-osc">djay Pro OSC</h2>
      <div class="connection-choice">
        <label for="connection-osc">Quelle für Decks und Lighting</label>
        <select id="connection-osc" value={selection === 'djay-osc' && osc?.connected ? 'djay-osc' : ''}
          disabled={!osc?.connected} onChange={() => chooseSource('djay-osc')}>
          <option value="" disabled>{osc?.connected ? 'Verbindung auswählen' : 'Kein OSC-Empfänger verfügbar'}</option>
          {osc?.connected && <option value="djay-osc">djay Pro OSC</option>}
        </select>
      </div>
      <p role="status">{receptionLabel(osc, 'djay-osc')}</p>
      {oscDecks.length ? <ul>
        {oscDecks.map(deck => <li key={deck.player}>
          <strong>Deck {deck.player}</strong> · {deck.paused ? 'Pausiert' : deck.current ? 'Datenempfang aktiv' : 'Erkannt'}
          {deck.title && <span>{[deck.artist, deck.title].filter(Boolean).join(' · ')}</span>}
        </li>)}
      </ul> : osc && <p>Keine OSC-Decks erkannt.</p>}
    </section>
    <ArtNetOverview overview={overview} showDevices />
  </div>;
}
