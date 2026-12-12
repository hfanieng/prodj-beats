import { isIPv4 } from 'node:net';
import type { MonitorSink } from '../application/lighting-monitor';
import type { LightingOutputStatus, SentFixture } from '../domain/lighting-output-status';
import { decodeMonitorUniverse } from '../domain/lighting-patch';
import { ArtNetAdapter, type ArtNetDestination } from './art-net';

type OpenSink = (destination: ArtNetDestination) => Promise<MonitorSink>;

/** One frame calculation, isolated destinations. Disabled hardware never opens a socket. */
export class LightingOutput implements MonitorSink {
  private hardware?: MonitorSink;
  private closed = false;
  private changing = false;
  private readonly state: LightingOutputStatus;
  private readonly monitor = { lastFrame: null as SentFixture[] | null, failed: false };

  private constructor(private readonly loopback: MonitorSink, address: string | null, private readonly open: OpenSink) {
    this.state = { device: address ? 'Showtec NET-2' : 'Art-Net', address, universe: 1, state: 'disabled',
      sentFrames: 0, lastSentMs: null, error: null, lastFrame: null };
  }

  static async open(env: Record<string, string | undefined>, open: OpenSink = destination => ArtNetAdapter.open(destination)) {
    const output = new LightingOutput(await open({ address: '127.0.0.1', localAddress: '127.0.0.1', localPort: 0 }),
      env.ARTNET_SHOWTEC_ADDRESS?.trim() || env.PUBLIC_LIGHTING_ADDRESS?.trim() || null, open);
    if (env.ARTNET_SHOWTEC_ENABLED !== 'true') return output;
    await output.select({ device: 'Showtec NET-2', address: output.state.address ?? '', universe: 1,
      localAddress: env.ARTNET_LOCAL_ADDRESS?.trim() ?? '' });
    return output;
  }

  async select(target: { device: string; address: string; localAddress: string; universe: number } | null) {
    if (this.closed || this.changing) return false;
    if (target && this.hardware && this.state.state !== 'error'
      && this.state.address === target.address && this.state.universe === target.universe) return true;
    this.changing = true;
    const previous = this.hardware;
    this.hardware = undefined;
    try {
      if (previous) {
        await previous.send(this.state.universe, new Uint8Array(512)).catch(() => {});
        await previous.close();
      }
      if (this.closed) return false;
      Object.assign(this.state, { device: target?.device ?? 'Art-Net', address: target?.address || null,
        universe: target?.universe ?? 1, state: 'disabled', sentFrames: 0, lastSentMs: null, error: null, lastFrame: null });
      if (!target) return true;
      for (const address of [target.address, target.localAddress]) {
        const octets = address.split('.').map(Number);
        if (!isIPv4(address) || octets[0] === 0 || octets[0] === 127 || octets[0]! >= 224 || octets[3] === 255) {
          throw new Error('Showtec output requires explicit unicast controller and local Ethernet IPv4 addresses');
        }
      }
      // Ephemeral source port avoids the existing Protokol listener on UDP 6454.
      const hardware = await this.open({ address: target.address, localAddress: target.localAddress, localPort: 0 });
      if (this.closed) { await hardware.close(); return false; }
      this.hardware = hardware;
      this.state.state = 'ready';
      return true;
    } catch (error) {
      if (!this.closed) {
        this.state.state = 'error';
        this.state.error = errorMessage(error);
      }
      return false;
    } finally {
      this.changing = false;
    }
  }

  status(): LightingOutputStatus { return structuredClone(this.state); }

  monitorStatus() { return structuredClone(this.monitor); }

  async send(portAddress: number, data: Uint8Array): Promise<void> {
    if (this.closed) throw new Error('Lighting output is closed');
    const frame = decodeMonitorUniverse(data);
    // A monitor failure must not prevent the hardware destination (and vice versa).
    const [loopback, hardware] = await Promise.allSettled([
      this.loopback.send(portAddress, data),
      this.hardware && this.state.state !== 'error' ? this.sendHardware(this.hardware, data, frame) : Promise.resolve()
    ]);
    this.monitor.failed = loopback.status === 'rejected';
    if (loopback.status === 'fulfilled') this.monitor.lastFrame = frame;
    const failures: Error[] = [];
    if (loopback.status === 'rejected') {
      failures.push(new Error(`[Protokol] ${errorMessage(loopback.reason)}`, { cause: loopback.reason }));
    }
    if (hardware.status === 'rejected') {
      failures.push(new Error(`[Showtec] ${errorMessage(hardware.reason)}`, { cause: hardware.reason }));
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
