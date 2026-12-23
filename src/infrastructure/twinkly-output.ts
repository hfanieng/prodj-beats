import type { TwinklyStatus } from '../application/input-status';
import { isIPv4 } from 'node:net';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { TwinklyClock, type FanCue } from '../application/twinkly-clock';
import type { DmxControlState } from '../domain/dmx-control';

type Play = (ip: string, sample: () => FanCue | null, signal: AbortSignal) => Promise<void>;
const play: Play = async (ip, sample, signal) => {
  const adapter: { playLive: Play } = createRequire(import.meta.url)(resolve('../twinkly-lights/src/live.ts'));
  if (!signal.aborted) await adapter.playLive(ip, sample, signal);
};

export class TwinklyOutput {
  private run?: { controller: AbortController; done: Promise<void> };
  private state: TwinklyStatus;
  private clock = new TwinklyClock();

  constructor(address: string | undefined, private readonly control: () => Pick<DmxControlState, 'mode' | 'blackout' | 'master'>,
    private readonly playback = play) {
    this.state = { address: address && isIPv4(address) ? address : null, phase: 'off' };
  }

  status() { return this.state; }

  update(snapshot: Parameters<TwinklyClock['update']>[0]) {
    if (this.run) this.clock.update(snapshot);
  }

  enable() {
    const { address } = this.state;
    if (!address || this.run?.controller.signal.aborted) return false;
    if (this.run) return true;
    const controller = new AbortController();
    this.clock = new TwinklyClock();
    this.state = { address, phase: 'starting' };
    const done = Promise.resolve().then(() => this.playback(address, () => {
      if (controller.signal.aborted) return null;
      const { mode, blackout, master } = this.control();
      const gain = mode === 'automatic' && !blackout ? master / 100 : 0;
      const cue = this.clock.sample(Date.now(), gain);
      this.state = { address, phase: !gain ? 'muted' : cue ? 'playing' : 'waiting', variant: cue?.variant };
      return cue;
    }, controller.signal)).then(() => {
      this.state = { address, phase: 'off' };
    }, error => {
      this.state = { address, phase: 'error' };
      console.warn('[Twinkly] Ausgabe oder Wiederherstellung fehlgeschlagen.', error instanceof Error ? error.message : '');
    }).finally(() => { this.run = undefined; });
    this.run = { controller, done };
    return true;
  }

  stop() {
    if (!this.run) return Promise.resolve();
    this.state = { address: this.state.address, phase: 'stopping' };
    this.run.controller.abort();
    return this.run.done;
  }
}
