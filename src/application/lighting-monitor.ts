import type { EventSource } from './event-source';
import { ObservedInput } from './input-status';
import { lightingFrame } from '../domain/lighting';
import { DmxControl } from './dmx-control';

export interface MonitorSink {
  send(portAddress: number, data: Uint8Array): Promise<void>;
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
    const time = this.eventMs + Math.max(0, this.now() - this.receivedAt);
    const data = this.control.frame(() => lightingFrame(this.input.snapshot.lighting, time));
    const sending = this.sink.send(0, data);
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
          await this.sink.send(0, new Uint8Array(512));
        } finally { await this.sink.close(); }
      })();
    }
    return this.closing;
  }
}
