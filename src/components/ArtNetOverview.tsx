import { useState } from 'preact/hooks';
import type { InputOverview } from '../application/input-status';
import { sourceNames } from '../domain/live-input';
import { selectConnection } from './useInputOverview';

const senderState = {
  disabled: 'Hardware deaktiviert', ready: 'Sender bereit', sending: 'UDP-Versand aktiv',
  error: 'Senderfehler', closed: 'Sender beendet'
};
const discoveryState = {
  unconfigured: 'Für die Gerätesuche ist kein IPv4-Netzwerk verfügbar.',
  searching: 'Suche nach Art-Net-Geräten …',
  busy: 'Gerätesuche nicht verfügbar. UDP-Port 6454 ist belegt.',
  unavailable: 'Gerätesuche fehlgeschlagen. Lokale Art-Net-Verbindung prüfen.'
};

function senderLabel(overview: InputOverview | null) {
  if (!overview) return 'Senderstatus unbekannt';
  return overview.output === 'sending' && !overview.target.recent
    ? 'Keine aktuellen UDP-Frames' : senderState[overview.output];
}

export function ArtNetFooterStatus({ overview }: { overview: InputOverview | null }) {
  const target = overview?.target;
  return <p class="workspace-footer-status" role="status">
    <span>Art-Net</span>
    <strong class={overview?.output === 'sending' && target?.recent ? 'signal-live' : undefined}>{senderLabel(overview)}</strong>
    {target?.address && <span title={target.device}>{target.address} · Universum {target.universe}</span>}
    {overview?.control.mode === 'manual' && <span>Manuell</span>}
    {overview?.control.blackout && <span>Blackout aktiv</span>}
  </p>;
}

export default function ArtNetOverview({ overview }: { overview: InputOverview | null }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [targetChoice, setTargetChoice] = useState('');
  const [monitoring, setMonitoring] = useState('protokol');
  const scan = overview?.discovery;
  const target = overview?.target;
  const nodes = scan?.state === 'complete' ? scan.nodes : [];
  const targets = nodes.flatMap(node => [...new Set(node.ports.filter(port => port.direction === 'output')
    .map(port => port.universe))].map(universe => ({ address: node.address, universe,
      key: `${node.address}/${universe}`, name: node.name || node.address })));
  const active = overview?.output !== 'disabled' && target?.address ? `${target.address}/${target.universe}` : '';
  const selected = targets.find(item => item.key === targetChoice);
  async function setOutput(enabled: boolean) {
    if (enabled && !selected) return;
    setPending(true);
    setError('');
    try {
      await selectConnection(enabled && selected
        ? { type: 'art-net', address: selected.address, universe: selected.universe }
        : { type: 'art-net-off' });
    } catch (reason) { setError((reason as Error).message); }
    finally { setPending(false); }
  }

  const inventory = nodes.length ? <ul class="artnet-nodes" aria-label="Erkannte Art-Net-Geräte">{nodes.map(node =>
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
    <div class="connection-choice">
      <label for="connection-artnet">Zielgerät</label>
      <select id="connection-artnet" value={active || selected?.key || ''} disabled={pending || !!active || !targets.length}
        onChange={event => { setTargetChoice(event.currentTarget.value); setError(''); }}>
        <option value="">Ziel auswählen</option>
        {active && !targets.some(item => item.key === active) && <option value={active} disabled>{active} · nicht erkannt</option>}
        {targets.map(item => <option key={item.key} value={item.key}>
          {item.name} · {item.address} · Universum {item.universe}
        </option>)}
      </select>
      <label class="connection-check">
        <input type="checkbox" checked={!!active} disabled={pending || (!active && !selected)}
          onChange={event => void setOutput(event.currentTarget.checked)} />
        DMX Control
      </label>
      {error && <p role="alert">{error}</p>}
    </div>
    <p role="status">{senderLabel(overview)}</p>
    <p>{target?.address ? `${target.address} · Universum ${target.universe}` : target ? 'Keine Zieladresse' : 'Ziel unbekannt'}</p>
    <p>Automatikquelle · {overview ? sourceNames[overview.sender] : 'unbekannt'}</p>
    <div class="connection-choice artnet-monitoring">
      <label for="dmx-monitoring">Monitoring</label>
      <select id="dmx-monitoring" value={monitoring} aria-describedby="dmx-monitoring-setup"
        onChange={event => setMonitoring(event.currentTarget.value)}>
        <option value="protokol">Protokol</option>
        <option value="other">Andere App</option>
      </select>
      <p id="dmx-monitoring-setup">
        {monitoring === 'protokol' ? 'ARTNET in Protokol aktivieren.' : 'Art-Net-Eingang in der App öffnen.'}
        {' '}127.0.0.1:6454 · Universum 0
      </p>
    </div>
    <p role="status">{!scan ? 'Gerätesuche nicht verfügbar' : scan.state === 'complete'
        ? `${nodes.length ? nodes.length + (nodes.length === 1 ? ' Gerät' : ' Geräte') : 'Keine Antwort'} · ArtPoll ${new Date(scan.checkedAt).toLocaleTimeString('de-DE')}`
        : discoveryState[scan.state]}</p>
    {inventory}
  </section>;
}
