import { isIPv4 } from 'node:net';
import type { MonitorSink } from '../application/lighting-monitor';
import type { LightingOutputStatus, SentFixture } from '../domain/lighting-output-status';
import { decodeMonitorUniverse, MONITOR_PATCH, type LightingPatch } from '../domain/lighting-patch';
import { ArtNetAdapter, type ArtNetDestination } from './art-net';

type NetworkTarget = { device: string; address: string; localAddress: string; universe: number };
type OpenUsb = () => Promise<MonitorSink>;
type OpenSink = (destination: ArtNetDestination) => Promise<MonitorSink>;

export function isArtNetUnicastAddress(address: string) {
  const [first, , , last] = address.split('.').map(Number);
  return isIPv4(address) && first! > 0 && first !== 127 && first! < 224 && last !== 255;
}

export function configuredShowtecTarget(env: Record<string, string | undefined>) {
  return { device: 'Showtec NET-2', address: env.ARTNET_SHOWTEC_ADDRESS?.trim() || env.PUBLIC_LIGHTING_ADDRESS?.trim() || '', universe: 1 };
}

/** One frame calculation, isolated destinations. Disabled hardware never opens a socket. */
export class LightingOutput implements MonitorSink {
  private hardware?: MonitorSink;
  private closed = false;
  private changing = false;
  private sending?: Promise<void>;
  private readonly state: LightingOutputStatus;
  private readonly monitor = { lastFrame: null as SentFixture[] | null, failed: false };

  private constructor(private readonly loopback: MonitorSink, address: string | null, private readonly open: OpenSink,
    private readonly openUsb: OpenUsb | undefined, private readonly readPatch: () => LightingPatch) {
    this.state = { transport: 'art-net', device: address ? 'Showtec NET-2' : 'Art-Net', address, universe: 1, state: 'disabled',
      sentFrames: 0, lastSentMs: null, error: null, lastFrame: null };
  }

  static async open(env: Record<string, string | undefined>, open: OpenSink = destination => ArtNetAdapter.open(destination),
    openUsb?: OpenUsb, readPatch = (): LightingPatch => MONITOR_PATCH) {
    const target = configuredShowtecTarget(env);
    const output = new LightingOutput(await open({ address: '127.0.0.1', localAddress: '127.0.0.1', localPort: 0 }),
      target.address || null, open, openUsb, readPatch);
    if (env.ARTNET_SHOWTEC_ENABLED !== 'true') return output;
    await output.select({ ...target,
      localAddress: env.ARTNET_LOCAL_ADDRESS?.trim() ?? '' });
    return output;
  }

  private async openNetwork(target: NetworkTarget) {
    for (const address of [target.address, target.localAddress]) {
      if (!isArtNetUnicastAddress(address)) {
        throw new Error('Showtec output requires explicit unicast controller and local Ethernet IPv4 addresses');
      }
    }
    return this.open({ address: target.address, localAddress: target.localAddress, localPort: 0 });
  }

  async select(target: NetworkTarget | 'rb-dmx1' | null) {
    if (this.closed || this.changing || (target === 'rb-dmx1' && !this.openUsb)) return false;
    const usb = target === 'rb-dmx1';
    const network = usb ? null : target;
    const destination = { transport: usb ? 'usb' : 'art-net', device: usb ? 'Pioneer DJ RB-DMX1' : network?.device ?? 'Art-Net',
      address: network?.address || null, universe: network?.universe ?? 1 };
    if (target && this.hardware && this.state.state !== 'error'
      && this.state.transport === destination.transport && this.state.address === destination.address
      && this.state.universe === destination.universe) return true;
    this.changing = true;
    let candidate: MonitorSink | undefined;
    try {
      // Keep the live destination sending until the replacement is ready.
      candidate = usb ? await this.openUsb!() : network ? await this.openNetwork(network) : undefined;
      if (this.closed) return false;
      const previous = this.hardware;
      this.hardware = undefined;
      if (previous) {
        await this.sending?.catch(() => {});
        await previous.send(this.state.universe, new Uint8Array(512)).catch(() => {});
        await previous.close();
      }
      if (this.closed) return false;
      this.hardware = candidate;
      candidate = undefined;
      Object.assign(this.state, destination, { state: target ? 'ready' : 'disabled',
        sentFrames: 0, lastSentMs: null, error: null, lastFrame: null });
      return true;
    } catch (error) {
      if (!this.closed && !this.hardware) {
        Object.assign(this.state, destination, { state: 'error', error: errorMessage(error),
          sentFrames: 0, lastSentMs: null, lastFrame: null });
      }
      return false;
    } finally {
      this.changing = false;
      await candidate?.close().catch(() => {});
    }
  }

  status(): LightingOutputStatus { return structuredClone({ ...this.state, patch: this.readPatch() }); }

  monitorStatus() { return structuredClone(this.monitor); }

  async send(portAddress: number, data: Uint8Array): Promise<void> {
    if (this.closed) throw new Error('Lighting output is closed');
    const frame = decodeMonitorUniverse(data, this.readPatch());
    // A monitor failure must not prevent the hardware destination (and vice versa).
    const loopbackSend = this.loopback.send(portAddress, data);
    this.sending = this.hardware && this.state.state !== 'error'
      ? this.sendHardware(this.hardware, data, frame) : undefined;
    const [loopback, hardware] = await Promise.allSettled([loopbackSend, this.sending]);
    this.monitor.failed = loopback.status === 'rejected';
    if (loopback.status === 'fulfilled') this.monitor.lastFrame = frame;
    const failures: Error[] = [];
    if (loopback.status === 'rejected') {
      failures.push(new Error(`[Protokol] ${errorMessage(loopback.reason)}`, { cause: loopback.reason }));
    }
    if (hardware.status === 'rejected') {
      failures.push(new Error(`[${this.state.transport === 'usb' ? 'RB-DMX1' : 'Showtec'}] ${errorMessage(hardware.reason)}`, { cause: hardware.reason }));
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) throw new AggregateError(failures, failures.map(error => error.message).join('\n'));
  }

  private async sendHardware(hardware: MonitorSink, data: Uint8Array, frame: SentFixture[]) {
    try {
      await hardware.send(this.state.universe, data);
      if (this.hardware !== hardware || this.closed) return;
      this.state.state = 'sending';
      this.state.sentFrames++;
      this.state.lastSentMs = Date.now();
      this.state.lastFrame = frame;
    } catch (error) {
      if (this.hardware !== hardware || this.closed) return;
      // Stop further hardware sends after failure; restart is required to re-arm.
      this.state.state = 'error';
      this.state.error = errorMessage(error);
      throw error;
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const results = await Promise.allSettled([this.loopback.close(), this.hardware?.close()]);
    if (this.state.state !== 'disabled') this.state.state = 'closed';
    const failure = results.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  }
}

const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
