import { PacketLine } from './PacketLine';
import { useEffect, useRef, useState } from 'preact/hooks';
import { liveInputConfig, sourceNames, workspaceSource, workspaceSourceParams,
  type SourceWorkspace, type ViewSource } from '../domain/live-input';
import { activeLinkDevice } from '../application/input-status';
import { linkIdentity, LinkReconnect, selectLinkParams } from '../application/link-selection';
import TwinklyOverview from './TwinklyOverview';
import ArtNetOverview from './ArtNetOverview';
import { selectConnection, useInputOverview } from './useInputOverview';
import { receptionLabel } from './DeckReception';
import CatalogSelect from './CatalogSelect';

const storageKey = 'prodj-beats.link';

function savedLink(): string | null {
  try { return sessionStorage.getItem(storageKey); }
  catch { return null; }
}

function rememberLink(identity: string | null) {
  try {
    if (identity) sessionStorage.setItem(storageKey, identity);
    else sessionStorage.removeItem(storageKey);
  } catch { /* Manual connection still works when storage is disabled. */ }
}

export default function ConnectionsOverview() {
  const [query, setQuery] = useState<string | null>(null);
  const [linkChoice, setLinkChoice] = useState<string | null>(null);
  const [reconnect] = useState(() => new LinkReconnect());
  const request = useRef<AbortController | null>(null);
  const [pending, setPending] = useState<{ address: string; accepted: boolean } | null>(null);
  const connecting = pending !== null;
  const [error, setError] = useState('');
  const [oscPending, setOscPending] = useState(false);
  const [oscError, setOscError] = useState('');
  useEffect(() => {
    const syncQuery = () => setQuery(window.location.search);
    syncQuery();
    window.addEventListener('popstate', syncQuery);
    return () => window.removeEventListener('popstate', syncQuery);
  }, []);
  const config = liveInputConfig(import.meta.env.DEV ? import.meta.env : {});
  const assigned = {
    decks: query === null ? null : workspaceSource(query, 'decks', config.source),
    lighting: query === null ? null : workspaceSource(query, 'lighting', config.source)
  };
  const overview = useInputOverview('connections');
  const ape = overview?.apeConnect;
  const apeLink = overview?.apeLink;
  const names = [...new Set([...(Array.isArray(ape) ? ape : []), ...(apeLink ? [apeLink.name] : [])])];
  const link = overview?.inputs['prodj-link'];
  const osc = overview?.inputs['djay-osc'];
  const devices = link?.devices ?? [];
  const oscDecks = osc?.decks ?? [];
  const currentOscDecks = oscDecks.filter(deck => deck.current);
  function linkPacket(address?: string | null) {
    const packet = overview?.linkPackets?.find(item => item.address === address);
    return packet && { at: packet.receivedAt, direction: 'rx' as const, kind: packet.kind === 'Announce' ? 'Ankündigung' : packet.kind };
  }
  const oscSenders = overview?.oscSenders;
  const djaySenders = oscSenders?.devices.filter(device => device.djay) ?? [];
  const activeSender = djaySenders.find(device => device.address === oscSenders?.selected);
  const selectedDevice = new URLSearchParams(query ?? '').get('device');
  const deviceKey = (device: typeof devices[number]) => device.address ?? `player-${device.players[0]?.number}`;
  const chosenLink = linkChoice ?? (assigned.decks === 'replay' || assigned.lighting === 'replay' ? 'replay' : selectedDevice ?? '');
  const linkSource = chosenLink === 'replay' ? 'replay' : 'prodj-link';
  const activeDevice = activeLinkDevice(devices, chosenLink);
  const visibleDevices = activeDevice ? [activeDevice] : devices;

  function updateQuery(update: (params: URLSearchParams) => void) {
    const url = new URL(window.location.href);
    update(url.searchParams);
    if (url.href === window.location.href) return;
    window.history.pushState(null, '', url);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }

  function assign(view: SourceWorkspace, source: ViewSource, checked: boolean) {
    updateQuery(params => params.set(workspaceSourceParams[view], checked ? source : 'off'));
  }

  async function chooseLink(value: string) {
    if (request.current || pending || !value) return;
    reconnect.disarm();
    setError('');
    if (value === 'replay') {
      rememberLink(null);
      setLinkChoice(value);
      return;
    }
    const device = devices.find(item => item.address === value);
    if (!device) return;
    const controller = new AbortController();
    request.current = controller;
    setPending({ address: value, accepted: false });
    try {
      await selectConnection({ type: 'prodj-link', address: value }, controller.signal);
      if (controller.signal.aborted) return;
      setPending({ address: value, accepted: true });
      setLinkChoice(value);
      updateQuery(params => selectLinkParams(params, value));
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError((reason as Error).message);
      setPending(null);
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  // A 204 accepts the request. Only the live input confirms reception.
  const confirmed = pending?.accepted && devices.find(d => d.address === pending.address && d.players.some(p => p.current));
  useEffect(() => {
    if (!pending?.accepted) return;
    if (confirmed) {
      rememberLink(linkIdentity(confirmed));
      setPending(null);
      return;
    }
    const timeout = window.setTimeout(() => {
      setPending(null);
      setError('Keine aktuellen Deckdaten empfangen. Bitte erneut verbinden.');
    }, 15000);
    return () => window.clearTimeout(timeout);
  }, [pending, confirmed]);

  useEffect(() => {
    if (!link?.connected) {
      request.current?.abort();
      request.current = null;
      setPending(null);
      reconnect.take(undefined, '', null);
      return;
    }
    if (query === null || pending) return;
    if (link.receiving) setError('');
    const address = reconnect.take(link, chosenLink, savedLink());
    if (address) void chooseLink(address);
  }, [link, chosenLink, query, pending]);

  useEffect(() => () => request.current?.abort(), []);

  const selectableDevices = devices.filter(device => device.address);
  const manualLeader = overview?.leaderOverride ?? null;
  const oscSelection = manualLeader === null ? 'auto' : String(manualLeader);

  async function chooseOsc(value: string) {
    if (!value) return;
    setOscError('');
    setOscPending(true);
    try {
      if (value.startsWith('sender:')) await selectConnection({ type: 'djay-osc-sender', address: value.slice(7) });
      else await selectConnection({ type: 'djay-osc-leader', player: value === 'auto' ? null : Number(value) });
    } catch (reason) { setOscError((reason as Error).message); }
    finally { setOscPending(false); }
  }

  return <div class="connections-grid">
    <div class="connections-inputs">
      <section class="connections-card" aria-labelledby="connections-prodj">
        <h2 id="connections-prodj">Pro DJ Link</h2>
        <div class="connection-choice">
          <label for="connection-prodj">Gerät oder Demo</label>
          <CatalogSelect id="connection-prodj" disabled={connecting} value={pending?.address ?? (chosenLink === 'replay' ? 'replay' : activeDevice?.address ?? '')}
            onChange={event => void chooseLink(event.currentTarget.value)}>
            <option value="" disabled>{selectableDevices.length ? 'Gerät verbinden' : 'Keine Pro-DJ-Link-Geräte erkannt'}</option>
            {selectableDevices.map(device => <option key={deviceKey(device)} value={device.address!}>
              {device.name} · {device.address}
            </option>)}
            <optgroup label="Demo"><option value="replay">Replay</option></optgroup>
          </CatalogSelect>
          <WorkspaceAssignments source={linkSource} assigned={assigned} onChange={assign} disabled={connecting} />
        </div>
        {error && <p role="alert">{error}</p>}
        <p role="status">{connecting ? 'Verbindung wird hergestellt …' : !activeDevice && linkSource === 'prodj-link' && selectableDevices.length && !link?.receiving
          ? 'Gerät erkannt · bitte verbinden.'
          : receptionLabel(link, 'prodj-link')}</p>
        {visibleDevices.length > 0 && <ul>
          {visibleDevices.map(device => <li key={deviceKey(device)}>
            <strong>{device.name}</strong> · {device.address ?? 'IP-Adresse unbekannt'}
            {!activeDevice && linkSource === 'prodj-link' && device.address &&
              <button type="button" class="link-connect" disabled={connecting}
                aria-label={`${device.name} · ${device.address} verbinden`}
                onClick={() => void chooseLink(device.address!)}>Verbinden</button>}
            <PacketLine packet={linkPacket(device.address)} />
            <ul class="link-players" aria-label="Player und Mixer">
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
          <label for="connection-osc">OSC-Absender oder Führungsdeck</label>
          <CatalogSelect id="connection-osc" value={osc?.connected ? oscSelection : ''}
            disabled={!osc?.connected || oscPending} onChange={event => void chooseOsc(event.currentTarget.value)}>
            <option value="" disabled>{osc?.connected ? 'Verbindung auswählen' : 'Kein OSC-Empfänger verfügbar'}</option>
            {osc?.connected && <option value="auto">Automatische Taktwahl{activeSender ? ` · ${activeSender.address}` : ''}</option>}
            {djaySenders.map(sender => <option key={sender.address} value={`sender:${sender.address}`}>
              djay Pro · {sender.address}
            </option>)}
            {currentOscDecks.map(deck => <option key={deck.player} value={deck.player}>Deck {deck.player} als Führungsdeck</option>)}
            {manualLeader !== null && !currentOscDecks.some(deck => deck.player === manualLeader) &&
              <option value={manualLeader}>Deck {manualLeader} als Führungsdeck (offline)</option>}
          </CatalogSelect>
          <WorkspaceAssignments source="djay-osc" assigned={assigned} onChange={assign} disabled={!osc?.connected || oscPending} />
        </div>
        {oscError && <p role="alert">{oscError}</p>}
        <p role="status">{receptionLabel(osc, 'djay-osc')}</p>
        {oscSenders?.endpoints.length ? <p>Empfang · UDP {oscSenders.endpoints.join(' · ')}</p> : null}
        {oscSenders?.devices.length ? <ul aria-label="Erkannte OSC-Absender">
          {oscSenders.devices.map(device => <li key={device.address}>
            <strong>{device.address}</strong> · {device.djay ? 'djay Pro' : 'OSC'}
            {device.djay && device.address === oscSenders.selected && ' · ausgewählt'}
            <PacketLine packet={device.seenAt == null ? null : { at: device.seenAt, direction: 'rx', kind: 'OSC' }} />
          </li>)}
        </ul> : null}
        {oscDecks.length ? <ul>
          {oscDecks.map(deck => <li key={deck.player}>
            <strong>Deck {deck.player}</strong> · {deck.paused ? 'Pausiert' : deck.current ? 'Datenempfang aktiv' : 'Erkannt'}
            {deck.title && <span>{[deck.artist, deck.title].filter(Boolean).join(' · ')}</span>}
          </li>)}
        </ul> : oscSenders?.devices.length ? <p>Keine OSC-Decks erkannt.</p> : null}
      </section>
    </div>
    <ArtNetOverview overview={overview} />
    <div class="connections-inputs">
      <TwinklyOverview overview={overview} />
      <section class="connections-card" aria-labelledby="connections-ape">
        <h2 id="connections-ape">Ape Labs CONNECT</h2>
        <p>Bluetooth Low Energy · Mac</p>
        <a class="ape-link" href={`/apelights/${query ?? ''}`}>Ape Lights öffnen</a>
        <p role="status">{names.length ? 'Mit dem Mac verbunden'
          : !ape || ape === 'unavailable' ? 'Verbindungsstatus nicht verfügbar'
          : ape === 'off' ? 'Bluetooth am Mac ausgeschaltet' : 'Keine Bluetooth-Verbindung'}</p>
        {names.length ? <ul>{names.map(name => <li key={name}>
          <strong>{name}</strong>
          <PacketLine packet={apeLink?.name === name ? apeLink.packet : null} />
        </li>)}</ul> : Array.isArray(ape) && <p>Im DMX-Modus kann Bluetooth deaktiviert sein.</p>}
      </section>
    </div>
  </div>;
}

function WorkspaceAssignments({ source, assigned, onChange, disabled }: {
  source: ViewSource; assigned: Record<SourceWorkspace, ViewSource | null>; disabled: boolean;
  onChange: (view: SourceWorkspace, source: ViewSource, checked: boolean) => void;
}) {
  return <fieldset class="connection-checks">
    <legend class="sr-only">{sourceNames[source]} zuweisen</legend>
    {(['decks', 'lighting'] as const).map(view => {
      const checked = assigned[view] === source;
      return <label class="connection-check" key={view}>
        <input type="checkbox" checked={checked} disabled={disabled && !checked}
          onChange={event => onChange(view, source, event.currentTarget.checked)} />
        {view === 'decks' ? 'Decks' : 'Lighting'}
      </label>;
    })}
  </fieldset>;
}
