import { z } from 'zod';

export const connectionCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('twinkly'), enabled: z.boolean() }),
  z.object({ type: z.literal('prodj-link'), address: z.ipv4() }),
  z.object({ type: z.literal('djay-osc-sender'), address: z.ipv4() }),
  z.object({ type: z.literal('djay-osc-leader'), player: z.number().int().min(1).max(4).nullable() }),
  z.object({ type: z.literal('art-net'), address: z.ipv4(), universe: z.number().int().min(0).max(32767) }),
  z.object({ type: z.literal('art-net-off') }),
  z.strictObject({ type: z.literal('dmx-off') }),
  z.strictObject({ type: z.literal('rb-dmx1') })
]);

export type ConnectionCommand = z.infer<typeof connectionCommandSchema>;
