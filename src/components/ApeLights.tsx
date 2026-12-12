import ApeDmx from './ApeDmx';
import { useEffect, useRef, useState } from 'preact/hooks';
import { apeFixtureName, type ApeAction, type ApeStatus } from '../domain/ape-lights';
import { ApeFaders, standlight } from '../application/ape-faders';
import DmxSlider from './DmxSlider';

const channels = ['Rot', 'Grün', 'Blau', 'Warmweiß', 'Dimmer'];

export default function ApeLights() {
  const [status, setStatus] = useState<ApeStatus | null>(null);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [choice, setChoice] = useState('');
  const [group, setGroup] = useState(1);
  const faders = useRef(new ApeFaders());
  const levels = useRef(Array.from({ length: 4 }, () => [25, 0, 0, 0, 10]));
  const [current, setCurrent] = useState(levels.current[0]);
  useEffect(() => {
    const stream = new EventSource('/api/apelights/events');
    stream.onmessage = event => {
      const next: ApeStatus = JSON.parse(event.data);
      if (!next.enabled || next.dmxActive) faders.current.reset();
      setStatus(next);
    };
    stream.onerror = () => { faders.current.reset(); setStatus(null); };
    return () => { faders.current.reset(); stream.close(); };
  }, []);

  async function post(action: ApeAction) {
    if (!status) throw new Error('Verbindungsstatus prüfen.');
    const result = await fetch('/api/apelights', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: status.session, action }), signal: AbortSignal.timeout(35000)
    }).catch(() => { throw new Error('Keine Rückmeldung vom Server. Verbindungsstatus prüfen.'); });
    if (result.status === 409) throw new Error('Aktion nicht verfügbar. Verbindung und Freigabe prüfen.');
    if (!result.ok) throw new Error('Aktion fehlgeschlagen. Verbindung prüfen.');
  }

  async function run(action: ApeAction) {
    if (!status || pending) return;
    setPending(action.type);
    setError('');
    try {
      await post(action);
      if (action.type === 'send' && action.frame.type === 'dimmer') {
        faders.current.reset();
        const next = [...current];
        next[4] = action.frame.percent;
        levels.current[group - 1] = next;
        setCurrent(next);
      }
    } catch (reason) { setError((reason as Error).message); }
    finally { setPending(''); }
  }

  async function change(index: number, value: number) {
    if (!status?.enabled || status.dmxActive || (pending && pending !== 'faders')) return;
    const next = [...levels.current[group - 1]];
    next[index] = value;
    levels.current[group - 1] = next;
    setCurrent(next);
    const sending = faders.current.update(standlight(group, next), post);
    if (!sending) return;
    setPending('faders');
    setError('');
    try { await sending; }
    catch (reason) { setError((reason as Error).message); }
    finally { setPending(''); }
  }

  const fixtures = status?.fixtures ?? [];
  const count = fixtures.filter(light => light.group === group).length;
  const selected = status?.devices.includes(choice) ? choice : status?.devices[0] ?? '';
  const locked = !status?.enabled || status.dmxActive || !!pending;
  const [r, g, b, w] = standlight(group, current).values;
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
        <div class="ape-groups" role="group" aria-label="Funkgruppe">
          {[1, 2, 3, 4].map(number => <button key={number} disabled={!!pending || status?.dmxActive} aria-pressed={group === number}
            onClick={() => { setGroup(number); setCurrent(levels.current[number - 1]); }}>Gruppe {number}</button>)}
        </div>
        <p>{status?.dmxActive ? 'Einzelsteuerung aktiv. Für Gruppenbefehle BLE-DMX stoppen.'
          : `Gruppe ${group} · ${count} gemeldet · Regler senden direkt nach Freigabe.`}</p>
        <div class="ape-faders">
          {channels.map((name, i) => <DmxSlider key={name} id={`ape-fader-${i}`}
            label={name} shortLabel={i === 4 ? name : name[0]} context={`Gruppe ${group}`}
            level={current[i]} disabled={!status?.enabled || status.dmxActive || (!!pending && pending !== 'faders')}
            change={value => void change(i, value)} />)}
        </div>
        <div class="ape-preview" aria-label="Farbvorschau ohne Dimmer" role="img" style={{ background: preview }} />
        <button disabled={locked} aria-label={`Blackout für Gruppe ${group}`}
          onClick={() => run({ type: 'send', frame: { type: 'dimmer', group, percent: 0 } })}>
          Blackout
        </button>
      </section>
      <section>
        <h2>Geräte am CONNECT{fixtures.length > 0 && ` (${fixtures.length})`}</h2>
        {!status?.connected ? <p>CONNECT verbinden, um die Geräte anzuzeigen.</p>
          : !status.fixtures ? <p>Für die Geräteanzeige den Dev-Server neu starten.</p>
          : !fixtures.length ? <p>Noch keine Gerätemeldungen in den letzten 35 Sekunden.</p>
          : <table>
            <thead><tr><th>Gerät</th><th>ID</th><th>Gruppe</th><th scope="col" aria-sort="ascending">DMX</th><th>Test</th></tr></thead>
            <tbody>{fixtures.map(light => <tr key={light.id}>
              <th scope="row">{apeFixtureName(light.type)}</th>
              <td>{light.id}</td>
              <td>{light.group ?? '–'}</td>
              <td>{light.startAddress ?? '–'}</td>
              <td><button disabled={locked} aria-label={`Gerät ${light.id} einmal aufblinken lassen`}
                onClick={() => run({ type: 'identify', id: light.id })}>Blinken</button></td>
            </tr>)}</tbody>
          </table>}
      </section>
    </div>
    <ApeDmx status={status} pending={pending} run={run} post={post} />
  </div>;
}
