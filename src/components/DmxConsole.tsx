import { useEffect, useRef, useState } from 'preact/hooks';
import { DMX_GROUPS, DMX_PARAMETERS, dmxTargetIndices, type DmxCommand, type DmxControlState, type DmxParameter } from '../domain/dmx-control';
import { APE_LABS_RGBW_16 } from '../domain/fixture-profile';
import type { LightingOutputStatus } from '../domain/lighting-output-status';
import { MONITOR_PATCH } from '../domain/lighting-patch';
import { observeLightingOutput, sendDmxCommand } from '../infrastructure/lighting-status-source';

const hardwareStatus = {
  disabled: 'Deaktiviert', ready: 'Bereit', sending: 'UDP gesendet', error: 'Ausgabefehler', closed: 'Beendet'
};
const parameters = Object.keys(DMX_PARAMETERS) as DmxParameter[];
const faderLabels: Record<DmxParameter, string> = { red: 'R', green: 'G', blue: 'B', white: 'W', intensity: 'Dimmer' };

export default function DmxConsole() {
  const [status, setStatus] = useState<LightingOutputStatus | null>();
  const [error, setError] = useState('');
  const [blackoutPending, setBlackoutPending] = useState(false);
  const [monitoring, setMonitoring] = useState('protokol');
  const pending = useRef<DmxCommand[]>([]);
  const sending = useRef(false);

  useEffect(() => {
    if (import.meta.env.DEV) return observeLightingOutput(setStatus);
    setStatus(null);
  }, []);

  const control = status?.dmx?.control;
  const manual = control?.mode === 'manual';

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
    <div class="dmx-console">
      <aside class="dmx-sidebar" aria-label="DMX-Steuerung und Ausgabe">
        <div class="dmx-master-controls">
          <div class="dmx-fixture-title"><strong>Master</strong></div>
          <DmxSlider id="dmx-master" label="Master-Dimmer" shortLabel="Dimmer" level={control?.master} disabled={!control}
            change={value => send({ type: 'master', value })} />
          <div class="dmx-actions">
            <div class="dmx-modes" role="group" aria-label="Ausgabemodus">
              <button type="button" disabled={!control} aria-pressed={control?.mode === 'automatic'}
                onClick={() => send({ type: 'mode', value: 'automatic' })}>Automatik</button>
              <button type="button" disabled={!control} aria-pressed={manual}
                onClick={() => send({ type: 'mode', value: 'manual' })}>Manuell</button>
            </div>
            <button type="button" class="dmx-blackout" disabled={!control} aria-disabled={blackoutPending} aria-pressed={control?.blackout ?? false}
              onClick={() => { if (control && !blackoutPending) void send({ type: 'blackout', value: !control.blackout }); }}>Blackout</button>
          </div>
        </div>
        <div class="dmx-settings">
          {!control && <p role="status">{status === undefined ? 'Verbinde mit dem Art-Net-Sender …'
            : 'DMX-Steuerung nicht verfügbar. Prüfe den lokalen Dev-Server.'}</p>}
          {error && <p class="dmx-error" role="alert">{error}</p>}
          <section class="dmx-output" aria-label="Ausgabe und Monitoring">
            <div class="dmx-field">
              <label for="dmx-interface">Ausgabe</label>
              <select id="dmx-interface" aria-describedby="dmx-interface-status">
                <option>{status?.device ?? 'Showtec NET-2'}</option>
              </select>
              <p id="dmx-interface-status" role="status">{status ? hardwareStatus[status.state] : 'Status unbekannt'}</p>
            </div>
            <div class="dmx-field">
              <label for="dmx-monitoring">Monitoring</label>
              <select id="dmx-monitoring" value={monitoring} aria-describedby="dmx-monitoring-setup"
                onChange={event => setMonitoring(event.currentTarget.value)}>
                <option value="protokol">Protokol</option>
                <option value="other">Andere App</option>
              </select>
              <p id="dmx-monitoring-setup">{monitoring === 'protokol' ? 'ARTNET in Protokol aktivieren.' : 'Art-Net-Eingang in der App öffnen.'}
                <span>127.0.0.1:6454 · Universe 0</span>
              </p>
            </div>
          </section>
        </div>
      </aside>

      <div class="dmx-faders">
        <header class="page-hero dmx-group-grid" aria-label="Gruppen">
          <h1 class="sr-only">DMX Control</h1>
          {Object.entries(DMX_GROUPS).map(([group, label]) => (
            <FixtureControls key={group} target={group} title={label} control={control} disabled={!manual} send={send} />
          ))}
        </header>
        <section class="dmx-spot-grid" aria-label="Spots">
          {MONITOR_PATCH.map(({ id, startAddress }) => (
            <FixtureControls key={id} target={id} title={id} address={startAddress} control={control} disabled={!manual} send={send} />
          ))}
        </section>
      </div>
    </div>
  );
}

function FixtureControls({ target, title, address, control, disabled, send }: {
  target: string; title: string; address?: number; control?: DmxControlState;
  disabled: boolean; send: (command: DmxCommand) => void;
}) {
  const spots = dmxTargetIndices(target);
  return (
    <fieldset class="dmx-fixture" disabled={disabled}>
      <legend class="sr-only">{title}</legend>
      <div class="dmx-fixture-title">
        <strong aria-hidden="true">{title}</strong>
        {address !== undefined && <span>DMX {address}–{address + APE_LABS_RGBW_16.channelCount - 1}</span>}
      </div>
      {parameters.map(parameter => {
        const level = control?.spots[spots[0]!]![parameter];
        const mixed = spots.some(index => control?.spots[index]![parameter] !== level);
        return <DmxSlider key={parameter} id={`dmx-${target}-${parameter}`}
          label={parameter === 'intensity' ? 'Dimmer' : DMX_PARAMETERS[parameter]}
          shortLabel={faderLabels[parameter]} context={title} level={level} mixed={mixed} disabled={disabled}
          change={value => send({ type: 'level', target, parameter, value })} />;
      })}
    </fieldset>
  );
}

function DmxSlider({ id, label, shortLabel, context, level, mixed, disabled, change }: {
  id: string; label: string; shortLabel: string; context?: string; level?: number; mixed?: boolean; disabled?: boolean;
  change: (value: number) => void;
}) {
  const [draft, setDraft] = useState<number>();
  useEffect(() => { if (disabled || (!mixed && level === draft)) setDraft(undefined); }, [disabled, draft, level, mixed]);
  const value = draft ?? level;
  const valueText = value === undefined ? '–' : mixed && draft === undefined ? 'Gemischt' : `${value} %`;
  return (
    <div class="dmx-slider">
      <label for={id} title={label}>
        <span aria-hidden="true">{shortLabel}</span>
        <span class="sr-only">{label}{context && ` · ${context}`}</span>
      </label>
      <div class="dmx-slider-track">
        <input id={id} type="range" min={0} max={100} value={value ?? 0}
          disabled={disabled} aria-orientation="vertical" aria-valuetext={valueText}
          onInput={event => {
            const next = event.currentTarget.valueAsNumber;
            setDraft(next);
            change(next);
          }}
          onBlur={() => setDraft(undefined)} />
      </div>
      <span class="dmx-slider-value" aria-hidden="true">{valueText}</span>
    </div>
  );
}
