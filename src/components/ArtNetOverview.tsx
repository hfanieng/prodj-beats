import type { InputOverview } from '../application/input-status';
import { sourceNames, viewUrl } from '../domain/live-input';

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

export default function ArtNetOverview({ overview }: { overview: InputOverview | null }) {
  const scan = overview?.discovery;
  const target = overview?.target;
  const nodes = scan?.state === 'complete' ? scan.nodes : [];
  return <section class="source-card source-artnet" aria-labelledby="artnet-heading">
    <header class="source-heading">
      <h2 id="artnet-heading">Art-Net</h2>
      <p class="source-detail" role="status">{!scan ? 'Gerätesuche nicht verfügbar' : scan.state === 'complete'
        ? `${nodes.length ? nodes.length + (nodes.length === 1 ? ' Gerät' : ' Geräte') : 'Keine Antwort'} · ArtPoll ${new Date(scan.checkedAt).toLocaleTimeString('de-DE')}`
        : discoveryState[scan.state]}</p>
      <a class="source-dmx-link" href="/dmx/">DMX Control</a>
    </header>
    {overview && <div class="source-output">
      <a href={viewUrl('lighting', overview.sender)}>Automatikquelle · {sourceNames[overview.sender]} →</a>
      {overview.control && <span>{overview.control.mode === 'manual' ? 'Manuell' : 'Automatik'}
        {overview.control.blackout ? ' · Blackout aktiv' : ''}</span>}
      <span>Ziel · {target?.address ? `${target.device} · ${target.address} · Universum ${target.universe}` : 'Keine Zieladresse'}</span>
      <strong class={overview.output === 'error' ? 'signal-offline' : target?.recent && overview.output === 'sending' ? 'signal-live' : ''}>
        {overview.output === 'sending' && !target?.recent ? 'Keine aktuellen UDP-Frames' : senderState[overview.output]}
      </strong>
    </div>}
    {nodes.length > 0 && <ul class="artnet-nodes" aria-label="Im Netzwerk erkannte Geräte">{nodes.map(node =>
      <li key={node.address}>
        <strong>{node.name || 'Unbenanntes Gerät'}</strong>
        <span>{node.address}</span>
        <ul aria-label={`Ports · ${node.address}`}>
          {!node.ports.length && <li>Keine Art-Net-Ports gemeldet</li>}
          {node.ports.map(port => <li>
            {port.name !== node.name && <span>{port.name} · </span>}
            {port.direction === 'output' ? 'Ausgang' : 'Eingang'} · Universum {port.universe}
            <span class={port.active ? 'signal-live' : 'source-detail'}> · {port.active ? 'Aktiv' : 'Keine Aktivität gemeldet'}</span>
          </li>)}
        </ul>
      </li>)}</ul>}
  </section>;
}
