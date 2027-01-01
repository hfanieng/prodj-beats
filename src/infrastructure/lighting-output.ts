import { isIPv4 } from 'node:net';
import type { MonitorSink } from '../application/lighting-monitor';
import type { LightingOutputStatus, SentFixture } from '../domain/lighting-output-status';
import { darkUniverse, decodeMonitorUniverse, MONITOR_PATCH, patchForUniverse, type LightingPatch } from '../domain/lighting-patch';
import { ArtNetAdapter, type ArtNetDestination } from './art-net';

export type NetworkTarget = { device: string; address: string; localAddress: string; universe: number };
type HardwareSink = { sink: MonitorSink; universe: number; lastPatch?: LightingPatch };
async function darken({ sink, universe, lastPatch }: HardwareSink) {
  if (lastPatch) await sink.send(universe, darkUniverse(lastPatch));
}
type RenderPatch = (patch: LightingPatch, hasSweepTarget?: boolean) => Uint8Array;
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
  private hardware: HardwareSink[] = [];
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

  get patchRoutingUnlocked(): boolean { return !this.changing && this.hardware.length === 0; }

  async select(target: NetworkTarget | NetworkTarget[] | 'rb-dmx1' | null) {
    if (this.closed || this.changing || (target === 'rb-dmx1' && !this.openUsb)) return false;
    const usb = target === 'rb-dmx1';
    const network = Array.isArray(target) ? target : target && !usb ? [target] : [];
    if (network.length > 2 || new Set(network.map(item => item.universe)).size !== network.length) return false;
    const [primary, secondary] = network;
    const secondaryTarget = secondary && { device: secondary.device, address: secondary.address, universe: secondary.universe };
    const destination = { transport: usb ? 'usb' : 'art-net', device: usb ? 'Pioneer DJ RB-DMX1' : primary?.device ?? 'Art-Net',
      address: primary?.address || null, universe: primary?.universe ?? 1, secondaryTarget };
    if (target && this.hardware.length && this.state.state !== 'error'
      && this.state.transport === destination.transport && this.state.address === destination.address
      && this.state.universe === destination.universe
      && this.state.secondaryTarget?.address === secondaryTarget?.address
      && this.state.secondaryTarget?.universe === secondaryTarget?.universe) return true;
    this.changing = true;
    let candidates: HardwareSink[] = [];
    try {
      // Keep the live destination sending until the replacement is ready.
      if (usb) candidates.push({ sink: await this.openUsb!(), universe: destination.universe });
      for (const item of network) {
        candidates.push({ sink: await this.openNetwork(item), universe: item.universe });
      }
      if (this.closed) return false;
      const previous = this.hardware;
      this.hardware = [];
      if (previous.length) {
        await this.sending?.catch(() => {});
        await Promise.allSettled(previous.map(async destination => {
          await darken(destination).catch(() => {});
          await destination.sink.close();
        }));
      }
      if (this.closed) return false;
      this.hardware = candidates;
      candidates = [];
      Object.assign(this.state, destination, { state: this.hardware.length ? 'ready' : 'disabled',
        sentFrames: 0, lastSentMs: null, error: null, lastFrame: null });
      return true;
    } catch (error) {
      if (!this.closed && !this.hardware.length) {
        Object.assign(this.state, destination, { state: 'error', error: errorMessage(error),
          sentFrames: 0, lastSentMs: null, lastFrame: null });
      }
      return false;
    } finally {
      this.changing = false;
      await Promise.allSettled(candidates.map(({ sink }) => sink.close()));
    }
  }

  status(): LightingOutputStatus { return structuredClone({ ...this.state, patch: this.readPatch() }); }

  monitorStatus() { return structuredClone(this.monitor); }

  sendPatch(portAddress: number, render: RenderPatch): Promise<void> {
    return this.sendFrames(portAddress, render);
  }

  send(portAddress: number, data: Uint8Array): Promise<void> {
    return this.sendFrames(portAddress, () => data, () => new Uint8Array(512));
  }

  private async sendFrames(portAddress: number, render: RenderPatch, renderSecondary = render): Promise<void> {
    if (this.closed) throw new Error('Lighting output is closed');
    const patch = this.readPatch();
    const primaryPatch = patchForUniverse(patch, this.state.transport === 'art-net' ? this.state.universe : undefined, true);
    const secondary = this.state.secondaryTarget;
    const secondaryPatch = secondary ? patchForUniverse(patch, secondary.universe, false) : [];
    const hasSweepTarget = this.hardware.length > 0 && this.state.state !== 'error'
      && (primaryPatch.some(spot => spot.spotOneAim?.lowerTilt !== undefined)
        || secondaryPatch.some(spot => spot.spotOneAim?.lowerTilt !== undefined));
    const monitorData = render(primaryPatch, hasSweepTarget);
    const frame = decodeMonitorUniverse(monitorData, primaryPatch);
    // A monitor failure must not prevent the hardware destination (and vice versa).
    const loopbackSend = this.loopback.send(portAddress, monitorData);
    this.sending = this.hardware.length && this.state.state !== 'error'
      ? this.sendHardware(this.hardware, monitorData, frame, [primaryPatch, secondaryPatch], renderSecondary, hasSweepTarget) : undefined;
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

  private async sendHardware(hardware: HardwareSink[], data: Uint8Array, frame: SentFixture[], patches: readonly LightingPatch[], render: RenderPatch, hasSweepTarget: boolean) {
    try {
      const results = await Promise.allSettled(hardware.map(async (destination, index) => {
        const { sink, universe } = destination;
        const assigned = patches[index] ?? [];
        destination.lastPatch = assigned;
        if (index === 0) { await sink.send(universe, data); return frame; }
        const bytes = render(assigned, hasSweepTarget);
        await sink.send(universe, bytes);
        return decodeMonitorUniverse(bytes, assigned);
      }));
      if (this.hardware !== hardware || this.closed) return;
      const failure = results.find(result => result.status === 'rejected');
      if (failure?.status === 'rejected') {
        if (hardware.length > 1 || hardware.some(device => device.lastPatch?.some(row => row.spotOneAim))) {
          await Promise.allSettled(hardware.map(darken));
        }
        throw failure.reason;
      }
      this.state.state = 'sending';
      this.state.sentFrames += hardware.length;
      this.state.lastSentMs = Date.now();
      this.state.lastFrame = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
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
    const results = await Promise.allSettled([this.loopback.close(), ...this.hardware.map(({ sink }) => sink.close())]);
    if (this.state.state !== 'disabled') this.state.state = 'closed';
    const failure = results.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  }
}

const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
