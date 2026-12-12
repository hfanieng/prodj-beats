import { z } from 'zod';

const byte = z.int().min(0).max(255);
const group = z.int().min(1).max(4);
export const apeFrame = z.discriminatedUnion('type', [
  z.object({ type: z.literal('rgbw'), group, values: z.tuple([byte, byte, byte, byte]) }),
  z.object({ type: z.literal('dimmer'), group, percent: z.int().min(0).max(100) })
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
    z.object({ type: z.literal('connect'), name: z.string() }),
    z.object({ type: z.literal('disconnect') }),
    z.object({ type: z.literal('enable'), enabled: z.boolean() }),
    z.object({ type: z.literal('send'), frame: apeFrame })
  ])
});
export type ApeAction = z.infer<typeof apeCommand>['action'];

export interface ApeStatus {
  session: string;
  devices: string[];
  connected: string | null;
  enabled: boolean;
  received: number;
  lastWrite: string | null;
  message: string;
}
