import type { ArtNetPort } from '../domain/art-net-discovery';

export const ART_NET_PORT = 6454;

export interface ArtDmxFrame {
  /** Zero-based Art-Net Port-Address, 0..32767 (not a fixture start address). */
  portAddress: number;
  data: Uint8Array;
  sequence?: number;
  physical?: number;
}

export function assertIntegerRange(value: number, min: number, max: number, name: string): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer between ${min} and ${max}`);
  }
}

// Art-Net 4, revision 1.4dp, ArtDmx (pp. 63–64):
// https://art-net.org.uk/downloads/art-net.pdf
export function encodeArtDmx({ portAddress, data, sequence = 0, physical = 0 }: ArtDmxFrame): Buffer {
  assertIntegerRange(portAddress, 0, 0x7fff, 'Port-Address');
  assertIntegerRange(sequence, 0, 255, 'Sequence');
  assertIntegerRange(physical, 0, 255, 'Physical');
  assertIntegerRange(data.length, 2, 512, 'DMX length');
  if (data.length % 2 !== 0) throw new RangeError('DMX length must be even');
  const packet = Buffer.alloc(18 + data.length);
  packet.write('Art-Net\0', 0, 'ascii');
  packet.writeUInt16LE(0x5000, 8);
  packet.writeUInt16BE(14, 10);
  packet[12] = sequence;
  packet[13] = physical;
  packet.writeUInt16LE(portAddress, 14);
  packet.writeUInt16BE(data.length, 16);
  packet.set(data, 18);
  return packet;
}

// Art-Net 4, revision 1.4dp, ArtPoll and ArtPollReply. Older nodes use
// the original 14-byte poll and 207-byte reply without a BindIndex.
export function encodeArtPoll(): Buffer {
  return Buffer.from('Art-Net\0\x00\x20\x00\x0e\x00\x10', 'latin1');
}

export function decodeArtPollReply(packet: Buffer) {
  if (packet.length < 207 || packet.toString('latin1', 0, 8) !== 'Art-Net\0' || packet.readUInt16LE(8) !== 0x2100) return null;
  const name = (start: number, size: number) => packet.toString('utf8', start, start + size)
    .split('\0')[0]!.replace(/[\x00-\x1f\x7f]/g, '').trim();
  const short = name(26, 18);
  const address = packet.subarray(10, 14).join('.');
  if (packet[10] === 0 || packet[10]! >= 224) return null;
  const binding = packet[211] || 1;
  const base = ((packet[18]! & 127) << 8) | ((packet[19]! & 15) << 4);
  const ports: ArtNetPort[] = [];
  for (let i = 0; i < 4; i++) {
    const type = packet[174 + i]!;
    const label = packet[173] === 1 && short ? short : 'Port ' + (i + 1);
    for (const direction of ['output', 'input'] as const) {
      const output = direction === 'output';
      const flags = packet[(output ? 182 : 178) + i]!;
      if (!(type & (output ? 128 : 64)) || (flags & 1)) continue; // sACN uses a different universe.
      ports.push({ name: label, direction, universe: base | (packet[(output ? 190 : 186) + i]! & 15), active: !!(flags & 128) });
    }
  }
  // ArtPollReply fields 32–37. A node may leave its MAC unset.
  const bytes = packet.subarray(201, 207);
  const mac = bytes.some(Boolean) && !(bytes[0]! & 1)
    ? Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(':').toUpperCase() : undefined;
  return { address, binding, name: name(44, 64) || short, ports, mac };
}
