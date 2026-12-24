import type { Logger } from 'vite';
import type { TwinklyStatus } from '../application/input-status';
import { isIPv4 } from 'node:net';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { TwinklyClock, type FanCue } from '../application/twinkly-clock';
import type { DmxControlState } from '../domain/dmx-control';

type Report = { variant(value: FanCue['variant'] | undefined): void; restored(mode: string): void };
const names = { classic: 'Classic', smooth: 'Smooth', cascade: 'Cascade' };
type Play = (ip: string, sample: () => FanCue | null, signal: AbortSignal, report: Report) => Promise<void>;
const play: Play = async (ip, sample, signal, report) => {
  const adapter: { playLive: Play } = createRequire(import.meta.url)(resolve('../twinkly-lights/src/live.ts'));
  if (!signal.aborted) await adapter.playLive(ip, sample, signal, report);
};

export class TwinklyOutput {
  private run?: { controller: AbortController; done: Promise<void> };
  private state: TwinklyStatus;
  private clock = new TwinklyClock();

  constructor(address: string | undefined, private readonly control: () => Pick<DmxControlState, 'mode' | 'blackout' | 'master'>,
    private readonly playback = play,
    private readonly logger?: Pick<Logger, 'info' | 'warn'>) {
    this.state = { address: address && isIPv4(address) ? address : null, phase: 'off' };
    this.log('Initialisiert · Aus');
  }

  private log(message: string, level: 'info' | 'warn' = 'info') {
    this.logger?.[level](`[Twinkly] ${this.state.address ?? 'Nicht konfiguriert'} · ${message}`, { timestamp: true });
  }

  status() { return this.state; }

  update(snapshot: Parameters<TwinklyClock['update']>[0]) {
    if (this.run) this.clock.update(snapshot);
  }

  enable(client = 'unbekannt') {
    const { address } = this.state;
    if (!address || this.run?.controller.signal.aborted) return false;
    if (this.run) return true;
    const controller = new AbortController();
    this.clock = new TwinklyClock();
    this.state = { address, phase: 'starting' };
    this.log('Aktiviert · Client ' + client);
    let restored: string | undefined;
    const done = Promise.resolve().then(() => this.playback(address, () => {
      if (controller.signal.aborted) return null;
      const { mode, blackout, master } = this.control();
      const gain = mode === 'automatic' && !blackout ? master / 100 : 0;
      const cue = this.clock.sample(Date.now(), gain);
      this.state = { address, phase: !gain ? 'muted' : cue ? 'playing' : 'waiting', variant: cue?.variant };
      return cue;
    }, controller.signal, {
      variant: value => {
        if (!controller.signal.aborted) this.log(value ? 'Beatsynchron · ' + names[value] : 'Warte auf Beats oder Freigabe');
      },
      restored: mode => { restored = mode; }
    })).then(() => {
      this.state = { address, phase: 'off' };
      const mode = restored === 'playlist' ? 'Playlist' : restored;
      this.log(mode ? `Deaktiviert · ${mode} wiederhergestellt` : 'Deaktiviert');
    }, error => {
      this.state = { address, phase: 'error' };
      this.log('Ausgabe oder Wiederherstellung fehlgeschlagen · ' + (error instanceof Error ? error.message : 'Unbekannter Fehler'), 'warn');
    }).finally(() => { this.run = undefined; });
    this.run = { controller, done };
    return true;
  }

  stop(client?: string) {
    if (!this.run) return Promise.resolve();
    if (this.run.controller.signal.aborted) return this.run.done;
    this.log('Deaktivierung angefordert · ' + (client ? 'Client ' + client : 'Server wird beendet'));
    this.state = { address: this.state.address, phase: 'stopping' };
    this.run.controller.abort();
    return this.run.done;
  }
}
