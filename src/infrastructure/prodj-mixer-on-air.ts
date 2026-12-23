import type { DiagnosticsEvent, DeviceEvent, OnAirEvent } from '../domain/events';

const proDjLinkHeader = Buffer.from('Qspt1WmJOL');
const mixerStatusTimeoutMs = 5000;

export function isProDjLinkPacket(packet: Buffer, type: number, minLength: number) {
  return packet.length >= minLength && packet.subarray(0, 10).equals(proDjLinkHeader) && packet[0x0a] === type;
}

// UDP 50001, type 0x03. The XDJ-XZ sends the 45-byte subtype 0x02 variant.
export function decodeMixerOnAir(packet: Buffer) {
  if (!isProDjLinkPacket(packet, 0x03, 0x24)) return;
  const subtype = packet[0x20];
  const length = packet.readUInt16BE(0x22);
  const fourChannels = (subtype === 0 || subtype === 2) && length === 9;
  const sixChannels = subtype === 3 && length === 17;
  if ((!fourChannels && !sixChannels) || packet.length < 0x24 + length) return;
  const offsets = sixChannels ? [0x24, 0x25, 0x26, 0x27, 0x2d, 0x2e] : [0x24, 0x25, 0x26, 0x27];
  return { player: packet[0x21], channels: offsets.flatMap((offset, index) => packet[offset] ? [index + 1] : []) };
}

type LinkPacket = NonNullable<DiagnosticsEvent['payload']['lastPackets']>[number];
type ReceiverEvent = DeviceEvent | OnAirEvent;

/** Publishes the mixer report independently from the per-deck flags. */
export class ProdjMixerOnAir {
  private readonly devices = new Map<number, DeviceEvent>();
  private readonly packets = new Map<number, LinkPacket>();

  received(player: number, kind: LinkPacket['kind'], receivedAt: number) {
    const address = this.devices.get(player)?.payload.address;
    if (address) this.packets.set(player, { address, kind, receivedAt });
  }

  lastPackets() {
    const latest = new Map<string, LinkPacket>();
    for (const packet of this.packets.values()) {
      if ((latest.get(packet.address)?.receivedAt ?? -1) < packet.receivedAt) latest.set(packet.address, packet);
    }
    return [...latest.values()];
  }

  private report: OnAirEvent | undefined;

  constructor(private readonly emit: (event: ReceiverEvent) => void) {}

  device(payload: DeviceEvent['payload'], now: number) {
    const previous = this.devices.get(payload.player);
    if (!payload.active && (!previous || previous.payload.address !== payload.address)) return;
    if (payload.active && payload.address) this.packets.set(payload.player, { address: payload.address, kind: 'Announce', receivedAt: now });
    else this.packets.delete(payload.player);
    if (previous?.payload.active && payload.active && previous.payload.address === payload.address && previous.payload.name === payload.name &&
        previous.payload.mac === payload.mac) return;
    if (payload.active && previous && previous.payload.address !== payload.address) {
      this.emit({ ...previous, ms: now, payload: { ...previous.payload, active: false } });
    }
    const event: DeviceEvent = { type: 'device', version: 2, ms: now, payload };
    if (payload.active) this.devices.set(payload.player, event);
    else this.devices.delete(payload.player);
    this.emit(event);
    if (!payload.active || (previous && previous.payload.address !== payload.address)) this.publish(null, now);
  }

  receive(packet: Buffer, address: string, now: number) {
    const report = decodeMixerOnAir(packet);
    if (report?.player !== 33 || this.devices.get(report.player)?.payload.address !== address) return;
    this.received(report.player, 'On-Air', now);
    this.publish(report.channels, now);
  }

  expire(now: number) {
    if (this.report?.payload.channels && now - this.report.ms >= mixerStatusTimeoutMs) this.publish(null, now);
  }

  snapshot(now: number): ReceiverEvent[] {
    const report = this.report;
    const events: ReceiverEvent[] = [...this.devices.values()];
    if (report && (report.payload.channels === null || now - report.ms < mixerStatusTimeoutMs)) events.push(report);
    return events.map(event => ({ ...event, ms: now, restored: true }));
  }

  private publish(channels: number[] | null, now: number) {
    this.report = { type: 'onAir', version: 2, ms: now, payload: { channels } };
    this.emit(this.report);
  }
}
