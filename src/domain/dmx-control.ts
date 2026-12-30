import { z } from 'zod';
import { MONITOR_PATCH } from './lighting-patch';

export const DMX_GROUPS = { left: 'Links', right: 'Rechts' } as const;
export const DMX_PARAMETERS = {
  red: 'Rot', green: 'Grün', blue: 'Blau', white: 'Warmweiß', intensity: 'Helligkeit'
} as const;

const percent = z.number().int().min(0).max(100);
const mode = z.enum(['automatic', 'manual']);
const fixtureLevels = z.object({
  red: percent, green: percent, blue: percent, white: percent, intensity: percent
});

export const dmxControlSchema = z.object({
  mode, blackout: z.boolean(), master: percent,
  trussTest: z.string().optional(),
  spots: z.array(fixtureLevels).length(MONITOR_PATCH.length)
});

export const dmxCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('mode'), value: mode }),
  z.object({ type: z.literal('blackout'), value: z.boolean() }),
  z.object({ type: z.literal('master'), value: percent }),
  z.object({ type: z.literal('truss-test'), value: z.boolean() }),
  z.object({
    type: z.literal('level'),
    target: z.enum([...Object.keys(DMX_GROUPS), ...MONITOR_PATCH.map(spot => spot.id)]),
    parameter: fixtureLevels.keyof(),
    value: percent
  })
]);

export type DmxControlState = z.infer<typeof dmxControlSchema>;
export type DmxCommand = z.infer<typeof dmxCommandSchema>;
export type DmxParameter = keyof typeof DMX_PARAMETERS;

export function dmxTargetIndices(target: string): number[] {
  return MONITOR_PATCH.flatMap(({ id }, index) => {
    const matches = target === 'left' ? id.startsWith('L') : target === 'right' ? id.startsWith('R') : id === target;
    return matches ? [index] : [];
  });
}
