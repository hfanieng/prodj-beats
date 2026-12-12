import { apeLevels, type ApeRate } from './ape-ble-dmx';
import { z } from 'zod';

const byte = z.int().min(0).max(255);
const group = z.int().min(1).max(4);
const color = z.object({ type: z.literal('rgbw'), group, values: z.tuple([byte, byte, byte, byte]) });
const brightness = z.int().min(0).max(100);
export const apeFrame = z.discriminatedUnion('type', [
  color,
  z.object({ type: z.literal('dimmer'), group, percent: brightness })
]);
export type ApeFrame = z.infer<typeof apeFrame>;

// W-APP group commands observed in IVIanuu/apelabs, revision 0fc78344.
// The third byte is a bit mask, not the group number or a DMX address.
export function encodeApeFrame(frame: ApeFrame): Uint8Array {
  const command = apeFrame.parse(frame);
  const mask = 1 << (command.group - 1);
  const payload = command.type === 'rgbw' ? [4, 30, ...command.values] : [1, command.percent];
  return Uint8Array.from([0x44, 0x44, mask, ...payload]);
}

export function apeHex(frame: Uint8Array) {
  return Array.from(frame, value => value.toString(16).padStart(2, '0')).join(' ').toUpperCase();
}

export const apeCommand = z.object({
  session: z.uuid(),
  action: z.discriminatedUnion('type', [
    z.object({ type: z.literal('scan') }),
    z.object({ type: z.literal('dmxStart') }),
    z.object({ type: z.literal('dmxStop') }),
    z.object({ type: z.literal('dmxLevels'), levels: apeLevels }),
    z.object({ type: z.literal('connect'), name: z.string() }),
    z.object({ type: z.literal('disconnect') }),
    z.object({ type: z.literal('enable'), enabled: z.boolean() }),
    z.object({ type: z.literal('send'), frame: apeFrame }),
    color.extend({ type: z.literal('static'), percent: brightness }),
    z.object({ type: z.literal('identify'), id: z.int().min(0).max(0xffffff) })
  ])
});
export type ApeAction = z.infer<typeof apeCommand>['action'];

// Separate UART writes. Never concatenate commands into one characteristic value.
export function apeWrites(action: Extract<ApeAction, { type: 'send' | 'static' | 'identify' }>) {
  if (action.type === 'send') return [encodeApeFrame(action.frame)];
  if (action.type === 'identify') {
    // One LightRepository identification request, without the repeating flash loop.
    return [Uint8Array.of(0x48, 100, action.id, action.id >> 8, action.id >> 16)];
  }
  const { group, values, percent } = action;
  const rgbw = encodeApeFrame({ type: 'rgbw', group, values });
  const header = rgbw.slice(0, 3);
  return [
    Uint8Array.of(...header, 5, 0, 0), // strobe off
    Uint8Array.of(...header, 3, 0, 0), // music off
    Uint8Array.of(...header, 2, 0), // speed zero
    encodeApeFrame({ type: 'dimmer', group, percent }),
    rgbw
  ];
}

export interface ApeFixture {
  id: number;
  type: number;
  group: number | null;
  battery: number | null;
  startAddress: number | null;
}

// LightRepository and Devices, IVIanuu/apelabs 0fc78344. Type 0x90 is CONNECT itself.
export function parseApeFixture(data: Uint8Array): ApeFixture | null {
  if (data.length < 7 || (data[0] !== 0x52 && data[0] !== 0x53) || data[1] === 0x90) return null;
  const type = data[1];
  return {
    id: data[2] | (data[3] << 8) | (data[4] << 16),
    type,
    group: data[10] < 4 ? data[10] + 1 : null,
    // CONNECT 3.8.4, observed ApeCoin status layout. Higher address bits are unverified.
    startAddress: data.length === 20 && data[0] === 0x53 && type === 0xa0 && data[16] === 6
      && (data[18] === 0 || data[18] === 2) ? data[17] + 1 : null,
    battery: type === 0x30 && data[6] <= 100 ? data[6] : null
  };
}

export function apeFixtureName(type: number) {
  if (type === 0xa0) return 'ApeCoin';
  if (type === 0x30) return 'LightCan';
  return 'Typ 0x' + type.toString(16).padStart(2, '0').toUpperCase();
}

export interface ApeStatus {
  dmxActive: boolean;
  rate: ApeRate | null;
  fixtures: ApeFixture[];
  session: string;
  devices: string[];
  connected: string | null;
  enabled: boolean;
  received: number;
  lastWrite: string | null;
  message: string;
}
