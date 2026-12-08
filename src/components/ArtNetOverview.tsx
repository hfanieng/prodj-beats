import { useState } from 'preact/hooks';
import type { InputOverview } from '../application/input-status';
import { sourceNames } from '../domain/live-input';

const senderState = {
  disabled: 'Hardware deaktiviert', ready: 'Sender bereit', sending: 'UDP-Versand aktiv',
  error: 'Senderfehler', closed: 'Sender beendet'
};
const discoveryState = {
  unconfigured: 'Für die Gerätesuche fehlt die lokale Art-Net-Adresse.',
  searching: 'Suche nach Art-Net-Geräten …',
  busy: 'Gerätesuche nicht verfügbar. UDP-Port 6454 ist belegt.',
  unavailable: 'Gerätesuche fehlgeschlagen. Lokale Art-Net-Verbindung prüfen.'
};

export default function ArtNetOverview({ overview, showDevices = false }: { overview: InputOverview | null; showDevices?: boolean }) {
  const [selectedAddress, setSelectedAddress] = useState('');
  const scan = overview?.discovery;
  const target = overview?.target;
  const nodes = scan?.state === 'complete' ? scan.nodes : [];
  const selectedNode = nodes.find(node => node.address === selectedAddress);
  const visibleNodes = selectedNode ? [selectedNode] : nodes;
  const inventory = visibleNodes.length ? <ul class="artnet-nodes" aria-label="Erkannte Art-Net-Geräte">{visibleNodes.map(node =>
    <li key={node.address}>
      <strong>{node.name || 'Unbenanntes Gerät'}</strong>
      <span>{node.address}</span>
      <ul aria-label={`Ports · ${node.address}`}>
        {!node.ports.length && <li>Keine Art-Net-Ports gemeldet</li>}
        {node.ports.map((port, index) => <li key={index}>
          {port.name !== node.name && <span>{port.name} · </span>}
          {port.direction === 'output' ? 'Ausgang' : 'Eingang'} · Universum {port.universe}
          <span class={port.active ? 'signal-live' : undefined}> · {port.active ? 'Aktiv' : 'Keine Aktivität gemeldet'}</span>
        </li>)}
      </ul>
    </li>)}</ul> : null;
  return <section class="artnet-overview" aria-labelledby="artnet-heading">
    <header>
      <h2 id="artnet-heading">Art-Net</h2>
    </header>
    {showDevices && <div class="connection-choice">
      <label for="connection-artnet">Gerät anzeigen</label>
      <select id="connection-artnet" value={selectedNode?.address ?? ''} disabled={!nodes.length}
        onChange={event => setSelectedAddress(event.currentTarget.value)}>
        <option value="">{nodes.length ? 'Alle erkannten Geräte' : 'Keine Art-Net-Geräte erkannt'}</option>
        {nodes.map(node => <option key={node.address} value={node.address}>
          {node.name ? `${node.name} · ${node.address}` : node.address}
        </option>)}
      </select>
    </div>}
    <p id="dmx-interface-status" role="status">
      {!overview ? 'Senderstatus unbekannt' : overview.output === 'sending' && !target?.recent
        ? 'Keine aktuellen UDP-Frames' : senderState[overview.output]}
    </p>
    <p>{target?.address ? `${target.address} · Universum ${target.universe}` : target ? 'Keine Zieladresse' : 'Ziel unbekannt'}</p>
    <p>Automatikquelle · {overview ? sourceNames[overview.sender] : 'unbekannt'}</p>
    <p role="status">{!scan ? 'Gerätesuche nicht verfügbar' : scan.state === 'complete'
        ? `${nodes.length ? nodes.length + (nodes.length === 1 ? ' Gerät' : ' Geräte') : 'Keine Antwort'} · ArtPoll ${new Date(scan.checkedAt).toLocaleTimeString('de-DE')}`
        : discoveryState[scan.state]}</p>
    {showDevices ? inventory : inventory && <details>
      <summary>Erkannte Geräte und Ports</summary>
      {inventory}
    </details>}
  </section>;
}
