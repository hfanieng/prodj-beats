import { z } from 'zod';
import { APE_LABS_RGBW_16 } from './fixture-profile';
import { DEFAULT_RIG, RIG_POSITIONS } from './rig';

export interface RigPatchFields {
  name: string;
  positionId: string;
  startAddress: string;
}

const channelCount = APE_LABS_RGBW_16.channelCount;
const lastStartAddress = 512 - channelCount + 1;
export const rigFixtureNameLimit = 80;

export const defaultRigPatchFields = (): RigPatchState['saved'] => DEFAULT_RIG.fixtures.map(({ positionId, startAddress }) => ({
  name: positionId, positionId, startAddress: String(startAddress)
}));

export const rigPatchFieldsSchema = z.array(z.object({
  name: z.string().trim().min(1).max(rigFixtureNameLimit), positionId: z.enum(RIG_POSITIONS),
  startAddress: z.string().trim().transform(value => /^\d+$/.test(value) ? String(Number(value)) : value)
})).max(RIG_POSITIONS.length).refine(rows => validateRigPatch(rows).every(error => !Object.keys(error).length));

export const rigPatchCommandSchema = z.object({ action: z.enum(['save', 'apply']), fixtures: rigPatchFieldsSchema });
export const rigPatchStateSchema = z.object({ saved: rigPatchFieldsSchema, active: rigPatchFieldsSchema });
export type RigPatchState = z.infer<typeof rigPatchStateSchema>;

export function validateRigPatch(rows: readonly RigPatchFields[]) {
  const addresses = rows.map(({ startAddress }) => {
    const text = startAddress.trim();
    const address = Number(text);
    return /^\d+$/.test(text) && address >= 1 && address <= lastStartAddress ? address : null;
  });

  return rows.map(({ name, positionId }, index) => {
    const errors: Partial<Record<keyof RigPatchFields, string>> = {};
    if (!name.trim()) errors.name = 'Gib der Leuchte einen Namen.';
    else if (name.trim().length > rigFixtureNameLimit) errors.name = `Maximal ${rigFixtureNameLimit} Zeichen.`;
    if (!RIG_POSITIONS.some(position => position === positionId)) {
      errors.positionId = 'Wähle eine Lichtposition.';
    } else if (rows.some((row, other) => other !== index && row.positionId === positionId)) {
      errors.positionId = 'Diese Lichtposition ist mehrfach zugeordnet.';
    }

    const address = addresses[index];
    if (address == null) {
      errors.startAddress = `Gib eine ganze Zahl von 1 bis ${lastStartAddress} ein.`;
    } else if (addresses.some((otherAddress, other) =>
      other !== index && otherAddress !== null && Math.abs(otherAddress - address) < channelCount)) {
      errors.startAddress = 'Die acht DMX-Kanäle überlappen mit einer anderen Leuchte.';
    }
    return errors;
  });
}
