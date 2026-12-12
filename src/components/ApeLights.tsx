import { useEffect, useState } from 'preact/hooks';
import { apeFixtureName, apeHex, encodeApeFrame, type ApeAction, type ApeFrame, type ApeStatus } from '../domain/ape-lights';

const channels = ['Rot', 'Grün', 'Blau', 'Warmweiß'];

export default function ApeLights() {
  const [status, setStatus] = useState<ApeStatus | null>(null);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [choice, setChoice] = useState('');
  const [group, setGroup] = useState(1);
  const [rgbw, setRgbw] = useState<[number, number, number, number]>([64, 0, 0, 0]);
  const [percent, setPercent] = useState(10);
  useEffect(() => {
    const stream = new EventSource('/api/apelights/events');
    stream.onmessage = event => setStatus(JSON.parse(event.data));
    stream.onerror = () => setStatus(null);
    return () => stream.close();
  }, []);

  async function run(action: ApeAction) {
    if (!status || pending) return;
    setPending(action.type);
    setError('');
    try {
      const result = await fetch('/api/apelights', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: status.session, action }), signal: AbortSignal.timeout(35000)
      });
      if (result.status === 409) setError('Aktion nicht verfügbar. Verbindung und Freigabe prüfen.');
      else if (result.status === 400 && (action.type === 'static' || action.type === 'identify'))
        setError('Befehl abgelehnt. Dev-Server für die neuen Lichtbefehle neu starten.');
      else if (!result.ok && result.status !== 503) setError('Aktion fehlgeschlagen.');
    } catch { setError('Keine Rückmeldung vom Server. Verbindungsstatus prüfen.'); }
    finally { setPending(''); }
  }

  const fixtures = status?.fixtures ?? [];
  const count = fixtures.filter(light => light.group === group).length;
  const selected = status?.devices.includes(choice) ? choice : status?.devices[0] ?? '';
  const locked = !status?.enabled || !!pending;
  const color: ApeFrame = { type: 'rgbw', group, values: rgbw };
  const dimmer: ApeFrame = { type: 'dimmer', group, percent };
  const send = (frame: ApeFrame) => run({ type: 'send', frame });
  const [r, g, b, w] = rgbw;
  const preview = `rgb(${r + w} ${g + w * 0.8} ${b + w * 0.55})`;

  return <div class="ape">
    <h1 class="sr-only">Ape Lights</h1>
    <div class="ape-grid">
      <section>
        <h2>Ape Labs CONNECT</h2>
        <div class="ape-row">
          <button disabled={!status || !!pending || !!status.connected} onClick={() => run({ type: 'scan' })}>
            {pending === 'scan' ? 'Suche läuft …' : 'Geräte suchen'}
          </button>
          <select aria-label="CONNECT auswählen" disabled={!selected || !!status?.connected || !!pending}
            value={selected} onChange={event => setChoice(event.currentTarget.value)}>
            {!selected && <option value="">Kein Gerät ausgewählt</option>}
            {status?.devices.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
          {status?.connected
            ? <button disabled={!!pending} onClick={() => run({ type: 'disconnect' })}>Trennen</button>
            : <button disabled={!selected || !!pending} onClick={() => run({ type: 'connect', name: selected })}>Verbinden</button>}
        </div>
        <p role="status">{!status ? 'Bluetooth-Dienst nicht erreichbar. Dev-Server prüfen.'
          : status.message || 'CONNECT im App-Modus starten und die Ape Labs App schließen.'}</p>
        <dl>
          <dt>Bluetooth LE</dt><dd>{status?.connected ?? 'Getrennt'}</dd>
          <dt>Empfangen</dt><dd>{status?.received ?? 0} Byte</dd>
          <dt>Letzter Schreibvorgang</dt><dd><code>{status?.lastWrite ?? '–'}</code></dd>
        </dl>
        <label class="ape-row"><input type="checkbox" checked={!!status?.enabled}
          disabled={!status?.connected || !!pending} onChange={event => run({ type: 'enable', enabled: event.currentTarget.checked })}/>
          Lichtausgabe freigeben</label>
        {error && <p role="alert">{error}</p>}
      </section>
      <section>
        <h2>Gruppensteuerung</h2>
        <div class="ape-row" role="group" aria-label="Funkgruppe">
          {[1, 2, 3, 4].map(number => <button key={number} disabled={!!pending} aria-pressed={group === number}
            onClick={() => setGroup(number)}>Gruppe {number}</button>)}
        </div>
        <p>Ziel für den nächsten Befehl · Gruppe {group} ({count} gemeldet). Die Auswahl ändert keine Geräteeinstellungen.</p>
        <div class="ape-color">
          <div>{channels.map((name, i) => <label key={name}>{name}
            <input type="range" min="0" max="255" value={rgbw[i]} onInput={event => {
              const next: typeof rgbw = [...rgbw];
              next[i] = event.currentTarget.valueAsNumber;
              setRgbw(next);
            }}/><output>{rgbw[i]}</output>
          </label>)}</div>
          <div aria-label="Farbvorschau ohne Dimmer" role="img" style={{ background: preview }} />
        </div>
        <div class="ape-row">
          <button disabled={locked} onClick={() => send(color)}>Farbe senden</button>
          <code>{apeHex(encodeApeFrame(color))}</code>
        </div>
        <label>Dimmer<input type="range" min="0" max="100" value={percent}
          onInput={event => setPercent(event.currentTarget.valueAsNumber)} /><output>{percent} %</output></label>
        <div class="ape-row">
          <button disabled={locked} onClick={() => send(dimmer)}>Dimmer senden</button>
          <code>{apeHex(encodeApeFrame(dimmer))}</code>
        </div>
        <button disabled={locked} onClick={() => run({ type: 'static', group, values: rgbw, percent })}>
          {pending === 'static' ? 'Sende …' : `Standlicht an Gruppe ${group} senden`}
        </button>
        <p>Standlicht setzt Strobo, Musikmodus und Geschwindigkeit auf null und sendet Dimmer und Farbe.</p>
        <button disabled={locked} onClick={() => send({ ...dimmer, percent: 0 })}>Gruppe {group} abdunkeln</button>
        <p>Trennen sendet keinen Blackout.</p>
      </section>
      <section>
        <h2>Geräte am CONNECT{fixtures.length > 0 && ` (${fixtures.length})`}</h2>
        {!status?.connected ? <p>CONNECT verbinden, um die Geräte anzuzeigen.</p>
          : !status.fixtures ? <p>Für die Geräteanzeige den Dev-Server neu starten.</p>
          : !fixtures.length ? <p>Noch keine Gerätemeldungen in den letzten 35 Sekunden.</p>
          : <table>
            <thead><tr><th>Gerät</th><th>ID</th><th>Gruppe</th><th>Akku</th><th>Test</th></tr></thead>
            <tbody>{fixtures.map(light => <tr key={light.id}>
              <th scope="row">{apeFixtureName(light.type)}</th>
              <td>{light.id}</td>
              <td>{light.group ?? '–'}</td>
              <td>{light.battery === null ? '–' : `${light.battery} %`}</td>
              <td><button disabled={locked} aria-label={`Gerät ${light.id} einmal aufblinken lassen`}
                onClick={() => run({ type: 'identify', id: light.id })}>Blinken</button></td>
            </tr>)}</tbody>
          </table>}
      </section>
    </div>
  </div>;
}
