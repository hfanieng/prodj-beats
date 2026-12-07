import { useEffect, useRef, useState } from 'preact/hooks';
import { DMX_GROUPS, DMX_PARAMETERS, dmxTargetIndices, type DmxCommand, type DmxControlState, type DmxParameter } from '../domain/dmx-control';
import { APE_LABS_RGBW_16, splitDmx16 } from '../domain/fixture-profile';
import type { LightingOutputStatus, SentFixture } from '../domain/lighting-output-status';
import { MONITOR_PATCH } from '../domain/lighting-patch';
import { observeLightingOutput, sendDmxCommand } from '../infrastructure/lighting-status-source';
import MonitorNav from './MonitorNav';

const hardwareStatus = {
  disabled: 'Deaktiviert', ready: 'Bereit', sending: 'UDP gesendet', error: 'Ausgabefehler', closed: 'Beendet'
};
const parameters = Object.keys(DMX_PARAMETERS) as DmxParameter[];

export default function DmxConsole() {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<LightingOutputStatus | null>();
  const [error, setError] = useState('');
  const [blackoutPending, setBlackoutPending] = useState(false);
  const [destination, setDestination] = useState('loopback');
  const pending = useRef<DmxCommand[]>([]);
  const sending = useRef(false);

  useEffect(() => {
    setQuery(window.location.search);
    if (import.meta.env.DEV) return observeLightingOutput(setStatus);
    setStatus(null);
  }, []);

  const control = status?.dmx?.control;
  const manual = control?.mode === 'manual';
  const loopback = status?.dmx?.loopback;
  const showHardware = destination === 'hardware';

  async function send(command: DmxCommand) {
    // Keep group and spot edits in order. Blackout can take effect without waiting for edits.
    if (command.type === 'blackout') {
      setBlackoutPending(true);
      try { await sendDmxCommand(command); setError(''); }
      catch (reason) { setError((reason as Error).message); }
      finally { setBlackoutPending(false); }
      return;
    }

    // Consecutive movements of one slider only need the latest unsent value.
    const queue = pending.current;
    const last = queue.at(-1);
    if ((last?.type === 'master' && command.type === 'master') ||
      (last?.type === 'level' && command.type === 'level' && last.target === command.target && last.parameter === command.parameter)) {
      queue[queue.length - 1] = command;
    } else {
      queue.push(command);
    }
    if (sending.current) return;
    sending.current = true;
    try {
      while (queue.length) await sendDmxCommand(queue.shift()!);
      setError('');
    } catch (reason) {
      queue.length = 0;
      setError((reason as Error).message);
    } finally {
      sending.current = false;
    }
  }

  return (
    <>
      <MonitorNav view="dmx" query={query} />
      <div class="dmx-console">
        <header class="dmx-header">
          <div>
            <h1>DMX Control</h1>
            <p role="status">{control ? `Art-Net · ${manual ? 'Handbetrieb' : 'Automatik'}${control.blackout ? ' · Blackout aktiv' : ''}`
              : status === undefined ? 'Verbinde mit dem Art-Net-Sender …'
                : 'DMX-Steuerung nicht verfügbar. Prüfe den lokalen Dev-Server.'}</p>
            {error && <p class="dmx-error" role="alert">{error}</p>}
          </div>
          <div class="dmx-actions">
            <div class="dmx-modes" role="group" aria-label="Ausgabemodus">
              <button type="button" disabled={!control} aria-pressed={control?.mode === 'automatic'}
                onClick={() => send({ type: 'mode', value: 'automatic' })}>Automatik</button>
              <button type="button" disabled={!control} aria-pressed={manual}
                onClick={() => send({ type: 'mode', value: 'manual' })}>Handbetrieb</button>
            </div>
            <button type="button" class="dmx-blackout" disabled={!control} aria-disabled={blackoutPending} aria-pressed={control?.blackout ?? false}
              onClick={() => { if (control && !blackoutPending) void send({ type: 'blackout', value: !control.blackout }); }}>Blackout</button>
          </div>
        </header>

        <section class="dmx-master" aria-label="Gesamthelligkeit">
          <DmxSlider id="dmx-master" label="Master-Dimmer" level={control?.master} disabled={!control}
            change={value => send({ type: 'master', value })} />
        </section>

        <section aria-labelledby="dmx-groups">
          <h2 id="dmx-groups">Gruppen</h2>
          <div class="dmx-group-grid">
            {Object.entries(DMX_GROUPS).map(([group, label]) => (
              <FixtureControls key={group} target={group} title={label} control={control} disabled={!manual} send={send} />
            ))}
          </div>
        </section>

        <section aria-labelledby="dmx-spots">
          <h2 id="dmx-spots">Spots</h2>
          <div class="dmx-spot-grid">
            {MONITOR_PATCH.map(({ id, startAddress }) => (
              <FixtureControls key={id} target={id} title={id} address={startAddress} control={control} disabled={!manual} send={send} />
            ))}
          </div>
        </section>

        <section class="dmx-output" aria-labelledby="dmx-output">
          <div class="dmx-output-header">
            <div>
              <h2 id="dmx-output">Gesendete DMX-Werte</h2>
              <p>{loopback?.failed ? 'Protokol: Ausgabefehler' : 'Protokol: Universe 0'} · Showtec NET-2: {status ? hardwareStatus[status.state] : 'Status unbekannt'}</p>
            </div>
            <label for="dmx-universe">Ausgang</label>
            <select id="dmx-universe" value={destination} onChange={event => setDestination(event.currentTarget.value)}>
              <option value="loopback">Protokol · Universe 0</option>
              <option value="hardware">Showtec NET-2 · Universe 1</option>
            </select>
          </div>
          <SentValues frame={showHardware ? status?.lastFrame : loopback?.lastFrame} />
        </section>
      </div>
    </>
  );
}

function FixtureControls({ target, title, address, control, disabled, send }: {
  target: string; title: string; address?: number; control?: DmxControlState;
  disabled: boolean; send: (command: DmxCommand) => void;
}) {
  const spots = dmxTargetIndices(target);
  return (
    <fieldset class="dmx-fixture" disabled={disabled}>
      <legend>{title}{address !== undefined && <span>DMX {address}–{address + APE_LABS_RGBW_16.channelCount - 1}</span>}</legend>
      {parameters.map(parameter => {
        const level = control?.spots[spots[0]!]![parameter];
        const mixed = spots.some(index => control?.spots[index]![parameter] !== level);
        return <DmxSlider key={parameter} id={`dmx-${target}-${parameter}`} label={DMX_PARAMETERS[parameter]}
          context={title} level={level} mixed={mixed} disabled={disabled}
          change={value => send({ type: 'level', target, parameter, value })} />;
      })}
    </fieldset>
  );
}

function DmxSlider({ id, label, context, level, mixed, disabled, change }: {
  id: string; label: string; context?: string; level?: number; mixed?: boolean; disabled?: boolean;
  change: (value: number) => void;
}) {
  const [draft, setDraft] = useState<number>();
  useEffect(() => { if (disabled || (!mixed && level === draft)) setDraft(undefined); }, [disabled, draft, level, mixed]);
  const value = draft ?? level;
  const valueText = value === undefined ? '–' : mixed && draft === undefined ? 'Gemischt' : `${value} %`;
  return (
    <div class="dmx-slider">
      <label for={id}>{label}{context && <span class="sr-only"> · {context}</span>}</label>
      <input id={id} type="range" min={0} max={100} value={value ?? 0}
        disabled={disabled} aria-valuetext={valueText}
        onInput={event => {
          const next = event.currentTarget.valueAsNumber;
          setDraft(next);
          change(next);
        }}
        onBlur={() => setDraft(undefined)} />
      <span class="dmx-slider-value" aria-hidden="true">{valueText}</span>
    </div>
  );
}

function SentValues({ frame }: { frame?: SentFixture[] | null }) {
  if (!frame) return <p>Für diesen Ausgang liegt noch kein gesendeter Frame vor.</p>;
  return (
    <div class="dmx-table">
      <table>
        <caption>Letzter gesendeter Frame · DMX-Kanalpaar und Werte (grob / fein)</caption>
        <thead><tr><th scope="col">Spot</th><th scope="col">Rot</th><th scope="col">Blau</th>
          <th scope="col">Grün</th><th scope="col">Warmweiß</th></tr></thead>
        <tbody>
          {frame.map(({ id, startAddress, values }) => (
            <tr key={id}><th scope="row">{id}</th>
              {[0, 2, 1, 3].map(channel => {
                const [coarse, fine] = APE_LABS_RGBW_16.channels[channel]!;
                const [high, low] = splitDmx16(values[channel]!);
                return <td key={channel}><span>{startAddress + coarse!}/{startAddress + fine!}</span> {high} / {low}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
