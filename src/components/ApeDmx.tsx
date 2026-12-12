import { useEffect, useRef, useState } from 'preact/hooks';
import { darkRig, type ApeLevels } from '../domain/ape-ble-dmx';
import type { ApeAction, ApeStatus } from '../domain/ape-lights';
import { MONITOR_PATCH } from '../domain/lighting-patch';
import DmxSlider from './DmxSlider';

const sections = ['Fronttruss · Links', 'Fronttruss · Rechts', 'Backtruss · Mitte'];
const names = ['Rot', 'Grün', 'Blau', 'Warmweiß', 'Dimmer'];
const hz = (rate?: number | null) => rate == null ? '–' : rate.toFixed(1).replace('.', ',') + ' Hz';

export default function ApeDmx({ status, pending, run, post }: {
  status: ApeStatus | null; pending: string;
  run: (action: ApeAction) => Promise<void>; post: (action: ApeAction) => Promise<void>;
}) {
  const active = !!status?.dmxActive;
  const enabled = active && !!status?.enabled;
  const rate = status?.rate;
  const [levels, setLevels] = useState(darkRig);
  const [error, setError] = useState('');
  const queue = useRef<{ latest: ApeLevels; sending: boolean }>({ latest: levels, sending: false });

  useEffect(() => {
    const initial = darkRig();
    setLevels(initial);
    setError('');
    queue.current = { latest: initial, sending: false };
    return () => { queue.current = { latest: darkRig(), sending: false }; };
  }, [enabled, status?.session]);

  async function update(next: ApeLevels) {
    if (!enabled || pending) return;
    const state = queue.current;
    state.latest = next;
    setLevels(next);
    if (state.sending) return;
    state.sending = true;
    setError('');
    try {
      while (queue.current === state) {
        const snapshot = state.latest;
        await post({ type: 'dmxLevels', levels: snapshot });
        if (state.latest === snapshot) break;
      }
    } catch {
      if (queue.current === state) setError('Werte nicht übernommen. BLE-DMX stoppen und erneut starten.');
    } finally { state.sending = false; }
  }

  return <div class="ape-rig">
    <div class="ape-toolbar">
      <h2>Einzelsteuerung · Gruppe 1</h2>
      <button disabled={!status?.enabled || !!pending || status.dmxActive === undefined}
        onClick={() => run({ type: active ? 'dmxStop' : 'dmxStart' })}>
        {active ? 'BLE-DMX stoppen' : 'BLE-DMX starten'}
      </button>
      <button disabled={!enabled || !!pending} onClick={() => update(queue.current.latest.map(
        ([r, g, b, w]) => [r, g, b, w, 0]))}>Blackout</button>
      <div class="ape-rates">BLE · {hz(active ? rate?.current : null)} · Spitze {hz(rate?.peak)} · Ø 10 s {hz(rate?.sustained)}</div>
    </div>
    {status && status.dmxActive === undefined ? <p>Für BLE-DMX den Dev-Server neu starten.</p>
      : <p>{active ? 'Die Senderate zählt Frames nach Bestätigung des letzten Pakets. Stoppen beendet den Datenstrom.'
        : 'Ohne Pairing-Netz · Start setzt DMX 1–96 auf null und misst die Übertragungsrate.'}</p>}
    {error && <p role="alert">{error}</p>}
    {sections.map((section, row) => <div key={section}>
      <h3>{section}</h3>
      <div class="ape-spots">
        {MONITOR_PATCH.slice(row * 4, row * 4 + 4).map(({ id, startAddress }, column) => {
          const index = row * 4 + column;
          const matches = status?.fixtures?.filter(f => f.startAddress === startAddress) ?? [];
          return <fieldset key={id} disabled={!enabled || !!pending}>
            <legend class="sr-only">{section} · {id} · DMX {startAddress}</legend>
            <div class="ape-spot-title">
              <strong>{id}</strong> DMX {startAddress}–{startAddress + 7}
              <span>{matches.length === 1 ? `ID ${matches[0].id} · Gr. ${matches[0].group ?? '–'}` : matches.length ? 'Mehrfach belegt' : 'Keine Meldung'}</span>
            </div>
            <div class="ape-faders">
              {names.map((name, channel) => <DmxSlider key={name} id={`ape-${id}-${channel}`}
                label={name} shortLabel={channel === 4 ? name : name[0]} context={id}
                level={levels[index][channel]} disabled={!enabled || !!pending}
                change={value => {
                  const next = structuredClone(queue.current.latest);
                  next[index][channel] = value;
                  void update(next);
                }} />)}
            </div>
          </fieldset>;
        })}
      </div>
    </div>)}
  </div>;
}
