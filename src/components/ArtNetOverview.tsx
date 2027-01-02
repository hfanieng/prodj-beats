import { useEffect, useState } from 'preact/hooks';
import { PacketLine } from './PacketLine';
import { latestOutputPacket, type InputOverview } from '../application/input-status';
import { artNetTargets } from '../domain/art-net-discovery';
import { sourceNames } from '../domain/live-input';
import { selectConnection } from './useInputOverview';
import CatalogSelect from './CatalogSelect';
import { readLightingOutput } from '../infrastructure/lighting-status-source';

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
  if (overview.output !== 'sending') return senderState[overview.output];
  if (!overview.target.recent) return 'Keine aktuellen DMX-Frames';
  return overview.target.transport === 'usb' ? 'USB-Versand aktiv' : senderState.sending;
}

const artNetKey = (target: { address: string; universe: number }) => `${target.address}/${target.universe}`;

export function ArtNetFooterStatus({ overview }: { overview: InputOverview | null }) {
  const target = overview?.target;
  return <p class="workspace-footer-status" role="status">
    <span>{target?.transport === 'usb' ? 'RB-DMX1 · USB' : 'Art-Net'}</span>
    <strong class={overview?.output === 'sending' && target?.recent ? 'signal-live' : undefined}>{senderLabel(overview)}</strong>
    {target?.address && <span title={target.device}>{target.address} · Universum {target.universe}</span>}
    {target?.secondaryTarget && <span title={target.secondaryTarget.device}>
      {target.secondaryTarget.address} · Universum {target.secondaryTarget.universe}
    </span>}
    {overview?.control.mode === 'manual' && <span>Manuell</span>}
    {overview?.control.blackout && <span>Blackout aktiv</span>}
  </p>;
}

export default function ArtNetOverview({ overview }: { overview: InputOverview | null }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [unreachable, setUnreachable] = useState(false);
  const [targetChoice, setTargetChoice] = useState<string | null>(null);
  const [secondaryChoice, setSecondaryChoice] = useState<string | null>(null);
  const [monitoring, setMonitoring] = useState('protokol');
  const usb = overview?.rbDmx1;
  const scan = overview?.discovery;
  const target = overview?.target;
  const nodes = scan?.state === 'complete' ? scan.nodes : [];
  const configured = overview?.configuredArtNetTarget;
  const saved = overview?.savedArtNetTargets;
  const targets = artNetTargets(nodes, configured, saved);
  const showUsbTarget = overview?.usbAuthorizationAvailable || target?.transport === 'usb';
  const active = overview?.output === 'disabled' ? '' : target?.transport === 'usb' ? 'rb-dmx1'
    : target?.address ? `${target.address}/${target.universe}` : '';
  const defaultTarget = saved?.[0] ?? configured;
  const defaultChoice = defaultTarget ? artNetKey(defaultTarget) : '';
  const choice = targetChoice ?? (active || defaultChoice);
  const selected = targets.find(item => item.key === choice);
  const wantsUsb = choice === 'rb-dmx1';
  const activeSecondary = target?.secondaryTarget ? artNetKey(target.secondaryTarget) : '';
  const savedSecondary = saved?.[1];
  const nextSecondary = secondaryChoice ?? (activeSecondary || (choice === defaultChoice && savedSecondary ? artNetKey(savedSecondary) : ''));
  const secondaryTargets = targets.filter(item => item.universe !== selected?.universe);
  const secondary = secondaryTargets.find(item => item.key === nextSecondary);
  const canEnable = wantsUsb ? usb === 1 && overview?.usbAuthorizationAvailable : !!selected && (!nextSecondary || !!secondary);
  const hasTargets = targets.length > 0 || showUsbTarget || !!active;
  const outputFailed = overview?.output === 'error';
  useEffect(() => {
    setUnreachable(false);
    if (!outputFailed || target?.transport !== 'art-net') return;
    const request = new AbortController();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(3000)]);
    void readLightingOutput(signal).then(status => {
      if (!request.signal.aborted && status.state === 'error') {
        setUnreachable(/\b(?:EHOSTUNREACH|ENETUNREACH)\b/.test(status.error ?? ''));
      }
    }).catch(() => { /* Keep the sender failure visible if details are unavailable. */ });
    return () => request.abort();
  }, [outputFailed, target?.transport, target?.address, target?.universe]);

  async function setOutput(enabled: boolean) {
    if (enabled && !canEnable) return;
    setPending(true);
    setError('');
    try {
      if (!enabled) {
        await selectConnection({ type: 'dmx-off' });
        setTargetChoice(choice);
        setSecondaryChoice(wantsUsb ? '' : nextSecondary);
      } else {
        if (wantsUsb) await selectConnection({ type: 'rb-dmx1' });
        else if (selected && secondary) await selectConnection({ type: 'art-net-pair', address: selected.address, universe: selected.universe,
          secondary: { address: secondary.address, universe: secondary.universe } });
        else if (selected) await selectConnection({ type: 'art-net', address: selected.address, universe: selected.universe });
        setTargetChoice(null);
        setSecondaryChoice(null);
      }
    } catch (reason) { setError((reason as Error).message); }
    finally { setPending(false); }
  }

  const inventory = nodes.length ? <ul class="artnet-nodes" aria-label="Erkannte Art-Net-Geräte">{nodes.map(node =>
    <li key={node.address}>
      <strong>{node.name || 'Unbenanntes Gerät'}</strong>
      <span>{node.address}</span>
      <PacketLine packet={latestOutputPacket(node.receivedAt, 'ArtPollReply',
        target?.transport === 'art-net' && (target.address === node.address || target.secondaryTarget?.address === node.address)
          ? target.lastSentMs : null)} />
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
      <h2 id="artnet-heading">DMX-Ausgabe</h2>
    </header>
    <div class="connection-choice">
      <label for="connection-artnet">Erstes Zielgerät</label>
      <CatalogSelect id="connection-artnet" value={choice} disabled={pending || !hasTargets}
        onChange={event => {
          const value = event.currentTarget.value;
          const next = targets.find(item => item.key === value);
          const second = targets.find(item => item.key === nextSecondary);
          if (next && second?.universe === next.universe) setSecondaryChoice('');
          setTargetChoice(value);
          setError('');
        }}>
        <option value="">{active ? 'Aktuelles Ziel' : hasTargets ? 'Ziel auswählen' : 'Kein Ziel verfügbar'}</option>
        {choice && !wantsUsb && !selected && <option value={choice} disabled>{choice} · nicht erkannt</option>}
        {targets.map(item => <option key={item.key} value={item.key}>
          {item.configured ? 'Konfiguriert' : 'Art-Net'} · {item.name} · {item.address} · Universum {item.universe}
        </option>)}
        {showUsbTarget && <option value="rb-dmx1">USB · Pioneer DJ RB-DMX1</option>}
      </CatalogSelect>
      {selected?.configured && <p>Für dieses konfigurierte Ziel wurde kein Ausgang per ArtPoll gemeldet.</p>}
      {!wantsUsb && selected && <>
        <label for="connection-artnet-secondary">Zweites Zielgerät</label>
        <CatalogSelect id="connection-artnet-secondary" value={nextSecondary} disabled={pending}
          onChange={event => { setSecondaryChoice(event.currentTarget.value); setError(''); }}>
          <option value="">–</option>
          {nextSecondary && !secondary && <option value={nextSecondary} disabled>{nextSecondary} · nicht erkannt</option>}
          {secondaryTargets.map(item => <option key={item.key} value={item.key}>
            {item.configured ? 'Konfiguriert' : 'Art-Net'} · {item.name} · {item.address} · Universum {item.universe}
          </option>)}
        </CatalogSelect>
        {!secondaryTargets.length && <p>Kein weiterer Art-Net-Ausgang mit einem anderen Universum verfügbar.</p>}
      </>}
      {scan?.state === 'complete' && !hasTargets &&
        <p>Kein Art-Net-Ausgang gemeldet. Ausgangsmodus und Universum am Gerät prüfen.</p>}
      {wantsUsb && !canEnable && <p>{usb !== 1 ? 'Genau einen RB-DMX1 anschließen.'
        : 'USB-Ausgabe erfordert eine autorisierte Geräteanmeldung.'}</p>}
      {active && (choice !== active || (!wantsUsb && nextSecondary !== activeSecondary)) &&
        <button type="button" disabled={pending || !canEnable} onClick={() => void setOutput(true)}>Ausgänge übernehmen</button>}
      <label class="connection-check">
        <input type="checkbox" checked={!!active} disabled={pending || (!active && !canEnable)}
          onChange={event => void setOutput(event.currentTarget.checked)} />
        DMX Control{active ? active === 'rb-dmx1' ? ' · USB' : ' · Art-Net' : ''}
      </label>
      {error && <p role="alert">{error}</p>}
    </div>
    <p role="status">{senderLabel(overview)}</p>
    {outputFailed && <p role="alert">{unreachable
      ? 'Art-Net-Ziel im lokalen Netzwerk nicht erreichbar. Die Hardwareausgabe ist gestoppt. Prüfe Gerät und Ethernet-Verbindung.'
      : 'Die Hardwareausgabe ist gestoppt. Prüfe das Serverprotokoll.'}</p>}
    <p>{target?.transport === 'usb' ? 'Pioneer DJ RB-DMX1 · USB' : target?.address ? `${target.address} · Universum ${target.universe}` : target ? 'Keine Zieladresse' : 'Ziel unbekannt'}</p>
    {target?.secondaryTarget && <p>{target.secondaryTarget.address} · Universum {target.secondaryTarget.universe}</p>}
    {target?.transport === 'art-net' && target.address && !nodes.some(node => node.address === target.address) &&
      <PacketLine packet={latestOutputPacket(null, '', target.lastSentMs)} />}
    <p>Automatikquelle · {overview ? sourceNames[overview.sender] : 'unbekannt'}</p>
    <div class="connection-choice artnet-monitoring">
      <label for="dmx-monitoring">Monitoring</label>
      <CatalogSelect id="dmx-monitoring" value={monitoring} aria-describedby="dmx-monitoring-setup"
        onChange={event => setMonitoring(event.currentTarget.value)}>
        <option value="protokol">Protokol</option>
        <option value="other">Andere App</option>
      </CatalogSelect>
      <p id="dmx-monitoring-setup">
        {monitoring === 'protokol' ? 'ARTNET in Protokol aktivieren.' : 'Art-Net-Eingang in der App öffnen.'}
        {' '}127.0.0.1:6454 · Universum 0
      </p>
    </div>
    <p role="status">{!scan ? 'Gerätesuche nicht verfügbar' : scan.state === 'complete'
        ? `${nodes.length ? nodes.length + (nodes.length === 1 ? ' Gerät' : ' Geräte') : 'Keine Antwort'} · ArtPoll ${new Date(scan.checkedAt).toLocaleTimeString('de-DE')}`
        : discoveryState[scan.state]}</p>
    {inventory}
    <section class="usb-output" aria-labelledby="usb-heading">
      <h3 id="usb-heading">Pioneer DJ RB-DMX1 · USB</h3>
      <p role="status">{usb == null ? 'USB-Status ausstehend' : usb === 'unavailable' ? 'USB-Status nicht verfügbar'
        : usb === 0 ? 'Kein RB-DMX1 erkannt' : usb === 1 ? 'Am Mac erkannt' : `${usb} Geräte am Mac erkannt`}
        {usb === 1 && !showUsbTarget && ' · USB-Ausgabe gesperrt'}</p>
      {usb === 1 && <>
        {overview?.usbPacketAt != null
          ? <PacketLine packet={{ at: overview.usbPacketAt, direction: 'rx', kind: 'HID-Anfrage · 64 Byte' }} />
          : <small class="packet-line">Empfangen · keine HID-Anfrage beobachtet</small>}
        {target?.transport === 'usb' && target.lastSentMs != null
          ? <PacketLine packet={{ at: target.lastSentMs, direction: 'tx', kind: 'DMX · 512 Kanäle' }} />
          : <small class="packet-line">Gesendet · keine USB-DMX-Frames</small>}
      </>}
    </section>
  </section>;
}
