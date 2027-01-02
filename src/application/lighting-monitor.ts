import type { SweepAxes } from '../domain/spot-one-sweep';
import type { EventSource } from './event-source';
import { ObservedInput } from './input-status';
import { lightingFrame } from '../domain/lighting';
import { DmxControl } from './dmx-control';
import { darkUniverse, type LightingPatch } from '../domain/lighting-patch';

export interface MonitorSink {
  send(portAddress: number, data: Uint8Array): Promise<void>;
  sendPatch?(portAddress: number, render: (patch: LightingPatch, axes?: SweepAxes) => Uint8Array): Promise<void>;
  close(): Promise<void>;
}

/** One owner, independent of browser tabs. The sampling clock never creates beats. */
export class LightingMonitor {
  readonly input: ObservedInput;
  private eventMs = 0;
  private receivedAt = 0;
  private inFlight: Promise<void> | null = null;
  private closing: Promise<void> | null = null;

  constructor(source: EventSource, private readonly sink: MonitorSink,
    private readonly now = () => performance.now(), private readonly control = new DmxControl(),
    onSnapshot?: (snapshot: ObservedInput['snapshot']) => void) {
    this.input = new ObservedInput(source, snapshot => {
      onSnapshot?.(snapshot);
      const ms = snapshot.lastEvent?.ms;
      if (ms != null && ms >= this.eventMs) {
        this.eventMs = ms;
        this.receivedAt = this.now();
      }
    });
  }

  async tick(): Promise<void> {
    if (this.closing || this.inFlight) return;
    const at = this.now();
    const time = this.eventMs + Math.max(0, at - this.receivedAt);
    let scene: ReturnType<typeof lightingFrame> | undefined;
    const render = (patch: LightingPatch, axes?: SweepAxes) => this.control.frame(() =>
      scene ??= lightingFrame(this.input.snapshot.lighting, time), patch, at, axes);
    const sending = this.sink.sendPatch ? this.sink.sendPatch(0, render) : this.sink.send(0, render(this.control.patch));
    this.inFlight = sending;
    try { await sending; }
    finally { this.inFlight = null; }
  }

  close(): Promise<void> {
    if (!this.closing) {
      this.input.close();
      this.closing = (async () => {
        try {
          await this.inFlight?.catch(() => {});
          if (this.sink.sendPatch) await this.sink.sendPatch(0, darkUniverse);
          else await this.sink.send(0, darkUniverse(this.control.patch));
        } finally { await this.sink.close(); }
      })();
    }
    return this.closing;
  }
}
